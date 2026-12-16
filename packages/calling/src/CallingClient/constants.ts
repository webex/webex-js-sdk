export const VERSION = 'unknown';
export const USER_AGENT_VERSION = 'beta';
export const REPO_NAME = 'webex-calling';
export const CALLING_USER_AGENT = `${REPO_NAME}/${USER_AGENT_VERSION}`;
export const CALL_ENDPOINT_RESOURCE = 'call';
export const CALL_STATUS_RESOURCE = 'status';
export const CALLS_ENDPOINT_RESOURCE = 'calls';
export const CISCO_DEVICE_URL = 'cisco-device-url';
export const CRLF = '\r\n';
export const DEFAULT_KEEPALIVE_INTERVAL = 30;
export const DEFAULT_LOCAL_CALL_ID = 'DefaultLocalId';
export const DEFAULT_REHOMING_INTERVAL_MAX = 120;
export const DEFAULT_REHOMING_INTERVAL_MIN = 60;
export const DEFAULT_SESSION_TIMER = 1000 * 60 * 10;
export const MAX_CALL_KEEPALIVE_RETRY_COUNT = 4;
export const DEVICES_ENDPOINT_RESOURCE = 'devices';
export const DISCOVERY_URL = 'https://sqdiscovery.webex.com/region';
export const UNKNOWN_CODEC = 'unknown';
export const DUMMY_METRICS = {
  'rtp-rxstat': {
    Dur: 0,
    Pkt: 0,
    Oct: 0,
    LatePkt: 0,
    LostPkt: 0,
    AvgJit: 0,
    VQMetrics: {
      VoRxCodec: UNKNOWN_CODEC,
      VoPktSizeMs: 0,
      maxJitter: 0,
      VoOneWayDelayMs: 0,
      networkType: 'unknown',
      hwType: 'unknown',
    },
  },
  'rtp-txstat': {
    Dur: 0,
    Pkt: 0,
    Oct: 0,
    VQMetrics: {
      VoTxCodec: UNKNOWN_CODEC,
      rtpBitRate: 0,
    },
  },
};
export const DUMMY_MOBIUS_URL = 'https://mobius.aintgen-a-1.int.infra.webex.com/api/v1';
export const IP_ENDPOINT = 'myip';
export const INITIAL_SEQ_NUMBER = 1;
export const MEDIA_ENDPOINT_RESOURCE = 'media';
export const NETWORK_FLAP_TIMEOUT = 5000;
export const CALL_HOLD_SERVICE = 'callhold';
export const CALL_TRANSFER_SERVICE = 'calltransfer';
export const HOLD_ENDPOINT = 'hold';
export const TRANSFER_ENDPOINT = 'commit';
export const RESUME_ENDPOINT = 'resume';
export const SPARK_USER_AGENT = 'spark-user-agent';
export const REGISTER_RETRY_TIMEOUT = 10000;
export const SUPPLEMENTARY_SERVICES_TIMEOUT = 10000;
export const API_V1 = '/api/v1';
export const URL_ENDPOINT = '/calling/web/';
export const VALID_PHONE_REGEX = /[\d\s()*#+.-]+/;
export const MAKE_CALL_PHONE_REGEX = /^[\d\s()*#+.-]+$/;
export const WEB_AGENT = '(web)';
export const WEBEX = 'webex';
export const WEBEX_WEB_CLIENT = 'webex-web-client';
export const CALLER_ID_FILE = 'CallerId';
export const UTILS_FILE = 'src/common/Utils.ts';
export const CALL_UTILS_FILE = 'src/common/callUtils.ts';
export const CALLING_CLIENT_FILE = 'CallingClient';
export const LINE_FILE = 'line';
export const CALL_FILE = 'call';
export const CALL_MANAGER_FILE = 'callManager';
export const METRIC_FILE = 'metric';
export const REGISTRATION_FILE = 'register';
export const REQUEST_FILE = 'REQUEST';
export const MOBIUS_SOCKET_MAPPER_FILE = 'mobiusSocketMapper';
export const WS_FEATURE_FLAG_FILE = 'wsFeatureFlag';
export const CODEC_ID = 'codecId';
export const MEDIA_ID = 'id';
export const RTC_ICE_CANDIDATE_PAIR = 'RTCIceCandidatePair_';
export const LOCAL_CANDIDATE_ID = 'localCandidateId';
export const RTC_ICE_CANDIDATE = 'RTCIceCandidate_';
export const NETWORK_TYPE = 'networkType';
export const RTC_CODEC = 'RTCCodec_';
export const INBOUND_CODEC_MATCH = 'CIT01_';
export const OUTBOUND_CODEC_MATCH = 'COT01_';
export const MIME_TYPE = 'mimeType';
export const REMOTE_INBOUND_RTP = 'remote-inbound-rtp';
export const TOTAL_ROUND_TRIP_TIME = 'totalRoundTripTime';
export const ROUND_TRIP_TIME_MEASUREMENTS = 'roundTripTimeMeasurements';
export const INBOUND_RTP = 'inbound-rtp';
export const OUTBOUND_RTP = 'outbound-rtp';
export const PACKETS_RECEIVED = 'packetsReceived';
export const PACKETS_SENT = 'packetsSent';
export const PACKETS_LOST = 'packetsLost';
export const PACKETS_DISCARDED = 'packetsDiscarded';
export const JITTER_BUFFER_DELAY = 'jitterBufferDelay';
export const JITTER_BUFFER_EMITTED_COUNT = 'jitterBufferEmittedCount';
export const TIMESTAMP = 'timestamp';
export const TYPE = 'type';
export const TRANSPORT = 'transport';
export const TARGET_BIT_RATE = 'targetBitrate';
export const MEDIA_SOURCE = 'media-source';
export const BYTES_RECEIVED = 'bytesReceived';
export const BYTES_SENT = 'bytesSent';
export const SELECTED_CANDIDATE_PAIR_ID = 'selectedCandidatePairId';
export const TOTAL_SAMPLES_DURATION = 'totalSamplesDuration';
export const RTP_RX_STAT = 'rtp-rxstat';
export const RTP_TX_STAT = 'rtp-txstat';
export const BASE_REG_TIMER_MFACTOR = 2;
export const BASE_REG_RETRY_TIMER_VAL_IN_SEC = 30;
export const SEC_TO_MSEC_MFACTOR = 1000;
export const MINUTES_TO_SEC_MFACTOR = 60;
export const REG_RANDOM_T_FACTOR_UPPER_LIMIT = 10000;
export const REG_TRY_BACKUP_TIMER_VAL_IN_SEC = 114;
export const REG_FAILBACK_429_MAX_RETRIES = 5;
export const RETRY_TIMER_UPPER_LIMIT = 60;
export const REGISTRATION_UTIL = 'triggerRegistration';
export const REGISTER_UTIL = 'attemptRegistrationWithServers';
export const GET_MOBIUS_SERVERS_UTIL = 'getMobiusServers';
export const KEEPALIVE_UTIL = 'startKeepaliveTimer';
export const RECONNECT_ON_FAILURE_UTIL = 'reconnectOnFailure';
export const FAILBACK_UTIL = 'executeFailback';
export const REG_429_RETRY_UTIL = 'handle429Retry';
export const FAILOVER_UTIL = 'startFailoverTimer';
export const CALLS_CLEARED_HANDLER_UTIL = 'callsClearedHandler';
export const RECONNECT_UTIL = 'reconnectOnFailure';
export const NOISE_REDUCTION_EFFECT = 'noise-reduction-effect';
export const MOBIUS_US_PROD = 'mobius-us-east-1.prod.infra.webex.com';
export const MOBIUS_EU_PROD = 'mobius-eu-central-1.prod.infra.webex.com';
export const MOBIUS_US_INT = 'mobius-us-east-1.int.infra.webex.com';
export const MOBIUS_EU_INT = 'mobius-eu-central-1.int.infra.webex.com';
export const FAILOVER_CACHE_PREFIX = 'wxc-failover-state';
export const ACTIVE_MOBIUS_STORAGE_KEY = 'wxc-active-mobius';
export const ICE_CANDIDATES_TIMEOUT = 3000;
// Reduced ICE candidates timeout used for ice-lite offers.
export const ICE_LITE_CANDIDATES_TIMEOUT = 500;
export const WCC_CALLING_RTMS_DOMAIN = 'wcc-calling-rtms-domain';
export const SESSION_SUPERSEDED_MESSAGE =
  'This calling session has been superseded by another registration for the same user, for example calling opened in another browser tab or device. Calling is no longer available on this session.';

// Define constants for method names
export const METHODS = {
  CONSTRUCTOR: 'constructor',
  CREATE_CALL: 'createCall',
  HANDLE_INCOMING_CALL_SETUP: 'handleIncomingCallSetup',
  HANDLE_OUTGOING_CALL_SETUP: 'handleOutgoingCallSetup',
  HANDLE_CALL_HOLD: 'handleCallHold',
  HANDLE_CALL_RESUME: 'handleCallResume',
  HANDLE_INCOMING_CALL_PROGRESS: 'handleIncomingCallProgress',
  HANDLE_INCOMING_ROAP_OFFER_REQUEST: 'handleIncomingRoapOfferRequest',
  HANDLE_OUTGOING_CALL_ALERTING: 'handleOutgoingCallAlerting',
  HANDLE_INCOMING_CALL_CONNECT: 'handleIncomingCallConnect',
  HANDLE_OUTGOING_CALL_CONNECT: 'handleOutgoingCallConnect',
  HANDLE_INCOMING_CALL_DISCONNECT: 'handleIncomingCallDisconnect',
  HANDLE_OUTGOING_CALL_DISCONNECT: 'handleOutgoingCallDisconnect',
  HANDLE_CALL_ESTABLISHED: 'handleCallEstablished',
  HANDLE_UNKNOWN_STATE: 'handleUnknownState',
  HANDLE_TIMEOUT: 'handleTimeout',
  GET_EMITTER_CALLBACK: 'getEmitterCallback',
  HANDLE_ROAP_ESTABLISHED: 'handleRoapEstablished',
  HANDLE_ROAP_ERROR: 'handleRoapError',
  HANDLE_OUTGOING_ROAP_OFFER: 'handleOutgoingRoapOffer',
  HANDLE_OUTGOING_ROAP_ANSWER: 'handleOutgoingRoapAnswer',
  HANDLE_INCOMING_ROAP_OFFER: 'handleIncomingRoapOffer',
  HANDLE_INCOMING_ROAP_ANSWER: 'handleIncomingRoapAnswer',
  INIT: 'init',
  FORCE_SEND_STATS_REPORT: 'forceSendStatsReport',
  UPDATE_ACTIVE_MOBIUS: 'updateActiveMobius',
  DEQUEUE_WS_EVENTS: 'dequeueWsEvents',
  GET_CALL: 'getCall',
  GET_ACTIVE_CALLS: 'getActiveCalls',
  UPDATE_LINE: 'updateLine',
  GET_LINE_ID: 'getLineId',
  INIT_MEDIA_CONNECTION: 'initMediaConnection',
  GET_DIRECTION: 'getDirection',
  GET_CALL_ID: 'getCallId',
  GET_CORRELATION_ID: 'getCorrelationId',
  SEND_CALL_STATE_MACHINE_EVT: 'sendCallStateMachineEvt',
  SEND_MEDIA_STATE_MACHINE_EVT: 'sendMediaStateMachineEvt',
  SET_CALL_ID: 'setCallId',
  SET_DISCONNECT_REASON: 'setDisconnectReason',
  GET_DISCONNECT_REASON: 'getDisconnectReason',
  ANSWER: 'answer',
  DIAL: 'dial',
  POST: 'post',
  PATCH: 'patch',
  POST_SS_REQUEST: 'postSSRequest',
  POST_STATUS: 'postStatus',
  COMPLETE_TRANSFER: 'completeTransfer',
  GET_CALL_STATS: 'getCallStats',
  POST_MEDIA: 'postMedia',
  MEDIA_ROAP_EVENTS_LISTENER: 'mediaRoapEventsListener',
  MEDIA_TRACK_LISTENER: 'mediaTrackListener',
  MEDIA_ICE_EVENTS_LISTENER: 'mediaIceEventsListener',
  ON_EFFECT_ENABLED: 'onEffectEnabled',
  ON_EFFECT_DISABLED: 'onEffectDisabled',
  UPDATE_TRACK: 'updateTrack',
  REGISTER_EFFECT_LISTENER: 'registerEffectListener',
  UNREGISTER_LISTENERS: 'unregisterListeners',
  REGISTER_LISTENERS: 'registerListeners',
  DELETE: 'delete',
  SUBMIT_CALL_ERROR_METRIC: 'submitCallErrorMetric',
  HANDLE_MID_CALL_EVENT: 'handleMidCallEvent',
  GET_CALLER_INFO: 'getCallerInfo',
  END: 'end',
  DO_HOLD_RESUME: 'doHoldResume',
  START_CALLER_ID_RESOLUTION: 'startCallerIdResolution',
  SEND_DIGIT: 'sendDigit',
  MUTE: 'mute',
  IS_MUTED: 'isMuted',
  IS_CONNECTED: 'isConnected',
  IS_HELD: 'isHeld',
  UPDATE_MEDIA: 'updateMedia',
  SET_BROADWORKS_CORRELATION_INFO: 'setBroadworksCorrelationInfo',
  GET_BROADWORKS_CORRELATION_INFO: 'getBroadworksCorrelationInfo',
  GET_CALL_RTP_STATS: 'getCallRtpStats',
  REGISTER: 'register',
  DEREGISTER: 'deregister',
  DELETE_REGISTRATION: 'deleteRegistration',
  NORMALIZE_LINE: 'normalizeLine',
  LINE_EMITTER: 'lineEmitter',
  GET_LOGGING_LEVEL: 'getLoggingLevel',
  GET_ACTIVE_MOBIUS_URL: 'getActiveMobiusUrl',
  GET_STATUS: 'getStatus',
  GET_DEVICE_ID: 'getDeviceId',
  MAKE_CALL: 'makeCall',
  INCOMING_CALL_LISTENER: 'incomingCallListener',
  SET_MOBIUS_SERVERS: 'setMobiusServers',
  HANDLE_CONNECTION_RESTORATION: 'handleConnectionRestoration',
  RECONNECT_ON_FAILURE: 'reconnectOnFailure',
  MERCURY_OFFLINE: 'handleMercuryOffline',
  MERCURY_ONLINE: 'handleMercuryOnline',
  NETWORK_OFFLINE: 'handleNetworkOffline',
  NETWORK_ONLINE: 'handleNetworkOnline',
  GET_CLIENT_REGION_INFO: 'getClientRegionInfo',
  GET_MOBIUS_SERVERS: 'getMobiusServers',
  REGISTER_CALLS_CLEARED_LISTENER: 'registerCallsClearedListener',
  CALLS_CLEARED_HANDLER: 'callsClearedHandler',
  REGISTER_SESSIONS_LISTENER: 'registerSessionsListener',
  CREATE_LINE: 'createLine',
  GET_LINES: 'getLines',
  GET_DEVICES: 'getDevices',
  UPLOAD_LOGS: 'uploadLogs',
  GET_SDK_CONNECTOR: 'getSDKConnector',
  GET_CONNECTED_CALL: 'getConnectedCall',
  CONNECT_TO_MOBIUS_SOCKET: 'connectToMobiusSocket',
  SET_SOCKET_ENABLED: 'setSocketEnabled',
  REGISTER_MOBIUS_SOCKET_LISTENER: 'registerMobiusSocketListener',
  UNREGISTER_MOBIUS_SOCKET_LISTENER: 'unregisterMobiusSocketListener',
  REGISTER_MOBIUS_SOCKET_CONNECTION_LISTENER: 'registerMobiusSocketConnectionListener',
  UNREGISTER_MOBIUS_SOCKET_CONNECTION_LISTENER: 'unregisterMobiusSocketConnectionListener',
  HANDLE_MOBIUS_ASYNC_EVENT: 'handleMobiusAsyncEvent',
  HANDLE_REGISTRATION_DOWN_EVENT: 'handleRegistrationDownEvent',
  DISCONNECT_FROM_MOBIUS_SOCKET: 'disconnectFromMobiusSocket',
  MAKE_REQUEST: 'makeRequest',
  DERIVE_MOBIUS_SOCKET_MESSAGE_TYPE: 'deriveMobiusSocketMessageType',
  IS_MOBIUS_WSS_ENABLED: 'isMobiusWssEnabled',
  RESTORE_PREVIOUS_REGISTRATION: 'restorePreviousRegistration',
  RESTART_REGISTRATION: 'restartRegistration',
  TRIGGER_REGISTRATION: 'triggerRegistration',
  HANDLE_404_KEEPALIVE_FAILURE: 'handle404KeepaliveFailure',
  HANDLE_409_KEEPALIVE_FAILURE: 'handle409KeepaliveFailure',
  INITIATE_FAILBACK: 'initiateFailback',
  EXECUTE_FAILBACK: 'executeFailback',
  GET_RTMS_DOMAIN: 'getRTMSDomain',
};
