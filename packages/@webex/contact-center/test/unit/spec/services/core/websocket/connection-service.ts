import {EventEmitter} from 'events';
import MockWebex from '@webex/test-helper-mock-webex';
import {Services, ServicesV2, ServiceInterceptor} from '@webex/webex-core';
import {ConnectionService} from '../../../../../../src/services/core/websocket/connection-service';
import LoggerProxy from '../../../../../../src/logger-proxy';
import MetricsManager from '../../../../../../src/metrics/MetricsManager';
import type {WebSocketManager} from '../../../../../../src/services/core/websocket/WebSocketManager';
import type {SubscribeRequest, WebexSDK} from '../../../../../../src/types';
import {SUBSCRIBE_API} from '../../../../../../src/services/constants';
import {createDeferred} from '../../../../fixtures/aiSummaryTestUtils';

jest.mock('../../../../../../src/metrics/MetricsManager');

class SocketManagerDouble extends EventEmitter {
  shouldReconnect = true;
  usable = true;
  initWebSocket = jest.fn(async () => {
    this.shouldReconnect = true;
    this.usable = true;
    return {};
  });
  close = jest.fn((shouldReconnect: boolean) => {
    this.shouldReconnect = shouldReconnect;
    this.usable = false;
  });
  handleConnectionLost = jest.fn();
  hasUsableSocket = jest.fn(() => this.usable);
}

const flush = async () => {
  for (let turn = 0; turn < 12; turn += 1) await Promise.resolve();
};
const tick = async (duration: number) => {
  jest.advanceTimersByTime(duration);
  await flush();
};
const lost = {
  isConnectionLost: true,
  isRestoreFailed: false,
  isSocketReconnected: false,
  isKeepAlive: false,
};

describe('ConnectionService', () => {
  let connectionService: ConnectionService;
  let mockWebSocketManager: SocketManagerDouble;
  let events: jest.Mock;
  let updateServices: jest.Mock;
  const mockSubscribeRequest: SubscribeRequest = {
    force: true,
    isKeepAliveEnabled: false,
    clientType: 'WebexCCSDK',
    allowMultiLogin: true,
  };
  const originalLogger = LoggerProxy.logger;
  const originalNavigator = global.navigator;

  const reset = () => connectionService.reset();
  const lose = () => {
    mockWebSocketManager.usable = false;
    mockWebSocketManager.emit('socketClose', {shouldReconnect: true});
  };

  beforeEach(() => {
    jest.useFakeTimers('modern');
    LoggerProxy.initialize({log: jest.fn(), info: jest.fn(), error: jest.fn()} as any);
    Object.defineProperty(global, 'navigator', {value: {onLine: true}, configurable: true});
    mockWebSocketManager = new SocketManagerDouble();
    updateServices = jest.fn().mockResolvedValue(undefined);
    connectionService = new ConnectionService({
      webex: {
        credentials: {getOrgId: () => 'org'},
        internal: {services: {updateServices, get: jest.fn(), list: jest.fn(() => ({}))}},
      } as unknown as WebexSDK,
      webSocketManager: mockWebSocketManager as unknown as WebSocketManager,
      subscribeRequest: mockSubscribeRequest,
    });
    jest.spyOn(MetricsManager, 'getInstance').mockReturnValue({trackEvent: jest.fn()} as any);
    events = jest.fn();
    reset();
    connectionService.on('connectionLost', events);
  });

  afterEach(() => {
    connectionService.stop();
    jest.clearAllTimers();
    jest.useRealTimers();
    jest.restoreAllMocks();
    Object.defineProperty(global, 'navigator', {value: originalNavigator, configurable: true});
    LoggerProxy.logger = originalLogger;
  });

  const startRegionRecovery = () => {
    jest.spyOn(Math, 'random').mockReturnValue(0);
    connectionService.setRecoverySettings({multiRegionEnabled: true});
    connectionService.handleRegionSwitch({
      type: 'SYSTEM_REGION_SWITCH', orgId: 'org', trackingId: 'switch',
      data: {operation: 'FAILOVER', scope: 'ORG'},
    });
  };

  describe.each([['v1', Services], ['v2', ServicesV2]])('%s routing', (_version, ServicesImplementation) => {
    const resolvedUrl = (url: string) => ServicesImplementation === ServicesV2 ? new URL(url).href : url;
    const useCatalog = (overrides: Record<string, string> = {}) => {
      const host = new MockWebex({
        children: {services: ServicesImplementation},
        config: {services: {servicesNotNeedValidation: []}},
      });
      const services = host.internal.services;
      const catalog = services._getCatalog();
      const setServiceUrls = (group, entries) => {
        if (services.list) catalog.updateServiceUrls(group, entries);
        else {
          const formatted = services._formatReceivedHostmap({services: entries.map(({name, defaultUrl}) => ({
            id: name, serviceName: name, serviceUrls: [{baseUrl: defaultUrl, priority: 1}],
          }))});
          catalog.updateServiceGroups(group, formatted.services);
        }
      };
      const getOverrides = () => services.list
        ? services.list(false, 'override')
        : Object.fromEntries(catalog.serviceGroups.override.map((service) => [service.serviceName, service.get()]));
      setServiceUrls('postauth', [
        {name: 'wcc-api-gateway', defaultUrl: 'https://api-mr.loadus1.ciscoccservice.com'},
        {name: 'api-ai-assistant', defaultUrl: 'https://api-ai-assistant.loadus1.ciscoccservice.com'},
        {name: 'identity', defaultUrl: 'https://identity.webex.com'},
      ]);
      setServiceUrls('override', Object.entries(overrides).map(([name, defaultUrl]) => ({name, defaultUrl})));
      connectionService['webex'].internal.services = services;
      jest.spyOn(services, 'updateServices').mockResolvedValue(undefined);

      return {host, services, setServiceUrls, getOverrides};
    };

    const connectAfterMismatch = async (
      region = 'loadus2', reason = 'REGION_MISMATCH_ORG_OVERRIDE'
    ) => {
      mockWebSocketManager.initWebSocket.mockRejectedValueOnce({statusCode: 409, headers: {
        'x-wxcc-region-reason': reason, 'x-wxcc-effective-region': region,
      }});
      const connected = connectionService.connect();
      await flush();
      await tick(1500);
      await connected;
    };

    it.each([
      'REGION_MISMATCH_REGION_FAILOVER', 'REGION_MISMATCH_ORG_OVERRIDE',
      'REGION_MISMATCH_ORG_OVERRIDE_SUPERSEDED', 'REGION_MISMATCH_NO_OVERRIDE',
    ])('uses effective-region routing for %s before profile settings are available', async (reason) => {
      const {host, services, setServiceUrls} = useCatalog({mercury: 'https://mercury.example.com'});
      const update = jest.spyOn(services, 'updateServices');
      const started = jest.fn();
      connectionService.on('recoveryStarted', started);
      for (const region of ['loadus2', 'loadus1']) {
        await connectAfterMismatch(region, reason);
        expect(services.get('wcc-api-gateway')).toBe(resolvedUrl(`https://api-mr.${region}.ciscoccservice.com`));
        expect(services.get('api-ai-assistant')).toBe(resolvedUrl(`https://api-ai-assistant.${region}.ciscoccservice.com`));
      }
      expect(started).toHaveBeenCalledTimes(2);
      expect(update).toHaveBeenCalledTimes(reason === 'REGION_MISMATCH_REGION_FAILOVER' ? 0 : 2);
      expect(services.get('identity')).toBe(resolvedUrl('https://identity.webex.com'));
      expect(services.get('mercury')).toBe(resolvedUrl('https://mercury.example.com'));
      // Discovery is authoritative once it satisfies the header and the fallback is removed.
      setServiceUrls('postauth', [{name: 'wcc-api-gateway', defaultUrl: 'https://api-mr.loadus2.ciscoccservice.com'}]);
      const interceptor = new ServiceInterceptor({webex: host});
      for (const resource of [SUBSCRIBE_API, 'v1/agents/reload', 'v1/agents/login', 'v1/realtime/subscribe']) {
        const request = await interceptor.onRequest({service: 'wcc-api-gateway', resource});
        expect(request.uri).toBe(`https://api-mr.loadus2.ciscoccservice.com/${resource}`);
      }
    });

    it.each(['', 'bad.region'])(
      'keeps the selected region when a later region-failover response has header "%s"', async (region) => {
        const {services} = useCatalog();
        const update = jest.spyOn(services, 'updateCatalog');
        await connectAfterMismatch('loadus2', 'REGION_MISMATCH_REGION_FAILOVER');
        update.mockClear();
        await connectAfterMismatch(region, 'REGION_MISMATCH_REGION_FAILOVER');
        expect(services.get('wcc-api-gateway')).toBe(resolvedUrl('https://api-mr.loadus2.ciscoccservice.com'));
        expect(services.get('api-ai-assistant')).toBe(resolvedUrl('https://api-ai-assistant.loadus2.ciscoccservice.com'));
        expect(services.updateServices).not.toHaveBeenCalled();
        expect(update).not.toHaveBeenCalled();
      }
    );

    it('uses refreshed U2C routing without installing regional overrides', async () => {
      const {services, setServiceUrls} = useCatalog();
      const update = jest.spyOn(services, 'updateCatalog');
      const started = jest.fn();
      connectionService.on('recoveryStarted', started);
      services.updateServices.mockImplementationOnce(async () => {
        setServiceUrls('postauth', [
          {name: 'wcc-api-gateway', defaultUrl: 'https://api-mr.devus2.ciscoccservice.com'},
          {name: 'api-ai-assistant', defaultUrl: 'https://api-ai-assistant.devus2.ciscoccservice.com'},
        ]);
      });
      await connectAfterMismatch('devus2', 'REGION_MISMATCH_ORG_OVERRIDE');
      expect(services.updateServices).toHaveBeenCalledWith({forceRefresh: true});
      expect(services.get('wcc-api-gateway')).toBe(resolvedUrl('https://api-mr.devus2.ciscoccservice.com'));
      expect(services.get('api-ai-assistant')).toBe(resolvedUrl('https://api-ai-assistant.devus2.ciscoccservice.com'));
      expect(update).not.toHaveBeenCalled();
      expect(started).toHaveBeenCalledTimes(1);
    });

    it('keeps cleanup idle when U2C only adds a trailing slash to the same gateway', async () => {
      const {services, setServiceUrls} = useCatalog();
      const started = jest.fn();
      connectionService.on('recoveryStarted', started);
      services.updateServices.mockImplementationOnce(async () => {
        setServiceUrls('postauth', [
          {name: 'wcc-api-gateway', defaultUrl: 'https://api-mr.loadus1.ciscoccservice.com/'},
          {name: 'api-ai-assistant', defaultUrl: 'https://api-ai-assistant.loadus1.ciscoccservice.com'},
        ]);
      });
      await connectAfterMismatch('loadus1', 'REGION_MISMATCH_ORG_OVERRIDE');
      expect(started).not.toHaveBeenCalled();
    });

    it('corrects only AI routing when U2C already moved the gateway', async () => {
      const {services, setServiceUrls} = useCatalog();
      const update = jest.spyOn(services, 'updateCatalog');
      services.updateServices.mockImplementationOnce(async () => {
        setServiceUrls('postauth', [
          {name: 'wcc-api-gateway', defaultUrl: 'https://api-mr.loadus2.ciscoccservice.com'},
          {name: 'api-ai-assistant', defaultUrl: 'https://api-ai-assistant.loadus1.ciscoccservice.com'},
        ]);
      });
      await connectAfterMismatch('loadus2', 'REGION_MISMATCH_ORG_OVERRIDE');
      expect(services.get('wcc-api-gateway')).toBe(resolvedUrl('https://api-mr.loadus2.ciscoccservice.com'));
      expect(update).toHaveBeenCalledWith('override', services.list ? {
        serviceLinks: {'api-ai-assistant': 'https://api-ai-assistant.loadus2.ciscoccservice.com'},
        hostCatalog: {},
      } : {services: [{id: 'api-ai-assistant', serviceName: 'api-ai-assistant', serviceUrls: [
        {baseUrl: 'https://api-ai-assistant.loadus2.ciscoccservice.com', priority: 1},
      ]}]});
    });

    it('uses the alternate gateway that U2C advertises for the effective region', async () => {
      const {services} = useCatalog();
      services._hostCatalog = {
        'api.loadus2.ciscoccservice.com': [
          {host: 'api.loadus2.ciscoccservice.com', id: 'urn:TEAM:loadus2:wcc-api-gateway', priority: 5, ttl: -1},
        ],
      };
      services._services = [{
        id: 'urn:TEAM:loadus2:wcc-api-gateway', serviceName: 'wcc-api-gateway',
        serviceUrls: [{baseUrl: 'https://api.loadus2.ciscoccservice.com', priority: 5}],
      }];
      await connectAfterMismatch('loadus2', 'REGION_MISMATCH_ORG_OVERRIDE');
      expect(services.get('wcc-api-gateway')).toBe(resolvedUrl('https://api.loadus2.ciscoccservice.com'));
    });

    it('removes a fallback override when U2C catches up to the effective region', async () => {
      const {services, setServiceUrls, getOverrides} = useCatalog({mercury: 'https://mercury.example.com'});
      await connectAfterMismatch();
      expect(getOverrides()['wcc-api-gateway']).toBe(resolvedUrl('https://api-mr.loadus2.ciscoccservice.com'));
      services.updateServices.mockImplementationOnce(async () => {
        setServiceUrls('postauth', [
          {name: 'wcc-api-gateway', defaultUrl: 'https://api-mr.loadus2.ciscoccservice.com'},
          {name: 'api-ai-assistant', defaultUrl: 'https://api-ai-assistant.loadus2.ciscoccservice.com'},
        ]);
      });
      await connectAfterMismatch();
      expect(getOverrides()).toEqual({mercury: resolvedUrl('https://mercury.example.com')});
      expect(services.get('wcc-api-gateway')).toBe(resolvedUrl('https://api-mr.loadus2.ciscoccservice.com'));
    });

    it.each([
      {name: 'api-ai-assistant', url: 'https://ai.example.test'},
      {name: 'wcc-api-gateway', url: 'https://localhost:3000'},
      {name: 'wcc-api-gateway', url: 'https://api-mr.loadus1.ciscoccservice.com'},
    ])('preserves the explicit $name override at $url while moving the other service', async ({name, url}) => {
      const {services} = useCatalog({[name]: url});
      const started = jest.fn();
      connectionService.on('recoveryStarted', started);
      await connectAfterMismatch('loadus2', 'REGION_MISMATCH_REGION_FAILOVER');
      expect(services.get(name)).toBe(resolvedUrl(url));
      const other = name === 'wcc-api-gateway' ? 'api-ai-assistant' : 'wcc-api-gateway';
      const host = other === 'wcc-api-gateway' ? 'api-mr' : other;
      expect(services.get(other)).toBe(resolvedUrl(`https://${host}.loadus2.ciscoccservice.com`));
      expect(started).toHaveBeenCalledTimes(name === 'wcc-api-gateway' ? 0 : 1);
    });

    it.each([
      {region: 'loadus1'}, {region: ''}, {region: 'bad.region'},
      {region: 'https://api-mr.loadus2.ciscoccservice.com'},
    ])('does not clean up an unchanged host: %o', async ({region}) => {
      const {services} = useCatalog();
      const update = jest.spyOn(services, 'updateCatalog');
      const started = jest.fn();
      connectionService.on('recoveryStarted', started);
      await connectAfterMismatch(region);
      expect(update).not.toHaveBeenCalled();
      expect(started).not.toHaveBeenCalled();
    });

  });

  it.each([
    'REGION_MISMATCH_REGION_FAILOVER',
    'REGION_MISMATCH_ORG_OVERRIDE',
    'REGION_MISMATCH_ORG_OVERRIDE_SUPERSEDED',
    'REGION_MISMATCH_NO_OVERRIDE',
  ])('keeps initial connect pending across repeated %s responses', async (reason) => {
    connectionService.stop();
    jest.spyOn(Math, 'random').mockReturnValue(0);
    const conflict = {statusCode: 409, body: {reason}};
    mockWebSocketManager.initWebSocket
      .mockRejectedValueOnce(conflict)
      .mockRejectedValueOnce(conflict);
    const connected = connectionService.connect();
    await flush();

    expect(mockWebSocketManager.initWebSocket).toHaveBeenCalledTimes(1);
    await tick(1000);
    expect(mockWebSocketManager.initWebSocket).toHaveBeenCalledTimes(2);
    expect(connectionService.getRecoveryState()?.retryAfterMs).toBe(2000);
    await tick(2000);
    expect(updateServices).toHaveBeenCalledTimes(reason === 'REGION_MISMATCH_REGION_FAILOVER' ? 0 : 2);
    await expect(connected).resolves.toEqual({});
    expect(mockWebSocketManager.initWebSocket).toHaveBeenCalledTimes(3);
  });

  it('continues the REGION retry schedule for subscribe failover conflicts without refreshing U2C', async () => {
    jest.spyOn(Math, 'random').mockReturnValue(0);
    for (let attempt = 0; attempt < 5; attempt += 1) {
      mockWebSocketManager.initWebSocket.mockRejectedValueOnce({
        statusCode: 409, body: {reason: 'REGION_MISMATCH_REGION_FAILOVER'},
      });
    }
    const restoreSession = jest.fn();
    connectionService.on('sessionRestoreRequired', restoreSession);
    connectionService.setRecoverySettings({multiRegionEnabled: true});
    connectionService.handleRegionSwitch({
      orgId: 'org', trackingId: 'switch', data: {operation: 'FAILOVER', scope: 'REGION'},
    });

    for (const delay of [100000, 60000, 50000, 50000, 50000]) {
      expect(connectionService.getRecoveryState()?.retryAfterMs).toBe(delay);
      await tick(delay);
      expect(restoreSession).not.toHaveBeenCalled();
    }
    await tick(50000);
    expect(restoreSession).toHaveBeenCalledTimes(1);
    expect(updateServices).not.toHaveBeenCalled();
  });

  it.each([
    'REGION_MISMATCH_REGION_FAILOVER', 'REGION_MISMATCH_ORG_OVERRIDE',
    'REGION_MISMATCH_ORG_OVERRIDE_SUPERSEDED', 'REGION_MISMATCH_NO_OVERRIDE',
  ])('rejects initial %s conflicts after four short retries', async (reason) => {
    connectionService.stop();
    jest.spyOn(Math, 'random').mockReturnValue(0.5);
    const conflict = {statusCode: 409, body: {reason}};
    mockWebSocketManager.initWebSocket.mockRejectedValue(conflict);
    const rejected = expect(connectionService.connect()).rejects.toBe(conflict);
    await flush();

    for (const [index, delay] of [1250, 2500, 5000, 10000].entries()) {
      expect(connectionService.getRecoveryState()?.retryAfterMs).toBe(delay);
      await tick(delay - 1);
      expect(mockWebSocketManager.initWebSocket).toHaveBeenCalledTimes(index + 1);
      await tick(1);
    }
    await rejected;
    await tick(600000);
    expect(mockWebSocketManager.initWebSocket).toHaveBeenCalledTimes(5);
    expect(updateServices).toHaveBeenCalledTimes(reason === 'REGION_MISMATCH_REGION_FAILOVER' ? 0 : 4);
    expect(jest.getTimerCount()).toBe(0);
  });

  it.each([
    {scope: 'ORG', operation: 'FAILOVER', delays: [50000, 50000, 50000, 50000]},
    {scope: 'ORG', operation: 'FAILBACK', delays: [50000, 50000, 50000, 50000]},
    {scope: 'REGION', operation: 'FAILOVER', delays: [100000, 60000, 50000, 50000]},
    {scope: 'REGION', operation: 'FAILBACK', delays: [100000, 60000, 50000, 50000]},
    {scope: undefined, operation: 'FAILOVER', delays: [100000, 60000, 50000, 50000]},
    {scope: 'unknown', operation: 'FAILOVER', delays: [100000, 60000, 50000, 50000]},
  ])('uses Desktop retry delays for $scope $operation', async ({scope, operation, delays}) => {
    jest.spyOn(Math, 'random').mockReturnValue(0.5);
    mockWebSocketManager.initWebSocket.mockRejectedValue(new Error('Connection failed'));
    connectionService.setRecoverySettings({multiRegionEnabled: true});
    connectionService.handleRegionSwitch({
      type: 'SYSTEM_REGION_SWITCH', orgId: 'org', trackingId: 'switch',
      data: {operation, scope},
    });

    for (const [index, base] of delays.entries()) {
      const delay = base * 1.25;
      expect(connectionService.getRecoveryState()?.retryAfterMs).toBe(delay);
      await tick(delay - 1);
      expect(mockWebSocketManager.initWebSocket).toHaveBeenCalledTimes(index);
      await tick(1);
      expect(mockWebSocketManager.initWebSocket).toHaveBeenCalledTimes(index + 1);
    }
  });

  it('waits for station-restoration acknowledgement before publishing ready', async () => {
    const restoreSession = jest.fn();
    const started = jest.fn();
    connectionService.on('sessionRestoreRequired', restoreSession);
    connectionService.on('recoveryStarted', started);
    startRegionRecovery();
    expect(started).toHaveBeenCalledTimes(1);
    await tick(49999);
    expect(mockWebSocketManager.initWebSocket).not.toHaveBeenCalled();
    await tick(1);
    expect(restoreSession).toHaveBeenCalledTimes(1);
    expect(connectionService.getRecoveryState()?.status).toBe('recovering');
    const request = restoreSession.mock.calls[0][0];
    expect(request).toEqual({attempt: 1, startedAt: expect.any(Number)});
    expect(connectionService.sessionRestored(request, {status: 'ready', reason: 'region-switch'}))
      .toBe(true);
    expect(connectionService.getRecoveryState()).toEqual({
      status: 'ready', reason: 'region-switch', trackingId: 'switch', operation: 'FAILOVER', scope: 'ORG',
    });
    expect(connectionService.isRecovering()).toBe(false);
    expect(connectionService.sessionRestored(request, {status: 'ready', reason: 'region-switch'}))
      .toBe(false);
    expect(jest.getTimerCount()).toBe(2);
  });

  it('uses the next connection slot if the station loses its socket before acknowledgement', async () => {
    const restoreSession = jest.fn();
    connectionService.on('sessionRestoreRequired', restoreSession);
    startRegionRecovery();
    await tick(50000);
    const first = restoreSession.mock.calls[0][0];
    mockWebSocketManager.usable = false;
    expect(connectionService.sessionRestored(first, {status: 'ready', reason: 'region-switch'}))
      .toBe(false);
    expect(connectionService.getRecoveryState()?.retryAfterMs).toBe(50000);
    await tick(50000);
    expect(restoreSession).toHaveBeenCalledTimes(2);
    expect(restoreSession.mock.calls[1][0].attempt).toBe(2);
    expect(connectionService.sessionRestored(restoreSession.mock.calls[1][0], {
      status: 'stationLoginRequired', reason: 'session-restore-failed',
    })).toBe(true);
    expect(connectionService.getRecoveryState()?.status).toBe('stationLoginRequired');
  });

  it('ignores station-restoration replies after stop', async () => {
    const restoreSession = jest.fn();
    connectionService.on('sessionRestoreRequired', restoreSession);
    startRegionRecovery();
    await tick(50000);
    const request = restoreSession.mock.calls[0][0];
    connectionService.stop();
    expect(connectionService.sessionRestored(request, {status: 'ready', reason: 'region-switch'}))
      .toBe(false);
    connectionService.sessionRestoreFailed(request, {statusCode: 503});
    await tick(600000);
    expect(mockWebSocketManager.initWebSocket).toHaveBeenCalledTimes(1);
    expect(jest.getTimerCount()).toBe(0);
  });

  it('publishes unavailable when station restoration reports expired credentials', async () => {
    const restoreSession = jest.fn();
    connectionService.on('sessionRestoreRequired', restoreSession);
    startRegionRecovery();
    await tick(50000);
    connectionService.sessionRestoreFailed(restoreSession.mock.calls[0][0], {statusCode: 401});
    expect(connectionService.getRecoveryState()).toEqual({
      status: 'unavailable', reason: 'authentication-failed', autoAvailable: undefined,
      trackingId: 'switch', operation: 'FAILOVER', scope: 'ORG',
    });
    expect(mockWebSocketManager.close).toHaveBeenLastCalledWith(false, 'recoveryFailed');
    await tick(600000);
    expect(mockWebSocketManager.initWebSocket).toHaveBeenCalledTimes(1);
  });

  it('does not request station restoration after stopping during Welcome', async () => {
    const welcome = createDeferred<any>();
    mockWebSocketManager.initWebSocket.mockReturnValueOnce(welcome.promise);
    const restoreSession = jest.fn();
    connectionService.on('sessionRestoreRequired', restoreSession);
    startRegionRecovery();
    await tick(50000);

    connectionService.stop();
    welcome.resolve({agentId: 'agent'});
    await flush();

    expect(restoreSession).not.toHaveBeenCalled();
    expect(connectionService.isRecovering()).toBe(false);
    expect(jest.getTimerCount()).toBe(0);
  });

  it('monitors an existing socket and resets listeners without reconnecting it', async () => {
    reset();
    expect(mockWebSocketManager.listenerCount('message')).toBe(1);
    expect(mockWebSocketManager.listenerCount('socketClose')).toBe(1);
    expect(jest.getTimerCount()).toBe(2);
    await tick(7999);
    expect(events).not.toHaveBeenCalled();
    await tick(1);
    expect(events).toHaveBeenLastCalledWith(lost);
    expect(mockWebSocketManager.handleConnectionLost).toHaveBeenLastCalledWith(lost);
    expect(mockWebSocketManager.initWebSocket).not.toHaveBeenCalled();
  });

  it('returns Welcome from explicit connect without emitting an ordinary reconnect', async () => {
    connectionService.stop();
    const welcome = createDeferred<any>();
    mockWebSocketManager.initWebSocket.mockReturnValueOnce(welcome.promise);
    const connection = connectionService.connect();
    const resolved = jest.fn();
    connection.then(resolved);
    await flush();
    expect(resolved).not.toHaveBeenCalled();
    welcome.resolve({agentId: 'agent'});
    await expect(connection).resolves.toEqual({agentId: 'agent'});
    expect(mockWebSocketManager.initWebSocket).toHaveBeenCalledWith({
      body: mockSubscribeRequest,
      resource: SUBSCRIBE_API,
      reportPostauthCatalogAuthFailure: true,
    });
    expect(events).not.toHaveBeenCalled();
  });

  it('reuses subscribe-and-connect and waits for Welcome before reporting reconnection', async () => {
    const welcome = createDeferred<any>();
    mockWebSocketManager.initWebSocket.mockReturnValueOnce(welcome.promise);
    lose();
    expect(events).toHaveBeenLastCalledWith(lost);
    await tick(4999);
    expect(mockWebSocketManager.initWebSocket).not.toHaveBeenCalled();
    await tick(1);
    expect(mockWebSocketManager.initWebSocket).toHaveBeenCalledTimes(1);
    expect(mockWebSocketManager.initWebSocket).toHaveBeenCalledWith({body: mockSubscribeRequest, resource: SUBSCRIBE_API});
    expect(events).toHaveBeenCalledTimes(1);
    mockWebSocketManager.usable = true;
    welcome.resolve({});
    await flush();
    expect(events).toHaveBeenLastCalledWith({...lost, isConnectionLost: false, isSocketReconnected: true});
    expect(jest.getTimerCount()).toBe(2);
  });

  it('retries a failed connection on the next five-second slot', async () => {
    const error = {statusCode: 503};
    mockWebSocketManager.initWebSocket.mockRejectedValueOnce(error);
    lose();
    await tick(5000);
    await tick(4999);
    expect(mockWebSocketManager.initWebSocket).toHaveBeenCalledTimes(1);
    await tick(1);
    expect(mockWebSocketManager.initWebSocket).toHaveBeenCalledTimes(2);
    expect(events).toHaveBeenLastCalledWith({...lost, isConnectionLost: false, isSocketReconnected: true});
  });

  it.each([
    ['network error', new Error('Network error')],
    ['network status zero', {statusCode: 0}],
    ['subscribe timeout', new Error('Service.aqm.reqs.Timeout')],
    ['Welcome timeout', new Error('Welcome timeout')],
    ['offline browser', undefined],
  ])('continues reconnecting after a 409 followed by %s', async (_name, error) => {
    mockWebSocketManager.initWebSocket.mockRejectedValueOnce({statusCode: 409, headers: {
      'x-wxcc-region-reason': 'REGION_MISMATCH_REGION_FAILOVER',
    }});
    lose();
    await tick(5000);
    if (error) mockWebSocketManager.initWebSocket.mockRejectedValueOnce(error);
    else Object.defineProperty(global, 'navigator', {value: {onLine: false}, configurable: true});
    await tick(5000);

    expect(connectionService.getRecoveryState()).toEqual({
      status: 'recovering', reason: 'region-mismatch',
    });
    expect(mockWebSocketManager.shouldReconnect).toBe(true);
    Object.defineProperty(global, 'navigator', {value: {onLine: true}, configurable: true});
    await tick(5000);
    expect(mockWebSocketManager.hasUsableSocket()).toBe(true);
    expect(events).toHaveBeenLastCalledWith({...lost, isConnectionLost: false, isSocketReconnected: true});
  });

  it('keeps one pending connection while retry slots elapse', async () => {
    const pending = createDeferred<any>();
    mockWebSocketManager.initWebSocket.mockReturnValueOnce(pending.promise);
    lose();
    await tick(5000);
    await tick(12000);
    mockWebSocketManager.emit('message', JSON.stringify({keepalive: 'true'}));
    expect(mockWebSocketManager.initWebSocket).toHaveBeenCalledTimes(1);
    pending.reject(new Error('connection unavailable'));
    await flush();
    await tick(2999);
    expect(mockWebSocketManager.initWebSocket).toHaveBeenCalledTimes(1);
    await tick(1);
    expect(mockWebSocketManager.initWebSocket).toHaveBeenCalledTimes(2);
  });

  it('clears scheduled reconnects and socket listeners on stop', async () => {
    lose();
    connectionService.stop();
    await tick(60000);
    expect(mockWebSocketManager.initWebSocket).not.toHaveBeenCalled();
    expect(jest.getTimerCount()).toBe(0);
    expect(mockWebSocketManager.listenerCount('message')).toBe(0);
    expect(mockWebSocketManager.listenerCount('socketClose')).toBe(0);
    expect(connectionService.listenerCount('connectionLost')).toBe(1);
  });

  it.each(['stop', 'reset'])('ignores a pending connection after %s', async (action) => {
    const pending = createDeferred<any>();
    mockWebSocketManager.initWebSocket.mockReturnValueOnce(pending.promise);
    lose();
    await tick(5000);
    if (action === 'reset') {
      mockWebSocketManager.usable = true;
      reset();
    } else connectionService[action]();
    expect(mockWebSocketManager.close).toHaveBeenCalledTimes(1);
    pending.resolve({});
    await flush();
    expect(mockWebSocketManager.initWebSocket).toHaveBeenCalledTimes(1);
    expect(events.mock.calls.filter(([event]) => event.isSocketReconnected)).toHaveLength(0);
  });

  it('reports an externally restored socket once before ordinary keepalives resume', () => {
    connectionService.stop();
    connectionService.reset(true);
    expect(events).toHaveBeenLastCalledWith({...lost, isConnectionLost: false, isSocketReconnected: true});
    mockWebSocketManager.emit('message', JSON.stringify({keepalive: 'true'}));
    expect(events).toHaveBeenLastCalledWith({...lost, isConnectionLost: false, isKeepAlive: true});
    expect(events.mock.calls.filter(([event]) => event.isSocketReconnected)).toHaveLength(1);
  });

  it('stops reconnecting when the socket asks for closure without retry', async () => {
    mockWebSocketManager.shouldReconnect = false;
    mockWebSocketManager.emit('socketClose', {shouldReconnect: false});
    await tick(60000);
    expect(mockWebSocketManager.initWebSocket).not.toHaveBeenCalled();
    expect(mockWebSocketManager.listenerCount('socketClose')).toBe(0);
  });

  it('does not reconnect while the browser is offline', async () => {
    Object.defineProperty(global, 'navigator', {value: {onLine: false}, configurable: true});
    lose();
    await tick(5000);
    expect(mockWebSocketManager.initWebSocket).not.toHaveBeenCalled();
    Object.defineProperty(global, 'navigator', {value: {onLine: true}, configurable: true});
    await tick(5000);
    expect(mockWebSocketManager.initWebSocket).toHaveBeenCalledTimes(1);
  });

  it.each([50000, 30000])('closes a pending reconnect after the %s ms watchdog', async (timeout) => {
    connectionService.setConnectionProp({lostConnectionRecoveryTimeout: timeout});
    reset();
    const pending = createDeferred<any>();
    mockWebSocketManager.initWebSocket.mockReturnValueOnce(pending.promise);
    lose();
    await tick(5000);
    await tick(timeout - 5000);
    expect(mockWebSocketManager.close).toHaveBeenCalledWith(false, 'Restore watchdog expired');
    expect(events).toHaveBeenLastCalledWith({...lost, isRestoreFailed: true});
    pending.resolve({});
    await flush();
    await tick(60000);
    expect(mockWebSocketManager.initWebSocket).toHaveBeenCalledTimes(1);
    expect(events.mock.calls.filter(([event]) => event.isSocketReconnected)).toHaveLength(0);
    expect(jest.getTimerCount()).toBe(0);
  });

  it('accepts a late keepalive on an already admitted quiet socket', async () => {
    await tick(50000);
    expect(events).toHaveBeenLastCalledWith({...lost, isRestoreFailed: true});
    expect(mockWebSocketManager.close).not.toHaveBeenCalled();
    expect(mockWebSocketManager.shouldReconnect).toBe(false);
    mockWebSocketManager.emit('message', JSON.stringify({type: 'AgentStateChange'}));
    expect(events).toHaveBeenLastCalledWith({...lost, isRestoreFailed: true});
    mockWebSocketManager.emit('message', JSON.stringify({keepalive: 'true'}));
    expect(events).toHaveBeenLastCalledWith({...lost, isConnectionLost: false, isKeepAlive: true});
    expect(jest.getTimerCount()).toBe(2);
  });

  it.each([true, false])('resets liveness timers after a valid message (keepalive %s)', async (keepalive) => {
    await tick(7000);
    mockWebSocketManager.emit('message', JSON.stringify(keepalive ? {keepalive: 'true'} : {type: 'AgentStateChange'}));
    if (keepalive) {
      expect(events).toHaveBeenLastCalledWith({...lost, isConnectionLost: false, isKeepAlive: true});
    } else {
      expect(events).not.toHaveBeenCalled();
    }
    await tick(7000);
    expect(events).toHaveBeenCalledTimes(keepalive ? 1 : 0);
    await tick(1000);
    expect(events).toHaveBeenLastCalledWith({...lost, isKeepAlive: keepalive});
  });

  it.each(['not json', 'null', '7'])('ignores malformed liveness payload %s', (message) => {
    mockWebSocketManager.emit('message', message);
    expect(events).not.toHaveBeenCalled();
    expect(jest.getTimerCount()).toBe(2);
  });

  it('observes socket loss before Welcome and retries after the pending socket settles', async () => {
    const pending = createDeferred<any>();
    mockWebSocketManager.initWebSocket.mockReturnValueOnce(pending.promise);
    lose();
    await tick(5000);
    lose();
    expect(jest.getTimerCount()).toBe(2);
    pending.resolve({});
    await flush();
    expect(events.mock.calls.filter(([event]) => event.isSocketReconnected)).toHaveLength(0);
    await tick(5000);
    expect(mockWebSocketManager.initWebSocket).toHaveBeenCalledTimes(2);
    expect(events).toHaveBeenLastCalledWith({...lost, isConnectionLost: false, isSocketReconnected: true});
  });
});
