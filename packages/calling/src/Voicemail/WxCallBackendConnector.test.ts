import {LOGGER} from '../Logger/types';
import {getTestUtilsWebex} from '../common/testUtil';
import {SORT} from '../common/types';
import {WebexSDK} from '../SDKConnector/types';
import {WxCallBackendConnector} from './WxCallBackendConnector';
import * as utils from '../common/Utils';

jest.spyOn(utils, 'uploadLogs').mockResolvedValue(undefined);

describe('Webex Calling voicemail CXAPI', () => {
  const webex = getTestUtilsWebex();
  const serviceGet = jest.fn().mockReturnValue('https://cxapi.example/api/v1/');
  let connector: WxCallBackendConnector;

  beforeAll(() => {
    Object.assign(webex.internal.services, {get: serviceGet});
    connector = new WxCallBackendConnector(webex as unknown as WebexSDK, {level: LOGGER.INFO});
  });

  beforeEach(async () => {
    webex.request.mockReset();
    sessionStorage.clear();
    await connector.init();
  });

  it('maps and sorts a CXAPI list and reads the cached page', async () => {
    webex.request.mockResolvedValueOnce({
      statusCode: 200,
      body: {
        items: [
          {
            id: 'a',
            created: '2026-12-01T00:00:00Z',
            duration: 4,
            read: true,
            callingParty: {name: 'A', number: '1'},
          },
          {
            id: 'b',
            created: '2026-12-02T00:00:00Z',
            duration: 2,
            read: false,
            callingParty: {name: 'private', privacyEnabled: true},
          },
        ],
      },
    });
    const first = await connector.getVoicemailList(0, 1, SORT.DESC, true);
    expect(first.statusCode).toBe(200);
    expect(first.data.voicemailList?.[0]).toMatchObject({
      messageId: {$: 'b'},
      duration: {$: '2000'},
      callingPartyInfo: {name: {$: ''}},
    });
    expect(first.data.voicemailList?.[0]).not.toHaveProperty('read');
    const last = await connector.getVoicemailList(1, 1, SORT.ASC);
    expect(last.statusCode).toBe(204);
    expect(last.data.voicemailList?.[0]).toMatchObject({messageId: {$: 'a'}, read: {}});
    expect(webex.request).toHaveBeenCalledTimes(1);
  });

  it('downloads without credentials and returns decrypted audio', async () => {
    webex.request
      .mockResolvedValueOnce({
        statusCode: 200,
        body: {contentURI: 'https://storage.example/object', kmsURI: 'kms://key', mediaType: 'WAV'},
      })
      .mockResolvedValueOnce({statusCode: 200, body: 'encrypted'});
    webex.internal.encryption.decryptBinaryData.mockResolvedValueOnce(Buffer.from('RIFF'));
    const result = await connector.getVoicemailContent('id');
    expect(result.data.voicemailContent).toEqual({
      type: 'audio/wav',
      content: Buffer.from('RIFF').toString('base64'),
    });
    expect(webex.request).toHaveBeenLastCalledWith(
      expect.objectContaining({addAuthHeader: false, withCredentials: false})
    );
  });

  it('rejects stale XSI paths without making a request', async () => {
    const result = await connector.deleteVoicemail('/v2.0/user/id/message');
    expect(result.statusCode).toBe(400);
    expect(webex.request).not.toHaveBeenCalled();
  });

  it('retrieves and maps the summary', async () => {
    webex.request.mockResolvedValueOnce({
      statusCode: 200,
      body: {newMessages: 2, oldMessages: 3, newUrgentMessages: 1, oldUrgentMessages: 0},
    });
    const result = await connector.getVoicemailSummary();
    expect(result.data.voicemailSummary).toEqual({
      newMessages: 2,
      oldMessages: 3,
      newUrgentMessages: 1,
      oldUrgentMessages: 0,
    });
    expect(webex.request).toHaveBeenCalledWith(
      expect.objectContaining({
        uri: 'https://cxapi.example/api/v1/telephony/voiceMessages/summary',
        method: 'GET',
      })
    );
  });

  it.each([
    ['read', 'markAsRead', 200],
    ['unread', 'markAsUnread', 204],
    ['delete', '', 204],
  ])(
    'sends the %s operation and preserves its success status',
    async (operation, action, statusCode) => {
      webex.request.mockResolvedValueOnce({statusCode});
      let result;
      if (operation === 'read') result = await connector.voicemailMarkAsRead('id');
      else if (operation === 'unread') result = await connector.voicemailMarkAsUnread('id');
      else result = await connector.deleteVoicemail('id');
      expect(result).toEqual({statusCode, data: {}, message: 'SUCCESS'});
      expect(webex.request).toHaveBeenCalledWith(
        expect.objectContaining({
          uri: `https://cxapi.example/api/v1/telephony/voiceMessages/${action || 'id'}`,
          method: action ? 'POST' : 'DELETE',
          ...(action ? {body: {messageId: 'id'}} : {}),
        })
      );
    }
  );

  it('decrypts a ready transcript', async () => {
    webex.request
      .mockResolvedValueOnce({
        statusCode: 200,
        body: {
          cloudTranscriptionContent: {
            status: 'READY',
            contentURI: 'https://storage.example/object',
            kmsURI: 'kms://key',
          },
        },
      })
      .mockResolvedValueOnce({statusCode: 200, body: 'encrypted'});
    webex.internal.encryption.decryptText.mockResolvedValueOnce('transcript');
    expect(await connector.getVMTranscript('id')).toEqual({
      statusCode: 200,
      data: {voicemailTranscript: 'transcript'},
      message: 'READY',
    });
  });

  it.each(['PENDING', 'FAILURE'])('returns %s when a transcript is unavailable', async (status) => {
    webex.request.mockResolvedValueOnce({
      statusCode: 200,
      body: {cloudTranscriptionContent: {status}},
    });
    expect(await connector.getVMTranscript('id')).toEqual({
      statusCode: 200,
      data: {},
      message: status,
    });
    expect(webex.request).toHaveBeenCalledTimes(1);
  });

  it.each([400, 401, 503])(
    'returns the existing error for a list failure with status %i',
    async (statusCode) => {
      webex.request.mockRejectedValueOnce({statusCode});
      const result = await connector.getVoicemailList(0, 10, SORT.ASC, true);
      expect(result.statusCode).toBe(statusCode);
      expect(result.message).toBe('FAILURE');
    }
  );

  it('preserves the last complete cache after a failed refresh', async () => {
    webex.request.mockResolvedValueOnce({statusCode: 200, body: {items: [{id: 'id'}]}});
    await connector.getVoicemailList(0, 10, SORT.ASC, true);
    webex.request.mockRejectedValueOnce({statusCode: 503});
    expect((await connector.getVoicemailList(0, 10, SORT.ASC, true)).statusCode).toBe(503);
    expect(
      (await connector.getVoicemailList(0, 10, SORT.ASC)).data.voicemailList?.[0].messageId.$
    ).toBe('id');
  });

  it('returns 422 for missing content metadata', async () => {
    webex.request.mockResolvedValueOnce({statusCode: 200, body: {}});
    expect((await connector.getVoicemailContent('id')).statusCode).toBe(422);
  });

  it('returns NA when ready transcript metadata is incomplete', async () => {
    webex.request.mockResolvedValueOnce({
      statusCode: 200,
      body: {cloudTranscriptionContent: {status: 'READY'}},
    });
    expect(await connector.getVMTranscript('id')).toEqual({
      statusCode: 200,
      data: {},
      message: 'NA',
    });
  });

  it('uses the FedRAMP token for metadata requests', async () => {
    webex.config.fedramp = true;
    webex.credentials.getUserToken.mockResolvedValueOnce('token');
    await connector.init();
    webex.request.mockResolvedValueOnce({statusCode: 200, body: {items: []}});
    await connector.getVoicemailList(0, 10, SORT.ASC, true);
    expect(webex.request).toHaveBeenCalledWith(
      expect.objectContaining({headers: {Authorization: 'token'}})
    );
    webex.config.fedramp = false;
  });

  it.each(['content', 'summary', 'read', 'unread', 'delete', 'transcript'])(
    'uses the FedRAMP token for %s metadata',
    async (operation) => {
      webex.config.fedramp = true;
      webex.credentials.getUserToken.mockResolvedValueOnce('token');
      await connector.init();
      webex.request.mockResolvedValueOnce({statusCode: 200, body: {}});
      const methods = {
        content: () => connector.getVoicemailContent('id'),
        summary: () => connector.getVoicemailSummary(),
        read: () => connector.voicemailMarkAsRead('id'),
        unread: () => connector.voicemailMarkAsUnread('id'),
        delete: () => connector.deleteVoicemail('id'),
        transcript: () => connector.getVMTranscript('id'),
      };
      await methods[operation as keyof typeof methods]();
      expect(webex.request).toHaveBeenCalledWith(
        expect.objectContaining({headers: {Authorization: 'token'}})
      );
      webex.config.fedramp = false;
    }
  );

  it('returns the existing error when the service is missing', async () => {
    serviceGet.mockReturnValueOnce(undefined);
    const result = await connector.init();
    expect(result.statusCode).toBe(422);
    expect(result.message).toBe('FAILURE');
  });

  it('returns an error if the content download fails', async () => {
    webex.request
      .mockResolvedValueOnce({
        statusCode: 200,
        body: {contentURI: 'https://storage.example/object', kmsURI: 'kms://key'},
      })
      .mockRejectedValueOnce({statusCode: 503});
    expect((await connector.getVoicemailContent('id')).statusCode).toBe(503);
  });

  it('returns an error if decryption fails', async () => {
    webex.request
      .mockResolvedValueOnce({
        statusCode: 200,
        body: {contentURI: 'https://storage.example/object', kmsURI: 'kms://key'},
      })
      .mockResolvedValueOnce({statusCode: 200, body: 'encrypted'});
    webex.internal.encryption.decryptBinaryData.mockRejectedValueOnce(new Error('failed'));
    expect((await connector.getVoicemailContent('id')).statusCode).toBe(422);
  });

  it.each(['content', 'read', 'unread', 'delete', 'transcript'])(
    'rejects an XSI path for %s',
    async (operation) => {
      const methods = {
        content: connector.getVoicemailContent.bind(connector),
        read: connector.voicemailMarkAsRead.bind(connector),
        unread: connector.voicemailMarkAsUnread.bind(connector),
        delete: connector.deleteVoicemail.bind(connector),
        transcript: connector.getVMTranscript.bind(connector),
      };
      const result = await methods[operation as keyof typeof methods]('/v2.0/user/id');
      expect(result.statusCode).toBe(400);
      expect(webex.request).not.toHaveBeenCalled();
    }
  );

  it('delegates contact resolution to the existing utility', async () => {
    const spy = jest.spyOn(utils, 'resolveContact').mockResolvedValueOnce(null);
    const caller = {name: {$: 'Name'}, address: {$: '123'}};
    expect(await connector.resolveContact(caller)).toBeNull();
    expect(spy).toHaveBeenCalledWith(caller);
    spy.mockRestore();
  });
});
