/* eslint-disable require-jsdoc */
/*!
 * Copyright (c) 2026 Cisco Systems, Inc. See LICENSE file.
 */

import backoff from 'backoff';

const MAX_TIMER_DELAY_MS = 2 ** 31 - 1;
// Read the current clock rather than the native Date.now captured by legacy Babel.
const currentTime = () => new Date().getTime();

// Keep the configured delay ceiling after adding jitter.
class RecoveryBackoff extends backoff.ExponentialStrategy {
  constructor(config) {
    super({
      initialDelay: config.backoffTimeReset,
      maxDelay: config.backoffTimeMax,
      randomisationFactor: 0.5,
    });
  }

  next() {
    return Math.min(super.next(), this.getMaxDelay());
  }
}

export function createRecoveryBackoff(config) {
  return new RecoveryBackoff(config);
}

export function abortError() {
  const error = new Error('Mercury Connection Aborted');

  error.name = 'AbortError';

  return error;
}

export function abortable(operation, signal) {
  if (signal.aborted) {
    // Its caller may have started the operation before cancellation arrived.
    Promise.resolve(operation).catch(() => {});

    return Promise.reject(abortError());
  }
  let onAbort;
  const cancelled = new Promise((resolve, reject) => {
    onAbort = () => reject(abortError());
    signal.addEventListener('abort', onAbort, {once: true});
  });

  return Promise.race([operation, cancelled]).finally(() => {
    signal.removeEventListener('abort', onAbort);
  });
}

export function waitForRecovery(delay, signal) {
  if (signal.aborted) return Promise.reject(abortError());
  let timer;
  const deadline = currentTime() + Math.max(0, delay);

  return abortable(
    new Promise((resolve) => {
      // Keep the full deadline: a single long timeout can overflow, and clamping
      // the whole wait to the timer limit would still permit an early retry.
      const schedule = () => {
        timer = setTimeout(() => {
          if (signal.aborted) return;
          if (currentTime() < deadline) {
            schedule();

            return;
          }
          resolve();
        }, Math.min(Math.max(0, deadline - currentTime()), MAX_TIMER_DELAY_MS));
      };
      schedule();
    }),
    signal
  ).finally(() => clearTimeout(timer));
}

export function retryAfterDelay(error) {
  const headers = error?.headers ?? error?.res?.headers ?? error?.response?.headers;
  const value = headers?.['retry-after'] || headers?.['Retry-After'];
  if (!value) return 0;
  const seconds = Number(value);
  const delay = Number.isFinite(seconds) ? seconds * 1000 : Date.parse(value) - Date.now();

  return Number.isFinite(delay) ? Math.max(0, delay) : 0;
}

export function isRetryableRegistrationError(error) {
  // The SDK HTTP transports use status 0 for network errors. An error without
  // a status can instead be a local credential failure that a retry cannot fix.
  const status =
    error?.statusCode ?? error?.status ?? error?.res?.statusCode ?? error?.response?.status;

  return status === 0 || status === 429 || (status >= 500 && status < 600);
}

export async function retryRegistration(operation, {signal, config, maxRetries}) {
  const strategy = createRecoveryBackoff(config);
  let failures = 0;

  while (!signal.aborted) {
    try {
      // eslint-disable-next-line no-await-in-loop -- Retry attempts must be sequential.
      return await abortable(
        Promise.resolve().then(() => {
          if (signal.aborted) throw abortError();

          return operation();
        }),
        signal
      );
    } catch (error) {
      failures += 1;
      if (
        signal.aborted ||
        !isRetryableRegistrationError(error) ||
        (maxRetries && failures > maxRetries)
      ) {
        throw error;
      }
      // eslint-disable-next-line no-await-in-loop -- Wait before starting the next attempt.
      await waitForRecovery(Math.max(strategy.next(), retryAfterDelay(error)), signal);
    }
  }
  throw abortError();
}
