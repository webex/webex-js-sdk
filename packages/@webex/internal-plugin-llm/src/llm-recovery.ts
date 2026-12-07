export const REASSIGNMENT_COOLDOWN = 60_000;
export const REASSIGNMENT_REQUEST_TIMEOUT = 20_000;
export const REGISTRATION_NOT_FOUND = 4404;
export const SETUP_FAILURE_THRESHOLD = 3;

type RegistrationError = {
  statusCode?: number;
  headers?: Record<string, string | string[] | undefined>;
  original?: RegistrationError;
};

/**
 * Classify a failed WebSocket setup when Mercury has already identified its phase.
 * @param {number} [code] - Close or server status, when exposed.
 * @returns {boolean} Whether it advances the consecutive failure count.
 */
export function isQualifyingSetupFailure(code?: number): boolean {
  return code === undefined || code === 1006 || code === 1008 || (code >= 500 && code < 600);
}

/**
 * Read the timing and terminal status of a failed registration.
 * @param {unknown} reason - The error returned by the SDK request pipeline.
 * @returns {{suspended: boolean, retryAt: number}} The next allowed time or endpoint hold.
 */
export function getRegistrationFailure(reason: unknown) {
  const error = reason as RegistrationError | undefined;
  const statusCode = error?.statusCode ?? error?.original?.statusCode;
  const suspended = statusCode === 403 || statusCode === 404 || statusCode === 410;
  let retryAt = 0;

  if (statusCode === 429 || statusCode === 503) {
    const headers = {...error?.original?.headers, ...error?.headers};
    const name = Object.keys(headers).find((header) => header.toLowerCase() === 'retry-after');
    const header = name && headers[name];
    const value = Array.isArray(header) ? header[0] : header;

    if (typeof value === 'string' && value.trim()) {
      retryAt = /^\d+$/.test(value.trim()) ? Date.now() + Number(value) * 1000 : Date.parse(value);
    }
  }

  return {suspended, retryAt: Number.isFinite(retryAt) ? retryAt : 0};
}

/**
 * @returns {boolean} Whether the browser explicitly reports that it is offline.
 */
export function isBrowserOffline(): boolean {
  return typeof window !== 'undefined' && window.navigator.onLine === false;
}

/**
 * Wait for the active recovery condition or for cancellation.
 * @param {AbortSignal} signal - The current Mercury attempt's signal.
 * @param {number|string} condition - A delay, connectivity, or an endpoint replacement.
 * @returns {Promise<void>} A promise that settles when the wait ends.
 */
export function waitForRecovery(signal: AbortSignal, condition: number | 'online' | 'endpoint') {
  if (signal.aborted) return Promise.resolve();

  return new Promise<void>((resolve) => {
    let timer: ReturnType<typeof setTimeout>;

    const finish = () => {
      clearTimeout(timer);
      signal.removeEventListener('abort', finish);
      if (condition === 'online') window.removeEventListener('online', finish);
      resolve();
    };

    signal.addEventListener('abort', finish, {once: true});
    if (condition === 'online') {
      window.addEventListener('online', finish, {once: true});
    } else if (typeof condition === 'number') {
      timer = setTimeout(finish, Math.min(condition, 2_147_483_647));
    }
  });
}
