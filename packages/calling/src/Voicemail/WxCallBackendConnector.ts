import SDKConnector from '../SDKConnector';
import {
  METHOD_START_MESSAGE,
  SUCCESS_MESSAGE,
  WEBEX_CALLING_CONNECTOR_FILE,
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
  IVoicemail,
  MessageInfo,
  VoicemailResponseEvent,
  CallingPartyInfo,
} from './types';
import {DisplayInformation, HTTP_METHODS, SORT, WebexRequestPayload} from '../common/types';
import log from '../Logger';
import {NO_VOICEMAIL_MSG, NO_VOICEMAIL_STATUS_CODE, RADIX_RAND, PREFIX, METHODS} from './constants';

type VoiceMessage = {
  id: string;
  created?: string;
  duration?: number;
  read?: boolean;
  callingParty?: {name?: string; number?: string; personId?: string; privacyEnabled?: boolean};
};
type VoiceContent = {
  mediaType?: string;
  contentURI?: string;
  kmsURI?: string;
  cloudTranscriptionContent?: {status?: string; contentURI?: string; kmsURI?: string};
};
type Response<T> = {statusCode: number; body: T};

/** Webex Calling voicemail connector. */
export class WxCallBackendConnector implements IVoicemail {
  private context: string;

  private sdkConnector: ISDKConnector;

  private webex: WebexSDK;

  private voicemailUri = '';

  private authHeaders: Record<string, string> = {};

  /** @param webex - Webex SDK instance. @param logger - Logger configuration. */
  constructor(webex: WebexSDK, logger: LoggerInterface) {
    this.sdkConnector = SDKConnector;
    if (!this.sdkConnector.getWebex()) SDKConnector.setWebex(webex);
    this.webex = this.sdkConnector.getWebex();
    this.context = Math.random().toString(RADIX_RAND).substring(PREFIX);
    log.setLogger(logger.level, WEBEX_CALLING_CONNECTOR_FILE);
  }

  /** Initialize the CXAPI endpoint and authentication. */
  public async init(): Promise<VoicemailResponseEvent> {
    const context = {file: WEBEX_CALLING_CONNECTOR_FILE, method: METHODS.INIT};
    try {
      const base = this.webex.internal.services.get('cxapi');
      if (!base) throw new Error('CXAPI service unavailable');
      this.voicemailUri = `${base.replace(/\/$/, '')}/telephony/voiceMessages`;
      this.authHeaders = this.webex.config.fedramp
        ? {Authorization: await this.webex.credentials.getUserToken()}
        : {};

      return {statusCode: 200, data: {}, message: SUCCESS_MESSAGE};
    } catch (error: unknown) {
      return this.failure(error, context);
    }
  }

  /** Returns the SDK connector. */
  public getSDKConnector(): ISDKConnector {
    return this.sdkConnector;
  }

  /** Fetch and page voicemail messages. */
  public async getVoicemailList(
    offset: number,
    offsetLimit: number,
    sort: SORT,
    refresh?: boolean
  ): Promise<VoicemailResponseEvent> {
    const context = {file: WEBEX_CALLING_CONNECTOR_FILE, method: METHODS.GET_VOICEMAIL_LIST};
    try {
      if (refresh) {
        const response = await this.webex.request<Response<{items: VoiceMessage[]}>>({
          uri: this.voicemailUri,
          method: HTTP_METHODS.GET,
          headers: this.authHeaders,
        });
        const messages = response.body.items.map((item): MessageInfo => {
          const caller = item.callingParty;
          const privateCaller = caller?.privacyEnabled === true;
          const date = Date.parse(item.created || '');

          return {
            messageId: {$: item.id},
            time: {$: Number.isNaN(date) ? 0 : date},
            duration: {$: typeof item.duration === 'number' ? String(item.duration * 1000) : ''},
            callingPartyInfo: {
              name: {$: privateCaller ? '' : caller?.name || ''},
              address: {$: privateCaller ? '' : caller?.number || ''},
              ...(!privateCaller && caller?.personId ? {userId: {$: caller.personId}} : {}),
            },
            ...(item.read ? {read: {}} : {}),
          };
        });
        getSortedVoicemailList(messages, Object.values(SORT).includes(sort) ? sort : SORT.DEFAULT);
        storeVoicemailList(this.context, messages);
      }
      const {messages, moreVMAvailable} = fetchVoicemailList(
        this.context,
        offset,
        offsetLimit,
        context
      );

      return {
        statusCode: moreVMAvailable ? 200 : NO_VOICEMAIL_STATUS_CODE,
        data: {voicemailList: messages},
        message: moreVMAvailable ? SUCCESS_MESSAGE : NO_VOICEMAIL_MSG,
      };
    } catch (error: unknown) {
      return this.failure(error, context);
    }
  }

  /** Get decrypted voicemail audio. */
  public async getVoicemailContent(messageId: string): Promise<VoicemailResponseEvent> {
    const context = {file: WEBEX_CALLING_CONNECTOR_FILE, method: METHODS.GET_VOICEMAIL_CONTENT};
    try {
      const response = await this.getContent(messageId);
      const {contentURI, kmsURI, mediaType} = response.body;
      if (!contentURI || !kmsURI) throw new Error('Missing content metadata');
      const encrypted = await this.download(contentURI);
      const audio = await this.webex.internal.encryption.decryptBinaryData(kmsURI, encrypted);

      return {
        statusCode: response.statusCode,
        data: {
          voicemailContent: {
            type: !mediaType || mediaType === 'WAV' ? 'audio/wav' : mediaType,
            content: Buffer.from(audio).toString('base64'),
          },
        },
        message: SUCCESS_MESSAGE,
      };
    } catch (error: unknown) {
      return this.failure(error, context);
    }
  }

  /** Get mailbox counts. */
  public async getVoicemailSummary(): Promise<VoicemailResponseEvent> {
    const context = {file: WEBEX_CALLING_CONNECTOR_FILE, method: METHODS.GET_VOICEMAIL_SUMMARY};
    try {
      const response = await this.webex.request<Response<Record<string, number>>>({
        uri: `${this.voicemailUri}/summary`,
        method: HTTP_METHODS.GET,
        headers: this.authHeaders,
      });
      const body = response.body;

      return {
        statusCode: response.statusCode,
        data: {
          voicemailSummary: {
            newMessages: Number(body.newMessages) || 0,
            oldMessages: Number(body.oldMessages) || 0,
            newUrgentMessages: Number(body.newUrgentMessages) || 0,
            oldUrgentMessages: Number(body.oldUrgentMessages) || 0,
          },
        },
        message: SUCCESS_MESSAGE,
      };
    } catch (error: unknown) {
      return this.failure(error, context);
    }
  }

  /** Mark a voicemail read. */
  public async voicemailMarkAsRead(messageId: string): Promise<VoicemailResponseEvent> {
    return this.updateMessage(messageId, 'markAsRead', METHODS.VOICEMAIL_MARK_AS_READ);
  }

  /** Mark a voicemail unread. */
  public async voicemailMarkAsUnread(messageId: string): Promise<VoicemailResponseEvent> {
    return this.updateMessage(messageId, 'markAsUnread', METHODS.VOICEMAIL_MARK_AS_UNREAD);
  }

  /** Delete a voicemail. */
  public async deleteVoicemail(messageId: string): Promise<VoicemailResponseEvent> {
    return this.updateMessage(messageId, '', METHODS.DELETE_VOICEMAIL);
  }

  /** Get a decrypted transcript, if available. */
  public async getVMTranscript(messageId: string): Promise<VoicemailResponseEvent> {
    const context = {file: WEBEX_CALLING_CONNECTOR_FILE, method: METHODS.GET_VM_TRANSCRIPT};
    try {
      const response = await this.getContent(messageId);
      const transcript = response.body.cloudTranscriptionContent;
      if (transcript?.status !== 'READY') {
        return {statusCode: 200, data: {}, message: transcript?.status || 'NA'};
      }
      if (!transcript.contentURI || !transcript.kmsURI)
        return {statusCode: 200, data: {}, message: 'NA'};
      const encrypted = await this.download(transcript.contentURI);
      const text = await this.webex.internal.encryption.decryptText(transcript.kmsURI, encrypted);

      return {statusCode: 200, data: {voicemailTranscript: text}, message: 'READY'};
    } catch (error: unknown) {
      return this.failure(error, context);
    }
  }

  /** Resolve caller information. */
  public resolveContact(callingPartyInfo: CallingPartyInfo): Promise<DisplayInformation | null> {
    return resolveContact(callingPartyInfo);
  }

  private async getContent(messageId: string): Promise<Response<VoiceContent>> {
    if (messageId.includes('/'))
      throw Object.assign(new Error('Invalid message ID'), {statusCode: 400});

    return this.webex.request<Response<VoiceContent>>({
      uri: `${this.voicemailUri}/${encodeURIComponent(messageId)}`,
      method: HTTP_METHODS.GET,
      headers: this.authHeaders,
    });
  }

  private async download(uri: string): Promise<string> {
    const response = await this.webex.request<Response<string>>({
      uri,
      method: HTTP_METHODS.GET,
      addAuthHeader: false,
      withCredentials: false,
      headers: {},
    });

    return response.body;
  }

  private async updateMessage(
    messageId: string,
    action: string,
    method: string
  ): Promise<VoicemailResponseEvent> {
    const context = {file: WEBEX_CALLING_CONNECTOR_FILE, method};
    try {
      if (messageId.includes('/'))
        throw Object.assign(new Error('Invalid message ID'), {statusCode: 400});
      const response = await this.webex.request<Response<unknown>>(
        action
          ? {
              uri: `${this.voicemailUri}/${action}`,
              method: HTTP_METHODS.POST,
              headers: this.authHeaders,
              body: {messageId},
            }
          : {
              uri: `${this.voicemailUri}/${encodeURIComponent(messageId)}`,
              method: HTTP_METHODS.DELETE,
              headers: this.authHeaders,
            }
      );

      return {statusCode: response.statusCode, data: {}, message: SUCCESS_MESSAGE};
    } catch (error: unknown) {
      return this.failure(error, context);
    }
  }

  private async failure(
    error: unknown,
    context: {file: string; method: string}
  ): Promise<VoicemailResponseEvent> {
    const statusCode = (error as WebexRequestPayload)?.statusCode;
    log.error(`${METHOD_START_MESSAGE}: request failed`, context);
    await uploadLogs();

    return serviceErrorCodeHandler({statusCode}, context);
  }
}
