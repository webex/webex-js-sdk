import 'jsdom-global/register';
import WebCallingService from '../../../../src/services/WebCallingService';
import {
  createClient,
  createMicrophoneStream,
  ICallingClient,
  ILine,
  LINE_EVENTS,
  CALL_EVENT_KEYS,
  CALLING_CLIENT_EVENT_KEYS,
  LocalMicrophoneStream,
} from '@webex/calling';
import {VOICE_CONNECTION_STATUS, WebexSDK} from '../../../../src/types';
import {VOICE_CONNECTION_EVENTS} from '../../../../src/services/config/types';
import LoggerProxy from '../../../../src/logger-proxy';
import {TIMEOUT_DURATION, WEB_CALLING_SERVICE_FILE} from '../../../../src/constants';
jest.mock('@webex/calling');

jest.mock('../../../../src/logger-proxy', () => ({
  __esModule: true,
  default: {
    log: jest.fn(),
    error: jest.fn(),
    info: jest.fn(),
    initialize: jest.fn(),
  },
}));

describe('WebCallingService', () => {
  let webex: WebexSDK;
  let callingClient: ICallingClient;
  let line: ILine;
  let webRTCCalling: WebCallingService;
  let mockCall;
  let microphoneStream: LocalMicrophoneStream;

  const deferred = <T,>() => {
    let resolve: (value: T) => void;
    const promise = new Promise<T>((resolvePromise) => {
      resolve = resolvePromise;
    });

    return {promise, resolve};
  };

  const setBrowserVoiceRequired = () => {
    webRTCCalling.setLoginOption('BROWSER');
    webRTCCalling.setBrowserVoiceRequired(true);
  };

  const registerLineImmediately = (
    deviceInfo = {mobiusDeviceId: 'device123'},
    onEvent?: (event, handler) => void
  ) => {
    line = callingClient.getLines().line1 as ILine;
    return jest.spyOn(line, 'on').mockImplementation((event, handler) => {
      onEvent?.(event, handler);
      if (event === LINE_EVENTS.REGISTERED) {
        handler(deviceInfo);
      }
    });
  };

  const getHandler = (emitter, event) =>
    emitter.on.mock.calls.find(([registeredEvent]) => registeredEvent === event)?.[1];

  const createEmitter = () => {
    const handlers = new Map<string, Array<(...args: any[]) => void>>();
    const emitter = {
      on: jest.fn((event: string, handler: (...args: any[]) => void) => {
        handlers.set(event, [...(handlers.get(event) ?? []), handler]);
      }),
      off: jest.fn((event: string, handler: (...args: any[]) => void) => {
        handlers.set(
          event,
          (handlers.get(event) ?? []).filter((registeredHandler) => registeredHandler !== handler)
        );
      }),
      emit: (event: string, ...args: any[]) => {
        (handlers.get(event) ?? []).forEach((handler) => handler(...args));
      },
      handlers,
    };

    return emitter;
  };

  beforeEach(() => {
    webex = {
      logger: {
        log: jest.fn(),
        error: jest.fn(),
        info: jest.fn(),
      },
      internal: {
        services: {
          waitForCatalog: jest.fn().mockResolvedValue(undefined),
          get: jest.fn(),
        },
      },
    } as unknown as WebexSDK;

    callingClient = {
      on: jest.fn(),
      off: jest.fn(),
      isMobiusSocketConnected: jest.fn().mockReturnValue(false),
      getLines: jest.fn().mockReturnValue({
        line1: {
          on: jest.fn(),
          off: jest.fn(),
          register: jest.fn(),
          deregister: jest.fn(),
        },
      }),
    } as unknown as ICallingClient;

    microphoneStream = {stop: jest.fn()} as unknown as LocalMicrophoneStream;
    (createMicrophoneStream as jest.Mock).mockResolvedValue(microphoneStream);
    (createClient as jest.Mock).mockResolvedValue(callingClient);

    webRTCCalling = new WebCallingService(webex);

    mockCall = {
      on: jest.fn(),
      off: jest.fn(),
      answer: jest.fn(),
      mute: jest.fn(),
      isMuted: jest.fn().mockReturnValue(true),
      end: jest.fn(),
      getCallId: jest.fn().mockReturnValue('call-id-123'),
    };

    // Set the private call property through type assertion for testing
    (webRTCCalling as any).call = mockCall;
  });

  afterEach(() => {
    jest.resetAllMocks();
    jest.useRealTimers();
  });

  describe('registerWebCallingLine', () => {
    it('should not require browser voice until local registration is enabled', () => {
      webRTCCalling.setLoginOption('BROWSER');

      expect(webRTCCalling.getVoiceConnectionState()).toEqual({
        status: VOICE_CONNECTION_STATUS.NOT_REQUIRED,
        lineStatus: 'unknown',
        mobiusSocketStatus: 'unknown',
      });

      webRTCCalling.setBrowserVoiceRequired(true);

      expect(webRTCCalling.getVoiceConnectionState().status).toBe(
        VOICE_CONNECTION_STATUS.UNAVAILABLE
      );
    });

    it('should register the web calling line successfully', async () => {
      setBrowserVoiceRequired();
      webex.internal.services.get.mockReturnValue(undefined); // this is to test fallback to default rtms domain
      line = callingClient.getLines().line1 as ILine;
      const deviceInfo = {
        mobiusDeviceId: 'device123',
        status: 'registered',
        setError: jest.fn(),
        getError: jest.fn(),
        type: 'line',
        id: 'line1',
      };

      const capture = deferred<LocalMicrophoneStream>();
      const captureStarted = deferred<void>();
      const initialization = deferred<ICallingClient>();
      const initializationStarted = deferred<void>();
      const registrationStarted = deferred<void>();
      (createMicrophoneStream as jest.Mock).mockImplementation(() => {
        captureStarted.resolve();
        return capture.promise;
      });
      (createClient as jest.Mock).mockImplementation(() => {
        initializationStarted.resolve();
        return initialization.promise;
      });
      const lineOnSpy = jest.spyOn(line, 'on');
      line.register.mockImplementation(() => registrationStarted.resolve());
      const registration = webRTCCalling.registerWebCallingLine();
      await captureStarted.promise;
      expect(createMicrophoneStream).toHaveBeenCalledWith();
      expect(createClient).not.toHaveBeenCalled();

      capture.resolve(microphoneStream);
      await initializationStarted.promise;
      expect(microphoneStream.stop).not.toHaveBeenCalled();

      initialization.resolve(callingClient);
      await registrationStarted.promise;
      expect(microphoneStream.stop).not.toHaveBeenCalled();
      line.on.mock.calls
        .filter(([event]) => event === LINE_EVENTS.REGISTERED)
        .forEach(([, handler]) => handler(deviceInfo));
      await expect(registration).resolves.toBeUndefined();

      expect(webRTCCalling.getVoiceConnectionState()).toEqual({
        status: VOICE_CONNECTION_STATUS.READY,
        lineStatus: 'registered',
        mobiusSocketStatus: 'not-in-use',
      });

      expect(createClient).toHaveBeenCalledWith(webex, {
        localAudioStream: microphoneStream,
        logger: {
          level: 'info',
        },
        serviceData: {
          indicator: 'contactcenter',
          domain: 'rtw.prod-us1.rtmsprod.net',
        },
      });
      expect(lineOnSpy).toHaveBeenCalledWith(LINE_EVENTS.REGISTERED, expect.any(Function));
      expect(line.register).toHaveBeenCalledTimes(1);
      expect(microphoneStream.stop).toHaveBeenCalledTimes(1);
      expect(LoggerProxy.log).toHaveBeenCalledWith(
        `WxCC-SDK: Desktop registered successfully, mobiusDeviceId: ${deviceInfo.mobiusDeviceId}`,
        {method: 'registerWebCallingLine', module: WEB_CALLING_SERVICE_FILE}
      );
    }, 20000); // Increased timeout to 20 seconds

    it.each(['rejected', 'missing'])('registers when microphone capture is %s', async (capture) => {
      if (capture === 'rejected') {
        (createMicrophoneStream as jest.Mock).mockRejectedValue(new Error('Permission denied'));
      } else {
        (createMicrophoneStream as jest.Mock).mockResolvedValue(undefined);
      }
      registerLineImmediately();

      await expect(webRTCCalling.registerWebCallingLine()).resolves.toBeUndefined();

      expect(createClient).toHaveBeenCalledWith(webex, {
        logger: {level: 'info'},
        serviceData: {indicator: 'contactcenter', domain: 'rtw.prod-us1.rtmsprod.net'},
      });
      expect((createClient as jest.Mock).mock.calls[0][1]).not.toHaveProperty('localAudioStream');
      expect(line.register).toHaveBeenCalledTimes(1);
    });

    it.each(['success', 'failure'])('preserves registration %s if stream cleanup throws', async (outcome) => {
      const error = new Error('Initialization failed');
      (microphoneStream.stop as jest.Mock).mockImplementation(() => {
        throw new Error('Stream cleanup failed');
      });
      if (outcome === 'success') {
        registerLineImmediately();
      } else {
        (createClient as jest.Mock).mockRejectedValue(error);
      }

      const registration = webRTCCalling.registerWebCallingLine();
      if (outcome === 'success') {
        await expect(registration).resolves.toBeUndefined();
      } else {
        await expect(registration).rejects.toBe(error);
      }
      expect(microphoneStream.stop).toHaveBeenCalledTimes(1);
      expect(LoggerProxy.error).toHaveBeenCalledWith(
        'Failed to release registration microphone stream: Error: Stream cleanup failed',
        {module: WEB_CALLING_SERVICE_FILE, method: 'registerWebCallingLine'}
      );
    });

    it.each(['deregistration', 'new registration'])(
      'releases late capture after %s without creating a stale client',
      async (supersession) => {
        const capture = deferred<LocalMicrophoneStream>();
        const captureStarted = deferred<void>();
        (createMicrophoneStream as jest.Mock).mockImplementationOnce(() => {
          captureStarted.resolve();
          return capture.promise;
        });
        const firstRegistration = webRTCCalling.registerWebCallingLine();
        await captureStarted.promise;
        if (supersession === 'deregistration') {
          await webRTCCalling.deregisterWebCallingLine();
        } else {
          (createMicrophoneStream as jest.Mock).mockResolvedValueOnce(undefined);
          registerLineImmediately();
          await webRTCCalling.registerWebCallingLine();
        }
        const currentState = webRTCCalling.getVoiceConnectionState();
        const clientCreations = supersession === 'deregistration' ? 0 : 1;

        capture.resolve(microphoneStream);
        await expect(firstRegistration).resolves.toBeUndefined();

        expect(microphoneStream.stop).toHaveBeenCalledTimes(1);
        expect(createClient).toHaveBeenCalledTimes(clientCreations);
        expect(webRTCCalling.getVoiceConnectionState()).toEqual(currentState);
      }
    );

    it('releases superseded initialization audio without stopping the newer registration audio', async () => {
      const initialization = deferred<ICallingClient>();
      const initializationStarted = deferred<void>();
      (createClient as jest.Mock).mockImplementationOnce(() => {
        initializationStarted.resolve();
        return initialization.promise;
      });
      const firstRegistration = webRTCCalling.registerWebCallingLine();
      await initializationStarted.promise;
      const newerStream = {stop: jest.fn()} as unknown as LocalMicrophoneStream;
      (createMicrophoneStream as jest.Mock).mockResolvedValueOnce(newerStream);
      const registrationStarted = deferred<void>();
      line = callingClient.getLines().line1 as ILine;
      line.register.mockImplementation(() => {
        registrationStarted.resolve();
      });
      const nextRegistration = webRTCCalling.registerWebCallingLine();
      await registrationStarted.promise;
      expect(microphoneStream.stop).toHaveBeenCalledTimes(1);
      expect(newerStream.stop).not.toHaveBeenCalled();

      const staleLine = {deregister: jest.fn()};
      initialization.resolve({getLines: () => ({staleLine})} as unknown as ICallingClient);
      await expect(firstRegistration).resolves.toBeUndefined();
      expect(staleLine.deregister).toHaveBeenCalledTimes(1);
      expect(microphoneStream.stop).toHaveBeenCalledTimes(1);
      expect(newerStream.stop).not.toHaveBeenCalled();

      line.on.mock.calls
        .filter(([event]) => event === LINE_EVENTS.REGISTERED)
        .forEach(([, handler]) => handler({mobiusDeviceId: 'device123'}));
      await expect(nextRegistration).resolves.toBeUndefined();
      expect(newerStream.stop).toHaveBeenCalledTimes(1);
    });

    it('retires the previous registration before registering a new calling client', async () => {
      const firstLine = Object.assign(createEmitter(), {
        register: jest.fn(),
        deregister: jest.fn().mockResolvedValue(undefined),
      });
      const secondLine = Object.assign(createEmitter(), {
        register: jest.fn(),
        deregister: jest.fn().mockResolvedValue(undefined),
      });
      const firstClient = {
        ...createEmitter(),
        isMobiusSocketConnected: jest.fn().mockReturnValue(false),
        getLines: jest.fn().mockReturnValue({line1: firstLine}),
      };
      const secondClient = {
        ...createEmitter(),
        isMobiusSocketConnected: jest.fn().mockReturnValue(false),
        getLines: jest.fn().mockReturnValue({line1: secondLine}),
      };

      (createClient as jest.Mock)
        .mockResolvedValueOnce(firstClient)
        .mockResolvedValueOnce(secondClient);
      firstLine.register.mockImplementation(() =>
        firstLine.emit(LINE_EVENTS.REGISTERED, firstLine)
      );
      secondLine.register.mockImplementation(() =>
        secondLine.emit(LINE_EVENTS.REGISTERED, secondLine)
      );
      setBrowserVoiceRequired();

      await webRTCCalling.registerWebCallingLine();
      const staleRegisteredHandler = firstLine.handlers.get(LINE_EVENTS.REGISTERED)?.[0];
      await webRTCCalling.registerWebCallingLine();

      const currentState = webRTCCalling.getVoiceConnectionState();
      expect(firstLine.deregister).toHaveBeenCalledTimes(1);
      expect([...firstLine.handlers.values()].every((handlers) => handlers.length === 0)).toBe(
        true
      );
      expect([...firstClient.handlers.values()].every((handlers) => handlers.length === 0)).toBe(
        true
      );

      firstLine.emit(LINE_EVENTS.ERROR, {status: 'error', message: 'stale line error'});
      firstLine.emit(LINE_EVENTS.REGISTERED, firstLine);
      firstClient.emit(CALLING_CLIENT_EVENT_KEYS.MOBIUS_SOCKET_DISCONNECTED, {reason: 'transient'});
      staleRegisteredHandler?.(firstLine);

      expect(webRTCCalling.getVoiceConnectionState()).toEqual(currentState);
      expect(secondLine.register).toHaveBeenCalledTimes(1);
    });

    it('ignores a register rejection after its line has been superseded', async () => {
      const firstLine = Object.assign(createEmitter(), {
        register: jest.fn(),
        deregister: jest.fn().mockResolvedValue(undefined),
      });
      const secondLine = Object.assign(createEmitter(), {
        register: jest.fn(),
        deregister: jest.fn().mockResolvedValue(undefined),
      });
      const firstClient = {
        ...createEmitter(),
        isMobiusSocketConnected: jest.fn().mockReturnValue(false),
        getLines: jest.fn().mockReturnValue({line1: firstLine}),
      };
      const secondClient = {
        ...createEmitter(),
        isMobiusSocketConnected: jest.fn().mockReturnValue(false),
        getLines: jest.fn().mockReturnValue({line1: secondLine}),
      };
      let registerStartedResolve = jest.fn();
      const registerStarted = new Promise<void>((resolve) => {
        registerStartedResolve = resolve;
      });
      let rejectFirstRegister = jest.fn();
      const firstRegisterPromise = new Promise<void>((_resolve, reject) => {
        rejectFirstRegister = reject;
      });

      (createClient as jest.Mock)
        .mockResolvedValueOnce(firstClient)
        .mockResolvedValueOnce(secondClient);
      firstLine.register.mockImplementation(() => {
        registerStartedResolve();

        return firstRegisterPromise;
      });
      secondLine.register.mockImplementation(() =>
        secondLine.emit(LINE_EVENTS.REGISTERED, secondLine)
      );
      setBrowserVoiceRequired();

      const firstRegistration = webRTCCalling.registerWebCallingLine();
      await registerStarted;
      await webRTCCalling.registerWebCallingLine();
      await firstRegistration;
      const currentState = webRTCCalling.getVoiceConnectionState();

      rejectFirstRegister(new Error('superseded registration failed'));
      await firstRegisterPromise.catch(() => undefined);

      expect(webRTCCalling.getVoiceConnectionState()).toEqual(currentState);
      expect(currentState.status).toBe(VOICE_CONNECTION_STATUS.READY);
    });

    it('should register WebCallingLine with custom rtms url', async () => {
      webex.internal.services.get.mockReturnValue('sip://rtw.prod-us2.rtmsprod.net');

      line = callingClient.getLines().line1 as ILine;
      const deviceInfo = {
        mobiusDeviceId: 'device123',
        status: 'registered',
        setError: jest.fn(),
        getError: jest.fn(),
        type: 'line',
        id: 'line1',
      };

      const lineOnSpy = registerLineImmediately(deviceInfo);
      await expect(webRTCCalling.registerWebCallingLine()).resolves.toBeUndefined();
      expect(createClient).toHaveBeenCalledWith(webex, {
        localAudioStream: microphoneStream,
        logger: {
          level: 'info',
        },
        serviceData: {
          indicator: 'contactcenter',
          domain: 'rtw.prod-us2.rtmsprod.net',
        },
      });
      expect(lineOnSpy).toHaveBeenCalledWith(LINE_EVENTS.REGISTERED, expect.any(Function));
      expect(line.register).toHaveBeenCalled();
      expect(microphoneStream.stop).toHaveBeenCalledTimes(1);
      expect(LoggerProxy.log).toHaveBeenCalledWith(
        `WxCC-SDK: Desktop registered successfully, mobiusDeviceId: ${deviceInfo.mobiusDeviceId}`,
        {method: 'registerWebCallingLine', module: WEB_CALLING_SERVICE_FILE}
      );
    }, 20000); // Increased timeout to 20 seconds

    it('should handle error when invalid rtms url is provided', async () => {
      webex.internal.services.get.mockReturnValue('invalid-url');

      line = callingClient.getLines().line1 as ILine;
      const deviceInfo = {
        mobiusDeviceId: 'device123',
        status: 'registered',
        setError: jest.fn(),
        getError: jest.fn(),
        type: 'line',
        id: 'line1',
      };

      const lineOnSpy = registerLineImmediately(deviceInfo);
      await expect(webRTCCalling.registerWebCallingLine()).resolves.toBeUndefined();
      expect(createClient).toHaveBeenCalledWith(webex, {
        localAudioStream: microphoneStream,
        logger: {
          level: 'info',
        },
        serviceData: {
          indicator: 'contactcenter',
          domain: 'rtw.prod-us1.rtmsprod.net',
        },
      });
      expect(lineOnSpy).toHaveBeenCalledWith(LINE_EVENTS.REGISTERED, expect.any(Function));
      expect(line.register).toHaveBeenCalled();
      expect(LoggerProxy.error).toHaveBeenCalledWith(
        `Invalid URL from u2c catalogue: invalid-url so falling back to default domain`,
        {module: WEB_CALLING_SERVICE_FILE, method: 'getRTMSDomain'}
      );
    });

    it('should fall back to default domain for a non-allow-listed catalog RTMS host', async () => {
      webex.internal.services.get.mockReturnValue('wss://evil.attacker.com');

      line = callingClient.getLines().line1 as ILine;
      const deviceInfo = {
        mobiusDeviceId: 'device123',
        status: 'registered',
        setError: jest.fn(),
        getError: jest.fn(),
        type: 'line',
        id: 'line1',
      };

      const lineOnSpy = registerLineImmediately(deviceInfo);
      await expect(webRTCCalling.registerWebCallingLine()).resolves.toBeUndefined();
      expect(createClient).toHaveBeenCalledWith(webex, {
        localAudioStream: microphoneStream,
        logger: {
          level: 'info',
        },
        serviceData: {
          indicator: 'contactcenter',
          domain: 'rtw.prod-us1.rtmsprod.net',
        },
      });
      expect(lineOnSpy).toHaveBeenCalledWith(LINE_EVENTS.REGISTERED, expect.any(Function));
      expect(line.register).toHaveBeenCalled();
      expect(LoggerProxy.error).toHaveBeenCalledWith(
        'Non-allow-listed RTMS host from u2c catalogue: evil.attacker.com so falling back to default domain',
        {module: WEB_CALLING_SERVICE_FILE, method: 'getRTMSDomain'}
      );
    });

    it('should reject if registration times out', async () => {
      setBrowserVoiceRequired();
      line = callingClient.getLines().line1 as ILine;
      jest.useFakeTimers();
      let notifyRegistrationStarted: () => void;
      const registrationStarted = new Promise<void>((resolve) => {
        notifyRegistrationStarted = resolve;
      });
      line.register.mockImplementation(notifyRegistrationStarted);
      const promise = webRTCCalling.registerWebCallingLine();
      await registrationStarted;
      jest.advanceTimersByTime(TIMEOUT_DURATION);

      await expect(promise).rejects.toThrow('WebCallingService Registration timed out');
      expect(microphoneStream.stop).toHaveBeenCalledTimes(1);
      expect(webRTCCalling.getVoiceConnectionState()).toEqual({
        status: VOICE_CONNECTION_STATUS.UNAVAILABLE,
        lineStatus: 'error',
        mobiusSocketStatus: 'not-in-use',
        reason: 'REGISTRATION_TIMEOUT',
        retryable: true,
      });
    });

    it.each(['initialization', 'line event', 'register'])('preserves %s errors', async (failure) => {
      setBrowserVoiceRequired();
      line = callingClient.getLines().line1 as ILine;
      const error = new Error('Registration failed');
      if (failure === 'initialization') {
        (createClient as jest.Mock).mockRejectedValue(error);
      } else if (failure === 'line event') {
        line.register.mockImplementation(() => getHandler(line, LINE_EVENTS.ERROR)(error));
      } else {
        line.register.mockRejectedValue(error);
      }

      const registration = webRTCCalling.registerWebCallingLine();

      await expect(registration).rejects.toBe(error);

      expect(microphoneStream.stop).toHaveBeenCalledTimes(1);
      expect(webRTCCalling.getVoiceConnectionState()).toEqual({
        status: VOICE_CONNECTION_STATUS.UNAVAILABLE,
        lineStatus: 'error',
        mobiusSocketStatus: failure === 'initialization' ? 'unknown' : 'not-in-use',
        reason: 'Registration failed',
        retryable: false,
      });
    });

    it('keeps a Mobius disconnect reason separate from a line registration failure', async () => {
      setBrowserVoiceRequired();
      webRTCCalling['handleMobiusSocketDisconnected']({reason: 'transient'} as any);
      webex.internal.services.waitForCatalog.mockRejectedValue(new Error('Catalog unavailable'));

      await expect(webRTCCalling.registerWebCallingLine()).rejects.toThrow('Catalog unavailable');

      expect(webRTCCalling.getVoiceConnectionState()).toMatchObject({
        lineStatus: 'error',
        mobiusSocketStatus: 'disconnected',
        reason: 'MOBIUS_SOCKET_TRANSIENT',
        retryable: true,
      });

      webRTCCalling['handleMobiusSocketConnected']();

      expect(webRTCCalling.getVoiceConnectionState()).toMatchObject({
        lineStatus: 'error',
        mobiusSocketStatus: 'connected',
        reason: 'Catalog unavailable',
        retryable: false,
      });
    });

    it.each([
      ['transient', true],
      ['permanent', false],
      ['replaced', false],
    ])('should report Mobius socket %s with retryable=%s', async (reason, retryable) => {
      setBrowserVoiceRequired();
      registerLineImmediately();

      await webRTCCalling.registerWebCallingLine();
      const disconnectedHandler = getHandler(
        callingClient,
        CALLING_CLIENT_EVENT_KEYS.MOBIUS_SOCKET_DISCONNECTED
      );

      disconnectedHandler({reason});

      expect(webRTCCalling.getVoiceConnectionState()).toEqual({
        status: VOICE_CONNECTION_STATUS.UNAVAILABLE,
        lineStatus: 'registered',
        mobiusSocketStatus: 'disconnected',
        reason: `MOBIUS_SOCKET_${reason.toUpperCase()}`,
        retryable,
      });
    });

    it('should return to ready and emit an update after Mobius reconnects', async () => {
      setBrowserVoiceRequired();
      registerLineImmediately();
      const stateChangeListener = jest.fn();
      webRTCCalling.on(VOICE_CONNECTION_EVENTS.STATE_CHANGE, stateChangeListener);

      await webRTCCalling.registerWebCallingLine();
      const disconnectedHandler = getHandler(
        callingClient,
        CALLING_CLIENT_EVENT_KEYS.MOBIUS_SOCKET_DISCONNECTED
      );
      const connectedHandler = getHandler(
        callingClient,
        CALLING_CLIENT_EVENT_KEYS.MOBIUS_SOCKET_CONNECTED
      );

      disconnectedHandler({reason: 'transient'});
      connectedHandler();

      expect(webRTCCalling.getVoiceConnectionState()).toEqual({
        status: VOICE_CONNECTION_STATUS.READY,
        lineStatus: 'registered',
        mobiusSocketStatus: 'connected',
      });
      expect(stateChangeListener).toHaveBeenLastCalledWith(webRTCCalling.getVoiceConnectionState());
    });

    it('should update line reconnect and unregistration states', async () => {
      setBrowserVoiceRequired();
      registerLineImmediately();

      await webRTCCalling.registerWebCallingLine();
      const handlers = new Map(line.on.mock.calls.map(([event, handler]) => [event, handler]));
      handlers.get(LINE_EVENTS.RECONNECTING)();
      expect(webRTCCalling.getVoiceConnectionState()).toEqual({
        status: VOICE_CONNECTION_STATUS.UNAVAILABLE,
        lineStatus: 'reconnecting',
        mobiusSocketStatus: 'not-in-use',
        reason: 'LINE_RECONNECTING',
        retryable: true,
      });

      handlers.get(LINE_EVENTS.RECONNECTED)();
      expect(webRTCCalling.getVoiceConnectionState().status).toBe(VOICE_CONNECTION_STATUS.READY);

      handlers.get(LINE_EVENTS.UNREGISTERED)();
      expect(webRTCCalling.getVoiceConnectionState()).toEqual({
        status: VOICE_CONNECTION_STATUS.UNAVAILABLE,
        lineStatus: 'unregistered',
        mobiusSocketStatus: 'not-in-use',
        reason: 'LINE_UNREGISTERED',
        retryable: true,
      });
    });

    it('should clear line-level recovery details when registration starts connecting', async () => {
      setBrowserVoiceRequired();
      registerLineImmediately();
      await webRTCCalling.registerWebCallingLine();
      const connectingHandler = getHandler(line, LINE_EVENTS.CONNECTING);

      connectingHandler();

      expect(webRTCCalling.getVoiceConnectionState()).toEqual({
        status: VOICE_CONNECTION_STATUS.UNAVAILABLE,
        lineStatus: 'connecting',
        mobiusSocketStatus: 'not-in-use',
      });
    });

    it('should preserve the Mobius disconnect cause across keepalive recovery events', async () => {
      setBrowserVoiceRequired();
      registerLineImmediately();
      await webRTCCalling.registerWebCallingLine();

      getHandler(
        callingClient,
        CALLING_CLIENT_EVENT_KEYS.MOBIUS_SOCKET_DISCONNECTED
      )({reason: 'transient'});
      getHandler(line, LINE_EVENTS.RECONNECTED)();

      expect(webRTCCalling.getVoiceConnectionState()).toEqual({
        status: VOICE_CONNECTION_STATUS.UNAVAILABLE,
        lineStatus: 'reconnected',
        mobiusSocketStatus: 'disconnected',
        reason: 'MOBIUS_SOCKET_TRANSIENT',
        retryable: true,
      });
    });

    it.each([
      ['active', VOICE_CONNECTION_STATUS.READY, 'registered', undefined],
      ['inactive', VOICE_CONNECTION_STATUS.UNAVAILABLE, 'error', 'Invalid number'],
    ])(
      'should map line errors with registration status %s',
      async (registrationStatus, status, lineStatus, reason) => {
        setBrowserVoiceRequired();
        registerLineImmediately();
        await webRTCCalling.registerWebCallingLine();
        getHandler(
          line,
          LINE_EVENTS.ERROR
        )({
          message: 'Invalid number',
          status: registrationStatus,
        });

        expect(webRTCCalling.getVoiceConnectionState()).toMatchObject({
          status,
          lineStatus,
          mobiusSocketStatus: 'not-in-use',
          ...(reason ? {reason, retryable: false} : {}),
        });
      }
    );

    it('keeps the REGISTERED listener active for subsequent registrations', async () => {
      setBrowserVoiceRequired();
      registerLineImmediately();
      await webRTCCalling.registerWebCallingLine();
      const registeredHandler = getHandler(line, LINE_EVENTS.REGISTERED);

      getHandler(line, LINE_EVENTS.UNREGISTERED)();
      expect(webRTCCalling.getVoiceConnectionState().status).toBe(
        VOICE_CONNECTION_STATUS.UNAVAILABLE
      );

      registeredHandler({mobiusDeviceId: 'device123'});

      expect(webRTCCalling.getVoiceConnectionState().status).toBe(VOICE_CONNECTION_STATUS.READY);
    });

    it.each([
      LINE_EVENTS.CONNECTING,
      LINE_EVENTS.RECONNECTING,
      LINE_EVENTS.RECONNECTED,
      LINE_EVENTS.UNREGISTERED,
      LINE_EVENTS.ERROR,
      LINE_EVENTS.REGISTERED,
      LINE_EVENTS.INCOMING_CALL,
    ])('detaches the %s listener after deregistration', async (event) => {
      setBrowserVoiceRequired();
      registerLineImmediately();
      await webRTCCalling.registerWebCallingLine();
      const handler = getHandler(line, event);

      await webRTCCalling.deregisterWebCallingLine();

      expect(line.off).toHaveBeenCalledWith(event, handler);
      expect(webRTCCalling.getVoiceConnectionState()).toEqual({
        status: VOICE_CONNECTION_STATUS.NOT_REQUIRED,
        lineStatus: 'unknown',
        mobiusSocketStatus: 'unknown',
      });
    });

    it.each([
      CALLING_CLIENT_EVENT_KEYS.MOBIUS_SOCKET_CONNECTED,
      CALLING_CLIENT_EVENT_KEYS.MOBIUS_SOCKET_DISCONNECTED,
    ])('detaches the %s listener after deregistration', async (event) => {
      setBrowserVoiceRequired();
      registerLineImmediately();
      await webRTCCalling.registerWebCallingLine();
      const handler = getHandler(callingClient, event);

      await webRTCCalling.deregisterWebCallingLine();

      expect(callingClient.off).toHaveBeenCalledWith(event, handler);
    });

    it('should handle incoming calls', async () => {
      const incomingCallHandler = jest.fn();

      const lineOnSpy = registerLineImmediately(
        {
          mobiusDeviceId: 'device123',
          status: 'registered',
          setError: jest.fn(),
          getError: jest.fn(),
          type: 'line',
          id: 'line1',
        },
        (event, handler) => {
          if (event === LINE_EVENTS.INCOMING_CALL) {
            incomingCallHandler.mockImplementation(handler);
            handler(mockCall);
          }
        }
      );

      await webRTCCalling.registerWebCallingLine();

      expect(lineOnSpy).toHaveBeenCalledWith(LINE_EVENTS.INCOMING_CALL, expect.any(Function));
      expect(lineOnSpy).toHaveBeenCalledWith(LINE_EVENTS.REGISTERED, expect.any(Function));

      const eventListener = jest.fn();

      webRTCCalling.on('line:incoming_call', eventListener);

      line.on.mock.calls.find((call) => call[0] === LINE_EVENTS.INCOMING_CALL)[1](mockCall);

      expect(eventListener).toHaveBeenCalledWith(mockCall);
    }, 20000); // Increased timeout to 20 seconds
  });

  describe('deregisterWebCallingLine', () => {
    it('should deregister the web calling line', async () => {
      line = callingClient.getLines().line1 as ILine;
      webRTCCalling['line'] = line; // Ensure line is set before calling deregister

      const deregisterSpy = jest.spyOn(line, 'deregister');

      await webRTCCalling.deregisterWebCallingLine();

      expect(deregisterSpy).toHaveBeenCalled();
    });
  });

  describe('answerCall', () => {
    const mockStream = {
      stop: jest.fn(),
      outputStream: {
        getAudioTracks: jest.fn().mockReturnValue(['']),
      },
    };

    const localAudioStream = mockStream as unknown as LocalMicrophoneStream;

    it('should answer with separate call audio and log info after registration', async () => {
      registerLineImmediately();
      await webRTCCalling.registerWebCallingLine();
      expect(microphoneStream.stop).toHaveBeenCalledTimes(1);
      getHandler(line, LINE_EVENTS.INCOMING_CALL)(mockCall);

      webRTCCalling.answerCall(localAudioStream, 'task-id');

      expect(LoggerProxy.info).toHaveBeenCalledWith('Call answered: task-id', {
        module: WEB_CALLING_SERVICE_FILE,
        method: 'answerCall',
      });
      expect(mockCall.answer).toHaveBeenCalledTimes(1);
      expect(mockCall.answer.mock.calls[0][0]).toBe(localAudioStream);
      expect(localAudioStream).not.toBe(microphoneStream);
      expect(localAudioStream.stop).not.toHaveBeenCalled();
      expect(microphoneStream.stop).toHaveBeenCalledTimes(1);
    });

    it('should log error and throw when call.answer fails', () => {
      const error = new Error('Failed to answer');
      mockCall.answer.mockImplementation(() => {
        throw error;
      });

      expect(() => webRTCCalling.answerCall(localAudioStream, 'task-id')).toThrow(error);
      expect(LoggerProxy.error).toHaveBeenCalledWith(
        `Failed to answer call for task-id. Error: ${error}`,
        {
          module: WEB_CALLING_SERVICE_FILE,
          method: 'answerCall',
        }
      );
    });

    it('should log when there is no call to answer', () => {
      webRTCCalling.call = null;
      webRTCCalling.answerCall(localAudioStream, 'task-id');

      expect(LoggerProxy.log).toHaveBeenCalledWith('Cannot answer a non WebRtc Call: task-id', {
        module: WEB_CALLING_SERVICE_FILE,
        method: 'answerCall',
      });
    });
  });

  describe('muteUnmuteCall', () => {
    const mockStream = {
      outputStream: {
        getAudioTracks: jest.fn().mockReturnValue(['']),
      },
    };

    const localAudioStream = mockStream as unknown as LocalMicrophoneStream;

    it('should mute the call and log info when call exists', () => {
      webRTCCalling.muteUnmuteCall(localAudioStream);

      expect(LoggerProxy.info).toHaveBeenCalledWith('Call mute or unmute requested!', {
        module: WEB_CALLING_SERVICE_FILE,
        method: 'muteUnmuteCall',
      });
      expect(mockCall.mute).toHaveBeenCalledWith(localAudioStream);
    });

    it('should log when there is no call to mute', () => {
      webRTCCalling.call = null;
      webRTCCalling.muteUnmuteCall(localAudioStream);

      expect(LoggerProxy.log).toHaveBeenCalledWith('Cannot mute a non WebRtc Call', {
        module: WEB_CALLING_SERVICE_FILE,
        method: 'muteUnmuteCall',
      });
    });
  });

  describe('declineCall', () => {
    it('should end the call and log info when call exists', () => {
      webRTCCalling.declineCall('task-id');

      expect(LoggerProxy.info).toHaveBeenCalledWith('Call end requested: task-id', {
        module: WEB_CALLING_SERVICE_FILE,
        method: 'declineCall',
      });
      expect(mockCall.end).toHaveBeenCalled();
    });

    it('should log error and throw when call.end fails', () => {
      const error = new Error('Failed to end call');
      mockCall.end.mockImplementation(() => {
        throw error;
      });

      expect(() => webRTCCalling.declineCall('task-id')).toThrow(error);
      expect(LoggerProxy.error).toHaveBeenCalledWith(
        `Failed to end call: task-id. Error: ${error}`,
        {
          module: WEB_CALLING_SERVICE_FILE,
          method: 'declineCall',
        }
      );
    });

    it('should log when there is no call to end', () => {
      webRTCCalling.call = null;
      webRTCCalling.declineCall('task-id');

      expect(LoggerProxy.log).toHaveBeenCalledWith('Cannot end a non WebRtc Call: task-id', {
        module: WEB_CALLING_SERVICE_FILE,
        method: 'declineCall',
      });
    });
  });

  describe('per-call state scoping', () => {
    const createMockCall = (callId: string) => ({
      on: jest.fn(),
      off: jest.fn(),
      answer: jest.fn(),
      end: jest.fn(),
      getCallId: jest.fn().mockReturnValue(callId),
    });
    const localAudioStream = {stop: jest.fn()} as unknown as LocalMicrophoneStream;
    let callA;
    let callB;

    beforeEach(() => {
      callA = createMockCall('call-a');
      callB = createMockCall('call-b');
    });

    it('stale disconnect from a previous call does not end or clear the current call', () => {
      (webRTCCalling as any).call = callA;
      webRTCCalling.mapCallToTask('call-a', 't1');
      webRTCCalling.answerCall(localAudioStream, 't1');
      const staleDisconnect = getHandler(callA, CALL_EVENT_KEYS.DISCONNECT);
      (webRTCCalling as any).call = callB;
      webRTCCalling.mapCallToTask('call-b', 't2');

      staleDisconnect();

      expect(callA.end).toHaveBeenCalledTimes(1);
      expect(callB.end).not.toHaveBeenCalled();
      expect((webRTCCalling as any).call).toBe(callB);
      expect(webRTCCalling.getTaskIdForCall('call-a')).toBeUndefined();
      expect(webRTCCalling.getTaskIdForCall('call-b')).toBe('t2');
    });

    it('disconnect after cleanUpCall does not throw', () => {
      (webRTCCalling as any).call = callA;
      webRTCCalling.answerCall(localAudioStream, 't1');
      const disconnect = getHandler(callA, CALL_EVENT_KEYS.DISCONNECT);
      webRTCCalling.cleanUpCall();

      expect(() => disconnect()).not.toThrow();
      expect((webRTCCalling as any).call).toBeNull();
    });

    it('cleanUpCall is a no-op when there is no current call', () => {
      (webRTCCalling as any).call = null;

      expect(() => webRTCCalling.cleanUpCall()).not.toThrow();
    });

    it("replacing the current call detaches the previous call's listeners", async () => {
      registerLineImmediately();
      await webRTCCalling.registerWebCallingLine();
      const incoming = getHandler(line, LINE_EVENTS.INCOMING_CALL);
      incoming(callA);
      webRTCCalling.answerCall(localAudioStream, 't1');

      incoming(callB);

      expect((webRTCCalling as any).call).toBe(callB);
      expect(callA.off).toHaveBeenCalledTimes(2);
      expect(callA.off).toHaveBeenCalledWith(
        CALL_EVENT_KEYS.REMOTE_MEDIA,
        getHandler(callA, CALL_EVENT_KEYS.REMOTE_MEDIA)
      );
      expect(callA.off).toHaveBeenCalledWith(
        CALL_EVENT_KEYS.DISCONNECT,
        getHandler(callA, CALL_EVENT_KEYS.DISCONNECT)
      );
      expect(callB.off).not.toHaveBeenCalled();
    });

    it('cleanUpCall removes the mapping and listeners for the current call', () => {
      (webRTCCalling as any).call = callA;
      webRTCCalling.mapCallToTask('call-a', 't1');
      webRTCCalling.answerCall(localAudioStream, 't1');

      webRTCCalling.cleanUpCall();

      expect(callA.off).toHaveBeenCalledWith(
        CALL_EVENT_KEYS.REMOTE_MEDIA,
        getHandler(callA, CALL_EVENT_KEYS.REMOTE_MEDIA)
      );
      expect(callA.off).toHaveBeenCalledWith(
        CALL_EVENT_KEYS.DISCONNECT,
        getHandler(callA, CALL_EVENT_KEYS.DISCONNECT)
      );
      expect((webRTCCalling as any).call).toBeNull();
      expect(webRTCCalling.getTaskIdForCall('call-a')).toBeUndefined();
    });

    it('answerCall does not answer a current call mapped to a different task', () => {
      (webRTCCalling as any).call = callB;
      webRTCCalling.mapCallToTask('call-b', 't2');

      webRTCCalling.answerCall(localAudioStream, 't1');

      expect(callB.answer).not.toHaveBeenCalled();
      expect(callB.on).not.toHaveBeenCalled();
      expect(LoggerProxy.log).toHaveBeenCalledWith(
        'Not answering t1: the current call is mapped to a different task',
        {module: WEB_CALLING_SERVICE_FILE, method: 'answerCall'}
      );
    });

    it('declineCall does not end a current call mapped to a different task', () => {
      (webRTCCalling as any).call = callB;
      webRTCCalling.mapCallToTask('call-b', 't2');

      webRTCCalling.declineCall('t1');

      expect(callB.end).not.toHaveBeenCalled();
      expect((webRTCCalling as any).call).toBe(callB);
      expect(webRTCCalling.getTaskIdForCall('call-b')).toBe('t2');
      expect(LoggerProxy.log).toHaveBeenCalledWith(
        'Not ending t1: the current call is mapped to a different task',
        {module: WEB_CALLING_SERVICE_FILE, method: 'declineCall'}
      );
    });

    it('answerCall answers the current call when it is mapped to the same task', () => {
      (webRTCCalling as any).call = callA;
      webRTCCalling.mapCallToTask('call-a', 't1');

      webRTCCalling.answerCall(localAudioStream, 't1');

      expect(callA.answer).toHaveBeenCalledTimes(1);
      expect(callA.answer).toHaveBeenCalledWith(localAudioStream);
      expect(callA.on).toHaveBeenCalledWith(CALL_EVENT_KEYS.REMOTE_MEDIA, expect.any(Function));
      expect(callA.on).toHaveBeenCalledWith(CALL_EVENT_KEYS.DISCONNECT, expect.any(Function));
    });
  });

  describe('mapCallToTask', () => {
    it('should map a call ID to a task ID', () => {
      const callId = 'call-id-123';
      const taskId = 'task-id-456';

      webRTCCalling.mapCallToTask(callId, taskId);

      expect(webRTCCalling.getTaskIdForCall(callId)).toBe(taskId);
    });
  });

  describe('getTaskIdForCall', () => {
    it('should return the task ID for a given call ID', () => {
      const callId = 'call-id-123';
      const taskId = 'task-id-456';

      webRTCCalling.mapCallToTask(callId, taskId);

      const result = webRTCCalling.getTaskIdForCall(callId);

      expect(result).toBe(taskId);
    });

    it('should return undefined if the call ID is not mapped', () => {
      const callId = 'call-id-123';
      const result = webRTCCalling.getTaskIdForCall(callId);

      expect(result).toBeUndefined();
    });
  });

  describe('cleanUpCall', () => {
    it('should clean up the call and remove listeners', () => {
      webRTCCalling.cleanUpCall();

      expect(mockCall.off).toHaveBeenCalledWith(CALL_EVENT_KEYS.REMOTE_MEDIA, expect.any(Function));
      expect(mockCall.off).toHaveBeenCalledWith(CALL_EVENT_KEYS.DISCONNECT, expect.any(Function));
      expect(webRTCCalling.call).toBeNull();
      expect(webRTCCalling.getTaskIdForCall(mockCall.getCallId())).toBeUndefined();
    });
  });
});
