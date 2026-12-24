import MockWebex from '@webex/test-helper-mock-webex';
import {HttpStatusInterceptor} from '@webex/http-core';
import {ServiceInterceptor, Services} from '@webex/webex-core';
import {WebSocketManager} from '../../../../../../src/services/core/websocket/WebSocketManager';
import {WebexSDK, SubscribeRequest} from '../../../../../../src/types';
import {
  RTD_SUBSCRIBE_API,
  SUBSCRIBE_API,
  WCC_API_GATEWAY,
} from '../../../../../../src/services/constants';
import {WEB_SOCKET_MANAGER_FILE} from '../../../../../../src/constants';
import LoggerProxy from '../../../../../../src/logger-proxy';
import {
  CLOSE_SOCKET_TIMEOUT,
  KEEPALIVE_WORKER_INTERVAL,
  TIMEOUT_REQ,
  METHODS,
  WELCOME_TIMEOUT,
} from '../../../../../../src/services/core/constants';
import {createDeferred} from '../../../../fixtures/aiSummaryTestUtils';

jest.mock('../../../../../../src/logger-proxy', () => ({
  __esModule: true,
  default: {log: jest.fn(), error: jest.fn(), info: jest.fn(), warn: jest.fn()},
}));

class MockWebSocket {
  static instances: MockWebSocket[] = [];
  readyState = 0;
  onopen: (() => void) | null = null;
  onerror: ((event?: unknown) => void) | null = null;
  onclose: (() => void) | null = null;
  onmessage: ((event: {data: string}) => void) | null = null;
  send = jest.fn();
  close = jest.fn(() => { this.readyState = 3; });

  constructor(public url: string) { MockWebSocket.instances.push(this); }
  open() { this.readyState = 1; this.onopen?.(); }
  message(data: unknown) {
    this.onmessage?.({data: typeof data === 'string' ? data : JSON.stringify(data)});
  }
  nativeClose() { this.readyState = 3; this.onclose?.(); }
}

const url = 'wss://routing.produs1.cisco.com/notifications?signature=private-sentinel';
const otherUrl = 'wss://routing.prodeu2.ciscoccservice.com/notifications';
const flush = async () => { for (let turn = 0; turn < 5; turn += 1) await Promise.resolve(); };

describe('WebSocketManager subscription and connection', () => {
  let webSocketManager: WebSocketManager;
  let mockWebex: WebexSDK;
  let request: jest.Mock;
  let workers: Array<{
    onmessage: ((event: any) => void) | null;
    postMessage: jest.Mock;
  }>;
  const fakeSubscribeRequest: SubscribeRequest = {
    force: true,
    isKeepAliveEnabled: false,
    clientType: 'WebexCCSDK',
    allowMultiLogin: true,
  };
  const originalSocket = global.WebSocket;
  const originalWorker = global.Worker;
  const originalBlob = global.Blob;
  const originalNavigator = global.navigator;
  const createUrl = URL.createObjectURL;

  beforeEach(() => {
    jest.useFakeTimers('modern');
    jest.clearAllMocks();
    MockWebSocket.instances = [];
    workers = [];
    Object.defineProperty(global, 'navigator', {value: {onLine: true}, configurable: true});
    global.WebSocket = MockWebSocket as any;
    global.Blob = class BlobDouble {} as any;
    global.Worker = jest.fn(() => {
      const worker = {onmessage: null, postMessage: jest.fn()};
      workers.push(worker);
      return worker;
    }) as any;
    URL.createObjectURL = jest.fn(() => 'blob:socket-' + workers.length);
    request = jest.fn().mockResolvedValue({body: {webSocketUrl: url}});
    mockWebex = {
      request,
      credentials: {getOrgId: jest.fn(() => 'org')},
      internal: {services: {isIntegrationEnvironment: jest.fn(() => true)}},
    } as unknown as WebexSDK;
    webSocketManager = new WebSocketManager({webex: mockWebex});
  });

  afterEach(() => {
    webSocketManager.close(false);
    jest.clearAllTimers();
    jest.useRealTimers();
    jest.restoreAllMocks();
    global.WebSocket = originalSocket;
    global.Worker = originalWorker;
    global.Blob = originalBlob;
    Object.defineProperty(global, 'navigator', {value: originalNavigator, configurable: true});
    URL.createObjectURL = createUrl;
  });

  const initialize = (reportPostauthCatalogAuthFailure = true) =>
    webSocketManager.initWebSocket({
      body: fakeSubscribeRequest,
      resource: SUBSCRIBE_API,
      reportPostauthCatalogAuthFailure,
    });
  const start = async (connectionUrl = url) => {
    request.mockResolvedValueOnce({body: {webSocketUrl: connectionUrl}});
    const promise = initialize();
    promise.catch(() => undefined);
    await flush();

    return {promise, socket: MockWebSocket.instances.at(-1)!};
  };
  const admit = async (connectionUrl = url) => {
    const result = await start(connectionUrl);
    result.socket.open();
    result.socket.message({type: 'Welcome', data: {agentId: 'agent'}});
    await result.promise;

    return result.socket;
  };
  const expectReleased = (socket: MockWebSocket, closeCalls = 1) => {
    expect(socket.close).toHaveBeenCalledTimes(closeCalls);
    expect(socket.onopen).toBeNull();
    expect(socket.onmessage).toBeNull();
    expect(socket.onerror).toBeNull();
    expect(socket.onclose).toBeNull();
    expect(webSocketManager.hasUsableSocket()).toBe(false);
    expect(jest.getTimerCount()).toBe(0);
    expect(workers[0].onmessage).toBeNull();
    expect(workers[0].postMessage).toHaveBeenLastCalledWith({type: 'terminate'});
  };

  it('subscribes without the optional catalog lookup and waits for Welcome', async () => {
    const message = jest.fn();
    webSocketManager.on('message', message);
    expect(global.Worker).toHaveBeenCalledTimes(1);
    expect(workers[0].postMessage).not.toHaveBeenCalled();
    const {promise, socket} = await start();
    expect(socket.url).toBe(url);
    expect(request).toHaveBeenCalledWith({
      service: WCC_API_GATEWAY,
      resource: SUBSCRIBE_API,
      method: 'POST',
      body: fakeSubscribeRequest,
      headers: {'X-ORGANIZATION-ID': 'org'},
      timeout: TIMEOUT_REQ,
    });
    expect(webSocketManager.hasUsableSocket()).toBe(false);
    expect(webSocketManager.isSocketClosed).toBe(false);
    expect(global.Worker).toHaveBeenCalledTimes(1);
    socket.open();
    expect(socket.send).toHaveBeenCalledWith(JSON.stringify({keepalive: 'true'}));
    expect(global.Worker).toHaveBeenCalledTimes(1);
    expect(workers[0].postMessage).toHaveBeenLastCalledWith({
      type: 'start',
      intervalDuration: KEEPALIVE_WORKER_INTERVAL,
      isSocketClosed: false,
      closeSocketTimeout: CLOSE_SOCKET_TIMEOUT,
    });
    socket.message({type: 'server-event', data: {value: 1}});
    expect(message).not.toHaveBeenCalled();

    socket.message({type: 'Welcome', data: {agentId: 'agent'}});
    await expect(promise).resolves.toEqual({agentId: 'agent'});
    expect(webSocketManager.hasUsableSocket()).toBe(true);
    expect(jest.getTimerCount()).toBe(0);
    socket.message({type: 'server-event', data: {value: 2}});
    expect(message).toHaveBeenLastCalledWith(JSON.stringify({
      type: 'server-event', data: {value: 2},
    }));
  });

  it.each([
    {integration: false, orgId: 'org'},
    {integration: true, orgId: undefined},
    {integration: undefined, orgId: 'org'},
  ])('omits the org header for integration=$integration org=$orgId', async ({integration, orgId}) => {
    if (integration === undefined) Reflect.deleteProperty(mockWebex, 'internal');
    else (mockWebex.internal.services.isIntegrationEnvironment as jest.Mock).mockReturnValue(integration);
    (mockWebex.credentials.getOrgId as jest.Mock).mockReturnValue(orgId);
    await admit();
    expect(request).toHaveBeenCalledWith({
      service: WCC_API_GATEWAY,
      resource: SUBSCRIBE_API,
      method: 'POST',
      body: fakeSubscribeRequest,
      headers: undefined,
      timeout: TIMEOUT_REQ,
    });
  });

  it('resubscribes RTD through the updated catalog and uses the returned socket URL', async () => {
    const host = new MockWebex({
      children: {services: Services},
      config: {services: {servicesNotNeedValidation: []}},
    });
    const services = host.internal.services;
    const catalog = services._getCatalog();
    const oldGateway = 'https://api.produs1.ciscoccservice.com';
    const newGateway = 'https://api.prodeu2.ciscoccservice.com';
    const setGateway = (defaultUrl: string) =>
      catalog.updateServiceUrls('postauth', [{name: WCC_API_GATEWAY, defaultUrl}]);
    mockWebex.internal.services = services;
    const waitForPostauthService = jest.fn();
    mockWebex.internal.services.waitForPostauthService = waitForPostauthService;
    const interceptor = new ServiceInterceptor({webex: mockWebex});
    const requestUris: string[] = [];
    request.mockImplementation(async (options) => {
      const routed = await interceptor.onRequest(options);
      requestUris.push(routed.uri);
      return {body: {webSocketUrl: routed.uri.startsWith(newGateway) ? otherUrl : url}};
    });

    setGateway(oldGateway);
    const first = webSocketManager.initWebSocket({body: fakeSubscribeRequest, resource: RTD_SUBSCRIBE_API});
    await flush();
    const oldSocket = MockWebSocket.instances.at(-1)!;
    oldSocket.open();
    oldSocket.message({type: 'Welcome', data: {agentId: 'agent'}});
    await first;
    webSocketManager.close(false);

    setGateway(newGateway);
    const replacement = webSocketManager.initWebSocket({body: fakeSubscribeRequest, resource: RTD_SUBSCRIBE_API});
    await flush();
    const newSocket = MockWebSocket.instances.at(-1)!;
    newSocket.open();
    newSocket.message({type: 'Welcome', data: {agentId: 'agent'}});
    await replacement;

    expect(requestUris).toEqual([
      `${oldGateway}/${RTD_SUBSCRIBE_API}`,
      `${newGateway}/${RTD_SUBSCRIBE_API}`,
    ]);
    expect(oldSocket.close).toHaveBeenCalledTimes(1);
    expect(newSocket.url).toBe(otherUrl);
    expect(webSocketManager.hasUsableSocket()).toBe(true);
    expect(waitForPostauthService).not.toHaveBeenCalled();
    expect(request.mock.calls.map(([options]) => options.reportPostauthCatalogAuthFailure)).toEqual([
      undefined,
      undefined,
    ]);
  });

  it('lets a host route the registration request when the catalog has no gateway', async () => {
    const waitForPostauthService = jest.fn().mockRejectedValue(new Error('Unknown service'));
    const getPostauthCatalogAuthError = jest.fn();
    mockWebex.internal.services.waitForPostauthService = waitForPostauthService;
    mockWebex.internal.services.getPostauthCatalogAuthError = getPostauthCatalogAuthError;
    const interceptor = new ServiceInterceptor({webex: mockWebex});
    const uri = `https://api.produs1.ciscoccservice.com/${SUBSCRIBE_API}`;
    request.mockImplementationOnce(async (options) => {
      // The host supplies a URI before the stock ServiceInterceptor runs.
      const routed = await interceptor.onRequest({...options, uri});
      expect(routed.uri).toBe(uri);

      return {body: {webSocketUrl: url}};
    });

    const pending = initialize();
    await flush();
    const socket = MockWebSocket.instances.at(-1)!;
    socket.open();
    socket.message({type: 'Welcome', data: {agentId: 'agent'}});

    await expect(pending).resolves.toEqual({agentId: 'agent'});
    expect(request).toHaveBeenCalledWith({
      service: WCC_API_GATEWAY,
      resource: SUBSCRIBE_API,
      method: 'POST',
      body: fakeSubscribeRequest,
      headers: {'X-ORGANIZATION-ID': 'org'},
      timeout: TIMEOUT_REQ,
      reportPostauthCatalogAuthFailure: true,
    });
    expect(waitForPostauthService).not.toHaveBeenCalled();
    expect(getPostauthCatalogAuthError).not.toHaveBeenCalled();
  });

  it.each([
    [401, 'invalid_access_token'],
    [403, 'access_denied'],
  ])(
    'returns a confirmed catalog %s when the organization cannot be read',
    async (statusCode, reason) => {
      const error = Object.assign(new Error(reason), {statusCode, reason});
      const getPostauthCatalogAuthError = jest.fn().mockResolvedValue(error);
      const waitForPostauthService = jest.fn();
      mockWebex.internal.services.getPostauthCatalogAuthError = getPostauthCatalogAuthError;
      mockWebex.internal.services.waitForPostauthService = waitForPostauthService;
      (mockWebex.credentials.getOrgId as jest.Mock).mockImplementation(() => {
        throw new Error('No organization ID is available');
      });

      await expect(initialize()).rejects.toBe(error);

      expect(getPostauthCatalogAuthError).toHaveBeenCalledTimes(1);
      expect(getPostauthCatalogAuthError).toHaveBeenCalledWith();
      expect(waitForPostauthService).not.toHaveBeenCalled();
      expect(mockWebex.credentials.getOrgId).toHaveBeenCalledTimes(1);
      expect(request).not.toHaveBeenCalled();
    }
  );

  it.each([
    {
      scenario: 'no confirmed catalog failure',
      getter: true,
      resource: SUBSCRIBE_API,
      report: true,
      reads: 1,
    },
    {
      scenario: 'a host without the getter',
      getter: false,
      resource: SUBSCRIBE_API,
      report: true,
      reads: 0,
    },
    {
      scenario: 'ordinary reconnect',
      getter: true,
      resource: SUBSCRIBE_API,
      report: false,
      reads: 0,
    },
    {
      scenario: 'RTD subscription',
      getter: true,
      resource: RTD_SUBSCRIBE_API,
      report: true,
      reads: 0,
    },
  ])(
    'keeps the organization lookup error for $scenario',
    async ({getter, resource, report, reads}) => {
      const error = new Error('No organization ID is available');
      const getPostauthCatalogAuthError = jest.fn().mockResolvedValue(undefined);
      const waitForPostauthService = jest.fn();
      mockWebex.internal.services.waitForPostauthService = waitForPostauthService;
      if (getter) {
        mockWebex.internal.services.getPostauthCatalogAuthError = getPostauthCatalogAuthError;
      }
      (mockWebex.credentials.getOrgId as jest.Mock).mockImplementation(() => {
        throw error;
      });

      await expect(
        webSocketManager.initWebSocket({
          body: fakeSubscribeRequest,
          resource,
          reportPostauthCatalogAuthFailure: report,
        })
      ).rejects.toBe(error);

      expect(getPostauthCatalogAuthError).toHaveBeenCalledTimes(reads);
      expect(waitForPostauthService).not.toHaveBeenCalled();
      expect(request).not.toHaveBeenCalled();
    }
  );

  it.each([401, 409, 503])('preserves a subscribe HTTP %s failure for its caller', async (statusCode) => {
    const interceptor = new HttpStatusInterceptor();
    const failure = await interceptor.onResponse({}, {
      statusCode,
      headers: {'x-wxcc-region-reason': 'REGION_MISMATCH_NO_OVERRIDE'},
    }).catch((error) => error);
    expect(failure.statusCode).toBe(statusCode);
    request.mockRejectedValueOnce(failure);
    await expect(initialize()).rejects.toBe(failure);
    expect(request).toHaveBeenCalledTimes(1);
    expect(MockWebSocket.instances).toHaveLength(0);
    expect(jest.getTimerCount()).toBe(0);
  });

  it('starts the Welcome deadline after subscription completes', async () => {
    const subscribed = createDeferred<{body: {webSocketUrl: string}}>();
    request.mockReturnValueOnce(subscribed.promise);
    const promise = initialize();
    promise.catch(() => undefined);
    await flush();
    jest.advanceTimersByTime(19000);
    expect(MockWebSocket.instances).toHaveLength(0);
    expect(jest.getTimerCount()).toBe(0);
    subscribed.resolve({body: {webSocketUrl: url}});
    await flush();
    const socket = MockWebSocket.instances.at(-1)!;
    socket.open();
    jest.advanceTimersByTime(WELCOME_TIMEOUT - 1);
    expect(webSocketManager.hasUsableSocket()).toBe(false);
    jest.advanceTimersByTime(1);
    await expect(promise).rejects.toThrow('Welcome deadline');
    expectReleased(socket);
  });

  it.each([
    'ws://routing.produs1.cisco.com/notifications',
    'https://routing.produs1.cisco.com/notifications',
    'wss://cisco.com.attacker.example/notifications',
    'wss://untrusted.example/notifications',
    'not a url',
    '',
  ])('rejects an insecure or untrusted socket URL %s', async (connectionUrl) => {
    request.mockResolvedValueOnce({body: {webSocketUrl: connectionUrl}});
    await expect(initialize()).rejects.toThrow('not allow-listed');
    expect(MockWebSocket.instances).toHaveLength(0);
    expect(global.Worker).toHaveBeenCalledTimes(1);
    expect(jest.getTimerCount()).toBe(0);
  });

  it.each([false, true])('bounds Welcome from connect even when native open is delayed (%s)', async (opened) => {
    const {promise, socket} = await start();
    const oldMessage = socket.onmessage!;
    jest.advanceTimersByTime(10000);
    if (opened) socket.open();
    jest.advanceTimersByTime(WELCOME_TIMEOUT - 10001);
    await flush();
    expect(webSocketManager.hasUsableSocket()).toBe(false);
    jest.advanceTimersByTime(1);
    await expect(promise).rejects.toThrow('Welcome deadline');
    oldMessage({data: JSON.stringify({type: 'Welcome', data: {agentId: 'late'}})});
    expectReleased(socket);
    expect(workers).toHaveLength(1);
  });

  it.each(['close', 'error'])('settles %s before Welcome and releases callbacks', async (event) => {
    const {promise, socket} = await start();
    socket.open();
    const closed = jest.fn();
    webSocketManager.on('socketClose', closed);
    if (event === 'close') socket.nativeClose();
    else socket.onerror?.();
    await expect(promise).rejects.toThrow(
      event === 'close' ? 'WebSocket closed' : 'WebSocket connection failed'
    );
    expectReleased(socket, 0);
    expect(closed).not.toHaveBeenCalled();
  });

  it.each([
    {event: 'close', online: false},
    {event: 'error', online: true},
  ])('reports an admitted socket $event for the reconnect scheduler', async ({event, online}) => {
    const socket = await admit();
    Object.assign(navigator, {onLine: online});
    const closed = jest.fn();
    webSocketManager.on('socketClose', closed);
    if (event === 'close') socket.nativeClose();
    else socket.onerror?.();
    expect(closed).toHaveBeenCalledTimes(1);
    expect(closed).toHaveBeenCalledWith({shouldReconnect: true});
    expectReleased(socket, 0);
    expect(LoggerProxy.error).toHaveBeenCalledWith(
      `[WebSocketStatus] | event=webSocketClose | WebSocket connection closed REASON: ${online
        ? 'missing keepalive from either desktop or notif service' : 'network issue'}`,
      {module: WEB_SOCKET_MANAGER_FILE, method: METHODS.WEB_SOCKET_ON_CLOSE_HANDLER}
    );
  });

  it('supersedes pending and accepted sockets without admitting stale callbacks', async () => {
    const first = await start();
    const observed = expect(first.promise).rejects.toMatchObject({name: 'AbortError'});
    const oldOpen = first.socket.onopen!;
    const oldMessage = first.socket.onmessage!;
    const oldClose = first.socket.onclose!;
    const second = await admit(otherUrl);
    await observed;
    expect(first.socket.close).toHaveBeenCalledTimes(1);
    oldOpen();
    oldMessage({data: JSON.stringify({type: 'Welcome', data: {agentId: 'late'}})});
    oldClose();
    expect(second.close).not.toHaveBeenCalled();
    expect(webSocketManager.hasUsableSocket()).toBe(true);

    const previousWorkerMessage = workers[0].onmessage;
    workers[0].postMessage.mockClear();
    await admit();
    expect(second.close).toHaveBeenCalledTimes(1);
    expect(global.Worker).toHaveBeenCalledTimes(1);
    expect(workers[0].onmessage).not.toBe(previousWorkerMessage);
    expect(workers[0].postMessage.mock.calls).toEqual([
      [{type: 'terminate'}],
      [{type: 'start', intervalDuration: KEEPALIVE_WORKER_INTERVAL,
        isSocketClosed: false, closeSocketTimeout: CLOSE_SOCKET_TIMEOUT}],
    ]);
  });

  it.each(['close', 'replace'])('does not open a late subscription after %s', async (action) => {
    const subscribed = createDeferred<{body: {webSocketUrl: string}}>();
    request.mockReturnValueOnce(subscribed.promise);
    const promise = initialize();
    const observed = expect(promise).rejects.toMatchObject({name: 'AbortError'});
    await flush();
    expect(MockWebSocket.instances).toHaveLength(0);
    if (action === 'close') webSocketManager.close(false);
    else await admit(otherUrl);
    await observed;
    subscribed.resolve({body: {webSocketUrl: url}});
    await flush();
    expect(MockWebSocket.instances).toHaveLength(action === 'close' ? 0 : 1);
    expect(webSocketManager.hasUsableSocket()).toBe(action === 'replace');
    expect(jest.getTimerCount()).toBe(0);
    if (action === 'replace') expect(MockWebSocket.instances[0].url).toBe(otherUrl);
  });

  it('rejects a closed connection before Welcome and stops its worker', async () => {
    const {promise, socket} = await start();
    const observed = expect(promise).rejects.toMatchObject({name: 'AbortError'});
    socket.open();
    const oldWorkerMessage = workers[0].onmessage!;
    webSocketManager.close(false);
    await observed;
    oldWorkerMessage({data: {type: 'keepalive'}});
    expect(socket.send).toHaveBeenCalledTimes(1);
    expectReleased(socket);
  });

  it('closes safely before initialization without creating a socket', () => {
    expect(webSocketManager.isSocketClosed).toBe(true);
    expect(() => webSocketManager.close(false)).not.toThrow();
    expect(MockWebSocket.instances).toHaveLength(0);
    expect(webSocketManager.hasUsableSocket()).toBe(false);
    expect(webSocketManager.isSocketClosed).toBe(true);
    expect(workers[0].onmessage).toBeNull();
    expect(workers[0].postMessage).toHaveBeenCalledTimes(1);
    expect(workers[0].postMessage).toHaveBeenCalledWith({type: 'terminate'});
  });

  it.each([true, false])('closes once with reconnect choice %s', async (reconnect) => {
    const socket = await admit();
    const closed = jest.fn();
    webSocketManager.on('socketClose', closed);
    webSocketManager.close(reconnect);
    webSocketManager.close(reconnect);
    expect(closed.mock.calls).toEqual([[{shouldReconnect: reconnect}]]);
    expect(webSocketManager.shouldReconnect).toBe(reconnect);
    expectReleased(socket);
  });

  it.each([false, true])('forces a worker close only after connection loss (%s)', async (isConnectionLost) => {
    const socket = await admit();
    const message = workers[0].onmessage!;
    message({data: {type: 'keepalive'}});
    expect(socket.send).toHaveBeenCalledTimes(2);
    socket.readyState = 3;
    message({data: {type: 'keepalive'}});
    expect(socket.send).toHaveBeenCalledTimes(2);
    socket.readyState = 1;
    webSocketManager.handleConnectionLost({isConnectionLost, isKeepAlive: false,
      isSocketReconnected: false, isRestoreFailed: false});
    message({data: {type: 'closeSocket'}});
    expect(socket.close).toHaveBeenCalledTimes(isConnectionLost ? 1 : 0);
    expect(webSocketManager.hasUsableSocket()).toBe(!isConnectionLost);
  });

  it('closes on multi-login before notifying listeners and keeps replacements independent', async () => {
    const socket = await admit();
    const oldClose = socket.onclose!;
    const oldWorker = workers[0].onmessage!;
    let replacement: ReturnType<typeof start> | undefined;
    webSocketManager.once('message', () => {
      expect(socket.close).toHaveBeenCalledTimes(1);
      expect(webSocketManager.shouldReconnect).toBe(false);
      replacement = start(otherUrl);
    });
    socket.message({type: 'AGENT_MULTI_LOGIN'});
    const next = await replacement!;
    next.socket.open();
    next.socket.message({type: 'Welcome', data: {}});
    await next.promise;
    oldClose();
    oldWorker({data: {type: 'closeSocket'}});
    expect(next.socket.close).not.toHaveBeenCalled();
    expect(webSocketManager.hasUsableSocket()).toBe(true);
  });

  it('rejects a socket construction failure and clears the Welcome deadline', async () => {
    const failure = new Error('Socket construction failed');
    global.WebSocket = jest.fn(() => { throw failure; }) as any;
    await expect(initialize()).rejects.toBe(failure);
    expect(jest.getTimerCount()).toBe(0);
  });

  it('keeps signed URLs out of socket-close diagnostics', async () => {
    const socket = await admit();

    webSocketManager.close(false, url);
    expectReleased(socket);
    const calls = (LoggerProxy.log as jest.Mock).mock.calls;
    expect(calls).toContainEqual(['[WebSocketStatus] | event=webSocketClose | WebSocket connection closed manually', {
      module: WEB_SOCKET_MANAGER_FILE, method: METHODS.CLOSE,
    }]);
    expect(JSON.stringify(calls)).not.toContain('private-sentinel');
  });

  describe('onmessage frame validation', () => {
    it('drops a malformed frame without throwing or reaching listeners', async () => {
      const socket = await admit();
      const message = jest.fn();
      webSocketManager.on('message', message);
      (LoggerProxy.error as jest.Mock).mockClear();

      expect(() => socket.message('not-json')).not.toThrow();

      expect(LoggerProxy.error).toHaveBeenCalledWith(
        '[WebSocketStatus] | event=malformedFrame | Failed to parse WebSocket frame',
        {module: WEB_SOCKET_MANAGER_FILE, method: METHODS.CONNECT}
      );
      expect(message).not.toHaveBeenCalled();
      expect(socket.close).not.toHaveBeenCalled();
    });

    it('leaves the Welcome wait pending when a malformed frame arrives first', async () => {
      const {promise, socket} = await start();
      socket.open();

      expect(() => socket.message('not-json')).not.toThrow();

      expect(webSocketManager.hasUsableSocket()).toBe(false);
      jest.advanceTimersByTime(WELCOME_TIMEOUT);
      await expect(promise).rejects.toThrow('Welcome deadline');
    });

    it.each([
      ['an array', '["x"]'],
      ['a non-string type', JSON.stringify({type: 123})],
      ['a keepalive with no type', JSON.stringify({keepalive: 'true'})],
    ])('emits %s to listeners without driving Welcome or multi-login', async (_name, frame) => {
      const socket = await admit();
      const message = jest.fn();
      webSocketManager.on('message', message);

      expect(() => socket.message(frame)).not.toThrow();

      expect(message).toHaveBeenCalledWith(frame);
      expect(socket.close).not.toHaveBeenCalled();
      expect(webSocketManager.hasUsableSocket()).toBe(true);
    });

    it('resolves the Welcome wait with the frame data', async () => {
      const {promise, socket} = await start();
      socket.open();

      socket.message({type: 'Welcome', data: {agentId: 'agent-1', orgId: 'org-1'}});

      await expect(promise).resolves.toEqual({agentId: 'agent-1', orgId: 'org-1'});
      expect(webSocketManager.hasUsableSocket()).toBe(true);
      expect(socket.close).not.toHaveBeenCalled();
    });

    it('closes the socket without reconnect on AGENT_MULTI_LOGIN', async () => {
      const socket = await admit();
      (LoggerProxy.error as jest.Mock).mockClear();

      socket.message({type: 'AGENT_MULTI_LOGIN'});

      expect(socket.close).toHaveBeenCalledTimes(1);
      expect(webSocketManager.shouldReconnect).toBe(false);
      expect(LoggerProxy.error).toHaveBeenCalledWith(
        '[WebSocketStatus] | event=agentMultiLogin | WebSocket connection closed by agent multiLogin',
        {module: WEB_SOCKET_MANAGER_FILE, method: METHODS.CONNECT}
      );
    });
  });
});
