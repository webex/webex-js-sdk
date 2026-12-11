/** Plain lifecycle-error reasons shared by recovery consumers. */
export const REGION_RECOVERY_ERROR_CODES = {
  RECOVERY_INTERRUPTED: 'RECOVERY_INTERRUPTED',
  STALE_TASK: 'STALE_TASK',
} as const;

/** Retryable subscribe conflicts; REGION_FAILOVER does not require a catalog refresh. */
export const SUBSCRIPTION_MISMATCH_REASONS = [
  'REGION_MISMATCH_REGION_FAILOVER',
  'REGION_MISMATCH_ORG_OVERRIDE',
  'REGION_MISMATCH_ORG_OVERRIDE_SUPERSEDED',
  'REGION_MISMATCH_NO_OVERRIDE',
] as const;

/**
 * Interval in milliseconds for sending keepalive pings to the worker.
 * @ignore
 */
export const KEEPALIVE_WORKER_INTERVAL = 4000;

/**
 * Delay in milliseconds before resolving notification handlers.
 * @ignore
 */
export const NOTIFS_RESOLVE_DELAY = 1200;

/**
 * Timeout duration in milliseconds before forcefully closing a WebSocket connection.
 * @ignore
 */
export const CLOSE_SOCKET_TIMEOUT_DURATION = 16000;

/**
 * API endpoint used for connectivity or health checks.
 * @ignore
 */
export const PING_API_URL = '/health';

/**
 * Timeout in milliseconds to wait for a welcome message after socket connection.
 * @ignore
 */
export const WELCOME_TIMEOUT = 30000;

/**
 * Event name used for real-time device (RTD) ping status.
 * @ignore
 */
export const RTD_PING_EVENT = 'rtd-online-status';

/**
 * Internal V2 (granular agent state) notification names. Kept out of `CC_EVENTS` so they
 * are not re-emitted as public events; ContactCenter maps them onto the existing agent events.
 * @ignore
 */
export const AGENT_CHANNEL_EVENTS = {
  /** WebSocket envelope type of V2 channel state notifications */
  AGENT_CHANNEL_STATE_CHANGE: 'AgentChannelStateChange',
  /** One channel changed state (one notification per channel, sharing the request trackingId) */
  AGENT_CHANNEL_STATE_CHANGED: 'AgentChannelStateChanged',
  /** A channel state change failed */
  AGENT_CHANNEL_STATE_CHANGE_FAILED: 'AgentChannelStateChangeFailed',
  /** V2 session restored by reload */
  AGENT_CHANNEL_RELOGIN_SUCCESS: 'AgentChannelReloginSuccess',
} as const;

/**
 * Envelope types that can carry V2 channel state notifications.
 * @ignore
 */
export const AGENT_CHANNEL_STATE_ENVELOPES = [
  AGENT_CHANNEL_EVENTS.AGENT_CHANNEL_STATE_CHANGE,
  'AgentRequestEvent',
  'RoutingMessage',
];

/**
 * Timeout in milliseconds for individual HTTP requests.
 * @ignore
 */
export const TIMEOUT_REQ = 20000;

/**
 * Duration in milliseconds to wait before attempting lost connection recovery.
 * @ignore
 */
export const LOST_CONNECTION_RECOVERY_TIMEOUT = 50000;

/**
 * Duration in milliseconds after which a WebSocket disconnect is considered allowed or expected.
 * @ignore
 */
export const WS_DISCONNECT_ALLOWED = 8000;

/**
 * Interval in milliseconds to check for connectivity status.
 * @ignore
 */
export const CONNECTIVITY_CHECK_INTERVAL = 5000;

/**
 * Timeout in milliseconds for cleanly closing the WebSocket.
 * @ignore
 */
export const CLOSE_SOCKET_TIMEOUT = 16000;

/**
 * Constants for participant types, destination types, and interaction states
 * @ignore
 */
export const PARTICIPANT_TYPES = {
  /** Participant type for Entry Point Dial Number */
  EP_DN: 'EpDn',
  /** Participant type for dial number */
  DN: 'dn',
  /** Participant type for Agent */
  AGENT: 'Agent',
};

/** Interaction state for consultation */
export const STATE_CONSULT = 'consult';

/**
 * Trusted domains for the RoutingNotifs WebSocket connection. A `webSocketUrl` returned by the
 * subscribe/register API is only opened when its hostname matches one of these domains exactly
 * or is a subdomain of one of them.
 * @ignore
 */
export const ALLOWED_ROUTING_NOTIFS_DOMAINS = ['cisco.com', 'ciscoccservice.com'];

/** Internal recovery coordination events; public SDK events remain in src/constants.ts. */
export const RECOVERY_EVENTS = {
  STARTED: 'recoveryStarted',
  SESSION_RESTORE_REQUIRED: 'sessionRestoreRequired',
  STATE_CHANGED: 'recoveryStateChanged',
} as const;

// Method names for core services
export const METHODS = {
  // WebexRequest methods
  REQUEST: 'request',
  UPLOAD_LOGS: 'uploadLogs',

  // Utils methods
  GET_ERROR_DETAILS: 'getErrorDetails',
  GET_COMMON_ERROR_DETAILS: 'getCommonErrorDetails',
  CREATE_ERR_DETAILS_OBJECT: 'createErrDetailsObject',

  // AqmReqs methods
  REQ: 'req',
  REQ_EMPTY: 'reqEmpty',
  MAKE_API_REQUEST: 'makeAPIRequest',
  CREATE_PROMISE: 'createPromise',
  BIND_PRINT: 'bindPrint',
  BIND_CHECK: 'bindCheck',
  ON_MESSAGE: 'onMessage',

  // WebSocketManager methods
  INIT_WEB_SOCKET: 'initWebSocket',
  CLOSE: 'close',
  HANDLE_CONNECTION_LOST: 'handleConnectionLost',
  REGISTER: 'register',
  CONNECT: 'connect',
  WEB_SOCKET_ON_CLOSE_HANDLER: 'webSocketOnCloseHandler',

  // ConnectionService methods
  RECORD_RECOVERY_DIAGNOSTIC: 'recordRecoveryDiagnostic',
  SETUP_EVENT_LISTENERS: 'setupEventListeners',
  DISPATCH_CONNECTION_EVENT: 'dispatchConnectionEvent',
  CS_HANDLE_CONNECTION_LOST: 'handleConnectionLost',
  CLEAR_TIMER_ON_RESTORE_FAILED: 'clearTimerOnRestoreFailed',
  HANDLE_RESTORE_FAILED: 'handleRestoreFailed',
  UPDATE_CONNECTION_DATA: 'updateConnectionData',
  SET_CONNECTION_PROP: 'setConnectionProp',
  ON_PING: 'onPing',
  HANDLE_SOCKET_CLOSE: 'handleSocketClose',
  ON_SOCKET_CLOSE: 'onSocketClose',
};
