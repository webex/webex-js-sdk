/* eslint-disable @typescript-eslint/no-unused-vars */
/* eslint-disable dot-notation */
/* eslint-disable @typescript-eslint/no-shadow */
import {LOGGER} from '../Logger/types';
import {getTestUtilsWebex} from '../common/testUtil';
import {CALLING_BACKEND, HTTP_METHODS, SORT, SORT_BY, WebexRequestPayload} from '../common/types';
import {CallHistory, createCallHistoryClient} from './CallHistory';
import {ICallHistory} from './types';
import {
  sortedCallHistory,
  mockCallHistoryBody,
  MOCK_SESSION_EVENT,
  MOCK_SESSION_EVENT_LEGACY,
  MOCK_SESSION_EVENT_VIEWED,
  MOCK_UPDATE_MISSED_CALL_RESPONSE,
  janusSetReadStateUrl,
  ERROR_DETAILS_401,
  ERROR_DETAILS_400,
  MOCK_LINES_API_CALL_RESPONSE,
  MOCK_LINES_API_CALL_RESPONSE_WITH_NO_LINEDATA,
  MOCK_CALL_HISTORY_WITH_UCM_LINE_NUMBER,
  MOCK_CALL_HISTORY_WITHOUT_UCM_LINE_NUMBER,
  MOCK_SESSION_EVENT_DELETED,
  MOCK_DELETE_CALL_HISTORY_RECORDS_RESPONSE,
  janusMarkAsDeletedUrl,
  MOCK_DELETE_CALL_HISTORY_INVALID_DATE_RESPONSE,
} from './callHistoryFixtures';
import {
  COMMON_EVENT_KEYS,
  CallSessionDeletedEvent,
  CallSessionEvent,
  CallSessionViewedEvent,
  MOBIUS_EVENT_KEYS,
} from '../Events/types';
import {APPLICATION_JSON, CALL_HISTORY_FILE, CONTENT_TYPE, METHODS} from './constants';
import * as utils from '../common/Utils';
import log from '../Logger';
import {METHOD_START_MESSAGE} from '../common/constants';

const webex = getTestUtilsWebex();
let serviceErrorCodeHandlerSpy: jest.SpyInstance;
let uploadLogsSpy: jest.SpyInstance;

describe('Call history tests', () => {
  let callHistory: ICallHistory;
  const infoSpy = jest.spyOn(log, 'info').mockImplementation();
  const logSpy = jest.spyOn(log, 'log').mockImplementation();
  const errorSpy = jest.spyOn(log, 'error').mockImplementation();

  beforeAll(() => {
    callHistory = new CallHistory(webex, {level: LOGGER.INFO});
    uploadLogsSpy = jest.spyOn(utils, 'uploadLogs').mockResolvedValue();
  });

  it('verify successful call history case', async () => {
    const callHistoryPayload = <WebexRequestPayload>(<unknown>mockCallHistoryBody);

    webex.request.mockResolvedValue(callHistoryPayload);
    const response = await callHistory.getCallHistoryData(7, 10, SORT.DEFAULT, SORT_BY.DEFAULT);

    expect(response.statusCode).toBe(200);
    expect(response.message).toBe('SUCCESS');

    // Verify logging behavior
    expect(infoSpy).toHaveBeenCalled();
    expect(logSpy).toHaveBeenCalled();
    expect(errorSpy).not.toHaveBeenCalled();

    // Verify logs were called with correct information
    expect(infoSpy).toHaveBeenCalledWith(
      'invoking with days=7, limit=10, sort=DESC, sortBy=endTime',
      {file: CALL_HISTORY_FILE, method: METHODS.GET_CALL_HISTORY_DATA}
    );
    expect(logSpy).toHaveBeenCalledWith(
      expect.stringContaining('Successfully retrieved call history data'),
      {file: CALL_HISTORY_FILE, method: METHODS.GET_CALL_HISTORY_DATA}
    );
    expect(errorSpy).not.toHaveBeenCalled();
    expect(uploadLogsSpy).not.toHaveBeenCalled();
  });

  it('verify bad request failed call history case', async () => {
    const failurePayload = {
      statusCode: 400,
    };
    const callHistoryPayload = <WebexRequestPayload>(<unknown>failurePayload);

    webex.request.mockRejectedValue(callHistoryPayload);
    const response = await callHistory.getCallHistoryData(7, 2000, SORT.ASC, SORT_BY.START_TIME);

    expect(response.statusCode).toBe(400);
    expect(response.message).toBe('FAILURE');

    // Verify logs were called with correct information
    expect(infoSpy).toHaveBeenCalledWith(
      'invoking with days=7, limit=500, sort=ASC, sortBy=startTime',
      {file: CALL_HISTORY_FILE, method: METHODS.GET_CALL_HISTORY_DATA}
    );
    expect(errorSpy).toHaveBeenCalledWith(
      `Failed to get call history: ${JSON.stringify(failurePayload)}`,
      {
        file: CALL_HISTORY_FILE,
        method: METHODS.GET_CALL_HISTORY_DATA,
      }
    );
    expect(uploadLogsSpy).toHaveBeenCalledTimes(1);
  });

  it('verify device not found call history case', async () => {
    const failurePayload = {
      statusCode: 404,
    };
    const callHistoryPayload = <WebexRequestPayload>(<unknown>failurePayload);

    webex.request.mockRejectedValue(callHistoryPayload);
    const response = await callHistory.getCallHistoryData(0, 0, SORT.ASC, SORT_BY.START_TIME);

    expect(response.statusCode).toBe(404);
    expect(response.message).toBe('FAILURE');

    // Verify logs were called with correct information
    expect(infoSpy).toHaveBeenCalledWith(
      'invoking with days=0, limit=1, sort=ASC, sortBy=startTime',
      {file: CALL_HISTORY_FILE, method: METHODS.GET_CALL_HISTORY_DATA}
    );
    expect(errorSpy).toHaveBeenCalledWith(
      `Failed to get call history: ${JSON.stringify(failurePayload)}`,
      {
        file: CALL_HISTORY_FILE,
        method: METHODS.GET_CALL_HISTORY_DATA,
      }
    );
    expect(uploadLogsSpy).toHaveBeenCalledTimes(1);
  });

  describe('sorting  user session response data by sortby', () => {
    it('Array should be sort.ASC by START TIME ', async () => {
      const callHistoryPayload = <WebexRequestPayload>(<unknown>mockCallHistoryBody);

      webex.request.mockResolvedValue(callHistoryPayload);
      const response = await callHistory.getCallHistoryData(10, 20, SORT.ASC, SORT_BY.START_TIME);

      const responseDetails = {
        statusCode: sortedCallHistory.body.statusCode,
        data: {
          userSessions: sortedCallHistory.body.userSessions,
        },
        message: 'SUCCESS',
      };

      expect(response).toEqual(responseDetails);

      // Verify logs were called with correct information
      expect(infoSpy).toHaveBeenCalledWith(
        'invoking with days=10, limit=20, sort=ASC, sortBy=startTime',
        {file: CALL_HISTORY_FILE, method: METHODS.GET_CALL_HISTORY_DATA}
      );
    });
  });

  describe('Call History Session Event test', () => {
    const mockOn = webex.internal.mercury.on;
    let callHistory: ICallHistory;

    beforeEach(() => {
      callHistory = createCallHistoryClient(webex, {level: LOGGER.INFO});
    });

    it('verify the recent user session event ', (done) => {
      callHistory.on(
        COMMON_EVENT_KEYS.CALL_HISTORY_USER_SESSION_INFO,
        (event: CallSessionEvent) => {
          expect(event.data).toEqual(MOCK_SESSION_EVENT.data);
          done();
        }
      );

      expect(mockOn.mock.calls[0][0]).toEqual(MOBIUS_EVENT_KEYS.CALL_SESSION_EVENT_INCLUSIVE);
      const callSessionCallback = mockOn.mock.calls[0][1];

      callSessionCallback(MOCK_SESSION_EVENT);
    });

    it('verify the user session event received for locus calls', (done) => {
      callHistory.on(
        COMMON_EVENT_KEYS.CALL_HISTORY_USER_SESSION_INFO,
        (event: CallSessionEvent) => {
          expect(event.data).toEqual(MOCK_SESSION_EVENT_LEGACY.data);
          done();
        }
      );

      expect(mockOn.mock.calls[1][0]).toEqual(MOBIUS_EVENT_KEYS.CALL_SESSION_EVENT_LEGACY);
      const callSessionCallback = mockOn.mock.calls[1][1];

      callSessionCallback(MOCK_SESSION_EVENT_LEGACY);
    });

    it('verify the user viewed session event for missed calls update', async () => {
      await new Promise<void>((resolve) => {
        callHistory.on(
          COMMON_EVENT_KEYS.CALL_HISTORY_USER_VIEWED_SESSIONS,
          (event: CallSessionViewedEvent) => {
            expect(event.data).toEqual(MOCK_SESSION_EVENT_VIEWED.data);
            resolve();
          }
        );

        expect(mockOn.mock.calls[2][0]).toEqual(MOBIUS_EVENT_KEYS.CALL_SESSION_EVENT_VIEWED);
        const callSessionCallback = mockOn.mock.calls[2][1];

        callSessionCallback(MOCK_SESSION_EVENT_VIEWED);
      });
    });

    it('verify the user sessions deleted event for deleting the call history records', async () => {
      await new Promise<void>((resolve) => {
        callHistory.on(
          COMMON_EVENT_KEYS.CALL_HISTORY_USER_SESSIONS_DELETED,
          (event: CallSessionDeletedEvent) => {
            expect(event.data).toEqual(MOCK_SESSION_EVENT_DELETED.data);
            resolve();
          }
        );

        expect(mockOn.mock.calls[3][0]).toEqual(MOBIUS_EVENT_KEYS.CALL_SESSION_EVENT_DELETED);
        const callSessionCallback = mockOn.mock.calls[3][1];

        callSessionCallback(MOCK_SESSION_EVENT_DELETED);
      });
    });
  });

  describe('Call History Session Event guards', () => {
    let callHistory: CallHistory;
    let emitSpy: jest.SpyInstance;

    beforeEach(() => {
      callHistory = new CallHistory(webex, {level: LOGGER.INFO});
      emitSpy = jest.spyOn(callHistory, 'emit');
    });

    afterEach(() => {
      emitSpy.mockRestore();
    });

    it('malformed session event does not throw', async () => {
      const malformedEvents: unknown[] = [undefined, {}, {data: {}}, {data: {userSessions: {}}}];

      for (const malformedEvent of malformedEvents) {
        // eslint-disable-next-line no-await-in-loop
        await expect(
          callHistory.handleSessionEvents(malformedEvent as CallSessionEvent)
        ).resolves.not.toThrow();
      }

      expect(emitSpy).not.toHaveBeenCalled();
    });

    it('malformed user-read session event does not throw', async () => {
      const malformedEvents: unknown[] = [
        undefined,
        {},
        {data: {}},
        {data: {userReadSessions: {}}},
      ];

      for (const malformedEvent of malformedEvents) {
        // eslint-disable-next-line no-await-in-loop
        await expect(
          callHistory.handleUserReadSessionEvents(malformedEvent as CallSessionViewedEvent)
        ).resolves.not.toThrow();
      }

      expect(emitSpy).not.toHaveBeenCalled();
    });

    it('malformed user-sessions-deleted event does not throw', async () => {
      const malformedEvents: unknown[] = [undefined, {}, {data: {}}];

      for (const malformedEvent of malformedEvents) {
        // eslint-disable-next-line no-await-in-loop
        await expect(
          callHistory.handleUserSessionsDeletedEvents(malformedEvent as CallSessionDeletedEvent)
        ).resolves.not.toThrow();
      }

      expect(emitSpy).not.toHaveBeenCalled();
    });

    it('well-formed session event still emits', async () => {
      await callHistory.handleSessionEvents(MOCK_SESSION_EVENT);

      expect(emitSpy).toHaveBeenCalledWith(
        COMMON_EVENT_KEYS.CALL_HISTORY_USER_SESSION_INFO,
        MOCK_SESSION_EVENT
      );
    });

    it('well-formed user-read session event still emits', async () => {
      await callHistory.handleUserReadSessionEvents(MOCK_SESSION_EVENT_VIEWED);

      expect(emitSpy).toHaveBeenCalledWith(
        COMMON_EVENT_KEYS.CALL_HISTORY_USER_VIEWED_SESSIONS,
        MOCK_SESSION_EVENT_VIEWED
      );
    });

    it('well-formed user-sessions-deleted event still emits', async () => {
      await callHistory.handleUserSessionsDeletedEvents(MOCK_SESSION_EVENT_DELETED);

      expect(emitSpy).toHaveBeenCalledWith(
        COMMON_EVENT_KEYS.CALL_HISTORY_USER_SESSIONS_DELETED,
        MOCK_SESSION_EVENT_DELETED
      );
    });
  });

  describe('Update missed calls test', () => {
    const methodDetails = {
      file: CALL_HISTORY_FILE,
      method: METHODS.UPDATE_MISSED_CALLS,
    };
    afterEach(() => {
      jest.clearAllMocks();
    });
    beforeEach(async () => {
      serviceErrorCodeHandlerSpy = jest.spyOn(utils, 'serviceErrorCodeHandler');
      uploadLogsSpy = jest.spyOn(utils, 'uploadLogs').mockResolvedValue();
      global.fetch = jest.fn(() =>
        Promise.resolve({
          status: 200,
          ok: true,
          json: () => Promise.resolve(MOCK_UPDATE_MISSED_CALL_RESPONSE),
        })
      ) as jest.Mock;
    });

    it('successfully updates missed calls', async () => {
      const endTimeSessionIds = [{endTime: '1234568', sessionId: '123'}];
      const response = await callHistory.updateMissedCalls(endTimeSessionIds);
      const convertedEndTimeSessionIds = endTimeSessionIds.map((session) => ({
        ...session,
        endTime: new Date(session.endTime).getTime(),
      }));
      expect(response.statusCode).toEqual(200);
      expect(response).toEqual(MOCK_UPDATE_MISSED_CALL_RESPONSE);
      expect(global.fetch).toBeCalledOnceWith(janusSetReadStateUrl, {
        method: HTTP_METHODS.POST,
        headers: {
          [CONTENT_TYPE]: APPLICATION_JSON,
          Authorization: await webex.credentials.getUserToken(),
        },
        body: JSON.stringify({endTimeSessionIds: convertedEndTimeSessionIds}),
      });

      // Verify logs were called with correct information
      expect(infoSpy).toHaveBeenCalledWith(
        `${METHOD_START_MESSAGE} with sessions count: ${convertedEndTimeSessionIds.length}`,
        methodDetails
      );
      expect(infoSpy).not.toHaveBeenCalledWith(
        expect.stringContaining(endTimeSessionIds[0].sessionId),
        expect.anything()
      );
      expect(logSpy).toHaveBeenCalledWith(
        'Missed calls are successfully read by the user',
        methodDetails
      );
      expect(errorSpy).not.toHaveBeenCalled();
      expect(uploadLogsSpy).not.toHaveBeenCalled();
    });

    it('Error: updateMissedCalls throw 400 error', async () => {
      const endTimeSessionIds = [];
      global.fetch = jest.fn(() =>
        Promise.resolve({
          status: 400,
          ok: false,
        })
      ) as jest.Mock;
      const response = await callHistory.updateMissedCalls(endTimeSessionIds);
      const convertedEndTimeSessionIds = endTimeSessionIds.map((session) => ({
        ...session,
        endTime: new Date(session.endTime).getTime(),
      }));
      expect(response).toStrictEqual(ERROR_DETAILS_400);
      expect(response.statusCode).toBe(400);
      expect(global.fetch).toBeCalledOnceWith(janusSetReadStateUrl, {
        method: HTTP_METHODS.POST,
        headers: {
          [CONTENT_TYPE]: APPLICATION_JSON,
          Authorization: await webex.credentials.getUserToken(),
        },
        body: JSON.stringify({endTimeSessionIds: convertedEndTimeSessionIds}),
      });
      expect(serviceErrorCodeHandlerSpy).toBeCalledOnceWith(
        {
          statusCode: 400,
        },
        methodDetails
      );
      expect(errorSpy).toBeCalledWith(
        expect.stringContaining('Failed to update missed calls'),
        methodDetails
      );
      expect(uploadLogsSpy).toHaveBeenCalledTimes(1);
    });

    it('Error: updateMissedCalls throw 401 error', async () => {
      const endTimeSessionIds = [];
      global.fetch = jest.fn(() =>
        Promise.resolve({
          status: 401,
          ok: false,
        })
      ) as jest.Mock;

      const response = await callHistory.updateMissedCalls(endTimeSessionIds);
      const convertedEndTimeSessionIds = endTimeSessionIds.map((session) => ({
        ...session,
        endTime: new Date(session.endTime).getTime(),
      }));
      expect(response).toStrictEqual(ERROR_DETAILS_401);
      expect(response.statusCode).toBe(401);
      expect(global.fetch).toBeCalledOnceWith(janusSetReadStateUrl, {
        method: HTTP_METHODS.POST,
        headers: {
          [CONTENT_TYPE]: APPLICATION_JSON,
          Authorization: await webex.credentials.getUserToken(),
        },
        body: JSON.stringify({endTimeSessionIds: convertedEndTimeSessionIds}),
      });
      expect(serviceErrorCodeHandlerSpy).toBeCalledOnceWith(
        {
          statusCode: 401,
        },
        methodDetails
      );
      expect(errorSpy).toHaveBeenCalled();
      expect(uploadLogsSpy).toHaveBeenCalledTimes(1);
    });
  });

  describe('fetchUCMLinesData test', () => {
    beforeEach(() => {
      uploadLogsSpy = jest.spyOn(utils, 'uploadLogs').mockResolvedValue();
    });

    it('verify successful UCM lines API case', async () => {
      const ucmLinesAPIPayload = <WebexRequestPayload>(<unknown>MOCK_LINES_API_CALL_RESPONSE);

      webex.request.mockResolvedValue(ucmLinesAPIPayload);
      const response = await callHistory['fetchUCMLinesData']();

      expect(response.statusCode).toBe(200);
      expect(response.message).toBe('SUCCESS');

      // Verify logs were called with correct information
      expect(infoSpy).toHaveBeenCalledWith(
        'invoking with URL: https://gw.telemetry.int-ucmgmt.cisco.com/v1/uc/config/people/8a67806f-fc4d-446b-a131-31e71ea5b0e9/lines?orgId=1704d30d-a131-4bc7-9449-948487643793',
        {
          file: CALL_HISTORY_FILE,
          method: METHODS.FETCH_UCM_LINES_DATA,
        }
      );
      expect(logSpy).toHaveBeenCalledWith('Line details fetched successfully', {
        file: CALL_HISTORY_FILE,
        method: METHODS.FETCH_UCM_LINES_DATA,
      });
      expect(errorSpy).not.toHaveBeenCalled();
      expect(uploadLogsSpy).not.toHaveBeenCalled();
    });

    it('verify bad request failed UCM lines API case', async () => {
      const failurePayload = {
        statusCode: 400,
      };
      const ucmLinesAPIPayload = <WebexRequestPayload>(<unknown>failurePayload);

      webex.request.mockRejectedValue(ucmLinesAPIPayload);
      const response = await callHistory['fetchUCMLinesData']();

      expect(response).toStrictEqual(ERROR_DETAILS_400);
      expect(response.data.error).toEqual(ERROR_DETAILS_400.data.error);
      expect(response.statusCode).toBe(400);
      expect(response.message).toBe('FAILURE');
      expect(serviceErrorCodeHandlerSpy).toHaveBeenCalledWith(
        {statusCode: 400},
        {file: CALL_HISTORY_FILE, method: METHODS.FETCH_UCM_LINES_DATA}
      );

      // Verify logs were called with correct information
      expect(infoSpy).toHaveBeenCalledWith(
        `${METHOD_START_MESSAGE} with URL: https://gw.telemetry.int-ucmgmt.cisco.com/v1/uc/config/people/8a67806f-fc4d-446b-a131-31e71ea5b0e9/lines?orgId=1704d30d-a131-4bc7-9449-948487643793`,
        {
          file: CALL_HISTORY_FILE,
          method: METHODS.FETCH_UCM_LINES_DATA,
        }
      );
      expect(errorSpy).toHaveBeenCalled();
      expect(uploadLogsSpy).toHaveBeenCalledTimes(1);
    });

    it('should call fetchUCMLinesData when calling backend is UCM and userSessions contain valid cucmDN', async () => {
      jest.spyOn(utils, 'getCallingBackEnd').mockReturnValue(CALLING_BACKEND.UCM);
      // Since fetchUCMLinesData is a private method, TypeScript restricts direct access to it.
      // To bypass this restriction, we are using 'as any' to access and invoke the method for testing purposes.
      const fetchUCMLinesDataSpy = jest
        .spyOn(callHistory as any, 'fetchUCMLinesData')
        .mockResolvedValue(MOCK_LINES_API_CALL_RESPONSE);

      const mockCallHistoryPayload = <WebexRequestPayload>(
        (<unknown>MOCK_CALL_HISTORY_WITH_UCM_LINE_NUMBER)
      );
      webex.request.mockResolvedValue(mockCallHistoryPayload);

      const response = await callHistory.getCallHistoryData(7, 10, SORT.DEFAULT, SORT_BY.DEFAULT);

      expect(fetchUCMLinesDataSpy).toHaveBeenCalledTimes(1);

      expect(response.statusCode).toBe(200);
      expect(
        response.data.userSessions && response.data.userSessions[0].self.ucmLineNumber
      ).toEqual(1);
    });

    it('should fetchUCMLinesData but not assign ucmLineNumber when UCM backend has no line data', async () => {
      jest.spyOn(utils, 'getCallingBackEnd').mockReturnValue(CALLING_BACKEND.UCM);

      // Since fetchUCMLinesData is a private method, TypeScript restricts direct access to it.
      // To bypass this restriction, we are using 'as any' to access and invoke the method for testing purposes.
      const fetchUCMLinesDataSpy = jest
        .spyOn(callHistory as any, 'fetchUCMLinesData')
        .mockResolvedValue(MOCK_LINES_API_CALL_RESPONSE_WITH_NO_LINEDATA);

      const mockCallHistoryPayload = <WebexRequestPayload>(
        (<unknown>MOCK_CALL_HISTORY_WITHOUT_UCM_LINE_NUMBER)
      );
      webex.request.mockResolvedValue(mockCallHistoryPayload);

      const response = await callHistory.getCallHistoryData(7, 10, SORT.DEFAULT, SORT_BY.DEFAULT);

      expect(fetchUCMLinesDataSpy).toHaveBeenCalledTimes(1);

      expect(response.statusCode).toBe(200);
      expect(response.data.userSessions && response.data.userSessions[0].self.cucmDN).toBeDefined();
      expect(
        response.data.userSessions && response.data.userSessions[0].self.ucmLineNumber
      ).toEqual(undefined);
    });

    it('should not call fetchUCMLinesData when calling backend is UCM but no valid cucmDN is present', async () => {
      jest.spyOn(utils, 'getCallingBackEnd').mockReturnValue(CALLING_BACKEND.UCM);
      // Since fetchUCMLinesData is a private method, TypeScript restricts direct access to it.
      // To bypass this restriction, we are using 'as any' to access and invoke the method for testing purposes.
      const fetchUCMLinesDataSpy = jest
        .spyOn(callHistory as any, 'fetchUCMLinesData')
        .mockResolvedValue({});

      const callHistoryPayload = <WebexRequestPayload>(<unknown>mockCallHistoryBody);
      webex.request.mockResolvedValue(callHistoryPayload);

      await callHistory.getCallHistoryData(7, 10, SORT.DEFAULT, SORT_BY.DEFAULT);

      expect(fetchUCMLinesDataSpy).not.toHaveBeenCalled();
    });

    it('should not call fetchUCMLinesData when calling backend is not UCM', async () => {
      jest.spyOn(utils, 'getCallingBackEnd').mockReturnValue(CALLING_BACKEND.WXC);
      // Since fetchUCMLinesData is a private method, TypeScript restricts direct access to it.
      // To bypass this restriction, we are using 'as any' to access and invoke the method for testing purposes.
      const fetchUCMLinesDataSpy = jest
        .spyOn(callHistory as any, 'fetchUCMLinesData')
        .mockResolvedValue({});

      const callHistoryPayload = <WebexRequestPayload>(<unknown>mockCallHistoryBody);
      webex.request.mockResolvedValue(callHistoryPayload);
      await callHistory.getCallHistoryData(7, 10, SORT.DEFAULT, SORT_BY.DEFAULT);
      expect(fetchUCMLinesDataSpy).not.toHaveBeenCalled(); // Check that fetchUCMLinesData was not called
    });
  });

  describe('Delete call history records test', () => {
    const methodDetails = {
      file: CALL_HISTORY_FILE,
      method: METHODS.DELETE_CALL_HISTORY_RECORDS,
    };

    afterEach(() => {
      jest.clearAllMocks();
    });

    beforeEach(async () => {
      serviceErrorCodeHandlerSpy = jest.spyOn(utils, 'serviceErrorCodeHandler');
      uploadLogsSpy = jest.spyOn(utils, 'uploadLogs').mockResolvedValue();
      global.fetch = jest.fn(() =>
        Promise.resolve({
          status: 200,
          ok: true,
          json: () => Promise.resolve(MOCK_DELETE_CALL_HISTORY_RECORDS_RESPONSE),
        })
      ) as jest.Mock;
    });

    it('successfully deletes the call history records', async () => {
      const deleteSessionIds = [{endTime: '2024-10-22T08:50:48.603Z', sessionId: '123'}];
      const response = await callHistory.deleteCallHistoryRecords(deleteSessionIds);
      const convertedEndTimeSessionIds = deleteSessionIds.map((session) => ({
        ...session,
        endTime: new Date(session.endTime).getTime(),
      }));
      expect(response.statusCode).toEqual(200);
      expect(response).toEqual(MOCK_DELETE_CALL_HISTORY_RECORDS_RESPONSE);
      expect(global.fetch).toBeCalledOnceWith(janusMarkAsDeletedUrl, {
        method: HTTP_METHODS.POST,
        headers: {
          [CONTENT_TYPE]: APPLICATION_JSON,
          Authorization: await webex.credentials.getUserToken(),
        },
        body: JSON.stringify({deleteSessionIds: convertedEndTimeSessionIds}),
      });

      // Verify logs were called with correct information
      expect(infoSpy).toHaveBeenCalledWith(
        `${METHOD_START_MESSAGE} with sessions: ${JSON.stringify(deleteSessionIds)}`,
        methodDetails
      );
      expect(logSpy).toHaveBeenCalledWith(
        `Successfully deleted ${deleteSessionIds.length} call history records`,
        methodDetails
      );
      expect(errorSpy).not.toHaveBeenCalled();
      expect(uploadLogsSpy).not.toHaveBeenCalled();
    });

    it('Error: deleteCallHistoryRecords throw 400 error', async () => {
      const deleteSessionIds = [];
      global.fetch = jest.fn(() =>
        Promise.resolve({
          status: 400,
          ok: false,
        })
      ) as jest.Mock;
      const response = await callHistory.deleteCallHistoryRecords(deleteSessionIds);
      const convertedEndTimeSessionIds = deleteSessionIds.map((session) => ({
        ...session,
        endTime: new Date(session.endTime).getTime(),
      }));
      expect(response).toStrictEqual(ERROR_DETAILS_400);
      expect(response.statusCode).toBe(400);
      expect(global.fetch).toBeCalledOnceWith(janusMarkAsDeletedUrl, {
        method: HTTP_METHODS.POST,
        headers: {
          [CONTENT_TYPE]: APPLICATION_JSON,
          Authorization: await webex.credentials.getUserToken(),
        },
        body: JSON.stringify({deleteSessionIds: convertedEndTimeSessionIds}),
      });
      expect(serviceErrorCodeHandlerSpy).toBeCalledOnceWith(
        {
          statusCode: 400,
        },
        methodDetails
      );
      expect(errorSpy).toHaveBeenCalled();
      expect(uploadLogsSpy).toHaveBeenCalledTimes(1);
    });

    it('Error: deleteCallHistoryRecords throw 401 error', async () => {
      const deleteSessionIds = [];
      global.fetch = jest.fn(() =>
        Promise.resolve({
          status: 401,
          ok: false,
        })
      ) as jest.Mock;

      const response = await callHistory.deleteCallHistoryRecords(deleteSessionIds);
      const convertedEndTimeSessionIds = deleteSessionIds.map((session) => ({
        ...session,
        endTime: new Date(session.endTime).getTime(),
      }));
      expect(response).toStrictEqual(ERROR_DETAILS_401);
      expect(response.statusCode).toBe(401);
      expect(global.fetch).toBeCalledOnceWith(janusMarkAsDeletedUrl, {
        method: HTTP_METHODS.POST,
        headers: {
          [CONTENT_TYPE]: APPLICATION_JSON,
          Authorization: await webex.credentials.getUserToken(),
        },
        body: JSON.stringify({deleteSessionIds: convertedEndTimeSessionIds}),
      });
      expect(serviceErrorCodeHandlerSpy).toBeCalledOnceWith(
        {
          statusCode: 401,
        },
        methodDetails
      );
      expect(errorSpy).toBeCalledWith(
        expect.stringContaining('Failed to delete call history records'),
        {
          file: CALL_HISTORY_FILE,
          method: METHODS.DELETE_CALL_HISTORY_RECORDS,
        }
      );
      expect(uploadLogsSpy).toHaveBeenCalledTimes(1);
    });

    it('handles invalid date formats gracefully', async () => {
      const deleteSessionIds = [{endTime: 'invalid-date', sessionId: '123'}];

      // Mock the response to be 400 and trigger an error in your function
      global.fetch = jest.fn(() =>
        Promise.resolve({
          status: 400,
          ok: false,
        })
      ) as jest.Mock;

      const response = await callHistory.deleteCallHistoryRecords(deleteSessionIds);

      expect(response.statusCode).toBe(400);
      expect(response).toEqual(MOCK_DELETE_CALL_HISTORY_INVALID_DATE_RESPONSE);

      // Verify logs were called with correct information
      expect(infoSpy).toHaveBeenCalledWith(
        expect.stringContaining('The provided date is malformed or invalid'),
        methodDetails
      );
      expect(uploadLogsSpy).not.toHaveBeenCalled();
    });
  });

  describe('URL construction for shared sessions based on calling backend', () => {
    let webexRequestSpy: jest.SpyInstance;

    beforeEach(() => {
      webexRequestSpy = jest.spyOn(webex, 'request').mockResolvedValue({
        statusCode: 200,
        body: {
          statusCode: 200,
          userSessions: [],
        },
      });
    });

    afterEach(() => {
      jest.restoreAllMocks();
    });

    it('should include includeSharedSessions=true for WXC backend', async () => {
      jest.spyOn(utils, 'getCallingBackEnd').mockReturnValue(CALLING_BACKEND.WXC);

      await callHistory.getCallHistoryData(7, 10, SORT.DEFAULT, SORT_BY.DEFAULT);

      const callArgs = webexRequestSpy.mock.calls[0][0];
      expect(callArgs.uri).toContain('&includeSharedSessions=true');
      expect(callArgs.method).toBe(HTTP_METHODS.GET);
      expect(callArgs.service).toBe('janus');
    });

    it('should NOT include includeSharedSessions for UCM backend', async () => {
      jest.spyOn(utils, 'getCallingBackEnd').mockReturnValue(CALLING_BACKEND.UCM);

      await callHistory.getCallHistoryData(7, 10, SORT.DEFAULT, SORT_BY.DEFAULT);

      const callArgs = webexRequestSpy.mock.calls[0][0];
      expect(callArgs.uri).not.toContain('includeSharedSessions');
      expect(callArgs.method).toBe(HTTP_METHODS.GET);
      expect(callArgs.service).toBe('janus');
    });

    it('should NOT include includeSharedSessions for BWRKS backend', async () => {
      jest.spyOn(utils, 'getCallingBackEnd').mockReturnValue(CALLING_BACKEND.BWRKS);

      await callHistory.getCallHistoryData(7, 10, SORT.DEFAULT, SORT_BY.DEFAULT);

      const callArgs = webexRequestSpy.mock.calls[0][0];
      expect(callArgs.uri).not.toContain('includeSharedSessions');
      expect(callArgs.method).toBe(HTTP_METHODS.GET);
      expect(callArgs.service).toBe('janus');
    });

    it('should NOT include includeSharedSessions for unknown/other backends', async () => {
      jest.spyOn(utils, 'getCallingBackEnd').mockReturnValue('OTHER_BACKEND' as any);

      await callHistory.getCallHistoryData(7, 10, SORT.DEFAULT, SORT_BY.DEFAULT);

      const callArgs = webexRequestSpy.mock.calls[0][0];
      expect(callArgs.uri).not.toContain('includeSharedSessions');
      expect(callArgs.method).toBe(HTTP_METHODS.GET);
      expect(callArgs.service).toBe('janus');
    });

    it('should construct URL correctly with base parameters for all backends', async () => {
      jest.spyOn(utils, 'getCallingBackEnd').mockReturnValue(CALLING_BACKEND.WXC);

      await callHistory.getCallHistoryData(7, 10, SORT.DEFAULT, SORT_BY.DEFAULT);

      const callArgs = webexRequestSpy.mock.calls[0][0];
      expect(callArgs.uri).toMatch(
        /.*\/history\/userSessions.*limit=10.*includeNewSessionTypes=true.*sort=DESC.*/
      );
      expect(callArgs.uri).toContain('&includeSharedSessions=true');
    });
  });

  describe('Call history limit clamping', () => {
    let webexRequestSpy: jest.SpyInstance;

    beforeEach(() => {
      webexRequestSpy = jest.spyOn(webex, 'request').mockResolvedValue({
        statusCode: 200,
        body: {
          statusCode: 200,
          userSessions: [],
        },
      });
    });

    afterEach(() => {
      jest.restoreAllMocks();
    });

    it.each([
      ['limit above MAX_LIMIT is clamped to MAX_LIMIT', 2000, 500],
      ['limit of 0 is clamped to MIN_LIMIT', 0, 1],
      ['negative limit is clamped to MIN_LIMIT', -5, 1],
      ['fractional limit is floored then clamped', 10.9, 10],
      ['fractional limit above MAX_LIMIT is floored then clamped to MAX_LIMIT', 500.9, 500],
      ['NaN limit falls back to the default limit', NaN, 50],
      ['Infinity limit falls back to the default limit', Infinity, 50],
      ['-Infinity limit falls back to the default limit', -Infinity, 50],
    ])('%s (input=%p, expected=%p)', async (_label, inputLimit, expectedLimit) => {
      await callHistory.getCallHistoryData(7, inputLimit as number, SORT.DEFAULT, SORT_BY.DEFAULT);

      const callArgs = webexRequestSpy.mock.calls[0][0];

      expect(callArgs.uri).toContain(`&limit=${expectedLimit}`);
    });

    it('a runtime non-number limit falls back to the default limit', async () => {
      await callHistory.getCallHistoryData(
        7,
        'not-a-number' as unknown as number,
        SORT.DEFAULT,
        SORT_BY.DEFAULT
      );

      const callArgs = webexRequestSpy.mock.calls[0][0];

      expect(callArgs.uri).toContain('&limit=50');
    });

    it('the default limit (no argument supplied) is unchanged', async () => {
      await callHistory.getCallHistoryData(7, undefined, SORT.DEFAULT, SORT_BY.DEFAULT);

      const callArgs = webexRequestSpy.mock.calls[0][0];

      expect(callArgs.uri).toContain('&limit=50');
    });

    it.each([
      [0, 15],
      [7, 8],
      [1.9, 14],
      [-1, 15],
      [NaN, 5],
      [Infinity, 5],
      [Number.MAX_SAFE_INTEGER, 5],
      ['invalid', 5],
    ])('uses a whole calendar-day window for %p days', async (inputDays, expectedDay) => {
      const now = new Date(2026, 0, 15, 12);
      const expected = new Date(2026, 0, expectedDay, 12);

      jest.useFakeTimers().setSystemTime(now);
      try {
        await callHistory.getCallHistoryData(
          inputDays as number,
          50,
          SORT.DEFAULT,
          SORT_BY.DEFAULT
        );

        const {uri} = webexRequestSpy.mock.calls[0][0];

        expect(new URL(uri).searchParams.get('from')).toBe(expected.toISOString());
      } finally {
        jest.useRealTimers();
      }
    });

    it('a typical in-range limit produces a byte-identical query as before clamping', async () => {
      await callHistory.getCallHistoryData(7, 20, SORT.DEFAULT, SORT_BY.DEFAULT);

      const callArgs = webexRequestSpy.mock.calls[0][0];

      expect(callArgs.uri).toContain('&limit=20');
    });
  });
});
