/* eslint-disable @typescript-eslint/no-shadow */
import {Mutex} from 'async-mutex';
import {createRegistration} from './register';
import {
  getMobiusDiscoveryResponse,
  getMockRequestTemplate,
  getTestUtilsWebex,
} from '../../common/testUtil';
import {
  RegistrationStatus,
  ServiceIndicator,
  WebexRequestPayload,
  WorkerMessageType,
} from '../../common/types';
import * as utils from '../../common/Utils';
import * as callUtils from '../../common/callUtils';
import log from '../../Logger';
import {LOGGER} from '../../Logger/types';
import {URL, mockDeleteResponse, mockPostResponse} from './registerFixtures';
import {filterMobiusUris} from '../../common';
import {ERROR_TYPE} from '../../Errors/types';
import {
  CALLS_CLEARED_HANDLER_UTIL,
  DEFAULT_REHOMING_INTERVAL_MAX,
  DEFAULT_REHOMING_INTERVAL_MIN,
  FAILBACK_UTIL,
  FAILOVER_UTIL,
  KEEPALIVE_UTIL,
  MINUTES_TO_SEC_MFACTOR,
  REGISTER_UTIL,
  REGISTRATION_FILE,
  REGISTRATION_UTIL,
  REG_429_RETRY_UTIL,
  REG_TRY_BACKUP_TIMER_VAL_IN_SEC,
  SEC_TO_MSEC_MFACTOR,
  RECONNECT_ON_FAILURE_UTIL,
  METHODS,
  SESSION_SUPERSEDED_MESSAGE,
} from '../constants';
import {ICall} from '../calling/types';
import {LINE_EVENTS} from '../line/types';
import {createLineError, LineError} from '../../Errors/catalog/LineError';
import {IRegistration} from './types';
import {METRIC_EVENT, REG_ACTION, METRIC_TYPE} from '../../Metrics/types';
import {APIRequest} from '../utils/request';

jest.mock('../../mobius-socket', () => ({
  getMobiusSocketInstance: jest.fn().mockReturnValue({
    sendWssRequest: jest.fn(),
  }),
}));

const webex = getTestUtilsWebex();
const MockServiceData = {
  indicator: ServiceIndicator.CALLING,
  domain: '',
};
const logSpy = jest.spyOn(log, 'log');
const infoSpy = jest.spyOn(log, 'info');
const warnSpy = jest.spyOn(log, 'warn');
const handleErrorSpy = jest.spyOn(utils, 'handleRegistrationErrors');
jest.spyOn(utils, 'uploadLogs').mockResolvedValue();
describe('Registration Tests', () => {
  const originalProcessNextTick = process.nextTick;
  function flushPromises() {
    return new Promise((resolve) => {
      originalProcessNextTick(resolve);
    });
  }

  const lineEmitter = jest.fn();

  const mobiusUris = filterMobiusUris(getMobiusDiscoveryResponse(), URL);

  const mockResponse = {
    ...getMockRequestTemplate(),
    uri: `${mobiusUris.primary[0]}device`,
    body: {
      userId: webex.internal.device.userId,
      clientDeviceUri: webex.internal.device.url,
      serviceData: {
        domain: '',
        indicator: 'calling',
      },
      hostIps: [],
    },
  };

  const ccMockResponse = {
    ...mockResponse,
    body: {
      ...mockResponse.body,
      serviceData: {
        domain: '',
        indicator: 'contactcenter',
      },
    },
  };

  const failurePayload = <WebexRequestPayload>(<unknown>{
    statusCode: 500,
    body: mockPostResponse,
    headers: {
      trackingid: 'webex-js-sdk_06bafdd0-2f9b-4cd7-b438-9c0d95ecec9b_15',
    },
  });

  const failurePayload429One = <WebexRequestPayload>(<unknown>{
    statusCode: 429,
    body: mockPostResponse,
    headers: {
      'retry-after': 42,
    },
  });

  const failurePayload429Two = <WebexRequestPayload>(<unknown>{
    statusCode: 429,
    body: mockPostResponse,
    headers: {
      'retry-after': 33,
    },
  });

  const failurePayload429Three = <WebexRequestPayload>(<unknown>{
    statusCode: 429,
    body: mockPostResponse,
    headers: {
      'retry-after': 136,
    },
  });

  const failurePayload429Four = <WebexRequestPayload>(<unknown>{
    statusCode: 429,
    body: mockPostResponse,
    headers: {
      'retry-after': 81,
    },
  });

  const successPayload = <WebexRequestPayload>(<unknown>{
    statusCode: 200,
    body: mockPostResponse,
    headers: {
      trackingid: 'webex-js-sdk_06bafdd0-2f9b-4cd7-b438-9c0d95ecec9b_15',
    },
  });

  let reg: IRegistration;
  let restartSpy;
  let restoreSpy;
  let postRegistrationSpy;
  let deregisterSpy;
  let failoverSpy;
  let retry429Spy;
  let metricSpy;

  const setupRegistration = (mockServiceData) => {
    const mutex = new Mutex();
    reg = createRegistration(webex, mockServiceData, mutex, lineEmitter, LOGGER.INFO);
    reg.setMobiusServers(mobiusUris.primary, mobiusUris.backup);
    jest.clearAllMocks();
    restartSpy = jest.spyOn(reg, 'restartRegistration');
    restoreSpy = jest.spyOn(reg, 'restorePreviousRegistration');
    postRegistrationSpy = jest.spyOn(reg, 'postRegistration');
    deregisterSpy = jest.spyOn(reg, 'deregister');
    failoverSpy = jest.spyOn(reg, 'startFailoverTimer');
    retry429Spy = jest.spyOn(reg, 'handle429Retry');
    metricSpy = jest.spyOn(reg.metricManager, 'submitRegistrationMetric');
  };

  beforeEach(() => {
    APIRequest.resetInstance();
    APIRequest.getInstance({webex, isMobiusSocketEnabled: false});
    setupRegistration(MockServiceData);
  });

  afterEach(() => {
    webex.request = jest.fn();
    jest.clearAllTimers();
    jest.clearAllMocks();
    jest.useRealTimers();
    localStorage.clear();
  });

  it('verify successful registration', async () => {
    const hostIps = ['10.0.0.5', '192.168.1.7'];

    jest.spyOn(callUtils, 'getHostIps').mockReturnValueOnce(hostIps);
    webex.request.mockReturnValueOnce({
      body: mockPostResponse,
      headers: {
        trackingid: 'webex-js-sdk_06bafdd0-2f9b-4cd7-b438-9c0d95ecec9b_15',
      },
    });

    await reg.triggerRegistration();

    expect(webex.request).toBeCalledOnceWith({
      ...mockResponse,
      method: 'POST',
      body: {...mockResponse.body, hostIps},
    });

    expect(reg.getStatus()).toEqual(RegistrationStatus.ACTIVE);
    expect(lineEmitter).toBeCalledTimes(2);
    expect(lineEmitter).toBeCalledWith(LINE_EVENTS.CONNECTING);
    expect(lineEmitter).toBeCalledWith(LINE_EVENTS.REGISTERED, mockPostResponse);

    // Check that log.log was called for successful registration
    expect(logSpy).toBeCalledWith(
      `Registration successful for deviceId: ${mockPostResponse.device.deviceId} userId: ${mockPostResponse.userId} responseTrackingId: webex-js-sdk_06bafdd0-2f9b-4cd7-b438-9c0d95ecec9b_15`,
      expect.objectContaining({
        file: REGISTRATION_FILE,
        method: REGISTER_UTIL,
      })
    );
    expect(metricSpy).toBeCalledWith(
      METRIC_EVENT.REGISTRATION,
      REG_ACTION.REGISTER,
      METRIC_TYPE.BEHAVIORAL,
      REGISTRATION_UTIL,
      'PRIMARY',
      'webex-js-sdk_06bafdd0-2f9b-4cd7-b438-9c0d95ecec9b_15',
      undefined,
      undefined
    );
  });

  it('verify failure registration', async () => {
    webex.request.mockRejectedValue({
      body: mockPostResponse,
      statusCode: 401,
      headers: {},
    });

    await reg.triggerRegistration();

    expect(webex.request).toBeCalledOnceWith({
      ...mockResponse,
      method: 'POST',
    });

    const error = createLineError(
      'User is unauthorized due to an expired token. Sign out, then sign back in.',
      {},
      ERROR_TYPE.TOKEN_ERROR,
      RegistrationStatus.INACTIVE
    );

    expect(reg.getStatus()).toEqual(RegistrationStatus.INACTIVE);
    expect(lineEmitter).toBeCalledTimes(2);
    expect(lineEmitter).nthCalledWith(1, LINE_EVENTS.CONNECTING);
    expect(lineEmitter).nthCalledWith(2, LINE_EVENTS.ERROR, undefined, error);
    expect(metricSpy).toBeCalledWith(
      METRIC_EVENT.REGISTRATION_ERROR,
      REG_ACTION.REGISTER,
      METRIC_TYPE.BEHAVIORAL,
      REGISTRATION_UTIL,
      'PRIMARY',
      '',
      undefined,
      error
    );
  });

  it('verify failure registration 403-101', async () => {
    webex.request
      .mockRejectedValueOnce({
        body: {
          userId: mockPostResponse.userId,
          errorCode: 101,
          devices: [mockPostResponse.device],
        },
        statusCode: 403,
      })
      .mockResolvedValueOnce({
        statusCode: 200,
        body: mockDeleteResponse,
      })
      .mockResolvedValueOnce({
        statusCode: 200,
        body: mockPostResponse,
        headers: {
          trackingid: 'webex-js-sdk_06bafdd0-2f9b-4cd7-b438-9c0d95ecec9b_15',
        },
      });

    expect(reg.getStatus()).toEqual(RegistrationStatus.IDLE);
    await reg.triggerRegistration();
    expect(webex.request).toBeCalledTimes(3);
    expect(webex.request).toBeCalledWith({
      ...mockResponse,
      method: 'POST',
    });
    expect(webex.request).toBeCalledWith(
      expect.objectContaining({
        uri: mockPostResponse.device.uri,
        method: 'DELETE',
      })
    );

    expect(warnSpy).toBeCalledWith('User device limit exceeded', expect.anything());
    expect(infoSpy).toBeCalledWith('Registration restoration in progress.', expect.anything());
    expect(infoSpy).toBeCalledWith('Registration restored successfully.', expect.anything());

    expect(reg.getStatus()).toEqual(RegistrationStatus.ACTIVE);
    expect(lineEmitter).toBeCalledTimes(4);
    expect(lineEmitter).nthCalledWith(1, LINE_EVENTS.CONNECTING);
    expect(lineEmitter).nthCalledWith(2, LINE_EVENTS.UNREGISTERED);
    expect(lineEmitter).nthCalledWith(3, LINE_EVENTS.CONNECTING);
    expect(lineEmitter).nthCalledWith(4, LINE_EVENTS.REGISTERED, mockPostResponse);
    expect(metricSpy).toBeCalledWith(
      METRIC_EVENT.REGISTRATION,
      REG_ACTION.REGISTER,
      METRIC_TYPE.BEHAVIORAL,
      REGISTRATION_UTIL,
      'UNKNOWN',
      'webex-js-sdk_06bafdd0-2f9b-4cd7-b438-9c0d95ecec9b_15',
      undefined,
      undefined
    );
  });

  describe('429 handling tests', () => {
    const loggerContext = {
      file: REGISTRATION_FILE,
      method: FAILOVER_UTIL,
    };
    const logSpy = jest.spyOn(log, 'log');

    beforeEach(() => {
      mobiusUris.backup.pop();
    });

    afterEach(() => {
      mobiusUris.backup.push(URL);
      jest.clearAllMocks();
    });

    it('handle 429 received during initial registration failure and first attempt with primary', async () => {
      jest.useFakeTimers();
      logSpy.mockClear();
      webex.request
        .mockRejectedValueOnce(failurePayload429One)
        .mockRejectedValueOnce(failurePayload429Two)
        .mockRejectedValueOnce(failurePayload);

      await reg.triggerRegistration();

      /* Initial registration failed with 429 with higher retyrAfter, interval should be updtaed with retryAfter.
       * The first attempt to register with primary should be made after retryAfter seconds.
       */

      expect(webex.request).toHaveBeenNthCalledWith(1, {
        ...mockResponse,
        method: 'POST',
        uri: `${mobiusUris.primary[0]}device`,
      });

      expect(reg.getStatus()).toEqual(RegistrationStatus.INACTIVE);
      expect(retry429Spy).toBeCalledOnceWith(
        failurePayload429One.headers['retry-after'],
        'triggerRegistration'
      );
      expect(reg.retryAfter).toEqual(failurePayload429One.headers['retry-after']);
      expect(failoverSpy).toBeCalledOnceWith();

      expect(logSpy).toBeCalledWith(
        `Scheduled retry with primary in ${failurePayload429One.headers['retry-after']} seconds, number of attempts : 1`,
        loggerContext
      );

      retry429Spy.mockClear();
      failoverSpy.mockClear();
      jest.advanceTimersByTime(
        Number(failurePayload429One.headers['retry-after']) * SEC_TO_MSEC_MFACTOR
      );
      await flushPromises();

      /* The first attempt to register with primary failed with 429 with lower retryAfter, interval should remain the same.
       * The second attempt to register with primary will be scheduled as per the interval calculated.
       */

      expect(webex.request).toHaveBeenNthCalledWith(2, {
        ...mockResponse,
        method: 'POST',
        uri: `${mobiusUris.primary[0]}device`,
      });

      expect(retry429Spy).toBeCalledOnceWith(
        failurePayload429Two.headers['retry-after'],
        'startFailoverTimer'
      );
      expect(reg.retryAfter).toEqual(failurePayload429Two.headers['retry-after']);
      expect(failoverSpy).toBeCalledOnceWith(2, failurePayload429One.headers['retry-after']);

      retry429Spy.mockClear();
      failoverSpy.mockClear();
      jest.advanceTimersByTime(43 * SEC_TO_MSEC_MFACTOR);
      await flushPromises();

      /* The second attempt to register with primary failed with 500, the retryAfter should be undefined.
       * The third attempt to register with primary will be scheduled as per the interval calculated.
       */
      expect(webex.request).toHaveBeenNthCalledWith(3, {
        ...mockResponse,
        method: 'POST',
        uri: `${mobiusUris.primary[0]}device`,
      });

      expect(retry429Spy).not.toBeCalled();
      expect(reg.retryAfter).toEqual(undefined);
      expect(failoverSpy).toBeCalledOnceWith(3, 85);
    });

    it('handle 429 received with higher retryAfter than the interval when interval with elapsedTime is already reaching threshold timer so we failover immediately', async () => {
      reg.isCCFlow = true;
      jest
        .spyOn(reg as any, 'getRegRetryInterval')
        .mockReturnValueOnce(33)
        .mockReturnValueOnce(40)
        .mockReturnValueOnce(47)
        .mockReturnValueOnce(52);
      jest.useFakeTimers();
      webex.request
        .mockRejectedValueOnce(failurePayload)
        .mockRejectedValueOnce(failurePayload)
        .mockRejectedValueOnce(failurePayload429One)
        .mockResolvedValueOnce(successPayload);

      await reg.triggerRegistration();

      expect(webex.request).toHaveBeenNthCalledWith(1, {
        ...mockResponse,
        method: 'POST',
        uri: `${mobiusUris.primary[0]}device`,
      });

      expect(reg.getStatus()).toEqual(RegistrationStatus.INACTIVE);
      expect(retry429Spy).not.toBeCalled();
      expect(failoverSpy).toBeCalledOnceWith();

      expect(logSpy).toBeCalledWith(
        `Scheduled retry with primary in 33 seconds, number of attempts : 1`,
        loggerContext
      );

      failoverSpy.mockClear();
      jest.advanceTimersByTime(33 * SEC_TO_MSEC_MFACTOR);
      await flushPromises();

      expect(webex.request).toHaveBeenNthCalledWith(2, {
        ...mockResponse,
        method: 'POST',
        uri: `${mobiusUris.primary[0]}device`,
      });

      expect(retry429Spy).not.toBeCalled();
      expect(failoverSpy).toBeCalledOnceWith(2, 33);

      expect(logSpy).toBeCalledWith(
        `Scheduled retry with primary in 40 seconds, number of attempts : 2`,
        loggerContext
      );

      logSpy.mockClear();
      failoverSpy.mockClear();
      jest.advanceTimersByTime(40 * SEC_TO_MSEC_MFACTOR);
      await flushPromises();

      expect(webex.request).toHaveBeenNthCalledWith(3, {
        ...mockResponse,
        method: 'POST',
        uri: `${mobiusUris.primary[0]}device`,
      });

      expect(retry429Spy).toBeCalledOnceWith(
        failurePayload429One.headers['retry-after'],
        'startFailoverTimer'
      );
      expect(failoverSpy).toBeCalledOnceWith(3, 73);

      expect(logSpy).not.toBeCalledWith(
        `Scheduled retry with primary in ${failurePayload429One.headers['retry-after']} seconds, number of attempts : 3`,
        loggerContext
      );

      expect(infoSpy).toBeCalledWith(`Failing over to backup servers.`, loggerContext);

      expect(webex.request).toHaveBeenNthCalledWith(4, {
        ...mockResponse,
        method: 'POST',
        uri: `${mobiusUris.backup[0]}device`,
      });
      expect(reg.getStatus()).toEqual(RegistrationStatus.ACTIVE);
    });

    it('handle 429 received while the last attempt for primary', async () => {
      reg.isCCFlow = true;
      jest
        .spyOn(reg as any, 'getRegRetryInterval')
        .mockReturnValueOnce(33)
        .mockReturnValueOnce(40)
        .mockReturnValueOnce(47)
        .mockReturnValueOnce(52);
      jest.useFakeTimers();
      webex.request
        .mockRejectedValueOnce(failurePayload)
        .mockRejectedValueOnce(failurePayload)
        .mockRejectedValueOnce(failurePayload)
        .mockRejectedValueOnce(failurePayload429One)
        .mockResolvedValueOnce(successPayload);

      await reg.triggerRegistration();

      /* Initial registration and first 2 attempts with primary failed with non-final 5xx error responses.
       * Last attempt with primary failed with 429, the retryAfter should be used to schedule the next attempt but
       * the failover is triggered before the scheduling logic kicks in.
       */
      expect(webex.request).toHaveBeenNthCalledWith(1, {
        ...mockResponse,
        method: 'POST',
        uri: `${mobiusUris.primary[0]}device`,
      });

      expect(reg.getStatus()).toEqual(RegistrationStatus.INACTIVE);
      expect(retry429Spy).not.toBeCalled();
      expect(failoverSpy).toBeCalledOnceWith();

      expect(logSpy).toBeCalledWith(
        `Scheduled retry with primary in 33 seconds, number of attempts : 1`,
        loggerContext
      );

      failoverSpy.mockClear();
      jest.advanceTimersByTime(33 * SEC_TO_MSEC_MFACTOR);
      await flushPromises();

      expect(webex.request).toHaveBeenNthCalledWith(2, {
        ...mockResponse,
        method: 'POST',
        uri: `${mobiusUris.primary[0]}device`,
      });

      expect(retry429Spy).not.toBeCalled();
      expect(failoverSpy).toBeCalledOnceWith(2, 33);

      expect(logSpy).toBeCalledWith(
        `Scheduled retry with primary in 40 seconds, number of attempts : 2`,
        loggerContext
      );

      logSpy.mockClear();
      failoverSpy.mockClear();
      jest.advanceTimersByTime(40 * SEC_TO_MSEC_MFACTOR);
      await flushPromises();

      expect(webex.request).toHaveBeenNthCalledWith(3, {
        ...mockResponse,
        method: 'POST',
        uri: `${mobiusUris.primary[0]}device`,
      });

      expect(retry429Spy).not.toBeCalled();
      expect(failoverSpy).toBeCalledOnceWith(3, 73);

      expect(logSpy).toBeCalledWith(
        `Scheduled retry with primary in 41 seconds, number of attempts : 3`,
        loggerContext
      );

      failoverSpy.mockClear();
      jest.advanceTimersByTime(41 * SEC_TO_MSEC_MFACTOR);
      await flushPromises();

      expect(webex.request).toHaveBeenNthCalledWith(4, {
        ...mockResponse,
        method: 'POST',
        uri: `${mobiusUris.primary[0]}device`,
      });

      expect(retry429Spy).toBeCalledOnceWith(
        failurePayload429One.headers['retry-after'],
        'startFailoverTimer'
      );
      expect(failoverSpy).toBeCalledOnceWith(4, 114);

      expect(infoSpy).toBeCalledWith(`Failing over to backup servers.`, loggerContext);

      expect(webex.request).toHaveBeenNthCalledWith(5, {
        ...mockResponse,
        method: 'POST',
        uri: `${mobiusUris.backup[0]}device`,
      });
      expect(reg.getStatus()).toEqual(RegistrationStatus.ACTIVE);
    });

    it('handle 429 received while failing over to backup server for CC flow', async () => {
      reg.isCCFlow = true;
      jest.useFakeTimers();
      webex.request
        .mockRejectedValueOnce(failurePayload)
        .mockRejectedValueOnce(failurePayload)
        .mockRejectedValueOnce(failurePayload429One)
        .mockResolvedValueOnce(successPayload);

      await reg.triggerRegistration();

      jest.advanceTimersByTime(REG_TRY_BACKUP_TIMER_VAL_IN_SEC * SEC_TO_MSEC_MFACTOR);
      await flushPromises();
      expect(webex.request).toBeCalledTimes(3);
      expect(webex.request).toHaveBeenNthCalledWith(1, {
        ...mockResponse,
        method: 'POST',
        uri: `${mobiusUris.primary[0]}device`,
      });

      expect(webex.request).toHaveBeenNthCalledWith(2, {
        ...mockResponse,
        method: 'POST',
        uri: `${mobiusUris.primary[0]}device`,
      });

      /* Failover to backup server failed with 429, the retryAfter is used to schedule the next attempt with backup server.
       * Interval will be updated with retryAfter as interval calculated is less than the retryAfter.
       */
      expect(webex.request).toHaveBeenNthCalledWith(3, {
        ...mockResponse,
        method: 'POST',
        uri: `${mobiusUris.backup[0]}device`,
      });

      expect(retry429Spy).toBeCalledOnceWith(
        failurePayload429One.headers['retry-after'],
        'startFailoverTimer'
      );
      expect(logSpy).toBeCalledWith(
        `Scheduled retry with backup servers in ${failurePayload429One.headers['retry-after']} seconds.`,
        loggerContext
      );

      webex.request.mockClear();
      jest.advanceTimersByTime(
        Number(failurePayload429One.headers['retry-after']) * SEC_TO_MSEC_MFACTOR
      );
      await flushPromises();

      expect(webex.request).toBeCalledOnceWith({
        ...mockResponse,
        method: 'POST',
        uri: `${mobiusUris.backup[0]}device`,
      });

      expect(reg.getStatus()).toEqual(RegistrationStatus.ACTIVE);
    });

    it('checking the retryAfter exceeding the threshold timers in first attempt itself', async () => {
      reg.isCCFlow = true;
      jest.useFakeTimers();
      jest.spyOn(reg as any, 'getRegRetryInterval').mockReturnValueOnce(40);
      webex.request.mockRejectedValueOnce(failurePayload429Three);

      await reg.triggerRegistration();
      expect(webex.request).toHaveBeenNthCalledWith(1, {
        ...mockResponse,
        method: 'POST',
        uri: `${mobiusUris.primary[0]}device`,
      });

      expect(reg.getStatus()).toEqual(RegistrationStatus.INACTIVE);
      expect(failoverSpy).toBeCalledOnceWith();
      expect(infoSpy).toBeCalledWith(`Failing over to backup servers.`, loggerContext);

      expect(logSpy).not.toBeCalledWith(
        `Scheduled retry with primary in 40 seconds, number of attempts : 1`,
        loggerContext
      );

      expect(logSpy).not.toBeCalledWith(
        `Scheduled retry with primary in ${failurePayload429Three.headers['retry-after']} seconds, number of attempts : 1`,
        loggerContext
      );

      expect(webex.request).toHaveBeenNthCalledWith(2, {
        ...mockResponse,
        method: 'POST',
        uri: `${mobiusUris.backup[0]}device`,
      });
    });

    it('checking the retryAfter exceeding the threshold timers in later attempts', async () => {
      reg.isCCFlow = true;
      jest.useFakeTimers();
      jest
        .spyOn(reg as any, 'getRegRetryInterval')
        .mockReturnValueOnce(39)
        .mockReturnValueOnce(43);
      webex.request
        .mockRejectedValueOnce(failurePayload429One)
        .mockRejectedValueOnce(failurePayload429Four)
        .mockResolvedValueOnce(successPayload);

      await reg.triggerRegistration();
      expect(webex.request).toHaveBeenNthCalledWith(1, {
        ...mockResponse,
        method: 'POST',
        uri: `${mobiusUris.primary[0]}device`,
      });

      expect(reg.getStatus()).toEqual(RegistrationStatus.INACTIVE);
      expect(failoverSpy).toBeCalledOnceWith();

      expect(logSpy).toBeCalledWith(
        `Scheduled retry with primary in ${failurePayload429One.headers['retry-after']} seconds, number of attempts : 1`,
        loggerContext
      );

      failoverSpy.mockClear();
      jest.advanceTimersByTime(
        Number(failurePayload429One.headers['retry-after']) * SEC_TO_MSEC_MFACTOR
      );
      await flushPromises();

      expect(webex.request).toHaveBeenNthCalledWith(2, {
        ...mockResponse,
        method: 'POST',
        uri: `${mobiusUris.primary[0]}device`,
      });
      expect(failoverSpy).toBeCalledOnceWith(2, failurePayload429One.headers['retry-after']);

      expect(logSpy).not.toBeCalledWith(
        `Scheduled retry with primary in 43 seconds, number of attempts : 2`,
        loggerContext
      );

      expect(infoSpy).toBeCalledWith(`Failing over to backup servers.`, loggerContext);

      expect(logSpy).not.toBeCalledWith(
        `Scheduled retry with primary in ${failurePayload429Four.headers['retry-after']} seconds, number of attempts : 2`,
        loggerContext
      );

      expect(infoSpy).toBeCalledWith(`Failing over to backup servers.`, loggerContext);

      expect(webex.request).toHaveBeenNthCalledWith(3, {
        ...mockResponse,
        method: 'POST',
        uri: `${mobiusUris.backup[0]}device`,
      });
      expect(reg.getStatus()).toEqual(RegistrationStatus.ACTIVE);
    });
  });

  describe('restorePreviousRegistration 429 handling tests', () => {
    beforeEach(() => {
      jest.useFakeTimers();
    });

    afterEach(() => {
      jest.clearAllTimers();
      jest.clearAllMocks();
      jest.useRealTimers();
    });

    it('should schedule retry when 429 with retry-after < 60 seconds during reconnect', async () => {
      restartSpy = jest.spyOn(reg, 'restartRegistration');
      reg.setActiveMobiusUrl(mobiusUris.primary[0]);
      const failurePayload429Small = <WebexRequestPayload>(<unknown>{
        statusCode: 429,
        body: RECONNECT_ON_FAILURE_UTIL,
        headers: {
          'retry-after': 30,
        },
      });
      webex.request
        .mockRejectedValueOnce(failurePayload429Small)
        .mockResolvedValueOnce(successPayload);

      await reg.reconnectOnFailure(RECONNECT_ON_FAILURE_UTIL); // This call is being used to set the retry-after value
      // Verify restore is invoked first and retry-after captured before scheduling
      expect(restoreSpy).toBeCalledOnceWith(RECONNECT_ON_FAILURE_UTIL);
      expect(restartSpy).not.toBeCalled();
      expect(reg.retryAfter).toEqual(undefined); // Clear retryAfter after 429 retry

      jest.advanceTimersByTime(40 * SEC_TO_MSEC_MFACTOR);
      await flushPromises();

      expect(restartSpy).toHaveBeenCalledTimes(1);
      expect(restartSpy).toHaveBeenCalledWith(RECONNECT_ON_FAILURE_UTIL);
    });

    it('should try backup servers when 429 with retry-after >= 60 seconds on primary during reconnect', async () => {
      // Setup: Register successfully with primary first
      const attemptRegistrationWithServersSpy = jest.spyOn(reg, 'attemptRegistrationWithServers');
      reg.setActiveMobiusUrl(mobiusUris.primary[0]);
      const failurePayload429Small = <WebexRequestPayload>(<unknown>{
        statusCode: 429,
        body: RECONNECT_ON_FAILURE_UTIL,
        headers: {
          'retry-after': 100,
        },
      });
      webex.request
        .mockRejectedValueOnce(failurePayload429Small)
        .mockResolvedValueOnce(successPayload);

      await reg.reconnectOnFailure(RECONNECT_ON_FAILURE_UTIL); // This call is being used to trigger the retry
      // Verify restore gets invoked, 429 with retry-after is observed and captured
      expect(restoreSpy).toBeCalledOnceWith(RECONNECT_ON_FAILURE_UTIL);
      expect(retry429Spy).toBeCalledOnceWith(100, RECONNECT_ON_FAILURE_UTIL);
      jest.advanceTimersByTime(40 * SEC_TO_MSEC_MFACTOR);
      await flushPromises();

      expect(attemptRegistrationWithServersSpy).toHaveBeenCalledTimes(2);
      expect(attemptRegistrationWithServersSpy).toHaveBeenNthCalledWith(
        1,
        RECONNECT_ON_FAILURE_UTIL,
        [mobiusUris.primary[0]]
      );
      // Immediately try backup servers when retry-after >= 60 seconds on primary
      expect(attemptRegistrationWithServersSpy).toHaveBeenNthCalledWith(
        2,
        RECONNECT_ON_FAILURE_UTIL,
        mobiusUris.backup
      );
      expect(restartSpy).not.toHaveBeenCalledTimes(1);
      expect(restartSpy).not.toHaveBeenCalledWith(RECONNECT_ON_FAILURE_UTIL);
      expect(reg.retryAfter).toEqual(undefined); // Clear retryAfter after 429 retry
    });
    it('should restart registration with primary if we get 429 while on backup', async () => {
      // Setup: Register successfully with primary first
      restartSpy = jest.spyOn(reg, 'restartRegistration');
      const attemptRegistrationWithServersSpy = jest.spyOn(reg, 'attemptRegistrationWithServers');
      reg.setActiveMobiusUrl(mobiusUris.backup[0]);
      const failurePayload429Small = <WebexRequestPayload>(<unknown>{
        statusCode: 429,
        body: RECONNECT_ON_FAILURE_UTIL,
        headers: {
          'retry-after': 100,
        },
      });
      webex.request
        .mockRejectedValueOnce(failurePayload429Small)
        .mockResolvedValueOnce(successPayload)
        .mockRejectedValueOnce(failurePayload429Small)
        .mockResolvedValueOnce(successPayload);

      await reg.reconnectOnFailure(RECONNECT_ON_FAILURE_UTIL); // This call is being used to trigger the retry
      // Verify restore path taken first and 429 handling captured
      expect(restoreSpy).toBeCalledOnceWith(RECONNECT_ON_FAILURE_UTIL);
      expect(retry429Spy).toBeCalledOnceWith(100, RECONNECT_ON_FAILURE_UTIL);
      // No failover scheduling expected in this path
      expect(failoverSpy).not.toBeCalled();
      jest.advanceTimersByTime(40 * SEC_TO_MSEC_MFACTOR);
      await flushPromises();

      expect(attemptRegistrationWithServersSpy).toHaveBeenCalledTimes(2);
      expect(attemptRegistrationWithServersSpy).toHaveBeenNthCalledWith(
        1,
        RECONNECT_ON_FAILURE_UTIL,
        [mobiusUris.backup[0]]
      );
      // Immediately try primary servers when retry-after >= 60 seconds on backup
      expect(restartSpy).toHaveBeenCalledTimes(1);
      expect(restartSpy).toHaveBeenCalledWith(RECONNECT_ON_FAILURE_UTIL);
      expect(attemptRegistrationWithServersSpy).toHaveBeenNthCalledWith(
        2,
        RECONNECT_ON_FAILURE_UTIL,
        [mobiusUris.primary[0]]
      );
    });
  });

  describe('handleConnectionRestoration 429 handling tests', () => {
    beforeEach(() => {
      jest.useFakeTimers();
    });

    afterEach(() => {
      jest.clearAllTimers();
      jest.clearAllMocks();
      jest.useRealTimers();
    });

    it('should schedule retry when 429 with retry-after < 60 seconds during handleConnectionRestoration', async () => {
      reg.setActiveMobiusUrl(mobiusUris.primary[0]);
      const failurePayload429Small = <WebexRequestPayload>(<unknown>{
        statusCode: 429,
        body: RECONNECT_ON_FAILURE_UTIL,
        headers: {
          'retry-after': 30,
        },
      });
      webex.request
        .mockRejectedValueOnce(failurePayload429Small)
        .mockResolvedValueOnce(successPayload)
        .mockRejectedValueOnce(failurePayload429Small)
        .mockResolvedValueOnce(successPayload);

      await reg.handleConnectionRestoration(true);
      expect(restoreSpy).toBeCalledOnceWith(METHODS.HANDLE_CONNECTION_RESTORATION);
      expect(restartSpy).not.toBeCalled();
      expect(reg.retryAfter).toEqual(undefined); // Clear retryAfter after 429 retry

      jest.advanceTimersByTime(40 * SEC_TO_MSEC_MFACTOR);
      await flushPromises();

      expect(restartSpy).toHaveBeenCalledTimes(1);
      expect(restartSpy).toHaveBeenCalledWith(METHODS.HANDLE_CONNECTION_RESTORATION);
    });

    it('should try backup servers when 429 with retry-after >= 60 seconds on primary during handleConnectionRestoration', async () => {
      const attemptRegistrationWithServersSpy = jest.spyOn(reg, 'attemptRegistrationWithServers');
      reg.setActiveMobiusUrl(mobiusUris.primary[0]);
      const failurePayload429Small = <WebexRequestPayload>(<unknown>{
        statusCode: 429,
        body: RECONNECT_ON_FAILURE_UTIL,
        headers: {
          'retry-after': 100,
        },
      });
      webex.request
        .mockRejectedValueOnce(failurePayload429Small)
        .mockResolvedValueOnce(successPayload)
        .mockRejectedValueOnce(failurePayload429Small)
        .mockResolvedValueOnce(successPayload);

      await reg.handleConnectionRestoration(true);
      expect(restoreSpy).toBeCalledOnceWith(METHODS.HANDLE_CONNECTION_RESTORATION);
      expect(retry429Spy).toBeCalledOnceWith(100, METHODS.HANDLE_CONNECTION_RESTORATION);
      jest.advanceTimersByTime(40 * SEC_TO_MSEC_MFACTOR);
      await flushPromises();

      expect(attemptRegistrationWithServersSpy).toHaveBeenCalledTimes(2);
      expect(attemptRegistrationWithServersSpy).toHaveBeenNthCalledWith(
        1,
        METHODS.HANDLE_CONNECTION_RESTORATION,
        [mobiusUris.primary[0]]
      );
      // Immediately try backup servers when retry-after >= 60 seconds on primary
      expect(attemptRegistrationWithServersSpy).toHaveBeenNthCalledWith(
        2,
        METHODS.HANDLE_CONNECTION_RESTORATION,
        mobiusUris.backup
      );
      expect(restartSpy).not.toHaveBeenCalledTimes(1);
      expect(restartSpy).not.toHaveBeenCalledWith(METHODS.HANDLE_CONNECTION_RESTORATION);
    });
  });

  describe('Registration failover tests', () => {
    it('persists failover state in localStorage when primary retry is scheduled', async () => {
      jest.useFakeTimers();
      // Force initial registration to fail to schedule failover
      webex.request.mockRejectedValueOnce(failurePayload);

      expect(reg.getStatus()).toEqual(RegistrationStatus.IDLE);
      await reg.triggerRegistration();

      // A failover timer should be scheduled; verify localStorage contains state
      const key = `wxc-failover-state.${webex.internal.device.userId}`;
      const raw = localStorage.getItem(key);
      expect(raw).toBeTruthy();
      const state = JSON.parse(raw as string);
      expect(state).toEqual(
        expect.objectContaining({
          attempt: 1,
          timeElapsed: 0,
          retryScheduledTime: expect.any(Number),
          serverType: 'primary',
        })
      );
    });

    it('resumes failover from localStorage on triggerRegistration', async () => {
      jest.useFakeTimers();
      const key = `wxc-failover-state.${webex.internal.device.userId}`;
      const now = Math.floor(Date.now() / 1000);
      // Seed a cached state indicating a retry should have already occurred 5s ago
      localStorage.setItem(
        key,
        JSON.stringify({
          attempt: 3,
          timeElapsed: 12,
          retryScheduledTime: now - 5,
          serverType: 'primary',
        })
      );

      const failoverSpy = jest.spyOn(reg as any, 'startFailoverTimer');

      webex.request.mockResolvedValueOnce(successPayload);
      await reg.triggerRegistration();

      expect(failoverSpy).toHaveBeenCalledTimes(1);
      const [attemptArg, timeElapsedArg] = failoverSpy.mock.calls[0];
      expect(attemptArg).toBe(3);
      expect(timeElapsedArg).toBeGreaterThanOrEqual(12);
    });

    it('verify unreachable primary with reachable backup servers', async () => {
      jest.useFakeTimers();
      // try the primary twice and register successfully with backup servers
      webex.request
        .mockRejectedValueOnce(failurePayload)
        .mockRejectedValueOnce(failurePayload)
        .mockResolvedValueOnce(successPayload);

      expect(reg.getStatus()).toEqual(RegistrationStatus.IDLE);
      await reg.triggerRegistration();
      jest.advanceTimersByTime(REG_TRY_BACKUP_TIMER_VAL_IN_SEC * SEC_TO_MSEC_MFACTOR);
      await flushPromises();

      expect(webex.request).toBeCalledTimes(3);
      expect(webex.request).toBeCalledWith({
        ...mockResponse,
        method: 'POST',
        uri: `${mobiusUris.primary[0]}device`,
      });
      expect(webex.request).toBeCalledWith({
        ...mockResponse,
        method: 'POST',
        uri: `${mobiusUris.backup[0]}device`,
      });
      expect(reg.getStatus()).toEqual(RegistrationStatus.ACTIVE);
      /* Active Url must match with the backup url as per the test */
      expect(reg.getActiveMobiusUrl()).toEqual(mobiusUris.backup[0]);
      expect(metricSpy).toHaveBeenNthCalledWith(
        3,
        METRIC_EVENT.REGISTRATION,
        REG_ACTION.REGISTER,
        METRIC_TYPE.BEHAVIORAL,
        FAILOVER_UTIL,
        'BACKUP',
        'webex-js-sdk_06bafdd0-2f9b-4cd7-b438-9c0d95ecec9b_15',
        undefined,
        undefined
      );
    });

    it('cc: verify unreachable primary with reachable backup server', async () => {
      setupRegistration({...MockServiceData, indicator: ServiceIndicator.CONTACT_CENTER});

      jest.useFakeTimers();
      webex.request
        .mockRejectedValueOnce(failurePayload)
        .mockRejectedValueOnce(failurePayload)
        .mockResolvedValueOnce(successPayload);

      expect(reg.getStatus()).toEqual(RegistrationStatus.IDLE);
      await reg.triggerRegistration();
      jest.advanceTimersByTime(REG_TRY_BACKUP_TIMER_VAL_IN_SEC * SEC_TO_MSEC_MFACTOR);
      await flushPromises();

      expect(webex.request).toBeCalledTimes(3);
      expect(webex.request).toBeCalledWith({
        ...ccMockResponse,
        method: 'POST',
        uri: `${mobiusUris.primary[0]}device`,
      });
      expect(webex.request).toBeCalledWith({
        ...ccMockResponse,
        method: 'POST',
        uri: `${mobiusUris.backup[0]}device`,
      });
      expect(reg.getStatus()).toEqual(RegistrationStatus.ACTIVE);
      /* Active Url must match with the backup url as per the test */
      expect(reg.getActiveMobiusUrl()).toEqual(mobiusUris.backup[0]);
    });

    it('verify unreachable primary and backup servers', async () => {
      jest.useFakeTimers();
      // try the primary twice and register successfully with backup servers
      webex.request.mockRejectedValue(failurePayload);

      expect(reg.getStatus()).toEqual(RegistrationStatus.IDLE);
      await reg.triggerRegistration();
      jest.advanceTimersByTime(REG_TRY_BACKUP_TIMER_VAL_IN_SEC * SEC_TO_MSEC_MFACTOR);
      await flushPromises();
      jest.advanceTimersByTime(REG_TRY_BACKUP_TIMER_VAL_IN_SEC * SEC_TO_MSEC_MFACTOR);
      await flushPromises();

      /*
       * 2 calls for primary -> initial and after timer expiry.
       * 2 calls for each backup entry -> 2 * 2 = 4.
       * So a total of 6 calls to webex.request and handleErrors
       */
      expect(webex.request).toBeCalledTimes(6);
      expect(handleErrorSpy).toBeCalledTimes(6);
      expect(webex.request).toBeCalledWith({
        ...mockResponse,
        method: 'POST',
        uri: `${mobiusUris.primary[0]}device`,
      });
      expect(webex.request).toBeCalledWith({
        ...mockResponse,
        method: 'POST',
        uri: `${mobiusUris.backup[0]}device`,
      });
      expect(webex.request).toBeCalledWith({
        ...mockResponse,
        method: 'POST',
        uri: `${mobiusUris.backup[1]}device`,
      });
      expect(reg.getStatus()).toEqual(RegistrationStatus.INACTIVE);
    });
  });

  describe('resumeFailover', () => {
    const failoverKey = `wxc-failover-state.${webex.internal.device.userId}`;

    beforeEach(() => {
      jest.useFakeTimers();
      setupRegistration(MockServiceData);
      localStorage.clear();
    });

    afterEach(() => {
      jest.useRealTimers();
      localStorage.clear();
    });

    it('clears failover cache before resuming', async () => {
      const now = Math.floor(Date.now() / 1000);
      localStorage.setItem(
        failoverKey,
        JSON.stringify({
          attempt: 1,
          timeElapsed: 0,
          retryScheduledTime: now - 2,
          serverType: 'primary',
        })
      );
      const startFailoverSpy = jest
        .spyOn(reg as any, 'startFailoverTimer')
        .mockResolvedValue(undefined);
      jest.spyOn(reg as any, 'isDeviceRegistered').mockReturnValue(false);

      const result = await (reg as any).resumeFailover();

      expect(result).toBe(true);
      expect(localStorage.getItem(failoverKey)).toBeNull();
      expect(startFailoverSpy).toHaveBeenCalledTimes(1);
    });

    it('concurrent resume does not double-start failover', async () => {
      const now = Math.floor(Date.now() / 1000);
      localStorage.setItem(
        failoverKey,
        JSON.stringify({
          attempt: 2,
          timeElapsed: 5,
          retryScheduledTime: now - 1,
          serverType: 'primary',
        })
      );
      const startFailoverSpy = jest
        .spyOn(reg as any, 'startFailoverTimer')
        .mockResolvedValue(undefined);
      jest.spyOn(reg as any, 'isDeviceRegistered').mockReturnValue(false);

      const [first, second] = await Promise.all([
        (reg as any).resumeFailover(),
        (reg as any).resumeFailover(),
      ]);

      expect(startFailoverSpy).toHaveBeenCalledTimes(1);
      const trueCount = [first, second].filter(Boolean).length;
      expect(trueCount).toBe(1);
    });

    it('no cached state returns false', async () => {
      const startFailoverSpy = jest
        .spyOn(reg as any, 'startFailoverTimer')
        .mockResolvedValue(undefined);

      const result = await (reg as any).resumeFailover();

      expect(result).toBe(false);
      expect(startFailoverSpy).not.toHaveBeenCalled();
    });
  });

  describe('Registration failback tests', () => {
    let isPrimaryActiveSpy;
    beforeEach(async () => {
      isPrimaryActiveSpy = jest.spyOn(reg, 'isPrimaryActive');
      isPrimaryActiveSpy.mockReturnValue(true);
      /* keep keepalive as active so that it wont interfere with the failback tests */
      jest.useFakeTimers();
      postRegistrationSpy
        .mockRejectedValueOnce(failurePayload)
        .mockRejectedValueOnce(failurePayload)
        .mockResolvedValueOnce(successPayload);

      await reg.triggerRegistration();

      jest.advanceTimersByTime(REG_TRY_BACKUP_TIMER_VAL_IN_SEC * SEC_TO_MSEC_MFACTOR);
      await flushPromises();
      reg.rehomingIntervalMin = DEFAULT_REHOMING_INTERVAL_MIN;
      reg.rehomingIntervalMax = DEFAULT_REHOMING_INTERVAL_MAX;

      /* These 2 calls to handleErrorSpy are for primary after which it fails over to backup */
      expect(handleErrorSpy).toBeCalledTimes(2);

      /* Active Url must match with the backup url as per the test */
      expect(reg.getActiveMobiusUrl()).toStrictEqual(mobiusUris.backup[0]);
      expect(reg.getStatus()).toEqual(RegistrationStatus.ACTIVE);
    });

    afterEach(() => {
      jest.clearAllTimers();
      jest.clearAllMocks();
    });

    it('verify 429 error with failback to primary after initial registration with backup: Restore failure', async () => {
      // delete should be successful
      global.fetch = jest.fn(() => Promise.resolve({json: () => mockDeleteResponse})) as jest.Mock;

      // Mock to fail twice with 429 (once for executeFailback, once for restorePreviousRegistration)
      postRegistrationSpy
        .mockRejectedValueOnce(failurePayload429Two)
        .mockRejectedValueOnce(failurePayload429Two);

      /* Wait for failback to be triggered. */
      jest.advanceTimersByTime(
        reg.rehomingIntervalMax * MINUTES_TO_SEC_MFACTOR * SEC_TO_MSEC_MFACTOR
      );
      await flushPromises();

      expect(infoSpy).toBeCalledWith(`Attempting failback to primary.`, {
        method: 'executeFailback',
        file: REGISTRATION_FILE,
      });

      jest.advanceTimersByTime(10000);
      await flushPromises();

      expect(retry429Spy).toBeCalledWith(
        failurePayload429Two.headers['retry-after'],
        'executeFailback'
      );
      // After handling 429 during failback, the counter is incremented to 1
      expect(reg.failback429RetryAttempts).toBe(1);
      expect(reg.getStatus()).toBe(RegistrationStatus.INACTIVE);
      expect(restoreSpy).toBeCalledOnceWith(REG_429_RETRY_UTIL);
      // restartRegistration is not called immediately because 429 with retry-after < 60
      // schedules a delayed retry instead
      expect(restartSpy).not.toBeCalled();
      expect(reg.failbackTimer).not.toBe(undefined); // Timer is set in handle429Retry
      expect(reg.rehomingIntervalMin).toBe(DEFAULT_REHOMING_INTERVAL_MIN);
      expect(reg.rehomingIntervalMax).toBe(DEFAULT_REHOMING_INTERVAL_MAX);
    });

    it('verify unsuccessful failback to primary after initial registration with backup: Restore failure', async () => {
      postRegistrationSpy.mockRejectedValue(failurePayload);

      /* Wait for failback to be triggered. */
      jest.advanceTimersByTime(
        reg.rehomingIntervalMax * MINUTES_TO_SEC_MFACTOR * SEC_TO_MSEC_MFACTOR
      );
      await flushPromises();

      expect(infoSpy).toBeCalledWith(`Attempting failback to primary.`, {
        method: 'executeFailback',
        file: REGISTRATION_FILE,
      });
      expect(reg.getStatus()).toBe(RegistrationStatus.INACTIVE);
      expect(restoreSpy).toBeCalledOnceWith(FAILBACK_UTIL);
      expect(reg.getStatus()).toBe(RegistrationStatus.INACTIVE);
      expect(restartSpy).toBeCalledOnceWith(FAILBACK_UTIL);
      expect(reg.rehomingIntervalMin).toBe(DEFAULT_REHOMING_INTERVAL_MIN);
      expect(reg.rehomingIntervalMax).toBe(DEFAULT_REHOMING_INTERVAL_MAX);
    });

    it('verify unsuccessful failback to primary after initial registration with backup: Restore failure with final error', async () => {
      const finalErrorPayload = <WebexRequestPayload>(<unknown>{
        statusCode: 401,
        body: mockPostResponse,
      });
      postRegistrationSpy.mockClear();
      postRegistrationSpy
        .mockRejectedValue(finalErrorPayload)
        .mockRejectedValueOnce(failurePayload);
      /* Wait for failback to be triggered. */
      jest.advanceTimersByTime(
        reg.rehomingIntervalMax * MINUTES_TO_SEC_MFACTOR * SEC_TO_MSEC_MFACTOR
      );
      await flushPromises();

      expect(infoSpy).toBeCalledWith(`Attempting failback to primary.`, {
        method: 'executeFailback',
        file: REGISTRATION_FILE,
      });
      expect(reg.getStatus()).toBe(RegistrationStatus.INACTIVE);
      expect(restoreSpy).toBeCalledOnceWith(FAILBACK_UTIL);
      expect(restartSpy).not.toBeCalled();
      expect(reg.failbackTimer).toBe(undefined);
      expect(reg.rehomingIntervalMin).toBe(DEFAULT_REHOMING_INTERVAL_MIN);
      expect(reg.rehomingIntervalMax).toBe(DEFAULT_REHOMING_INTERVAL_MAX);
    });

    it('verify unsuccessful failback to primary after initial registration with backup: Restore success', async () => {
      postRegistrationSpy.mockRejectedValueOnce(failurePayload).mockResolvedValue(successPayload);

      /* Wait for failback to be triggered. */
      jest.advanceTimersByTime(
        reg.rehomingIntervalMax * MINUTES_TO_SEC_MFACTOR * SEC_TO_MSEC_MFACTOR
      );
      await flushPromises();

      expect(infoSpy).toBeCalledWith(`Attempting failback to primary.`, {
        method: 'executeFailback',
        file: REGISTRATION_FILE,
      });
      /* Active Url should still match backup url */
      expect(reg.getActiveMobiusUrl()).toStrictEqual(mobiusUris.backup[0]);
      expect(reg.getStatus()).toBe(RegistrationStatus.ACTIVE);
      expect(restoreSpy).toBeCalledOnceWith(FAILBACK_UTIL);
      expect(restartSpy).not.toBeCalled();
      expect(reg.rehomingIntervalMin).toBe(DEFAULT_REHOMING_INTERVAL_MIN);
      expect(reg.rehomingIntervalMax).toBe(DEFAULT_REHOMING_INTERVAL_MAX);
    });

    it('verify successful failback to primary after initial registration with backup', async () => {
      postRegistrationSpy.mockResolvedValue(successPayload);

      /* Wait for failback to be triggered. */
      jest.advanceTimersByTime(
        reg.rehomingIntervalMax * MINUTES_TO_SEC_MFACTOR * SEC_TO_MSEC_MFACTOR
      );
      await flushPromises();

      expect(infoSpy).toBeCalledWith(`Attempting failback to primary.`, {
        method: 'executeFailback',
        file: REGISTRATION_FILE,
      });

      /* Active Url must now match with the primary url */
      expect(deregisterSpy).toBeCalledOnceWith();
      expect(reg.getActiveMobiusUrl()).toStrictEqual(mobiusUris.primary[0]);
      expect(reg.getStatus()).toBe(RegistrationStatus.ACTIVE);
      expect(reg.failbackTimer).toBe(undefined);
      expect(restoreSpy).not.toBeCalled();
      expect(reg.rehomingIntervalMin).toBe(mockPostResponse.rehomingIntervalMin);
      expect(reg.rehomingIntervalMax).toBe(mockPostResponse.rehomingIntervalMax);
    });

    it('verify unsuccessful failback attempt due to active call', async () => {
      /** create a new call */
      reg.callManager.createCall();
      expect(Object.keys(reg.callManager.getActiveCalls()).length).toBe(1);

      postRegistrationSpy.mockRejectedValueOnce(failurePayload).mockResolvedValue(successPayload);

      /* Wait for failback to be triggered. */
      jest.advanceTimersByTime(
        reg.rehomingIntervalMax * MINUTES_TO_SEC_MFACTOR * SEC_TO_MSEC_MFACTOR
      );
      await flushPromises();

      expect(infoSpy).toBeCalledWith(
        `Active calls present or primary Mobius is down, deferring failback to next cycle.`,
        {
          method: 'executeFailback',
          file: REGISTRATION_FILE,
        }
      );

      /* Active Url should still match backup url */
      expect(reg.getActiveMobiusUrl()).toStrictEqual(mobiusUris.backup[0]);
      expect(reg.getStatus()).toBe(RegistrationStatus.ACTIVE);
      expect(deregisterSpy).not.toBeCalled();
      expect(restoreSpy).not.toBeCalled();
      expect(restartSpy).not.toBeCalled();

      expect(infoSpy).toBeCalledWith(
        'Active calls present or primary Mobius is down, deferring failback to next cycle.',
        {
          file: REGISTRATION_FILE,
          method: FAILBACK_UTIL,
        }
      );
      expect(reg.rehomingIntervalMin).toBe(DEFAULT_REHOMING_INTERVAL_MIN);
      expect(reg.rehomingIntervalMax).toBe(DEFAULT_REHOMING_INTERVAL_MAX);
    });

    it('verify unsuccessful failback attempt due to primary server being down', async () => {
      isPrimaryActiveSpy.mockReturnValue(false);

      /* Wait for failback to be triggered. */
      jest.advanceTimersByTime(
        reg.rehomingIntervalMax * MINUTES_TO_SEC_MFACTOR * SEC_TO_MSEC_MFACTOR
      );
      await flushPromises();

      expect(infoSpy).toBeCalledWith(
        `Active calls present or primary Mobius is down, deferring failback to next cycle.`,
        {
          method: 'executeFailback',
          file: REGISTRATION_FILE,
        }
      );

      /* Active Url should still match backup url */
      expect(deregisterSpy).not.toBeCalled();
      expect(reg.getActiveMobiusUrl()).toStrictEqual(mobiusUris.backup[0]);
      expect(reg.getStatus()).toBe(RegistrationStatus.ACTIVE);
    });
  });

  // Keep-alive related test cases
  describe('Keep-alive Tests', () => {
    const beforeEachSetupForKeepalive = async () => {
      postRegistrationSpy.mockResolvedValueOnce(successPayload);
      jest.useFakeTimers();
      await reg.triggerRegistration();
      expect(reg.getStatus()).toBe(RegistrationStatus.ACTIVE);
      expect(reg.webWorker).toBeDefined();
    };

    afterEach(() => {
      jest.clearAllTimers();
      jest.clearAllMocks();

      reg.clearKeepaliveTimer();
      reg.reconnectPending = false;
      const calls = Object.values(reg.callManager.getActiveCalls()) as ICall[];

      calls.forEach((call) => {
        call.end();
      });
    });

    it('verify successful keep-alive cases', async () => {
      const postMessageSpy = jest.spyOn(Worker.prototype, 'postMessage');

      await beforeEachSetupForKeepalive();

      expect(reg.webWorker).toBeDefined();
      expect(postMessageSpy).toHaveBeenCalledWith(
        expect.objectContaining({
          type: 'START_KEEPALIVE',
          interval: expect.any(Number),
          retryCountThreshold: expect.any(Number),
        })
      );

      reg.webWorker.onmessage({
        data: {type: 'KEEPALIVE_SUCCESS', statusCode: 200},
      } as MessageEvent);

      expect(lineEmitter).toBeCalledWith(LINE_EVENTS.RECONNECTED);
    });

    it('verify failure keep-alive cases: Retry Success', async () => {
      await beforeEachSetupForKeepalive();

      const worker = reg.webWorker;
      lineEmitter.mockClear();

      const reconnectSpy = jest.spyOn(reg, 'reconnectOnFailure');
      const handle404Spy = jest.spyOn(reg, 'handle404KeepaliveFailure');
      const clearTimerSpy = jest.spyOn(reg, 'clearKeepaliveTimer');
      const clearFailbackSpy = jest.spyOn(reg, 'clearFailbackTimer');

      worker.onmessage({
        data: {type: 'KEEPALIVE_FAILURE', err: {statusCode: 503}, keepAliveRetryCount: 1},
      } as MessageEvent);
      await flushPromises();

      expect(lineEmitter).toHaveBeenCalledWith(LINE_EVENTS.RECONNECTING);
      expect(reg.getStatus()).toBe(RegistrationStatus.ACTIVE);
      expect(lineEmitter).not.toHaveBeenCalledWith(LINE_EVENTS.UNREGISTERED);
      expect(clearTimerSpy).not.toHaveBeenCalled();
      expect(clearFailbackSpy).not.toHaveBeenCalled();
      expect(reconnectSpy).not.toHaveBeenCalled();
      expect(handle404Spy).not.toHaveBeenCalled();

      worker.onmessage({
        data: {type: 'KEEPALIVE_SUCCESS', statusCode: 200},
      } as MessageEvent);

      expect(lineEmitter).toHaveBeenCalledWith(LINE_EVENTS.RECONNECTED);
    });

    it('verify failure keep-alive cases: Restore failure', async () => {
      // Run any necessary setup for keepalive
      await beforeEachSetupForKeepalive();
      const reconnectSpy = jest.spyOn(reg, 'reconnectOnFailure');
      const restoreSpy = jest.spyOn(reg, 'restorePreviousRegistration');
      const restartRegSpy = jest.spyOn(reg, 'restartRegistration');

      // Clear previous event emissions
      lineEmitter.mockClear();

      // Assume registration is active
      expect(reg.getStatus()).toEqual(RegistrationStatus.ACTIVE);

      // Use fake timers to trigger keepalive initialization
      jest.useFakeTimers();
      jest.advanceTimersByTime(mockPostResponse.keepaliveInterval * SEC_TO_MSEC_MFACTOR);

      // Simulate the worker sending a KEEPALIVE_FAILURE message with retry count at threshold.
      const RETRY_COUNT_THRESHOLD = reg.isCCFlow ? 4 : 5;
      const failureEvent = {
        data: {
          type: WorkerMessageType.KEEPALIVE_FAILURE,
          err: {statusCode: 503},
          keepAliveRetryCount: RETRY_COUNT_THRESHOLD,
        },
      };

      reg.webWorker.onmessage(failureEvent);
      await flushPromises();

      expect(reg.getStatus()).toEqual(RegistrationStatus.INACTIVE);
      expect(lineEmitter).toHaveBeenCalledWith(LINE_EVENTS.UNREGISTERED);
      expect(reconnectSpy).toBeCalledOnceWith(RECONNECT_ON_FAILURE_UTIL);
      expect(restoreSpy).toBeCalledOnceWith(RECONNECT_ON_FAILURE_UTIL);
      expect(restartRegSpy).toBeCalledOnceWith(RECONNECT_ON_FAILURE_UTIL);

      jest.useRealTimers();

      expect(warnSpy).toHaveBeenCalledWith(
        'Keep-alive missed 5 times. Status -> 503 ',
        expect.objectContaining({
          file: REGISTRATION_FILE,
          method: 'startKeepaliveTimer',
        })
      );
    });

    it('verify failure keep-alive cases: Restore Success', async () => {
      await beforeEachSetupForKeepalive();
      expect(reg.webWorker).toBeDefined();

      const reconnectSpy = jest.spyOn(reg, 'reconnectOnFailure');
      const url = 'https://mobius-dfw.webex.com/api/v1/calling/web/';

      reg.webWorker.onmessage({
        data: {
          type: WorkerMessageType.KEEPALIVE_FAILURE,
          err: {statusCode: 503},
          keepAliveRetryCount: 5,
        },
      } as MessageEvent);

      jest.advanceTimersByTime(1000);
      await flushPromises();

      expect(reg.webWorker).toBeUndefined();
      expect(reconnectSpy).toBeCalledOnceWith(RECONNECT_ON_FAILURE_UTIL);

      localStorage.clear();
      webex.request.mockResolvedValueOnce(successPayload);
      await reg.triggerRegistration();
      await flushPromises();
      expect(reg.webWorker).toBeDefined();

      reg.webWorker.onmessage({
        data: {type: WorkerMessageType.KEEPALIVE_SUCCESS, statusCode: 200},
      } as MessageEvent);

      // Advance timers and flush any remaining promises.
      jest.advanceTimersByTime(1000);
      await flushPromises();

      expect(reg.getStatus()).toEqual(RegistrationStatus.ACTIVE);
      // reconnectSpy should have been called only once.
      expect(reconnectSpy).toBeCalledTimes(1);
      expect(restoreSpy).toBeCalledOnceWith(RECONNECT_ON_FAILURE_UTIL);
      expect(restartSpy).toBeCalledOnceWith(RECONNECT_ON_FAILURE_UTIL);
      // Active Mobius URL should remain unchanged.
      expect(reg.getActiveMobiusUrl()).toStrictEqual(url);
    });

    it('verify failure followed by recovery of keepalive', async () => {
      await beforeEachSetupForKeepalive();
      expect(reg.getStatus()).toBe(RegistrationStatus.ACTIVE);
      expect(reg.webWorker).toBeDefined();

      webex.request
        .mockRejectedValueOnce(failurePayload)
        .mockRejectedValueOnce(failurePayload)
        .mockResolvedValue(successPayload);

      reg.webWorker.onmessage({
        data: {
          type: WorkerMessageType.KEEPALIVE_FAILURE,
          err: failurePayload,
          keepAliveRetryCount: reg.isCCFlow ? 4 : 5,
        },
      } as MessageEvent);
      await flushPromises();

      expect(reg.webWorker).toBeUndefined();
      expect(handleErrorSpy).toBeCalledTimes(3);

      localStorage.clear();
      await reg.triggerRegistration();
      await flushPromises();
      expect(reg.webWorker).toBeDefined();

      reg.webWorker.onmessage({
        data: {type: WorkerMessageType.KEEPALIVE_SUCCESS, statusCode: 200},
      } as MessageEvent);
      await flushPromises();

      // In a complete failure‐then-recovery scenario, we expect another failure event to have been handled.
      // For that, simulate a second failure event on the new worker.
      reg.webWorker.onmessage({
        data: {
          type: WorkerMessageType.KEEPALIVE_FAILURE,
          err: failurePayload,
          keepAliveRetryCount: reg.isCCFlow ? 4 : 5,
        },
      } as MessageEvent);
      await flushPromises();

      expect(handleErrorSpy).toBeCalledTimes(4);

      // And then re-register successfully:
      await reg.triggerRegistration();
      await flushPromises();
      expect(reg.webWorker).toBeDefined();

      reg.webWorker.onmessage({
        data: {type: WorkerMessageType.KEEPALIVE_SUCCESS, statusCode: 200},
      } as MessageEvent);
      await flushPromises();

      expect(reg.getStatus()).toEqual(RegistrationStatus.ACTIVE);
      expect(reg.webWorker).toBeDefined();
    });

    it('cc: verify failover to backup server after 4 keep alive failure with primary server', async () => {
      // Register with contact center service
      setupRegistration({...MockServiceData, indicator: ServiceIndicator.CONTACT_CENTER});
      await beforeEachSetupForKeepalive();

      webex.request.mockResolvedValueOnce(successPayload);
      await reg.triggerRegistration();

      expect(reg.getStatus()).toEqual(RegistrationStatus.ACTIVE);
      expect(reg.webWorker).toBeDefined();

      // Spy on clearKeepaliveTimer and simulate reconnectOnFailure behavior
      const clearKeepaliveSpy = jest.spyOn(reg, 'clearKeepaliveTimer');
      const reconnectSpy = jest.spyOn(reg, 'reconnectOnFailure');

      // Simulate a KEEPALIVE_FAILURE message from the worker with a retry count equal to threshold (4 for CC)
      reg.webWorker.onmessage({
        data: {
          type: WorkerMessageType.KEEPALIVE_FAILURE,
          err: {statusCode: 503},
          keepAliveRetryCount: 4,
        },
      } as MessageEvent);

      // Wait for any asynchronous actions to complete
      await flushPromises();

      // Verify that the keepalive timer was cleared and reconnectOnFailure was triggered
      expect(clearKeepaliveSpy).toHaveBeenCalled();
      expect(reconnectSpy).toHaveBeenCalledWith(RECONNECT_ON_FAILURE_UTIL);

      // Verify that the active Mobius URL has been updated to the backup server and registration is active
      expect(reg.getActiveMobiusUrl()).toEqual(mobiusUris.backup[0]);
      expect(reg.getStatus()).toEqual(RegistrationStatus.ACTIVE);
    });

    it('verify failure keep-alive case with active call present: Restore Success after call ends', async () => {
      await beforeEachSetupForKeepalive();
      const reconnectSpy = jest.spyOn(reg, 'reconnectOnFailure');
      const restoreSpy = jest.spyOn(reg, 'restorePreviousRegistration');
      const restartRegSpy = jest.spyOn(reg, 'restartRegistration');

      // Simulate an active call.
      reg.callManager.createCall();
      expect(Object.keys(reg.callManager.getActiveCalls()).length).toBe(1);

      const clearTimerSpy = jest.spyOn(reg, 'clearKeepaliveTimer');

      const threshold = reg.isCCFlow ? 4 : 5;

      // Simulate a KEEPALIVE_FAILURE event with a 503 error at threshold.
      const failureEvent = {
        data: {
          type: WorkerMessageType.KEEPALIVE_FAILURE,
          err: {statusCode: 503},
          keepAliveRetryCount: threshold,
        },
      } as MessageEvent;

      reg.webWorker.onmessage(failureEvent);
      await flushPromises();

      // At this point, clearKeepaliveTimer was called so the worker is terminated.
      expect(clearTimerSpy).toHaveBeenCalled();
      expect(reg.webWorker).toBeUndefined();
      expect(reg.getStatus()).toEqual(RegistrationStatus.INACTIVE);
      expect(lineEmitter).lastCalledWith(LINE_EVENTS.UNREGISTERED);
      expect(reg.keepaliveTimer).toStrictEqual(undefined);
      expect(reg.failbackTimer).toStrictEqual(undefined);
      expect(reconnectSpy).toBeCalledOnceWith(RECONNECT_ON_FAILURE_UTIL);
      expect(restoreSpy).not.toBeCalled();
      expect(restartRegSpy).not.toBeCalled();
      expect(reg.reconnectPending).toStrictEqual(true);
      expect(infoSpy).toBeCalledWith(
        'Active call(s) present, deferred reconnect till call cleanup.',
        {file: REGISTRATION_FILE, method: expect.any(String)}
      );

      reconnectSpy.mockClear();

      // Now simulate call cleanup.
      reg.callManager.callCollection = {};
      webex.request.mockResolvedValueOnce(successPayload);

      // Call reconnectOnFailure manually. With no active calls, this should trigger re-registration.
      await reg.reconnectOnFailure(CALLS_CLEARED_HANDLER_UTIL);
      await flushPromises();

      expect(Object.keys(reg.callManager.getActiveCalls()).length).toBe(0);
      // After re-registration, registration status becomes ACTIVE and a new worker is created.
      expect(reg.getStatus()).toEqual(RegistrationStatus.ACTIVE);
      expect(reg.webWorker).toBeDefined();
      expect(reconnectSpy).toBeCalledOnceWith(CALLS_CLEARED_HANDLER_UTIL);
      expect(restoreSpy).toBeCalledOnceWith(CALLS_CLEARED_HANDLER_UTIL);
      expect(restartRegSpy).not.toBeCalled();
      expect(reg.reconnectPending).toStrictEqual(false);
    });

    it('keepalive 404 recovery waits for the shared mutex', async () => {
      await beforeEachSetupForKeepalive();

      /* Defer the re-registration so the recovery cannot complete until it is resolved below. */
      let resolveReRegistration: (value: unknown) => void = () => {};
      const reRegistrationResponse = new Promise((resolve) => {
        resolveReRegistration = resolve;
      });
      webex.request.mockReturnValueOnce(reRegistrationResponse);

      const handle404Spy = jest.spyOn(reg, 'handle404KeepaliveFailure');
      const registerSpy = jest.spyOn(reg, 'attemptRegistrationWithServers');
      lineEmitter.mockClear();

      const release = await reg.mutex.acquire();

      /* Capture the handler promise so its pending state can be asserted against re-registration. */
      let handlerSettled = false;
      const handlerPromise = (
        reg.webWorker.onmessage({
          data: {
            type: WorkerMessageType.KEEPALIVE_FAILURE,
            err: {statusCode: 404},
            keepAliveRetryCount: 1,
          },
        } as MessageEvent) as unknown as Promise<void>
      ).then(() => {
        handlerSettled = true;
      });
      await flushPromises();

      /* While another flow holds the mutex nothing of the terminal handling is applied. */
      expect(reg.getStatus()).toBe(RegistrationStatus.ACTIVE);
      expect(lineEmitter).not.toHaveBeenCalledWith(LINE_EVENTS.UNREGISTERED);
      expect(handle404Spy).not.toHaveBeenCalled();
      expect(registerSpy).not.toHaveBeenCalled();
      expect(handlerSettled).toBe(false);

      release();
      await flushPromises();
      await flushPromises();

      /* The terminal handling now holds the mutex and awaits the re-registration, so a competing
       * acquirer cannot proceed and the handler stays pending until recovery resolves. */
      let competingAcquired = false;
      const competing = reg.mutex.acquire().then((competingRelease) => {
        competingAcquired = true;
        competingRelease();
      });
      await flushPromises();

      expect(handle404Spy).toBeCalledOnceWith(KEEPALIVE_UTIL);
      expect(registerSpy).toBeCalledOnceWith(KEEPALIVE_UTIL);
      expect(lineEmitter).toHaveBeenCalledWith(LINE_EVENTS.UNREGISTERED);
      expect(handlerSettled).toBe(false);
      expect(competingAcquired).toBe(false);

      /* Only once the re-registration resolves may the handler resolve and the mutex free up. */
      resolveReRegistration(successPayload);
      await handlerPromise;
      await competing;
      await flushPromises();

      expect(handlerSettled).toBe(true);
      expect(competingAcquired).toBe(true);
      expect(reg.getStatus()).toBe(RegistrationStatus.ACTIVE);
    });

    it('drops a queued terminal keepalive failure after the worker is replaced', async () => {
      await beforeEachSetupForKeepalive();
      const handle404Spy = jest.spyOn(reg, 'handle404KeepaliveFailure');
      const registerSpy = jest.spyOn(reg, 'attemptRegistrationWithServers');
      lineEmitter.mockClear();

      const worker = reg.webWorker;
      const release = await reg.mutex.acquire();

      worker.onmessage({
        data: {
          type: WorkerMessageType.KEEPALIVE_FAILURE,
          err: {statusCode: 404},
          keepAliveRetryCount: 1,
        },
      } as MessageEvent);
      await flushPromises();

      /* A concurrent re-registration replaces the worker while the failure is queued */
      const replacement = {postMessage: jest.fn(), terminate: jest.fn(), onmessage: null};
      reg.webWorker = replacement;

      release();
      await flushPromises();

      expect(reg.getStatus()).toBe(RegistrationStatus.ACTIVE);
      expect(lineEmitter).not.toHaveBeenCalledWith(LINE_EVENTS.UNREGISTERED);
      expect(handle404Spy).not.toHaveBeenCalled();
      expect(registerSpy).not.toHaveBeenCalled();
      expect(replacement.postMessage).not.toHaveBeenCalled();
      expect(replacement.terminate).not.toHaveBeenCalled();
      expect(reg.webWorker).toBe(replacement);
    });

    it('drops a queued threshold keepalive failure after cleanup cleared the worker', async () => {
      await beforeEachSetupForKeepalive();
      const reconnectSpy = jest.spyOn(reg, 'reconnectOnFailure');
      lineEmitter.mockClear();

      const worker = reg.webWorker;
      const release = await reg.mutex.acquire();

      worker.onmessage({
        data: {
          type: WorkerMessageType.KEEPALIVE_FAILURE,
          err: {statusCode: 503},
          keepAliveRetryCount: reg.isCCFlow ? 4 : 5,
        },
      } as MessageEvent);
      await flushPromises();

      reg.clearKeepaliveTimer();

      release();
      await flushPromises();

      expect(reconnectSpy).not.toHaveBeenCalled();
      expect(lineEmitter).not.toHaveBeenCalledWith(LINE_EVENTS.UNREGISTERED);
    });

    it('checks for keep-alive failure with final error: 404', async () => {
      await beforeEachSetupForKeepalive();
      webex.request.mockResolvedValueOnce(successPayload);
      const reconnectSpy = jest.spyOn(reg, 'reconnectOnFailure');
      const restoreSpy = jest.spyOn(reg, 'restorePreviousRegistration');
      const restartRegSpy = jest.spyOn(reg, 'restartRegistration');
      const clearTimerSpy = jest.spyOn(reg, 'clearKeepaliveTimer');
      const handle404CbSpy = jest.spyOn(reg, 'handle404KeepaliveFailure');
      const registerSpy = jest.spyOn(reg, 'attemptRegistrationWithServers');

      reg.webWorker.onmessage({
        data: {
          type: WorkerMessageType.KEEPALIVE_FAILURE,
          err: {statusCode: 404},
          keepAliveRetryCount: 1,
        },
      } as MessageEvent);

      await flushPromises();

      expect(warnSpy).toBeCalledWith(
        'Keep-alive missed 1 times. Status -> 404 ',
        expect.objectContaining({
          file: REGISTRATION_FILE,
          method: 'startKeepaliveTimer',
        })
      );
      expect(handleErrorSpy).toBeCalledOnceWith(
        {statusCode: 404},
        expect.anything(),
        {
          file: REGISTRATION_FILE,
          method: KEEPALIVE_UTIL,
        },
        expect.anything()
      );

      expect(lineEmitter).toHaveBeenCalledWith(LINE_EVENTS.ERROR, undefined, expect.anything());
      expect(lineEmitter).toHaveBeenCalledWith(LINE_EVENTS.UNREGISTERED);
      expect(clearTimerSpy).toBeCalledTimes(2);
      expect(reconnectSpy).not.toHaveBeenCalled();
      expect(restoreSpy).not.toHaveBeenCalled();
      expect(restartRegSpy).not.toHaveBeenCalled();
      expect(reg.reconnectPending).toStrictEqual(false);

      expect(handle404CbSpy).toBeCalledOnceWith(KEEPALIVE_UTIL);
      expect(registerSpy).toBeCalledOnceWith(KEEPALIVE_UTIL);
    });

    it.each([
      {headerNames: ['retry-after']},
      {headerNames: ['Retry-After']},
      {headerNames: ['retry-after', 'Retry-After']},
    ])('checks for keep-alive failure with 429 and $headerNames', async ({headerNames}) => {
      await beforeEachSetupForKeepalive();
      const keepaliveSpy = jest.spyOn(reg, 'startKeepaliveTimer');
      const postMessageSpy = jest.spyOn(Worker.prototype, 'postMessage');
      const clearTimerSpy = jest.spyOn(reg, 'clearKeepaliveTimer');
      const retry429Spy = jest.spyOn(reg, 'handle429Retry');
      const keepaliveInterval = reg.deviceInfo.keepaliveInterval as number;
      // Choose a retryAfter strictly greater than keepaliveInterval so the
      // adjusted resume delay (retryAfter - keepaliveInterval) is positive and verifiable.
      const retryAfter = keepaliveInterval + 30;
      const headers = Object.fromEntries(
        headerNames.map((name, index) => [name, String(retryAfter - index * 30)])
      );
      const adjustedResumeDelayMs = (retryAfter - keepaliveInterval) * SEC_TO_MSEC_MFACTOR;

      const worker = reg.webWorker;
      jest.spyOn(reg, 'postKeepAlive').mockRejectedValueOnce({statusCode: 429, headers});

      await worker.onmessage({data: {type: WorkerMessageType.SEND_KEEPALIVE}} as MessageEvent);
      const [result] = postMessageSpy.mock.calls.find(
        ([message]) => message.type === WorkerMessageType.KEEPALIVE_RESULT
      );
      expect(result).toEqual({
        type: WorkerMessageType.KEEPALIVE_RESULT,
        err: {
          statusCode: 429,
          headers: {trackingid: undefined, 'retry-after': String(retryAfter)},
          statusText: undefined,
          type: undefined,
        },
      });

      await worker.onmessage({
        data: {
          type: WorkerMessageType.KEEPALIVE_FAILURE,
          err: result.err,
          keepAliveRetryCount: 1,
        },
      } as MessageEvent);
      await flushPromises();

      expect(warnSpy).toBeCalledWith(
        'Keep-alive missed 1 times. Status -> 429 ',
        expect.objectContaining({
          file: REGISTRATION_FILE,
          method: 'startKeepaliveTimer',
        })
      );
      expect(handleErrorSpy).toBeCalledOnceWith(
        result.err,
        expect.anything(),
        {
          file: REGISTRATION_FILE,
          method: KEEPALIVE_UTIL,
        },
        expect.anything()
      );
      expect(retry429Spy).toBeCalledOnceWith(retryAfter, 'startKeepaliveTimer');
      expect(clearTimerSpy).toBeCalledTimes(1);
      expect(reg.reconnectPending).toStrictEqual(false);
      expect(reg.keepaliveTimer).toBe(undefined);
      expect(reg.webWorker).toBeUndefined();

      // Resume timer must NOT fire before the adjusted (retryAfter - keepaliveInterval) interval.
      jest.advanceTimersByTime(adjustedResumeDelayMs - 1);
      await flushPromises();
      expect(keepaliveSpy).not.toBeCalled();
      expect(reg.webWorker).toBeUndefined();

      // Advance the remaining 1ms to hit the exact adjusted timeout; keepalive must resume now.
      jest.advanceTimersByTime(1);
      await flushPromises();

      expect(keepaliveSpy).toBeCalledOnceWith(
        reg.deviceInfo.device?.uri as string,
        keepaliveInterval,
        'UNKNOWN'
      );
      expect(logSpy).toBeCalledWith(`Resuming keepalive after ${retryAfter} seconds`, {
        file: REGISTRATION_FILE,
        method: 'handle429Retry',
      });
      expect(reg.webWorker).toBeDefined();
      expect(postMessageSpy).toHaveBeenCalledWith(
        expect.objectContaining({
          type: 'START_KEEPALIVE',
          interval: expect.any(Number),
          retryCountThreshold: expect.any(Number),
        })
      );
    });

    it.each([
      {
        description: 'retryAfter less than keepaliveInterval -> negative delay fires immediately',
        retryAfterDelta: -10,
      },
      {
        description: 'retryAfter equal to keepaliveInterval -> zero delay fires immediately',
        retryAfterDelta: 0,
      },
    ])(
      'adjusts retry-after with keepaliveInterval on 429 keepalive failure ($description)',
      async ({retryAfterDelta}) => {
        await beforeEachSetupForKeepalive();
        const keepaliveSpy = jest.spyOn(reg, 'startKeepaliveTimer');
        const keepaliveInterval = reg.deviceInfo.keepaliveInterval as number;
        const retryAfter = keepaliveInterval + retryAfterDelta;

        reg.webWorker.onmessage({
          data: {
            type: WorkerMessageType.KEEPALIVE_FAILURE,
            err: {statusCode: 429, headers: {'retry-after': retryAfter}},
            keepAliveRetryCount: 1,
          },
        } as MessageEvent);
        await flushPromises();

        expect(reg.webWorker).toBeUndefined();
        expect(keepaliveSpy).not.toBeCalled();

        // With a non-positive adjusted delay, the timer should fire on the next tick.
        jest.advanceTimersByTime(0);
        await flushPromises();

        expect(keepaliveSpy).toBeCalledOnceWith(
          reg.deviceInfo.device?.uri as string,
          keepaliveInterval,
          'UNKNOWN'
        );
        expect(logSpy).toBeCalledWith(`Resuming keepalive after ${retryAfter} seconds`, {
          file: REGISTRATION_FILE,
          method: 'handle429Retry',
        });
      }
    );

    it('ensure retryAfter is set when 429 occurs during failover retry', async () => {
      await beforeEachSetupForKeepalive();
      // Simulate loss of registration so failover path attempts a new registration
      reg.clearKeepaliveTimer();
      reg.setStatus(RegistrationStatus.INACTIVE);
      const retry429Spy = jest.spyOn(reg, 'handle429Retry');
      // Make the failover interval deterministic and simulate 429 on the failover attempt
      jest.spyOn(reg as any, 'getRegRetryInterval').mockReturnValueOnce(33);
      webex.request.mockRejectedValueOnce(failurePayload429One);

      // Directly schedule the failover attempt
      await (reg as any).startFailoverTimer();

      jest.advanceTimersByTime(33 * SEC_TO_MSEC_MFACTOR);
      await flushPromises();

      expect(retry429Spy).toBeCalledWith(
        failurePayload429One.headers['retry-after'],
        'startFailoverTimer'
      );
      expect((reg as any).retryAfter).toEqual(failurePayload429One.headers['retry-after']);

      jest.useRealTimers();
    });

    it('sets retryAfter when reconnectOnFailure caller receives 429 after keepalive threshold miss', async () => {
      await beforeEachSetupForKeepalive();
      const retry429Spy = jest.spyOn(reg, 'handle429Retry');
      // On reconnectOnFailure(RECONNECT_ON_FAILURE_UTIL) first restore attempt, make registration respond with 429 (retry-after: 20)
      webex.request.mockRejectedValueOnce({
        statusCode: 429,
        body: mockPostResponse,
        headers: {'retry-after': 20},
      });

      // Trigger the keepalive failure at threshold to route to reconnectOnFailure(RECONNECT_ON_FAILURE_UTIL)
      const threshold = reg.isCCFlow ? 4 : 5;
      reg.webWorker.onmessage({
        data: {
          type: WorkerMessageType.KEEPALIVE_FAILURE,
          err: {statusCode: 503},
          keepAliveRetryCount: threshold,
        },
      } as MessageEvent);

      await flushPromises();

      // handle429Retry is called with caller 'reconnectOnFailure' → else branch executes and sets retryAfter
      expect(retry429Spy).toBeCalledOnceWith(20, RECONNECT_ON_FAILURE_UTIL);
      expect(reg.retryAfter).toEqual(undefined); // Clear retryAfter after 429 retry
    });

    describe('409 Conflict on keepalive (session superseded)', () => {
      const conflictError = {statusCode: 409, headers: {trackingid: 'tid-409'}};

      const sendKeepaliveFailure = async (err, keepAliveRetryCount) => {
        reg.webWorker.onmessage({
          data: {
            type: WorkerMessageType.KEEPALIVE_FAILURE,
            err,
            keepAliveRetryCount,
          },
        } as MessageEvent);

        await flushPromises();
      };

      const getSupersededError = (): LineError => {
        const unregisteredCall = lineEmitter.mock.calls.find(
          ([event]) => event === LINE_EVENTS.UNREGISTERED
        );

        return unregisteredCall?.[2];
      };

      it.each([
        {description: 'on the very first keepalive failure', keepAliveRetryCount: 1},
        {description: 'when the retry count already reached the threshold', keepAliveRetryCount: 5},
      ])('stops keepalive without re-registration $description', async ({keepAliveRetryCount}) => {
        await beforeEachSetupForKeepalive();
        const clearTimerSpy = jest.spyOn(reg, 'clearKeepaliveTimer');
        const reconnectSpy = jest.spyOn(reg, 'reconnectOnFailure');
        const registerSpy = jest.spyOn(reg, 'attemptRegistrationWithServers');
        const handle404Spy = jest.spyOn(reg, 'handle404KeepaliveFailure');
        lineEmitter.mockClear();

        await sendKeepaliveFailure(conflictError, keepAliveRetryCount);

        // The 409 is classified by the common registration error handler.
        expect(handleErrorSpy).toHaveBeenCalledWith(
          conflictError,
          expect.anything(),
          {file: REGISTRATION_FILE, method: KEEPALIVE_UTIL},
          expect.objectContaining({sessionSupersededCb: expect.any(Function)})
        );
        expect(warnSpy).toBeCalledWith(
          '409 Conflict: session superseded by another device for this user',
          {file: REGISTRATION_FILE, method: KEEPALIVE_UTIL}
        );
        expect(warnSpy).toBeCalledWith(
          `Stopping keepalive without re-registration, session superseded by another device for this user - keepaliveRetryCount: ${keepAliveRetryCount}`,
          {file: REGISTRATION_FILE, method: METHODS.HANDLE_409_KEEPALIVE_FAILURE}
        );

        // Keepalive is stopped and no further keepalive can be sent.
        expect(clearTimerSpy).toHaveBeenCalled();
        expect(reg.webWorker).toBeUndefined();
        expect(reg.getStatus()).toEqual(RegistrationStatus.INACTIVE);
        expect(reg.failbackTimer).toStrictEqual(undefined);

        // No re-registration of any kind is attempted.
        expect(reconnectSpy).not.toHaveBeenCalled();
        expect(restoreSpy).not.toHaveBeenCalled();
        expect(restartSpy).not.toHaveBeenCalled();
        expect(failoverSpy).not.toHaveBeenCalled();
        expect(registerSpy).not.toHaveBeenCalled();
        expect(handle404Spy).not.toHaveBeenCalled();
        expect(reg.reconnectPending).toStrictEqual(false);
      });

      it('notifies the consumer with a single UNREGISTERED carrying the superseded reason', async () => {
        await beforeEachSetupForKeepalive();
        lineEmitter.mockClear();

        await sendKeepaliveFailure(conflictError, 1);

        expect(
          lineEmitter.mock.calls.filter(([event]) => event === LINE_EVENTS.UNREGISTERED)
        ).toHaveLength(1);
        expect(lineEmitter).not.toHaveBeenCalledWith(LINE_EVENTS.RECONNECTING);
        expect(lineEmitter).toHaveBeenLastCalledWith(
          LINE_EVENTS.UNREGISTERED,
          undefined,
          expect.any(LineError)
        );

        const supersededError = getSupersededError();

        expect(supersededError.getError()).toStrictEqual({
          message: SESSION_SUPERSEDED_MESSAGE,
          type: ERROR_TYPE.SESSION_SUPERSEDED,
          status: RegistrationStatus.INACTIVE,
          context: {file: REGISTRATION_FILE, method: KEEPALIVE_UTIL},
        });
      });

      it('submits the keepalive failure metric and uploads logs', async () => {
        await beforeEachSetupForKeepalive();
        const uploadLogsSpy = jest.spyOn(utils, 'uploadLogs');
        lineEmitter.mockClear();
        metricSpy.mockClear();

        await sendKeepaliveFailure(conflictError, 2);

        expect(metricSpy).toBeCalledOnceWith(
          METRIC_EVENT.KEEPALIVE_ERROR,
          REG_ACTION.KEEPALIVE_FAILURE,
          METRIC_TYPE.BEHAVIORAL,
          METHODS.HANDLE_409_KEEPALIVE_FAILURE,
          'PRIMARY',
          conflictError.headers.trackingid,
          2,
          getSupersededError()
        );
        expect(uploadLogsSpy).toHaveBeenCalled();
      });

      it('closes the Mobius WebSocket when the socket transport is enabled', async () => {
        await beforeEachSetupForKeepalive();
        const apiRequest = APIRequest.getInstance({webex});
        jest.spyOn(apiRequest, 'isSocketEnabled').mockReturnValue(true);
        const disconnectSocketSpy = jest
          .spyOn(apiRequest, 'disconnectFromMobiusSocket')
          .mockResolvedValue();
        lineEmitter.mockClear();

        await sendKeepaliveFailure(conflictError, 1);

        expect(disconnectSocketSpy).toBeCalledOnceWith({
          code: 3050,
          reason: 'done (permanent)',
        });
        expect(lineEmitter).toHaveBeenLastCalledWith(
          LINE_EVENTS.UNREGISTERED,
          undefined,
          expect.any(LineError)
        );
      });

      it('still notifies the consumer when the Mobius WebSocket teardown fails', async () => {
        await beforeEachSetupForKeepalive();
        const apiRequest = APIRequest.getInstance({webex});
        jest.spyOn(apiRequest, 'isSocketEnabled').mockReturnValue(true);
        jest
          .spyOn(apiRequest, 'disconnectFromMobiusSocket')
          .mockRejectedValue(new Error('socket teardown failed'));
        lineEmitter.mockClear();

        await sendKeepaliveFailure(conflictError, 1);

        expect(warnSpy).toHaveBeenCalledWith(
          expect.stringContaining('Mobius socket disconnect failed after session-superseded'),
          {file: REGISTRATION_FILE, method: METHODS.HANDLE_409_KEEPALIVE_FAILURE}
        );
        expect(reg.getStatus()).toEqual(RegistrationStatus.INACTIVE);
        expect(lineEmitter).toHaveBeenLastCalledWith(
          LINE_EVENTS.UNREGISTERED,
          undefined,
          expect.any(LineError)
        );
      });

      it.each([
        {description: '404 device not found', err: {statusCode: 404}},
        {description: '429 too many requests', err: {statusCode: 429, headers: {'retry-after': 5}}},
        {description: '503 service unavailable', err: {statusCode: 503}},
      ])('leaves the existing handling of $description untouched', async ({err}) => {
        await beforeEachSetupForKeepalive();
        const handle409Spy = jest.spyOn(reg, 'handle409KeepaliveFailure');
        lineEmitter.mockClear();
        handleErrorSpy.mockClear();

        await sendKeepaliveFailure(err, 1);

        expect(handle409Spy).not.toHaveBeenCalled();
        expect(handleErrorSpy).toHaveBeenCalledWith(
          err,
          expect.anything(),
          {file: REGISTRATION_FILE, method: KEEPALIVE_UTIL},
          expect.anything()
        );
        expect(lineEmitter).not.toHaveBeenCalledWith(
          LINE_EVENTS.UNREGISTERED,
          undefined,
          expect.anything()
        );
      });

      it('stays terminal when the network recovers after a superseded session', async () => {
        await beforeEachSetupForKeepalive();
        lineEmitter.mockClear();

        await sendKeepaliveFailure(conflictError, 1);

        expect(reg.sessionSuperseded).toStrictEqual(true);
        restoreSpy.mockClear();
        restartSpy.mockClear();

        postRegistrationSpy.mockClear();
        failoverSpy.mockClear();

        const retry = await reg.handleConnectionRestoration(true);

        /* The restoration runs, but every registration attempt it makes is refused at the
         * choke point, so nothing reaches Mobius and no failover is rescheduled. */
        expect(retry).toStrictEqual(false);
        expect(warnSpy).toHaveBeenCalledWith(
          `Session superseded, skipping registration attempt - caller: ${METHODS.HANDLE_CONNECTION_RESTORATION}`,
          {file: REGISTRATION_FILE, method: METHODS.HANDLE_CONNECTION_RESTORATION}
        );
        expect(postRegistrationSpy).not.toHaveBeenCalled();
        expect(restartSpy).not.toHaveBeenCalled();
        expect(failoverSpy).not.toHaveBeenCalled();
        expect(reg.getStatus()).toEqual(RegistrationStatus.INACTIVE);
      });

      it('abandons a restoration that was already queued when the session was superseded', async () => {
        await beforeEachSetupForKeepalive();
        lineEmitter.mockClear();
        postRegistrationSpy.mockClear();
        restartSpy.mockClear();
        failoverSpy.mockClear();

        /* Something else holds the mutex, so the restoration queues behind it having
         * begun while the session was still valid. */
        const release = await reg.mutex.acquire();
        const restoration = reg.handleConnectionRestoration(true);

        await flushPromises();

        /* The 409 cleanup latches without the mutex, so the flip lands mid-wait. */
        reg.sessionSuperseded = true;

        release();

        expect(await restoration).toStrictEqual(false);

        /* The latch flipped after this restoration had already started, so the choke
         * point is what stops it: no device is registered for the dead session. */
        expect(warnSpy).toHaveBeenCalledWith(
          `Session superseded, skipping registration attempt - caller: ${METHODS.HANDLE_CONNECTION_RESTORATION}`,
          {file: REGISTRATION_FILE, method: METHODS.HANDLE_CONNECTION_RESTORATION}
        );
        expect(postRegistrationSpy).not.toHaveBeenCalled();
        expect(restartSpy).not.toHaveBeenCalled();
        expect(failoverSpy).not.toHaveBeenCalled();
      });

      it('stays terminal when all calls are cleared after a superseded session', async () => {
        await beforeEachSetupForKeepalive();
        lineEmitter.mockClear();

        await sendKeepaliveFailure(conflictError, 1);

        postRegistrationSpy.mockClear();
        restartSpy.mockClear();
        failoverSpy.mockClear();

        await reg.reconnectOnFailure(CALLS_CLEARED_HANDLER_UTIL);

        expect(warnSpy).toHaveBeenCalledWith(
          `Session superseded, skipping registration attempt - caller: ${CALLS_CLEARED_HANDLER_UTIL}`,
          {file: REGISTRATION_FILE, method: CALLS_CLEARED_HANDLER_UTIL}
        );
        expect(postRegistrationSpy).not.toHaveBeenCalled();
        expect(restartSpy).not.toHaveBeenCalled();
        expect(failoverSpy).not.toHaveBeenCalled();
        expect(reg.getStatus()).toEqual(RegistrationStatus.INACTIVE);
      });

      it('lets an explicit registration by the consumer clear the superseded state', async () => {
        await beforeEachSetupForKeepalive();
        lineEmitter.mockClear();

        await sendKeepaliveFailure(conflictError, 1);

        expect(reg.sessionSuperseded).toStrictEqual(true);

        postRegistrationSpy.mockResolvedValueOnce(successPayload);
        await reg.triggerRegistration();

        expect(reg.sessionSuperseded).toStrictEqual(false);
        expect(reg.getStatus()).toBe(RegistrationStatus.ACTIVE);
      });

      it('latches the superseded state before waiting on the shared mutex', async () => {
        await beforeEachSetupForKeepalive();
        const worker = reg.webWorker;
        lineEmitter.mockClear();
        postRegistrationSpy.mockClear();

        /* A recovery already holds the mutex, so the 409 cleanup queues behind it. */
        const release = await reg.mutex.acquire();

        const inFlight = worker.onmessage({
          data: {
            type: WorkerMessageType.KEEPALIVE_FAILURE,
            err: conflictError,
            keepAliveRetryCount: 1,
          },
        } as MessageEvent);

        await flushPromises();

        /* The latch and the worker teardown are visible before cleanup has run. */
        expect(reg.sessionSuperseded).toStrictEqual(true);
        expect(reg.webWorker).toBeUndefined();
        expect(lineEmitter).not.toHaveBeenCalledWith(
          LINE_EVENTS.UNREGISTERED,
          undefined,
          expect.anything()
        );

        /* A registration path starting now aborts instead of racing the queued cleanup. */
        const abort = await reg.attemptRegistrationWithServers(FAILOVER_UTIL);

        expect(abort).toStrictEqual(true);
        expect(postRegistrationSpy).not.toHaveBeenCalled();
        expect(warnSpy).toHaveBeenCalledWith(
          `Session superseded, skipping registration attempt - caller: ${FAILOVER_UTIL}`,
          {file: REGISTRATION_FILE, method: FAILOVER_UTIL}
        );

        release();
        await inFlight;
        await flushPromises();

        expect(reg.getStatus()).toEqual(RegistrationStatus.INACTIVE);
      });

      it('discards a 409 delivered by a keepalive worker that has been replaced', async () => {
        await beforeEachSetupForKeepalive();
        const staleWorker = reg.webWorker;
        const staleWorkerPostSpy = jest.spyOn(staleWorker, 'postMessage');
        const handle409Spy = jest.spyOn(reg, 'handle409KeepaliveFailure');
        let failKeepalive;

        jest.spyOn(reg, 'postKeepAlive').mockReturnValue(
          new Promise((_, reject) => {
            failKeepalive = reject;
          })
        );
        lineEmitter.mockClear();

        const inFlight = staleWorker.onmessage({
          data: {type: WorkerMessageType.SEND_KEEPALIVE},
        } as MessageEvent);

        /* A re-registration (failback, connection restoration) swaps the worker while the
         * keepalive of the previous registration is still in flight. */
        const currentWorker = {postMessage: jest.fn(), terminate: jest.fn(), onmessage: null};
        reg.webWorker = currentWorker;

        failKeepalive(conflictError);
        await inFlight;
        await flushPromises();

        expect(staleWorkerPostSpy).not.toHaveBeenCalledWith(
          expect.objectContaining({type: WorkerMessageType.KEEPALIVE_RESULT})
        );
        expect(currentWorker.postMessage).not.toHaveBeenCalled();
        expect(handle409Spy).not.toHaveBeenCalled();
        expect(lineEmitter).not.toHaveBeenCalledWith(
          LINE_EVENTS.UNREGISTERED,
          undefined,
          expect.anything()
        );
      });
    });
  });

  describe('409 Conflict outside the keepalive flow', () => {
    /* The registration flow passes no sessionSupersededCb, so a 409 there is logged and
     * ignored: no consumer event, no registration-error metric, and non-final so the
     * server loop and failover proceed as they would for any non-fatal status. */
    it('ignores a 409 during registration without notifying the consumer', async () => {
      jest.useFakeTimers();
      const conflictPayload = {statusCode: 409, headers: {trackingid: 'tid-reg-409'}};
      webex.request.mockRejectedValue(conflictPayload);
      lineEmitter.mockClear();
      metricSpy.mockClear();

      await reg.triggerRegistration();

      expect(warnSpy).toHaveBeenCalledWith(
        '409 Conflict: ignored, caller does not handle a superseded session',
        {file: REGISTRATION_FILE, method: REGISTRATION_UTIL}
      );

      /* No consumer notification and no registration-error metric on this path. */
      expect(lineEmitter).not.toHaveBeenCalledWith(LINE_EVENTS.UNREGISTERED);
      expect(lineEmitter).not.toHaveBeenCalledWith(LINE_EVENTS.ERROR, undefined, expect.anything());
      expect(metricSpy).not.toHaveBeenCalledWith(
        METRIC_EVENT.REGISTRATION_ERROR,
        REG_ACTION.REGISTER,
        METRIC_TYPE.BEHAVIORAL,
        expect.anything(),
        expect.anything(),
        expect.anything(),
        expect.anything(),
        expect.anything()
      );

      /* Non-final: every server was tried and failover was scheduled. */
      expect(reg.getStatus()).toEqual(RegistrationStatus.INACTIVE);
      expect(reg.sessionSuperseded).toStrictEqual(false);
      expect(failoverSpy).toHaveBeenCalled();
    });
  });

  describe('Primary server status checks', () => {
    it('success: primary server status to be up', async () => {
      const pingSuccessPayload = <WebexRequestPayload>(<unknown>{
        statusCode: 200,
      });
      webex.request.mockResolvedValue(pingSuccessPayload);
      const status = await reg.isPrimaryActive();

      expect(webex.request).toBeCalledWith({
        method: 'GET',
        uri: `https://mobius-dfw.webex.com/api/v1/ping`,
        ...getMockRequestTemplate(),
      });
      expect(status).toEqual(true);
    });

    it('failed: primary server status to be down', async () => {
      const pingFailurePayload = <WebexRequestPayload>(<unknown>{
        statusCode: 500,
      });
      webex.request.mockResolvedValue(pingFailurePayload);
      const status = await reg.isPrimaryActive();

      expect(webex.request).toBeCalledWith({
        method: 'GET',
        uri: `https://mobius-dfw.webex.com/api/v1/ping`,
        ...getMockRequestTemplate(),
      });
      expect(status).toEqual(false);
    });
  });

  describe('handleRegistrationDownEvent tests', () => {
    const registrationDownEvent = {
      type: 'async_event',
      eventId: 'evt-1',
      trackingId: 'tid-1',
      data: {
        eventType: 'registration.down',
        deviceInfo: {
          userId: 'u1',
          device: {deviceId: 'd1', uri: 'https://mobius/device/d1', status: 'ACTIVE'},
        },
      },
    };

    beforeEach(async () => {
      postRegistrationSpy.mockResolvedValueOnce(successPayload);
      await reg.triggerRegistration();
      expect(reg.getStatus()).toBe(RegistrationStatus.ACTIVE);
    });

    afterEach(() => {
      const calls = Object.values(reg.callManager.getActiveCalls()) as ICall[];

      calls.forEach((call) => {
        call.end();
      });
      reg.callManager.callCollection = {};
    });

    it('runs cleanup immediately when no active calls are present (socket disabled)', async () => {
      const clearKeepaliveSpy = jest.spyOn(reg, 'clearKeepaliveTimer');
      const setStatusSpy = jest.spyOn(reg, 'setStatus');
      const disconnectSocketSpy = jest.spyOn(
        APIRequest.getInstance({webex}),
        'disconnectFromMobiusSocket'
      );

      lineEmitter.mockClear();
      expect(Object.keys(reg.callManager.getActiveCalls()).length).toBe(0);

      await reg.handleRegistrationDownEvent(registrationDownEvent as any);

      expect(clearKeepaliveSpy).toHaveBeenCalled();
      expect(setStatusSpy).toHaveBeenCalledWith(RegistrationStatus.INACTIVE);
      expect(reg.getStatus()).toBe(RegistrationStatus.INACTIVE);
      expect(reg.reconnectPending).toBe(false);
      expect(reg.scheduled429Retry).toBe(false);
      expect(reg.failoverImmediately).toBe(false);
      expect(reg.retryAfter).toBeUndefined();
      expect(reg.registerRetry).toBe(false);
      expect(disconnectSocketSpy).not.toHaveBeenCalled();
      /* A registration-down stop has no reason to report to the consumer. */
      expect(lineEmitter).toHaveBeenCalledWith(LINE_EVENTS.UNREGISTERED, undefined, undefined);
    });

    it('ends the active call and still runs cleanup when an active call is present', async () => {
      const clearKeepaliveSpy = jest.spyOn(reg, 'clearKeepaliveTimer');
      const setStatusSpy = jest.spyOn(reg, 'setStatus');

      const activeCall = reg.callManager.createCall() as ICall;
      const endSpy = jest.spyOn(activeCall, 'end');
      expect(Object.keys(reg.callManager.getActiveCalls()).length).toBe(1);

      lineEmitter.mockClear();

      await reg.handleRegistrationDownEvent(registrationDownEvent as any);

      expect(endSpy).toHaveBeenCalledTimes(1);
      expect(clearKeepaliveSpy).toHaveBeenCalled();
      expect(setStatusSpy).toHaveBeenCalledWith(RegistrationStatus.INACTIVE);
      expect(reg.getStatus()).toBe(RegistrationStatus.INACTIVE);
      expect(lineEmitter).toHaveBeenCalledWith(LINE_EVENTS.UNREGISTERED, undefined, undefined);
    });

    it('runs cleanup without calling end when no active call is present on re-invocation', async () => {
      const clearKeepaliveSpy = jest.spyOn(reg, 'clearKeepaliveTimer');
      const setStatusSpy = jest.spyOn(reg, 'setStatus');

      await reg.handleRegistrationDownEvent(registrationDownEvent as any);
      expect(reg.getStatus()).toBe(RegistrationStatus.INACTIVE);
      clearKeepaliveSpy.mockClear();
      setStatusSpy.mockClear();
      lineEmitter.mockClear();

      expect(Object.keys(reg.callManager.getActiveCalls()).length).toBe(0);

      await reg.handleRegistrationDownEvent(registrationDownEvent as any);

      expect(clearKeepaliveSpy).toHaveBeenCalled();
      expect(setStatusSpy).toHaveBeenCalledWith(RegistrationStatus.INACTIVE);
      expect(reg.getStatus()).toBe(RegistrationStatus.INACTIVE);
      expect(lineEmitter).toHaveBeenCalledWith(LINE_EVENTS.UNREGISTERED, undefined, undefined);
    });

    it('disconnects the Mobius WebSocket when socket is enabled', async () => {
      const apiRequest = APIRequest.getInstance({webex});
      jest.spyOn(apiRequest, 'isSocketEnabled').mockReturnValue(true);
      const disconnectSocketSpy = jest
        .spyOn(apiRequest, 'disconnectFromMobiusSocket')
        .mockResolvedValue();

      lineEmitter.mockClear();
      expect(Object.keys(reg.callManager.getActiveCalls()).length).toBe(0);

      await reg.handleRegistrationDownEvent(registrationDownEvent as any);

      expect(disconnectSocketSpy).toHaveBeenCalledWith({
        code: 3050,
        reason: 'done (permanent)',
      });
      expect(reg.getStatus()).toBe(RegistrationStatus.INACTIVE);
      expect(lineEmitter).toHaveBeenCalledWith(LINE_EVENTS.UNREGISTERED, undefined, undefined);
    });

    it('still emits UNREGISTERED when socket disconnect fails', async () => {
      const apiRequest = APIRequest.getInstance({webex});
      jest.spyOn(apiRequest, 'isSocketEnabled').mockReturnValue(true);
      const disconnectSocketSpy = jest
        .spyOn(apiRequest, 'disconnectFromMobiusSocket')
        .mockRejectedValue(new Error('socket teardown failed'));

      lineEmitter.mockClear();

      await reg.handleRegistrationDownEvent(registrationDownEvent as any);

      expect(disconnectSocketSpy).toHaveBeenCalled();
      expect(warnSpy).toHaveBeenCalledWith(
        expect.stringContaining('Mobius socket disconnect failed after registration-down'),
        {file: REGISTRATION_FILE, method: METHODS.HANDLE_REGISTRATION_DOWN_EVENT}
      );
      expect(reg.getStatus()).toBe(RegistrationStatus.INACTIVE);
      expect(lineEmitter).toHaveBeenCalledWith(LINE_EVENTS.UNREGISTERED, undefined, undefined);
    });
  });

  describe('attemptRegistrationWithServers transport alignment', () => {
    let apiRequest: APIRequest;
    let setSocketEnabledSpy: jest.SpyInstance;

    beforeEach(() => {
      apiRequest = APIRequest.getInstance({webex});
      // Keep the actual transport on HTTP (no-op) so the registration flow stays simple;
      // we only assert which boolean the method derives from the server group's URL scheme.
      setSocketEnabledSpy = jest.spyOn(apiRequest, 'setSocketEnabled').mockImplementation(() => {});
      webex.request.mockResolvedValue(successPayload);
    });

    it('enables the WebSocket transport when the server group uses the wss:// scheme', async () => {
      await reg.attemptRegistrationWithServers(REGISTRATION_UTIL, [
        'wss://mobius.example.com/api/v1/calling/web/',
      ]);

      expect(setSocketEnabledSpy).toHaveBeenCalledWith(true);
    });

    it('falls back to the HTTP transport when the server group uses the https:// scheme', async () => {
      await reg.attemptRegistrationWithServers(REGISTRATION_UTIL, [
        'https://mobius.example.com/api/v1/calling/web/',
      ]);

      expect(setSocketEnabledSpy).toHaveBeenCalledWith(false);
    });

    it('does not change the transport when the server group is empty', async () => {
      await reg.attemptRegistrationWithServers(REGISTRATION_UTIL, []);

      expect(setSocketEnabledSpy).not.toHaveBeenCalled();
    });

    it('derives the transport from the first server in the group', async () => {
      await reg.attemptRegistrationWithServers(REGISTRATION_UTIL, [
        'wss://primary.example.com/api/v1/calling/web/',
        'https://backup.example.com/api/v1/calling/web/',
      ]);

      expect(setSocketEnabledSpy).toHaveBeenCalledWith(true);
    });
  });

  describe('reconnectOnFailure', () => {
    const RETRY_COUNT_THRESHOLD = 5;

    const beforeEachSetupForKeepalive = async () => {
      postRegistrationSpy.mockResolvedValueOnce(successPayload);
      jest.useFakeTimers();
      await reg.triggerRegistration();
      expect(reg.getStatus()).toBe(RegistrationStatus.ACTIVE);
      expect(reg.webWorker).toBeDefined();
    };

    afterEach(() => {
      jest.clearAllTimers();
      jest.clearAllMocks();
      jest.useRealTimers();
      reg.clearKeepaliveTimer();
      reg.reconnectPending = false;
    });

    it('keepalive-failure reconnect runs under the mutex', async () => {
      await beforeEachSetupForKeepalive();
      lineEmitter.mockClear();

      const reconnectSpy = jest.spyOn(reg, 'reconnectOnFailure');
      const release = await reg.mutex.acquire();

      const failureEvent = {
        data: {
          type: WorkerMessageType.KEEPALIVE_FAILURE,
          err: {statusCode: 503},
          keepAliveRetryCount: RETRY_COUNT_THRESHOLD,
        },
      };

      reg.webWorker.onmessage(failureEvent);
      await flushPromises();

      /* While the mutex is held by another flow nothing of the terminal handling is applied */
      expect(reg.getStatus()).toBe(RegistrationStatus.ACTIVE);
      expect(lineEmitter).not.toHaveBeenCalledWith(LINE_EVENTS.UNREGISTERED);
      expect(reconnectSpy).not.toHaveBeenCalled();

      release();
      await flushPromises();

      expect(lineEmitter).toHaveBeenCalledWith(LINE_EVENTS.UNREGISTERED);
      expect(reconnectSpy).toBeCalledOnceWith(RECONNECT_ON_FAILURE_UTIL);
    });

    it('reconnect still defers with active calls', async () => {
      await beforeEachSetupForKeepalive();
      lineEmitter.mockClear();

      jest.spyOn(reg.callManager, 'getActiveCalls').mockReturnValue({
        'call-1': {} as ICall,
      });

      const failureEvent = {
        data: {
          type: WorkerMessageType.KEEPALIVE_FAILURE,
          err: {statusCode: 503},
          keepAliveRetryCount: RETRY_COUNT_THRESHOLD,
        },
      };

      reg.webWorker.onmessage(failureEvent);
      await flushPromises();

      expect(reg.reconnectPending).toBe(true);
      expect(reg.isReconnectPending()).toBe(true);
    });
  });
});
