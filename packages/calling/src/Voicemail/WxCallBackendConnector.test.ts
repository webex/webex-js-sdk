/* eslint-disable dot-notation */
import {LOGGER} from '../Logger/types';
import {getSamplePeopleListResponse, getTestUtilsWebex} from '../common/testUtil';
import {HTTP_METHODS, SORT, WebexRequestPayload} from '../common/types';
import {CallingPartyInfo, IWxCallBackendConnector} from './types';
import {NO_VOICEMAIL_MSG, NO_VOICEMAIL_STATUS_CODE} from './constants';
import log from '../Logger';
import {
  CXAPI_VOICEMAIL_BASE,
  WXC_MESSAGE_ID,
  cxapiAscMessages,
  cxapiDescMessages,
  getCxapiVoicemailListWXC,
  responseDetails422,
} from './voicemailFixture';
import {WxCallBackendConnector} from './WxCallBackendConnector';
import * as utils from '../common/Utils';
import {METHOD_START_MESSAGE} from '../common/constants';

jest.spyOn(utils, 'uploadLogs').mockResolvedValue(undefined);

describe('Voicemail webex call Backend Connector Test case', () => {
  let wxCallBackendConnector: IWxCallBackendConnector;
  const webex = getTestUtilsWebex();
  const CONTEXT = 'context';
  let getSortedVoicemailListSpy: jest.SpyInstance;
  let storeVoicemailListSpy: jest.SpyInstance;
  let fetchVoicemailListSpy: jest.SpyInstance;
  let infoSpy: jest.SpyInstance;
  let errorSpy: jest.SpyInstance;
  let logSpy: jest.SpyInstance;
  const messageId = WXC_MESSAGE_ID;
  const voiceMessagesUri = `${CXAPI_VOICEMAIL_BASE}/telephony/voiceMessages`;

  beforeAll(async () => {
    webex.config.fedramp = false;
    webex.internal.services.get = jest.fn().mockReturnValue(CXAPI_VOICEMAIL_BASE);
    wxCallBackendConnector = new WxCallBackendConnector(webex, {level: LOGGER.INFO});
    await wxCallBackendConnector.init();
    wxCallBackendConnector['context'] = CONTEXT;
    wxCallBackendConnector.getSDKConnector();
  });

  beforeEach(() => {
    getSortedVoicemailListSpy = jest.spyOn(utils, 'getSortedVoicemailList');
    storeVoicemailListSpy = jest.spyOn(utils, 'storeVoicemailList');
    fetchVoicemailListSpy = jest.spyOn(utils, 'fetchVoicemailList');
    infoSpy = jest.spyOn(log, 'info');
    errorSpy = jest.spyOn(log, 'error');
    logSpy = jest.spyOn(log, 'log');
    webex.request.mockReset();
  });

  describe('Voicemail failure tests for webex call', () => {
    const FAILURE = 'FAILURE';
    let serviceErrorCodeHandlerSpy: jest.SpyInstance;

    beforeAll(async () => {
      await wxCallBackendConnector.init();
    });

    beforeEach(() => {
      serviceErrorCodeHandlerSpy = jest.spyOn(utils, 'serviceErrorCodeHandler');
    });

    afterEach(() => {
      expect(getSortedVoicemailListSpy).not.toBeCalled();
      expect(storeVoicemailListSpy).not.toBeCalled();
      expect(fetchVoicemailListSpy).not.toBeCalled();
    });

    it('verify failure voicemail listing when bad request occur', async () => {
      const failurePayload = {
        statusCode: 400,
      };

      webex.request.mockRejectedValueOnce(failurePayload);
      const response = await wxCallBackendConnector.getVoicemailList(0, 20, SORT.DESC, true);

      const responseDetails = {
        statusCode: 400,
        data: {error: '400 Bad request'},
        message: FAILURE,
      };
      expect(response).toStrictEqual(responseDetails);
      expect(response.message).toBe(FAILURE);
      expect(serviceErrorCodeHandlerSpy).toBeCalledOnceWith(
        {
          statusCode: 400,
        },
        {
          file: 'WxCallBackendConnector',
          method: 'getVoicemailList',
        }
      );
      expect(infoSpy).toHaveBeenCalledWith(
        'invoking with Offset: 0 Offset limit: 20 Sort type:DESC',
        expect.objectContaining({
          file: 'WxCallBackendConnector',
          method: 'getVoicemailList',
        })
      );
      expect(errorSpy).toHaveBeenCalledWith(
        `Failed to get voicemail list: ${JSON.stringify(failurePayload)}`,
        {
          file: 'WxCallBackendConnector',
          method: 'getVoicemailList',
        }
      );
    });

    it('verify failure voicemailMarkAsRead when bad request occur', async () => {
      const failurePayload = {
        statusCode: 400,
      };

      webex.request.mockRejectedValue(failurePayload);
      const responseDetails = {
        statusCode: 400,
        data: {error: '400 Bad request'},
        message: FAILURE,
      };

      const response = await wxCallBackendConnector.voicemailMarkAsRead(messageId);

      expect(response).toStrictEqual(responseDetails);
      expect(response.message).toBe(FAILURE);
      expect(serviceErrorCodeHandlerSpy).toBeCalledOnceWith(
        {
          statusCode: 400,
        },
        {
          file: 'WxCallBackendConnector',
          method: 'voicemailMarkAsRead',
        }
      );
      expect(infoSpy).toHaveBeenCalledWith(`${METHOD_START_MESSAGE} with messageId: ${messageId}`, {
        file: 'WxCallBackendConnector',
        method: 'voicemailMarkAsRead',
      });
      expect(errorSpy).toHaveBeenNthCalledWith(
        1,
        `Failed to mark voicemail as read: ${JSON.stringify(failurePayload)}`,
        {
          file: 'WxCallBackendConnector',
          method: 'voicemailMarkAsRead',
        }
      );
    });

    it('verify failure voicemailMarkAsUnread when bad request occur', async () => {
      const failurePayload = {
        statusCode: 400,
      };

      webex.request.mockRejectedValue(failurePayload);
      const responseDetails = {
        statusCode: 400,
        data: {error: '400 Bad request'},
        message: FAILURE,
      };

      const response = await wxCallBackendConnector.voicemailMarkAsUnread(messageId);

      expect(response).toStrictEqual(responseDetails);
      expect(response.message).toBe(FAILURE);
      expect(serviceErrorCodeHandlerSpy).toBeCalledOnceWith(
        {
          statusCode: 400,
        },
        {
          file: 'WxCallBackendConnector',
          method: 'voicemailMarkAsUnread',
        }
      );
      expect(infoSpy).toHaveBeenCalledWith(`${METHOD_START_MESSAGE} with messageId: ${messageId}`, {
        file: 'WxCallBackendConnector',
        method: 'voicemailMarkAsUnread',
      });
      expect(errorSpy).toHaveBeenNthCalledWith(
        1,
        `Failed to mark voicemail as unread: ${JSON.stringify(failurePayload)}`,
        {
          file: 'WxCallBackendConnector',
          method: 'voicemailMarkAsUnread',
        }
      );
    });

    it('verify failure delete Voicemail when bad request occur', async () => {
      const failurePayload = {
        statusCode: 400,
      };

      webex.request.mockRejectedValue(failurePayload);

      const responseDetails = {
        statusCode: 400,
        data: {error: '400 Bad request'},
        message: FAILURE,
      };

      const response = await wxCallBackendConnector.deleteVoicemail(messageId);

      expect(response).toStrictEqual(responseDetails);
      expect(response.message).toBe(FAILURE);
      expect(serviceErrorCodeHandlerSpy).toBeCalledOnceWith(
        {
          statusCode: 400,
        },
        {
          file: 'WxCallBackendConnector',
          method: 'deleteVoicemail',
        }
      );
      expect(infoSpy).toHaveBeenCalledWith(`${METHOD_START_MESSAGE} with messageId: ${messageId}`, {
        file: 'WxCallBackendConnector',
        method: 'deleteVoicemail',
      });
      expect(errorSpy).toHaveBeenCalledWith(
        `Failed to delete voicemail: ${JSON.stringify(failurePayload)}`,
        {
          file: 'WxCallBackendConnector',
          method: 'deleteVoicemail',
        }
      );
    });

    it('verify failure for get transcript when bad request occur', async () => {
      const failurePayload = {
        statusCode: 400,
      };

      webex.request.mockRejectedValue(failurePayload);

      const responseDetails = {
        statusCode: 400,
        data: {error: '400 Bad request'},
        message: FAILURE,
      };

      const response = await wxCallBackendConnector.getVMTranscript(messageId);

      expect(response).toStrictEqual(responseDetails);
      expect(response?.message).toBe(FAILURE);
      expect(serviceErrorCodeHandlerSpy).toBeCalledOnceWith(
        {
          statusCode: 400,
        },
        {
          file: 'WxCallBackendConnector',
          method: 'getVMTranscript',
        }
      );
    });

    it('verify failure voicemail listing when user is unauthorised, possible token expiry', async () => {
      const failurePayload = {
        statusCode: 401,
      };

      webex.request.mockRejectedValue(failurePayload);
      const response = await wxCallBackendConnector.getVoicemailList(0, 20, SORT.DESC, true);

      const responseDetails = {
        statusCode: 401,
        data: {error: 'User is unauthorised, possible token expiry'},
        message: FAILURE,
      };

      expect(response).toStrictEqual(responseDetails);
      expect(response.message).toBe(FAILURE);
      expect(serviceErrorCodeHandlerSpy).toBeCalledOnceWith(
        {
          statusCode: 401,
        },
        {
          file: 'WxCallBackendConnector',
          method: 'getVoicemailList',
        }
      );
    });

    it('verify failure voicemailMarkAsRead when user is unauthorised, possible token expiry', async () => {
      const failurePayload = {
        statusCode: 401,
      };

      webex.request.mockRejectedValue(failurePayload);
      const responseDetails = {
        statusCode: 401,
        data: {error: 'User is unauthorised, possible token expiry'},
        message: FAILURE,
      };

      const response = await wxCallBackendConnector.voicemailMarkAsRead(messageId);

      expect(response).toStrictEqual(responseDetails);
      expect(response.message).toBe(FAILURE);
      expect(serviceErrorCodeHandlerSpy).toBeCalledOnceWith(
        {
          statusCode: 401,
        },
        {
          file: 'WxCallBackendConnector',
          method: 'voicemailMarkAsRead',
        }
      );
    });

    it('verify failure voicemailMarkAsUnread when user is unauthorised, possible token expiry', async () => {
      const failurePayload = {
        statusCode: 401,
      };

      webex.request.mockRejectedValue(failurePayload);
      const responseDetails = {
        statusCode: 401,
        data: {error: 'User is unauthorised, possible token expiry'},
        message: FAILURE,
      };

      const response = await wxCallBackendConnector.voicemailMarkAsUnread(messageId);

      expect(response).toStrictEqual(responseDetails);
      expect(response.message).toBe(FAILURE);
      expect(serviceErrorCodeHandlerSpy).toBeCalledOnceWith(
        {
          statusCode: 401,
        },
        {
          file: 'WxCallBackendConnector',
          method: 'voicemailMarkAsUnread',
        }
      );
    });

    it('verify failure delete Voicemail when user is unauthorised, possible token expiry', async () => {
      const failurePayload = {
        statusCode: 401,
      };

      webex.request.mockRejectedValue(failurePayload);

      const responseDetails = {
        statusCode: 401,
        data: {error: 'User is unauthorised, possible token expiry'},
        message: FAILURE,
      };

      const response = await wxCallBackendConnector.deleteVoicemail(messageId);

      expect(response).toStrictEqual(responseDetails);
      expect(response.message).toBe(FAILURE);
      expect(serviceErrorCodeHandlerSpy).toBeCalledOnceWith(
        {
          statusCode: 401,
        },
        {
          file: 'WxCallBackendConnector',
          method: 'deleteVoicemail',
        }
      );
    });

    it('verify failure for get transcript when user is unauthorised, possible token expiry', async () => {
      const failurePayload = {
        statusCode: 401,
      };

      webex.request.mockRejectedValue(failurePayload);

      const responseDetails = {
        statusCode: 401,
        data: {error: 'User is unauthorised, possible token expiry'},
        message: FAILURE,
      };

      const response = await wxCallBackendConnector.getVMTranscript(messageId);

      expect(response).toStrictEqual(responseDetails);
      expect(response?.message).toBe(FAILURE);
      expect(serviceErrorCodeHandlerSpy).toBeCalledOnceWith(
        {
          statusCode: 401,
        },
        {
          file: 'WxCallBackendConnector',
          method: 'getVMTranscript',
        }
      );
    });

    it('verify failure voicemail summary when bad request occur', async () => {
      const failurePayload = {
        statusCode: 400,
      };

      webex.request.mockRejectedValueOnce(failurePayload);
      const response = await wxCallBackendConnector.getVoicemailSummary();

      const responseDetails = {
        statusCode: 400,
        data: {error: '400 Bad request'},
        message: FAILURE,
      };

      expect(webex.request).toBeCalledOnceWith({
        method: HTTP_METHODS.GET,
        uri: `${voiceMessagesUri}/summary`,
        headers: {},
      });

      expect(response).toStrictEqual(responseDetails);
      expect(serviceErrorCodeHandlerSpy).toBeCalledOnceWith(
        {
          statusCode: 400,
        },
        {
          file: 'WxCallBackendConnector',
          method: 'getVoicemailSummary',
        }
      );
      expect(infoSpy).toHaveBeenCalledWith(METHOD_START_MESSAGE, {
        file: 'WxCallBackendConnector',
        method: 'getVoicemailSummary',
      });

      expect(errorSpy).toHaveBeenCalledWith(
        `Failed to get voicemail summary: ${JSON.stringify(failurePayload)}`,
        {
          file: 'WxCallBackendConnector',
          method: 'getVoicemailSummary',
        }
      );
    });

    it('verify failure case for the voicemail content when api response is invalid', async () => {
      webex.request.mockResolvedValueOnce({statusCode: 200, body: {}});
      const response = await wxCallBackendConnector.getVoicemailContent(messageId);

      expect(response).toStrictEqual(responseDetails422);
      expect(webex.request).toBeCalledOnceWith({
        method: HTTP_METHODS.GET,
        uri: `${voiceMessagesUri}/${messageId}`,
        headers: {},
      });
      expect(serviceErrorCodeHandlerSpy).toBeCalledOnceWith(expect.anything(), {
        file: 'WxCallBackendConnector',
        method: 'getVoicemailContent',
      });
    });
  });

  describe('Voicemail success tests for webex call', () => {
    const SUCCESS = 'SUCCESS';
    const EMPTY_SUCCESS_RESPONSE = {
      data: {},
      message: SUCCESS,
      statusCode: 200,
    };

    afterEach(() => {
      jest.clearAllMocks();
    });

    it('verify successfully fetching voicemail summary with newMessages and newUrgentMessage', async () => {
      const voicemailSummary = <WebexRequestPayload>(<unknown>{
        statusCode: 200,
        body: {newMessages: 2, newUrgentMessages: 1},
      });

      webex.request.mockResolvedValueOnce(voicemailSummary);

      const response = await wxCallBackendConnector.getVoicemailSummary();

      const voicemailSummaryResponseInfo = {
        voicemailSummary: {
          newMessages: 2,
          newUrgentMessages: 1,
          oldMessages: 0,
          oldUrgentMessages: 0,
        },
      };

      const responseDetails = {
        data: voicemailSummaryResponseInfo,
        message: SUCCESS,
        statusCode: 200,
      };

      expect(webex.request).toBeCalledOnceWith({
        method: HTTP_METHODS.GET,
        uri: `${voiceMessagesUri}/summary`,
        headers: {},
      });
      expect(response).toStrictEqual(responseDetails);
      expect(infoSpy).toHaveBeenCalledWith(METHOD_START_MESSAGE, {
        file: 'WxCallBackendConnector',
        method: 'getVoicemailSummary',
      });
      expect(logSpy).toHaveBeenCalledWith('Successfully fetched voicemail summary', {
        file: 'WxCallBackendConnector',
        method: 'getVoicemailSummary',
      });
    });

    it('verify successfully fetching voicemail summary with oldMessages and oldUrgentMessage', async () => {
      const voicemailSummary = <WebexRequestPayload>(<unknown>{
        statusCode: 200,
        body: {oldMessages: 2, oldUrgentMessages: 1},
      });

      webex.request.mockResolvedValueOnce(voicemailSummary);

      const response = await wxCallBackendConnector.getVoicemailSummary();

      const voicemailSummaryResponseInfo = {
        voicemailSummary: {
          newMessages: 0,
          newUrgentMessages: 0,
          oldMessages: 2,
          oldUrgentMessages: 1,
        },
      };

      const responseDetails = {
        data: voicemailSummaryResponseInfo,
        message: SUCCESS,
        statusCode: 200,
      };

      expect(webex.request).toBeCalledOnceWith({
        method: HTTP_METHODS.GET,
        uri: `${voiceMessagesUri}/summary`,
        headers: {},
      });
      expect(response).toStrictEqual(responseDetails);
      expect(infoSpy).toHaveBeenCalledWith(METHOD_START_MESSAGE, {
        file: 'WxCallBackendConnector',
        method: 'getVoicemailSummary',
      });
      expect(logSpy).toHaveBeenCalledWith('Successfully fetched voicemail summary', {
        file: 'WxCallBackendConnector',
        method: 'getVoicemailSummary',
      });
    });

    it('verify that PENDING transcription status is passed while transcribing is in progress in the backend', async () => {
      const pending = 'PENDING';

      webex.request.mockResolvedValueOnce({
        statusCode: 200,
        body: {cloudTranscriptionContent: {status: pending}},
      });
      const response = await wxCallBackendConnector.getVMTranscript(messageId);

      const responseDetails = {
        data: {},
        message: pending,
        statusCode: 200,
      };

      expect(response?.message).toBe(pending);
      expect(response).toStrictEqual(responseDetails);
    });

    it('verify successfully fetching voicemail transcript', async () => {
      const ready = 'READY';
      const transcript =
        'Hi, uh, testing, voice mail script, so dropping this message to be able to fetch it later.';
      const signedUrl = 'https://storage.example/vm?X-Amz-Signature=secret';

      webex.internal.encryption.decryptText.mockResolvedValueOnce(transcript);
      webex.request
        .mockResolvedValueOnce({
          statusCode: 200,
          body: {
            cloudTranscriptionContent: {
              status: ready,
              contentURI: signedUrl,
              kmsURI: 'kms://voicemail',
            },
          },
        })
        .mockResolvedValueOnce({statusCode: 200, body: 'encrypted-transcript'});
      const response = await wxCallBackendConnector.getVMTranscript(messageId);

      const voicemailResponseInfo = {
        voicemailTranscript:
          'Hi, uh, testing, voice mail script, so dropping this message to be able to fetch it later.',
      };

      const responseDetails = {
        data: voicemailResponseInfo,
        message: ready,
        statusCode: 200,
      };

      expect(response?.message).toBe(ready);
      expect(response).toStrictEqual(responseDetails);
    });

    it('verify successful voicemail listing in descending order with offset 0 and limit 20', async () => {
      const voiceMailPayload = <WebexRequestPayload>getCxapiVoicemailListWXC;

      webex.request.mockResolvedValueOnce(voiceMailPayload);
      const response = await wxCallBackendConnector.getVoicemailList(0, 20, SORT.DESC, true);

      const voicemailResponseInfo = {
        voicemailList: cxapiDescMessages,
      };

      const responseDetails = {
        data: voicemailResponseInfo,
        message: NO_VOICEMAIL_MSG,
        statusCode: NO_VOICEMAIL_STATUS_CODE,
      };

      expect(response.message).toBe(NO_VOICEMAIL_MSG);
      expect(response).toStrictEqual(responseDetails);
      expect(webex.request).toBeCalledOnceWith({
        method: HTTP_METHODS.GET,
        uri: voiceMessagesUri,
        headers: {},
      });
      expect(getSortedVoicemailListSpy).toBeCalledOnceWith(
        voicemailResponseInfo.voicemailList,
        'DESC'
      );
      expect(storeVoicemailListSpy).toBeCalledOnceWith(
        CONTEXT,
        voicemailResponseInfo.voicemailList
      );
      expect(fetchVoicemailListSpy).toBeCalledOnceWith(CONTEXT, 0, 20, {
        file: 'WxCallBackendConnector',
        method: 'getVoicemailList',
      });
    });

    it('verify successful voicemail listing in ascending order with offset 0 and limit 20', async () => {
      const voiceMailPayload = <WebexRequestPayload>getCxapiVoicemailListWXC;

      webex.request.mockResolvedValueOnce(voiceMailPayload);
      const response = await wxCallBackendConnector.getVoicemailList(0, 20, SORT.ASC, true);

      const voicemailResponseInfo = {
        voicemailList: cxapiAscMessages,
      };

      const responseDetails = {
        data: voicemailResponseInfo,
        message: NO_VOICEMAIL_MSG,
        statusCode: NO_VOICEMAIL_STATUS_CODE,
      };

      expect(response.message).toBe(NO_VOICEMAIL_MSG);
      expect(response).toStrictEqual(responseDetails);
      expect(getSortedVoicemailListSpy).toBeCalledOnceWith(
        voicemailResponseInfo.voicemailList,
        'ASC'
      );
      expect(storeVoicemailListSpy).toBeCalledOnceWith(
        CONTEXT,
        voicemailResponseInfo.voicemailList
      );
      expect(fetchVoicemailListSpy).toBeCalledOnceWith(CONTEXT, 0, 20, {
        file: 'WxCallBackendConnector',
        method: 'getVoicemailList',
      });
    });

    it('verify successful voicemail listing in descending order with offset 0 and limit 2 with incorrect SORT param', async () => {
      const voiceMailPayload = <WebexRequestPayload>getCxapiVoicemailListWXC;

      webex.request.mockResolvedValueOnce(voiceMailPayload);
      const response = await wxCallBackendConnector.getVoicemailList(
        0,
        2,
        'abcd' as unknown as SORT,
        true
      );

      const voicemailResponseInfo = {
        voicemailList: cxapiDescMessages.slice(0, 2),
      };

      const responseDetails = {
        data: voicemailResponseInfo,
        message: SUCCESS,
        statusCode: 200,
      };

      expect(response.message).toBe(SUCCESS);
      expect(response).toStrictEqual(responseDetails);
      expect(getSortedVoicemailListSpy).toBeCalledOnceWith(cxapiDescMessages, 'DESC');
      expect(storeVoicemailListSpy).toBeCalledOnceWith(CONTEXT, cxapiDescMessages);
      expect(fetchVoicemailListSpy).toBeCalledOnceWith(CONTEXT, 0, 2, {
        file: 'WxCallBackendConnector',
        method: 'getVoicemailList',
      });
    });

    it('verify successful voicemail listing in ascending order with offset 0 and limit 4', async () => {
      const voiceMailPayload = <WebexRequestPayload>getCxapiVoicemailListWXC;

      webex.request.mockResolvedValueOnce(voiceMailPayload);
      const response = await wxCallBackendConnector.getVoicemailList(0, 4, SORT.ASC, true);

      const voicemailResponseInfo = {
        voicemailList: cxapiAscMessages.slice(0, 4),
      };

      const responseDetails = {
        data: voicemailResponseInfo,
        message: SUCCESS,
        statusCode: 200,
      };

      expect(response.message).toBe(SUCCESS);
      expect(response).toStrictEqual(responseDetails);
      expect(getSortedVoicemailListSpy).toBeCalledOnceWith(cxapiAscMessages, 'ASC');
      expect(storeVoicemailListSpy).toBeCalledOnceWith(CONTEXT, cxapiAscMessages);
      expect(fetchVoicemailListSpy).toBeCalledOnceWith(CONTEXT, 0, 4, {
        file: 'WxCallBackendConnector',
        method: 'getVoicemailList',
      });
    });

    it('verify empty voicemail list data', async () => {
      webex.request.mockResolvedValueOnce({statusCode: 200, body: {items: []}});

      const response = await wxCallBackendConnector.getVoicemailList(0, 20, SORT.DESC, true);

      const voicemailResponseInfo = {
        voicemailList: [],
      };

      const responseDetails = {
        data: voicemailResponseInfo,
        message: NO_VOICEMAIL_MSG,
        statusCode: NO_VOICEMAIL_STATUS_CODE,
      };

      expect(response).toStrictEqual(responseDetails);
      expect(response.message).toBe(NO_VOICEMAIL_MSG);
      expect(storeVoicemailListSpy).toBeCalledOnceWith(
        CONTEXT,
        voicemailResponseInfo.voicemailList
      );
      expect(fetchVoicemailListSpy).toBeCalledOnceWith(CONTEXT, 0, 20, {
        file: 'WxCallBackendConnector',
        method: 'getVoicemailList',
      });
    });

    it('verify empty voicemail list data when response data is in invalid format', async () => {
      webex.request.mockResolvedValueOnce({statusCode: 200, body: {}});

      const response = await wxCallBackendConnector.getVoicemailList(0, 20, SORT.DESC, true);

      const voicemailResponseInfo = {
        voicemailList: [],
      };

      const responseDetails = {
        data: voicemailResponseInfo,
        message: NO_VOICEMAIL_MSG,
        statusCode: NO_VOICEMAIL_STATUS_CODE,
      };

      expect(response).toStrictEqual(responseDetails);
      expect(response.message).toBe(NO_VOICEMAIL_MSG);
      expect(storeVoicemailListSpy).toBeCalledOnceWith(
        CONTEXT,
        voicemailResponseInfo.voicemailList
      );
      expect(fetchVoicemailListSpy).toBeCalledOnceWith(CONTEXT, 0, 20, {
        file: 'WxCallBackendConnector',
        method: 'getVoicemailList',
      });
    });

    it('verify successful fetching of voicemail list without refresh', async () => {
      const vmEncodedList = Buffer.from(JSON.stringify(cxapiAscMessages), 'utf8').toString(
        'base64'
      );

      sessionStorage.setItem(CONTEXT, vmEncodedList.toString());
      const response = await wxCallBackendConnector.getVoicemailList(0, 4, SORT.ASC, false);

      const voicemailResponseInfo = {
        voicemailList: cxapiAscMessages.slice(0, 4),
      };

      const responseDetails = {
        data: voicemailResponseInfo,
        message: SUCCESS,
        statusCode: 200,
      };

      expect(response.message).toBe(SUCCESS);
      expect(response).toStrictEqual(responseDetails);
      expect(getSortedVoicemailListSpy).not.toBeCalled();
      expect(storeVoicemailListSpy).not.toBeCalled();
      expect(fetchVoicemailListSpy).toBeCalledOnceWith(CONTEXT, 0, 4, {
        file: 'WxCallBackendConnector',
        method: 'getVoicemailList',
      });
      expect(webex.request).not.toHaveBeenCalled();
      sessionStorage.removeItem(CONTEXT);
    });

    it('verify successful voicemailMarkAsRead', async () => {
      webex.request.mockResolvedValueOnce({statusCode: 200});

      const response = await wxCallBackendConnector.voicemailMarkAsRead(messageId);

      expect(response).toStrictEqual(EMPTY_SUCCESS_RESPONSE);
      expect(webex.request).toBeCalledOnceWith({
        method: HTTP_METHODS.POST,
        uri: `${voiceMessagesUri}/markAsRead`,
        headers: {},
        body: {messageId},
      });
      expect(infoSpy).toHaveBeenCalledWith(`${METHOD_START_MESSAGE} with messageId: ${messageId}`, {
        file: 'WxCallBackendConnector',
        method: 'voicemailMarkAsRead',
      });
      expect(logSpy).toHaveBeenCalledWith('Successfully marked voicemail as read', {
        file: 'WxCallBackendConnector',
        method: 'voicemailMarkAsRead',
      });
    });

    it('verify successful voicemailMarkAsUnread', async () => {
      webex.request.mockResolvedValueOnce({statusCode: 204});

      const response = await wxCallBackendConnector.voicemailMarkAsUnread(messageId);

      expect(response).toStrictEqual({data: {}, message: SUCCESS, statusCode: 204});
      expect(webex.request).toBeCalledOnceWith({
        method: HTTP_METHODS.POST,
        uri: `${voiceMessagesUri}/markAsUnread`,
        headers: {},
        body: {messageId},
      });
      expect(infoSpy).toHaveBeenCalledWith(`${METHOD_START_MESSAGE} with messageId: ${messageId}`, {
        file: 'WxCallBackendConnector',
        method: 'voicemailMarkAsUnread',
      });
      expect(logSpy).toHaveBeenCalledWith('Successfully marked voicemail as unread', {
        file: 'WxCallBackendConnector',
        method: 'voicemailMarkAsUnread',
      });
    });

    it('verify successful deleteVoicemail', async () => {
      webex.request.mockResolvedValueOnce({statusCode: 204});
      const response = await wxCallBackendConnector.deleteVoicemail(messageId);

      expect(response).toStrictEqual({data: {}, message: SUCCESS, statusCode: 204});
      expect(webex.request).toBeCalledOnceWith({
        method: HTTP_METHODS.DELETE,
        uri: `${voiceMessagesUri}/${messageId}`,
        headers: {},
      });
      expect(infoSpy).toHaveBeenCalledWith(`${METHOD_START_MESSAGE} with messageId: ${messageId}`, {
        file: 'WxCallBackendConnector',
        method: 'deleteVoicemail',
      });
      expect(logSpy).toHaveBeenCalledWith('Successfully deleted voicemail', {
        file: 'WxCallBackendConnector',
        method: 'deleteVoicemail',
      });
    });

    it('keeps the previous cache when refresh fails', async () => {
      const encoded = Buffer.from(JSON.stringify(cxapiAscMessages), 'utf8').toString('base64');

      sessionStorage.setItem(CONTEXT, encoded);
      webex.request.mockRejectedValueOnce({statusCode: 500});
      const failed = await wxCallBackendConnector.getVoicemailList(0, 1, SORT.ASC, true);

      expect(failed.statusCode).toBe(500);
      expect(storeVoicemailListSpy).not.toBeCalled();

      const cached = await wxCallBackendConnector.getVoicemailList(0, 1, SORT.ASC, false);

      expect(cached.data.voicemailList).toEqual(cxapiAscMessages.slice(0, 1));
      expect(webex.request).toHaveBeenCalledTimes(1);
      sessionStorage.removeItem(CONTEXT);
    });

    it('clears caller fields when privacyEnabled is true', async () => {
      webex.request.mockResolvedValueOnce({
        statusCode: 200,
        body: {
          items: [
            {
              id: 'private-1',
              created: 'not-a-date',
              callingParty: {
                name: 'Hidden',
                number: '100',
                personId: 'person-1',
                privacyEnabled: true,
              },
            },
          ],
        },
      });
      const response = await wxCallBackendConnector.getVoicemailList(0, 20, SORT.DESC, true);
      const message = response.data.voicemailList?.[0];

      expect(message?.callingPartyInfo).toEqual({name: {$: ''}, address: {$: ''}});
      expect(message?.callingPartyInfo.userId).toBeUndefined();
      expect(message?.read).toBeUndefined();
      expect(message?.duration).toEqual({$: ''});
      expect(message?.time).toEqual({$: 0});
    });

    it('downloads audio without credentials and returns base64', async () => {
      const signedUrl = 'https://storage.example/audio?X-Amz-Signature=secret';

      webex.internal.encryption.decryptBinaryData.mockResolvedValueOnce(
        Uint8Array.from([82, 73, 70, 70])
      );
      webex.request
        .mockResolvedValueOnce({
          statusCode: 200,
          body: {mediaType: 'WAV', contentURI: signedUrl, kmsURI: 'kms://audio'},
        })
        .mockResolvedValueOnce({statusCode: 200, body: 'ciphertext'});

      const response = await wxCallBackendConnector.getVoicemailContent(messageId);

      expect(response.data.voicemailContent).toEqual({
        type: 'audio/wav',
        content: btoa(String.fromCharCode(82, 73, 70, 70)),
      });
      expect(webex.request).toHaveBeenNthCalledWith(2, {
        uri: signedUrl,
        method: HTTP_METHODS.GET,
        addAuthHeader: false,
        withCredentials: false,
        headers: {},
      });
    });

    it('returns NA when transcript metadata is missing', async () => {
      webex.request.mockResolvedValueOnce({statusCode: 200, body: {}});
      const response = await wxCallBackendConnector.getVMTranscript(messageId);

      expect(response).toEqual({statusCode: 200, data: {}, message: 'NA'});
      expect(webex.internal.encryption.decryptText).not.toHaveBeenCalled();
    });

    it('rejects an XSI id locally and does not call CXAPI', async () => {
      const response = await wxCallBackendConnector.deleteVoicemail(
        '/v2.0/user/a/VoiceMessagingMessages/b'
      );

      expect(response).toEqual({
        statusCode: 400,
        data: {error: '400 Bad request'},
        message: 'FAILURE',
      });
      expect(webex.request).not.toHaveBeenCalled();
    });

    it('returns 422 when the cxapi catalog entry is missing', async () => {
      webex.internal.services.get.mockImplementationOnce(() => {
        throw new Error('CXAPI service unavailable');
      });
      const connector = new WxCallBackendConnector(webex, {level: LOGGER.INFO});
      const response = await connector.init();

      expect(response).toEqual(responseDetails422);
    });

    it('returns 422 when a later call runs without a cxapi uri', async () => {
      webex.internal.services.get.mockReturnValueOnce(undefined);
      const connector = new WxCallBackendConnector(webex, {level: LOGGER.INFO});

      await connector.init();
      webex.request.mockClear();
      const response = await connector.getVoicemailSummary();

      expect(response).toEqual(responseDetails422);
      expect(webex.request).not.toHaveBeenCalled();
    });

    it('redacts secret text from a local failure log', async () => {
      webex.request.mockRejectedValueOnce(
        Object.assign(new Error('decrypt failed kmsURI=kms://voicemail-key'), {
          statusCode: 422,
          name: 'Error',
        })
      );

      await wxCallBackendConnector.getVoicemailSummary();
      const logged = JSON.stringify(errorSpy.mock.calls);

      expect(logged).not.toContain('kms://voicemail-key');
      expect(logged).toContain('[REDACTED]');
      expect(logged).toContain('Error');
    });

    it('redacts a KMS timeout key address from a failure log', async () => {
      const keyUri = 'https://encryption.example/keys/voicemail-key';

      webex.request.mockRejectedValueOnce(
        Object.assign(
          new Error(
            `The KMS did not respond within 6000 milliseconds\nKMS_REQUEST: retrieve ${keyUri}\nKMS_REQUEST_ID: kms-request-id`
          ),
          {statusCode: 500, name: 'KmsTimeoutError'}
        )
      );

      await wxCallBackendConnector.getVoicemailSummary();
      const logged = JSON.stringify(errorSpy.mock.calls);

      expect(logged).not.toContain(keyUri);
      expect(logged).not.toContain('kms-request-id');
      expect(logged).toContain('[REDACTED]');
      expect(logged).toContain('KmsTimeoutError');
    });

    it('verify resolveContact', async () => {
      const voiceMailPayload = <WebexRequestPayload>getCxapiVoicemailListWXC;

      webex.request.mockResolvedValueOnce(voiceMailPayload);
      const samplePeopleListResponse = getSamplePeopleListResponse();

      webex.people.list.mockResolvedValue(samplePeopleListResponse);
      const displayInfo = await wxCallBackendConnector.resolveContact({
        name: {$: 'Name'},
      } as CallingPartyInfo);

      expect(displayInfo?.id).toStrictEqual(
        Buffer.from(samplePeopleListResponse.items[0].id, 'base64')
          .toString('binary')
          .split('/')
          .pop()
      );
      expect(displayInfo?.name).toStrictEqual(samplePeopleListResponse.items[0].displayName);
      expect(displayInfo?.num).toStrictEqual(
        samplePeopleListResponse.items[0].phoneNumbers[0].value
      );
      expect(displayInfo?.avatarSrc).toStrictEqual(samplePeopleListResponse.items[0].avatar);
    });
  });

  describe('Voicemail Fedramp webex call Backend Connector Test case', () => {
    beforeAll(async () => {
      webex.config.fedramp = true;
      wxCallBackendConnector = new WxCallBackendConnector(webex, {level: LOGGER.INFO});
      await wxCallBackendConnector.init();
      wxCallBackendConnector['context'] = CONTEXT;
      wxCallBackendConnector.getSDKConnector();
    });

    afterAll(() => {
      webex.config.fedramp = false;
    });

    beforeEach(() => {
      getSortedVoicemailListSpy = jest.spyOn(utils, 'getSortedVoicemailList');
      storeVoicemailListSpy = jest.spyOn(utils, 'storeVoicemailList');
      fetchVoicemailListSpy = jest.spyOn(utils, 'fetchVoicemailList');
    });

    it('getVoicemailList: leaves the token to the SDK auth interceptor in fedramp', async () => {
      const voiceMailPayload = <WebexRequestPayload>getCxapiVoicemailListWXC;
      webex.request.mockResolvedValueOnce(voiceMailPayload);

      await wxCallBackendConnector.getVoicemailList(0, 4, SORT.ASC, true);

      expect(webex.request).toBeCalledOnceWith({
        method: HTTP_METHODS.GET,
        uri: voiceMessagesUri,
        headers: {},
      });
    });

    it('getVoicemailContent: leaves the token to the SDK auth interceptor in fedramp', async () => {
      webex.request.mockResolvedValueOnce({statusCode: 200, body: {}});
      await wxCallBackendConnector.getVoicemailContent(messageId);

      expect(webex.request).toBeCalledOnceWith({
        method: HTTP_METHODS.GET,
        uri: `${voiceMessagesUri}/${messageId}`,
        headers: {},
      });
    });

    it('getVoicemailSummary: leaves the token to the SDK auth interceptor in fedramp', async () => {
      webex.request.mockResolvedValueOnce({statusCode: 200, body: {}});
      await wxCallBackendConnector.getVoicemailSummary();

      expect(webex.request).toBeCalledOnceWith({
        method: HTTP_METHODS.GET,
        uri: `${voiceMessagesUri}/summary`,
        headers: {},
      });
    });

    it('voicemailMarkAsRead: leaves the token to the SDK auth interceptor in fedramp', async () => {
      webex.request.mockResolvedValueOnce({statusCode: 200});
      await wxCallBackendConnector.voicemailMarkAsRead(messageId);

      expect(webex.request).toBeCalledOnceWith({
        method: HTTP_METHODS.POST,
        uri: `${voiceMessagesUri}/markAsRead`,
        headers: {},
        body: {messageId},
      });
    });

    it('voicemailMarkAsUnread: leaves the token to the SDK auth interceptor in fedramp', async () => {
      webex.request.mockResolvedValueOnce({statusCode: 204});
      await wxCallBackendConnector.voicemailMarkAsUnread(messageId);

      expect(webex.request).toBeCalledOnceWith({
        method: HTTP_METHODS.POST,
        uri: `${voiceMessagesUri}/markAsUnread`,
        headers: {},
        body: {messageId},
      });
    });

    it('deleteVoicemail: leaves the token to the SDK auth interceptor in fedramp', async () => {
      webex.request.mockResolvedValueOnce({statusCode: 204});
      await wxCallBackendConnector.deleteVoicemail(messageId);

      expect(webex.request).toBeCalledOnceWith({
        method: HTTP_METHODS.DELETE,
        uri: `${voiceMessagesUri}/${messageId}`,
        headers: {},
      });
    });

    it('getVMTranscript: leaves the token to the SDK auth interceptor in fedramp', async () => {
      webex.request.mockResolvedValueOnce({
        statusCode: 200,
        body: {cloudTranscriptionContent: {status: 'PENDING'}},
      });
      await wxCallBackendConnector.getVMTranscript(messageId);

      expect(webex.request).toBeCalledOnceWith({
        method: HTTP_METHODS.GET,
        uri: `${voiceMessagesUri}/${messageId}`,
        headers: {},
      });
    });
  });
});
