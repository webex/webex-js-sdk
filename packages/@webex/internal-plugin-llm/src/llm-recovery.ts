export const REASSIGNMENT_COOLDOWN = 60_000;
export const REASSIGNMENT_REQUEST_TIMEOUT = 20_000;
export const REGISTRATION_NOT_FOUND = 4404;
export const SETUP_FAILURE_THRESHOLD = 3;

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const MONTH_NAMES = MONTHS.join('|');
const WEEKDAYS = 'Mon|Tue|Wed|Thu|Fri|Sat|Sun';
const LONG_WEEKDAYS = 'Monday|Tuesday|Wednesday|Thursday|Friday|Saturday|Sunday';
const HTTP_TIME = '(?:[01]\\d|2[0-3]):[0-5]\\d:(?:[0-5]\\d|60)';
const IMF_FIXDATE = new RegExp(
  `^(${WEEKDAYS}), (\\d{2}) (${MONTH_NAMES}) (\\d{4}) (${HTTP_TIME}) GMT$`
);
const RFC_850_DATE = new RegExp(
  `^(${LONG_WEEKDAYS}), (\\d{2})-(${MONTH_NAMES})-(\\d{2}) (${HTTP_TIME}) GMT$`
);
const ASCTIME_DATE = new RegExp(
  `^(${WEEKDAYS}) (${MONTH_NAMES}) (\\d{2}| \\d) (${HTTP_TIME}) (\\d{4})$`
);

type RegistrationError = {
  statusCode?: number;
  catalogAuthStatus?: number;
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
 * @param {string} value - The header value after trimming.
 * @returns {object | undefined} The parts of a supported HTTP date.
 */
function getHttpDateParts(value: string) {
  const dateWithComma = IMF_FIXDATE.exec(value) ?? RFC_850_DATE.exec(value);

  if (dateWithComma) {
    const [, weekday, day, month, year, time] = dateWithComma;

    return {weekday, day, month, year, time};
  }
  const asctime = ASCTIME_DATE.exec(value);

  if (!asctime) return undefined;

  const [, weekday, month, day, time, year] = asctime;

  return {weekday, day, month, year, time};
}

/**
 * @param {string} header - The unparsed Retry-After header.
 * @returns {number} The retry deadline, or zero if the header does not request a delay.
 */
function getRetryAfterTime(header: string): number {
  const value = header.trim();
  const now = Date.now();

  if (/^\d+$/.test(value)) {
    const retryAt = now + Number(value) * 1000;

    return Number.isFinite(retryAt) ? retryAt : 0;
  }

  // Date.parse accepts signed numbers and other strings that are not HTTP dates.
  const parts = getHttpDateParts(value);

  if (!parts) return 0;

  const {weekday, day, month, year, time} = parts;
  const [hours, minutes, seconds] = time.split(':').map(Number);
  const date = new Date(0);
  const dayOfMonth = Number(day);
  const monthIndex = MONTHS.indexOf(month);
  let fullYear = Number(year);

  if (year.length === 2) {
    // An RFC 850 year more than 50 years ahead belongs to the previous century.
    const latest = new Date(now);
    latest.setUTCFullYear(latest.getUTCFullYear() + 50);
    const latestYear = latest.getUTCFullYear();
    fullYear = latestYear - ((latestYear - fullYear + 100) % 100);
    date.setUTCFullYear(fullYear, monthIndex, dayOfMonth);
    date.setUTCHours(hours, minutes, Math.min(seconds, 59));
    if (date > latest) fullYear -= 100;
  }

  date.setUTCFullYear(fullYear, monthIndex, dayOfMonth);
  date.setUTCHours(hours, minutes, Math.min(seconds, 59));

  if (date.getUTCDate() !== dayOfMonth || !date.toUTCString().startsWith(weekday.slice(0, 3))) {
    return 0;
  }
  const retryAt = date.getTime() + (seconds === 60 ? 1000 : 0);

  return retryAt > now ? retryAt : 0;
}

/**
 * Read the timing and terminal status of a failed registration.
 * @param {unknown} reason - The error returned by the SDK request pipeline.
 * @returns {{suspended: boolean, retryAt: number}} The next allowed time or endpoint hold.
 */
export function getRegistrationFailure(reason: unknown) {
  const error = reason as RegistrationError | undefined;
  // Core preserves an original request 401 when the access-token refresh returns 403.
  const originalAuthStatus = error?.catalogAuthStatus ?? error?.original?.catalogAuthStatus;
  const statusCode = originalAuthStatus ?? error?.statusCode ?? error?.original?.statusCode;
  const suspended = statusCode === 403 || statusCode === 404 || statusCode === 410;
  let retryAt = 0;

  if (statusCode === 429 || statusCode === 503) {
    const headers = [
      ...Object.entries(error?.headers ?? {}),
      ...Object.entries(error?.original?.headers ?? {}),
    ];
    const header = headers.find(([name]) => name.toLowerCase() === 'retry-after')?.[1];
    const value = Array.isArray(header) ? header[0] : header;

    if (typeof value === 'string') retryAt = getRetryAfterTime(value);
  }

  return {suspended, retryAt};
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
