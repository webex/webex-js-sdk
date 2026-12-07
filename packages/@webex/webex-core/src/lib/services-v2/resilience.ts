/*!
 * Copyright (c) 2026 Cisco Systems, Inc. See LICENSE file.
 */

export const ACTIVE_SERVICES_CHANGED_EVENT = 'services:active-services-changed';
export const CATALOG_REFRESHED_EVENT = 'services:catalog-refreshed';
export const CATALOG_REFRESH_SCHEDULED_EVENT = 'services:catalog-refresh-scheduled';
export const CATALOG_REFRESH_INITIAL_DELAY = 60000;
export const CATALOG_REFRESH_MAX_DELAY = 300000;
export const CATALOG_REFRESH_MAX_JITTER = 60000;

export type CatalogRefreshSchedule = {
  reason: string;
  attempt: number;
  baseDelay: number;
  jitter: number;
  delay: number;
  scheduledAt: number;
  dueAt: number;
};

type TimingOptions = {
  random?: () => number;
  now?: () => number;
  setTimer?: typeof setTimeout;
  clearTimer?: typeof clearTimeout;
  onSchedule?: (schedule: CatalogRefreshSchedule) => void;
};

/**
 * Keep room for jitter at the maximum interval, rather than synchronizing retries at the cap.
 * @param {number} attempt Zero-based retry number.
 * @returns {number} Base delay in milliseconds.
 */
export function catalogRefreshBackoff(attempt: number): number {
  if (!Number.isInteger(attempt) || attempt < 0) throw new Error('Invalid catalog retry attempt');

  return Math.min(
    CATALOG_REFRESH_INITIAL_DELAY * 2 ** attempt,
    CATALOG_REFRESH_MAX_DELAY - CATALOG_REFRESH_MAX_JITTER
  );
}

/**
 * One cancellable timer with observable timing inputs for invalidation/outage owners.
 * @param {TimingOptions} options Injectable randomness, clock, timer and observer.
 * @returns {object} Timer scheduling and cancellation methods.
 */
export function createCatalogRefreshScheduler({
  random = Math.random,
  now = Date.now,
  setTimer = setTimeout,
  clearTimer = clearTimeout,
  onSchedule = () => undefined,
}: TimingOptions = {}) {
  let timer: ReturnType<typeof setTimeout> | undefined;

  /**
   * Stop this owner's pending timer.
   * @returns {void}
   */
  function cancel(): void {
    if (timer !== undefined) clearTimer(timer);
    timer = undefined;
  }

  /**
   * @param {Function} callback Owner's refresh operation.
   * @param {object} options Reason, attempt and requested base delay.
   * @returns {CatalogRefreshSchedule} Timing evidence for the scheduled operation.
   */
  function schedule(
    callback: () => void,
    {reason, attempt = 0, baseDelay = 0}: {reason: string; attempt?: number; baseDelay?: number}
  ): CatalogRefreshSchedule {
    const sample = random();
    if (!Number.isFinite(sample) || sample < 0 || sample > 1) {
      throw new Error('Invalid catalog refresh random sample');
    }
    if (!Number.isInteger(attempt) || attempt < 0 || !Number.isFinite(baseDelay) || baseDelay < 0) {
      throw new Error('Invalid catalog refresh timing');
    }
    cancel();
    const base = Math.min(baseDelay, CATALOG_REFRESH_MAX_DELAY - CATALOG_REFRESH_MAX_JITTER);
    const jitter = Math.min(
      Math.floor(sample * (CATALOG_REFRESH_MAX_JITTER + 1)),
      CATALOG_REFRESH_MAX_JITTER
    );
    const scheduledAt = now();
    const result = {
      reason,
      attempt,
      baseDelay: base,
      jitter,
      delay: base + jitter,
      scheduledAt,
      dueAt: scheduledAt + base + jitter,
    };

    onSchedule(result);
    timer = setTimer(() => {
      timer = undefined;
      callback();
    }, result.delay);

    return result;
  }

  return {schedule, cancel};
}
