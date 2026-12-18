export const API_V1 = 'api/v1';
export const VOICEMAIL_FILE = 'VoicemailClient';
export const BROADWORKS_VOICEMAIL_FILE = 'BroadworksBackendConnector';
export const CALLS = 'calls';
export const BW_TOKEN_FETCH_ENDPOINT = '/idp/bwtoken/fetch';
export const JSON_FORMAT = '?format=json';
export const LIMIT = '&limit';
export const MARK_AS_READ = 'MarkAsRead';
export const MARK_AS_UNREAD = 'MarkAsUnread';
export const MESSAGE_MEDIA_CONTENT = 'messageMediaContent';
export const MESSAGE_SUMMARY = 'MessageSummary';
export const NO_VOICEMAIL_MSG = 'No additional voicemails';
export const NO_VOICEMAIL_STATUS_CODE = 204;
export const OFFSET = '?offset';
export const OFFSET_INDEX = 0;
export const OFFSET_LIMIT = 100;
export const PREFIX = 2;
export const RADIX_RAND = 36;
export const SORT_ORDER = '&sortOrder';
export const TRANSCRIPT_STATUS = 'status';
export const SUMMARY = 'summary';
export const TRANSCRIPT_CONTENT = 'content';
export const VMGATEWAY = 'vmgateway';
export const VOICEMAILS = 'voicemails';
export const VOICE_MESSAGING_MESSAGES = 'VoiceMessagingMessages';
export const CXAPI_SERVICE = 'cxapi';
export const TELEPHONY_VOICE_MESSAGES = '/telephony/voiceMessages';
export const VOICE_MESSAGE_SUMMARY_PATH = '/summary';
export const CXAPI_MARK_AS_READ = 'markAsRead';
export const CXAPI_MARK_AS_UNREAD = 'markAsUnread';
export const AUDIO_WAV = 'audio/wav';
export const WAV_MEDIA_TYPE = 'WAV';
export const TRANSCRIPT_READY = 'READY';
export const TRANSCRIPT_NA = 'NA';
export const NEW_MESSAGES = 'newMessages';
export const OLD_MESSAGES = 'oldMessages';
export const NEW_URGENT_MESSAGES = 'newUrgentMessages';
export const OLD_URGENT_MESSAGES = 'oldUrgentMessages';
/**
 * Method names for logging
 */
export const METHODS = {
  INIT: 'init',
  GET_SDK_CONNECTOR: 'getSDKConnector',
  GET_USER_ID: 'getUserId',
  GET_BW_TOKEN: 'getBwToken',
  SET_XSI_VOICE_MESSAGE_URI: 'setXsiVoiceMessageURI',
  GET_VOICEMAIL_LIST: 'getVoicemailList',
  GET_VOICEMAIL_CONTENT: 'getVoicemailContent',
  GET_VOICEMAIL_SUMMARY: 'getVoicemailSummary',
  VOICEMAIL_MARK_AS_READ: 'voicemailMarkAsRead',
  VOICEMAIL_MARK_AS_UNREAD: 'voicemailMarkAsUnread',
  DELETE_VOICEMAIL: 'deleteVoicemail',
  GET_VM_TRANSCRIPT: 'getVMTranscript',
  RESOLVE_CONTACT: 'resolveContact',
  GET_VOICEMAIL_CONTENT_UCM: 'getVoicemailContentUcm',
  RETURN_UCM_PROMISE: 'returnUcmPromise',
  INITIALIZE_BACKEND_CONNECTOR: 'initializeBackendConnector',
  SUBMIT_METRIC: 'submitMetric',
  GET_AUTH_HEADERS: 'getAuthHeaders',
  SET_UCM_VOICE_MESSAGE_BASE_URI: 'setUcmVoiceMessageBaseURI',
};

/**
 * Fixed relative XSI voicemail-message path shape:
 * `/v2.0/user/{userId}/VoiceMessagingMessages/{messageId}`. The raw value is
 * matched exactly as received (no decoding/normalization); percent-encoding,
 * backslashes, whitespace, control characters, `?`/`#`, and any scheme or
 * authority prefix are excluded implicitly because none of those characters
 * are members of the allowed segment character classes below.
 */
export const XSI_VOICE_MESSAGE_PATH_REGEX =
  /^\/v2\.0\/user\/([A-Za-z0-9._@-]+)\/VoiceMessagingMessages\/([A-Za-z0-9._-]+)$/;
