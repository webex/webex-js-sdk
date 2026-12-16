// Timeouts — SDK timeout + 5s buffer for network/UI overhead
export const AWAIT_TIMEOUT = 10000; // General UI interactions
export const SDK_INIT_TIMEOUT = 65000; // RETRY_TIMER_UPPER_LIMIT (60s) + 5s
export const REGISTRATION_TIMEOUT = 35000; // BASE_REG_RETRY_TIMER_VAL_IN_SEC (30s) + 5s
export const OPERATION_TIMEOUT = 15000; // SUPPLEMENTARY_SERVICES_TIMEOUT (10s) + 5s

// Pacing waits used by multi-step UI flows (transfer, hold/resume) to let the
// sample app and SDK settle between consecutive actions.
export const UI_SETTLE_MS = 3000;
export const POST_ACTION_SETTLE_MS = 5000;

// Suite-level timeout for multi-user transfer describe blocks.
export const TRANSFER_SUITE_TIMEOUT = 240000;

// OAuth setup project. The developer portal is slow (~40-60s for one login) and every
// role authenticates in parallel, so these sit well above the general UI timeouts.
export const OAUTH_SETUP_TIMEOUT = 600000; // Whole setup step, all roles
export const OAUTH_NAV_TIMEOUT = 60000;
export const OAUTH_NAV_RETRY_BACKOFF = 2000; // Multiplied by the attempt number
export const OAUTH_ELEMENT_TIMEOUT = 90000;
export const OAUTH_CLICK_TIMEOUT = 15000;
export const OAUTH_COOKIE_BANNER_TIMEOUT = 5000;
export const OAUTH_TOKEN_DIALOG_TIMEOUT = 90000; // Budget for the whole copy-icon retry loop
export const OAUTH_TOKEN_DIALOG_POLL_TIMEOUT = 4000; // One copy-icon click before retrying
export const OAUTH_LOGIN_REDIRECT_TIMEOUT = 120000;
export const OAUTH_TOKEN_RESPONSE_TIMEOUT = 30000;
