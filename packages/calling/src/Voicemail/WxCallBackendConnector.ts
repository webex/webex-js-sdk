/* eslint-disable dot-notation */
/* eslint-disable no-underscore-dangle */
import SDKConnector from '../SDKConnector';
import {
  SUCCESS_MESSAGE,
  SUCCESS_STATUS_CODE,
  WEBEX_CALLING_CONNECTOR_FILE,
  METHOD_START_MESSAGE,
} from '../common/constants';
import {
  serviceErrorCodeHandler,
  getSortedVoicemailList,
  resolveContact,
  storeVoicemailList,
  fetchVoicemailList,
  uploadLogs,
} from '../common/Utils';
import {ISDKConnector, WebexSDK} from '../SDKConnector/types';
import {
  LoggerInterface,
  IWxCallBackendConnector,
  MessageInfo,
  VoicemailResponseEvent,
  CallingPartyInfo,
} from './types';
import {DisplayInformation, HTTP_METHODS, SORT, WebexRequestPayload} from '../common/types';
import log from '../Logger';

import {
  AUDIO_WAV,
  CXAPI_MARK_AS_READ,
  CXAPI_MARK_AS_UNREAD,
  CXAPI_SERVICE,
  NO_VOICEMAIL_MSG,
  NO_VOICEMAIL_STATUS_CODE,
  RADIX_RAND,
  PREFIX,
  TELEPHONY_VOICE_MESSAGES,
  TRANSCRIPT_NA,
  TRANSCRIPT_READY,
  VOICE_MESSAGE_SUMMARY_PATH,
  WAV_MEDIA_TYPE,
  METHODS,
} from './constants';

type CxapiCallingParty = {
  name?: string;
  number?: string;
  personId?: string;
  privacyEnabled?: boolean;
};

type CxapiTranscript = {
  status?: string;
  contentURI?: string;
  kmsURI?: string;
};

type CxapiVoiceMessage = {
  id: string;
  created?: string;
  duration?: number;
  read?: boolean;
  callingParty?: CxapiCallingParty;
  mediaType?: string;
  contentURI?: string;
  kmsURI?: string;
  cloudTranscriptionContent?: CxapiTranscript;
};

const VOICEMAIL_FAILURE_SECRET = /contentURI|kmsURI|X-Amz-|kms:\/\/|KMS_REQUEST:\s+\S+\s+\S+/i;

function readErrorString(value: unknown): string | undefined {
  return typeof value === 'string' ? value : undefined;
}

/**
 * Webex Calling voicemail transport.
 */
export class WxCallBackendConnector implements IWxCallBackendConnector {
  public xsiEndpoint!: WebexRequestPayload;

  public userId!: string;

  private context: string;

  private sdkConnector: ISDKConnector;

  private voicemailUri!: string;

  private webex: WebexSDK;

  /**
   * @param webex - An object of the webex-js-sdk type.
   * @param logger - Logger interface.
   */
  constructor(webex: WebexSDK, logger: LoggerInterface) {
    this.sdkConnector = SDKConnector;
    if (!this.sdkConnector.getWebex()) {
      SDKConnector.setWebex(webex);
    }
    this.context = Math.random().toString(RADIX_RAND).substring(PREFIX);
    this.webex = this.sdkConnector.getWebex();
    this.userId = this.webex.internal.device.userId;
    log.setLogger(logger.level, WEBEX_CALLING_CONNECTOR_FILE);
  }

  /**
   * Initializing Webex calling voicemail connector.
   *
   * @returns Response.
   */
  public async init() {
    const loggerContext = {
      file: WEBEX_CALLING_CONNECTOR_FILE,
      method: METHODS.INIT,
    };

    log.info(METHOD_START_MESSAGE, loggerContext);

    try {
      const base = this.webex.internal.services.get(CXAPI_SERVICE);

      if (!base) {
        throw new Error('CXAPI service unavailable');
      }
      this.voicemailUri = `${base.replace(/\/$/, '')}${TELEPHONY_VOICE_MESSAGES}`;

      return {
        statusCode: SUCCESS_STATUS_CODE,
        data: {},
        message: SUCCESS_MESSAGE,
      };
    } catch (err: unknown) {
      return this.fail(err, loggerContext, 'Failed to initialize voicemail');
    }
  }

  /**
   * @ignore
   * SDK connector function.
   * @returns SdkConnector.
   */
  public getSDKConnector(): ISDKConnector {
    return this.sdkConnector;
  }

  /**
   * Fetch voicemail list for Webex users.
   *
   * @param sort - Sort voicemail list (ASC | DESC).
   * @param offset - Number of records to skip.
   * @param offsetLimit - Number of voicemail list to fetch from the offset.
   * @param refresh - Refresh the list of voicemails from backend.
   * @returns Promise.
   */
  public async getVoicemailList(
    offset: number,
    offsetLimit: number,
    sort: SORT,
    refresh?: boolean
  ) {
    const loggerContext = {
      file: WEBEX_CALLING_CONNECTOR_FILE,
      method: METHODS.GET_VOICEMAIL_LIST,
    };

    log.info(
      `${METHOD_START_MESSAGE} with Offset: ${offset} Offset limit: ${offsetLimit} Sort type:${sort}`,
      loggerContext
    );

    if (refresh) {
      const unavailable = await this.rejectIfUnavailable(
        loggerContext,
        'Failed to get voicemail list'
      );

      if (unavailable) {
        return unavailable;
      }

      const sortParam = Object.values(SORT).includes(sort) ? sort : SORT.DEFAULT;

      try {
        const response = <WebexRequestPayload>await this.webex.request({
          uri: this.voicemailUri,
          method: HTTP_METHODS.GET,
          headers: {},
        });

        log.log(`Response code: ${response.statusCode}`, loggerContext);
        log.log(`Response trackingId: ${response?.headers?.trackingid}`, loggerContext);

        const items = (response.body as {items?: CxapiVoiceMessage[]})?.items;
        const messages = Array.isArray(items) ? items.map((item) => this.toMessage(item)) : [];

        storeVoicemailList(this.context, getSortedVoicemailList(messages, sortParam));
      } catch (err: unknown) {
        return this.fail(err, loggerContext, 'Failed to get voicemail list');
      }
    }

    const {messages, moreVMAvailable} = fetchVoicemailList(
      this.context,
      offset,
      offsetLimit,
      loggerContext
    );

    const responseDetails: VoicemailResponseEvent = {
      statusCode: moreVMAvailable ? SUCCESS_STATUS_CODE : NO_VOICEMAIL_STATUS_CODE,
      data: {
        voicemailList: messages,
      },
      message: moreVMAvailable ? SUCCESS_MESSAGE : NO_VOICEMAIL_MSG,
    };

    log.log('Successfully fetched voicemail list', loggerContext);

    return responseDetails;
  }

  /**
   * Fetch the voicemail contents for the messageId.
   *
   * @param messageId -string result from the voicemail list.
   * @returns Promise.
   */
  public async getVoicemailContent(messageId: string): Promise<VoicemailResponseEvent> {
    const loggerContext = {
      file: WEBEX_CALLING_CONNECTOR_FILE,
      method: METHODS.GET_VOICEMAIL_CONTENT,
    };

    log.info(`${METHOD_START_MESSAGE} with messageId: ${messageId}`, loggerContext);

    const unavailable = await this.rejectIfUnavailable(
      loggerContext,
      'Failed to get voicemail content'
    );

    if (unavailable) {
      return unavailable;
    }

    try {
      const message = await this.getMessage(messageId);

      if (!message.contentURI || !message.kmsURI) {
        throw Object.assign(new Error('Missing content metadata'), {statusCode: 422});
      }

      const encrypted = await this.download(message.contentURI);
      const bytes = await this.webex.internal.encryption.decryptBinaryData(
        message.kmsURI,
        encrypted
      );
      const mediaType = message.mediaType;

      log.log('Successfully fetched voicemail content', loggerContext);

      return {
        statusCode: SUCCESS_STATUS_CODE,
        data: {
          voicemailContent: {
            type: !mediaType || mediaType === WAV_MEDIA_TYPE ? AUDIO_WAV : mediaType,
            content: this.toBase64(bytes),
          },
        },
        message: SUCCESS_MESSAGE,
      };
    } catch (err: unknown) {
      return this.fail(err, loggerContext, 'Failed to get voicemail content');
    }
  }

  /**
   * Fetches a quantitative summary of voicemails for a user.
   *
   * @returns - A Promise that resolves with the data containing counters for newMessages, oldMessage, newUrgentMessages, oldUrgentMessages.
   */
  public async getVoicemailSummary(): Promise<VoicemailResponseEvent> {
    const loggerContext = {
      file: WEBEX_CALLING_CONNECTOR_FILE,
      method: METHODS.GET_VOICEMAIL_SUMMARY,
    };

    log.info(METHOD_START_MESSAGE, loggerContext);

    const unavailable = await this.rejectIfUnavailable(
      loggerContext,
      'Failed to get voicemail summary'
    );

    if (unavailable) {
      return unavailable;
    }

    try {
      const response = <WebexRequestPayload>await this.webex.request({
        uri: `${this.voicemailUri}${VOICE_MESSAGE_SUMMARY_PATH}`,
        method: HTTP_METHODS.GET,
        headers: {},
      });
      const summary = (response.body || {}) as Record<string, unknown>;

      log.log(`Response trackingId: ${response?.headers?.trackingid}`, loggerContext);
      log.log('Successfully fetched voicemail summary', loggerContext);

      return {
        statusCode: Number(response.statusCode),
        data: {
          voicemailSummary: {
            newMessages: Number(summary.newMessages) || 0,
            newUrgentMessages: Number(summary.newUrgentMessages) || 0,
            oldMessages: Number(summary.oldMessages) || 0,
            oldUrgentMessages: Number(summary.oldUrgentMessages) || 0,
          },
        },
        message: SUCCESS_MESSAGE,
      };
    } catch (err: unknown) {
      return this.fail(err, loggerContext, 'Failed to get voicemail summary');
    }
  }

  /**
   * Fetch voicemail read message status for the messageId.
   *
   * @param messageId -string result from the voicemail list.
   * @returns Promise.
   */
  public async voicemailMarkAsRead(messageId: string): Promise<VoicemailResponseEvent> {
    return this.updateMessage(messageId, CXAPI_MARK_AS_READ, METHODS.VOICEMAIL_MARK_AS_READ);
  }

  /**
   * Fetch voicemail unread message status for the messageId.
   *
   * @param messageId -string result from the voicemail list.
   * @returns Promise.
   */
  public async voicemailMarkAsUnread(messageId: string): Promise<VoicemailResponseEvent> {
    return this.updateMessage(messageId, CXAPI_MARK_AS_UNREAD, METHODS.VOICEMAIL_MARK_AS_UNREAD);
  }

  /**
   * Fetch voicemail delete status for the messageId.
   *
   * @param messageId -string result from the voicemail list.
   * @returns Promise.
   */
  public async deleteVoicemail(messageId: string): Promise<VoicemailResponseEvent> {
    const loggerContext = {
      file: WEBEX_CALLING_CONNECTOR_FILE,
      method: METHODS.DELETE_VOICEMAIL,
    };

    log.info(`${METHOD_START_MESSAGE} with messageId: ${messageId}`, loggerContext);

    const unavailable = await this.rejectIfUnavailable(loggerContext, 'Failed to delete voicemail');

    if (unavailable) {
      return unavailable;
    }

    try {
      this.rejectStaleId(messageId);
      const response = <WebexRequestPayload>await this.webex.request({
        uri: `${this.voicemailUri}/${encodeURIComponent(messageId)}`,
        method: HTTP_METHODS.DELETE,
        headers: {},
      });

      log.log(`Response trackingId: ${response?.headers?.trackingid}`, loggerContext);
      log.log('Successfully deleted voicemail', loggerContext);

      return {
        statusCode: Number(response.statusCode),
        data: {},
        message: SUCCESS_MESSAGE,
      };
    } catch (err: unknown) {
      return this.fail(err, loggerContext, 'Failed to delete voicemail');
    }
  }

  /**
   * Fetch voicemail transcript for the messageId.
   *
   * @param messageId - MessageId to fetch voicemail transcript.
   * @returns Promise.
   */
  public async getVMTranscript(messageId: string): Promise<VoicemailResponseEvent> {
    const loggerContext = {
      file: WEBEX_CALLING_CONNECTOR_FILE,
      method: METHODS.GET_VM_TRANSCRIPT,
    };

    log.info(`${METHOD_START_MESSAGE} with messageId: ${messageId}`, loggerContext);

    const unavailable = await this.rejectIfUnavailable(
      loggerContext,
      'Failed to get voicemail transcript'
    );

    if (unavailable) {
      return unavailable;
    }

    try {
      const transcript = (await this.getMessage(messageId)).cloudTranscriptionContent;
      const status = transcript?.status;

      if (!transcript || status !== TRANSCRIPT_READY) {
        return {
          statusCode: SUCCESS_STATUS_CODE,
          data: {},
          message: status || TRANSCRIPT_NA,
        };
      }
      if (!transcript.contentURI || !transcript.kmsURI) {
        return {statusCode: SUCCESS_STATUS_CODE, data: {}, message: TRANSCRIPT_NA};
      }

      const encrypted = await this.download(transcript.contentURI);
      const text = await this.webex.internal.encryption.decryptText(transcript.kmsURI, encrypted);

      log.log('Successfully fetched voicemail transcript', loggerContext);

      return {
        statusCode: SUCCESS_STATUS_CODE,
        data: {voicemailTranscript: text},
        message: TRANSCRIPT_READY,
      };
    } catch (err: unknown) {
      return this.fail(err, loggerContext, 'Failed to get voicemail transcript');
    }
  }

  /**
   * Resolve the Contact from userId or display name.
   *
   * @param callingPartyInfo - Calling Party Info.
   */
  public resolveContact(callingPartyInfo: CallingPartyInfo): Promise<DisplayInformation | null> {
    return resolveContact(callingPartyInfo);
  }

  private toMessage(item: CxapiVoiceMessage): MessageInfo {
    const created = Date.parse(item.created || '');
    const caller = item.callingParty;
    const hidden = caller?.privacyEnabled === true;
    const message: MessageInfo = {
      messageId: {$: item.id},
      time: {$: Number.isNaN(created) ? 0 : created},
      duration: {$: typeof item.duration === 'number' ? String(item.duration * 1000) : ''},
      callingPartyInfo: {
        name: {$: hidden ? '' : caller?.name || ''},
        address: {$: hidden ? '' : caller?.number || ''},
      },
    };

    if (!hidden && caller?.personId) {
      message.callingPartyInfo.userId = {$: caller.personId};
    }
    if (item.read === true) {
      message.read = {};
    }

    return message;
  }

  private rejectStaleId(messageId: string): void {
    if (messageId.includes('/')) {
      throw Object.assign(new Error('Invalid message ID'), {statusCode: 400});
    }
  }

  private async getMessage(messageId: string): Promise<CxapiVoiceMessage> {
    this.rejectStaleId(messageId);
    const response = <WebexRequestPayload>await this.webex.request({
      uri: `${this.voicemailUri}/${encodeURIComponent(messageId)}`,
      method: HTTP_METHODS.GET,
      headers: {},
    });

    return (response.body || {}) as CxapiVoiceMessage;
  }

  private async download(uri: string): Promise<string> {
    const response = <WebexRequestPayload>await this.webex.request({
      uri,
      method: HTTP_METHODS.GET,
      addAuthHeader: false,
      withCredentials: false,
      headers: {},
    });

    return response.body as unknown as string;
  }

  private toBase64(bytes: Uint8Array): string {
    const chunkSize = 0x8000;
    let binary = '';

    for (let index = 0; index < bytes.length; index += chunkSize) {
      binary += String.fromCharCode(...bytes.subarray(index, index + chunkSize));
    }

    return btoa(binary);
  }

  private async updateMessage(
    messageId: string,
    action: string,
    method: string
  ): Promise<VoicemailResponseEvent> {
    const loggerContext = {
      file: WEBEX_CALLING_CONNECTOR_FILE,
      method,
    };

    log.info(`${METHOD_START_MESSAGE} with messageId: ${messageId}`, loggerContext);

    const unavailable = await this.rejectIfUnavailable(
      loggerContext,
      method === METHODS.VOICEMAIL_MARK_AS_READ
        ? 'Failed to mark voicemail as read'
        : 'Failed to mark voicemail as unread'
    );

    if (unavailable) {
      return unavailable;
    }

    try {
      this.rejectStaleId(messageId);
      const response = <WebexRequestPayload>await this.webex.request({
        uri: `${this.voicemailUri}/${action}`,
        method: HTTP_METHODS.POST,
        headers: {},
        body: {messageId},
      });
      const result =
        method === METHODS.VOICEMAIL_MARK_AS_READ
          ? 'Successfully marked voicemail as read'
          : 'Successfully marked voicemail as unread';

      log.log(`Response trackingId: ${response?.headers?.trackingid}`, loggerContext);
      log.log(result, loggerContext);

      return {
        statusCode: Number(response.statusCode),
        data: {},
        message: SUCCESS_MESSAGE,
      };
    } catch (err: unknown) {
      return this.fail(
        err,
        loggerContext,
        method === METHODS.VOICEMAIL_MARK_AS_READ
          ? 'Failed to mark voicemail as read'
          : 'Failed to mark voicemail as unread'
      );
    }
  }

  private async rejectIfUnavailable(
    loggerContext: {file: string; method: string},
    message: string
  ): Promise<VoicemailResponseEvent | undefined> {
    if (this.voicemailUri) {
      return undefined;
    }

    return this.fail(
      Object.assign(new Error('CXAPI service unavailable'), {statusCode: 422}),
      loggerContext,
      message
    );
  }

  private async fail(
    error: unknown,
    loggerContext: {file: string; method: string},
    message: string
  ): Promise<VoicemailResponseEvent> {
    const details = error as {statusCode?: number; name?: string; message?: string};
    const statusCode = details?.statusCode;
    const name = readErrorString(details?.name);
    let errorMessage = readErrorString(details?.message);

    if (errorMessage && VOICEMAIL_FAILURE_SECRET.test(errorMessage)) {
      errorMessage = '[REDACTED]';
    }

    log.error(
      `${message}: ${JSON.stringify({statusCode, name, message: errorMessage})}`,
      loggerContext
    );
    await uploadLogs();

    return serviceErrorCodeHandler({statusCode}, loggerContext);
  }
}
