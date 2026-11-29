import MetricsManager from '../../../../../src/metrics/MetricsManager';
import routingAgent from '../../../../../src/services/agent';
import AqmReqs from '../../../../../src/services/core/aqm-reqs';

jest.mock('../../../../../src/services/core/Utils', () => ({
  createErrDetailsObject: jest.fn(),
  getRoutingHost: jest.fn(),
}));

jest.mock('../../../../../src/services/core/aqm-reqs');

describe('AQM routing agent', () => {
  let fakeAqm: jest.Mocked<AqmReqs>;
  let fakeMetricsManager: jest.Mocked<MetricsManager>;
  let agent: ReturnType<typeof routingAgent>;

  beforeEach(() => {
    jest.clearAllMocks();

    fakeAqm = new AqmReqs() as jest.Mocked<AqmReqs>;
    fakeAqm.reqEmpty = jest.fn().mockImplementation((fn) => fn);
    fakeAqm.req = jest.fn().mockImplementation((fn) => fn);
    fakeMetricsManager = {
      trackEvent: jest.fn()
    } as unknown as jest.Mocked<MetricsManager>;
    fakeMetricsManager.trackEvent = jest.fn();

    agent = routingAgent(fakeAqm);
  });

  it('logout', async () => {
    const reqSpy = jest.spyOn(fakeAqm, 'reqEmpty');
    reqSpy.mockRejectedValue(new Error('dasd'));
    const req = await agent.logout({data: {logoutReason: 'User requested logout'}});
    expect(req).toBeDefined();
    expect(reqSpy).toHaveBeenCalled();
  });

  it('reload', async () => {
    const reqSpy = jest.spyOn(fakeAqm, 'reqEmpty');
    const req = await agent.reload();
    expect(req).toBeDefined();
    expect(reqSpy).toHaveBeenCalled();
  });

  it('stationLogin', async () => {
    const reqSpy = jest.spyOn(fakeAqm, 'req');
    const req = await agent.stationLogin({data: {} as any});
    expect(req).toBeDefined();
    expect(reqSpy).toHaveBeenCalled();
  });

  it('stateChange', async () => {
    const reqSpy = jest.spyOn(fakeAqm, 'req');
    const req = await agent.stateChange({data: {} as any});
    expect(req).toBeDefined();
    expect(reqSpy).toHaveBeenCalled();
  });
  it.each([
    ['stationLoginV2', '/v2/agents/login', 'AgentStationLoginSuccess', 'AgentStationLoginFailed'],
    ['logoutV2', '/v2/agents/logout', 'AgentLogoutSuccess', 'AgentLogoutFailed'],
  ])('%s uses the V2 endpoint with the V1 notifications', (method, url, success, failure) => {
    const data = {} as any;
    const conf = (agent[method] as any)({data});

    expect(conf).toEqual(
      expect.objectContaining({
        url,
        data,
        notifSuccess: expect.objectContaining({bind: expect.objectContaining({data: {type: success}})}),
        notifFail: expect.objectContaining({bind: expect.objectContaining({data: {type: failure}})}),
      })
    );
  });

  it('reloadV2 settles on either relogin type', () => {
    const conf = (agent.reloadV2 as any)();

    expect(conf.url).toBe('/v2/agents/reload');
    expect(conf.notifSuccess.bind).toEqual({
      type: ['AgentReloginSuccess', 'AgentChannelReloginSuccess'],
      data: {type: ['AgentReloginSuccess', 'AgentChannelReloginSuccess']},
    });
    expect(conf.notifFail.errId).toBe('Service.aqm.agent.reload');
  });

  it('stateChangeV2 sends the channel request and binds the channel notifications', () => {
    const data = {channelType: ['chat', 'email'], state: 'Idle', auxCodeId: 'idle-1', agentId: 'a1'} as any;
    const conf = (agent.stateChangeV2 as any)({data});
    const envelopes = ['AgentChannelStateChange', 'AgentRequestEvent', 'RoutingMessage'];

    expect(conf.url).toBe('/v2/agents/session/state');
    expect(conf.method).toBe('PUT');
    expect(conf.data).toBe(data);
    expect(conf.notifSuccess.bind).toEqual({
      type: envelopes,
      data: {type: 'AgentChannelStateChanged'},
    });
    expect(conf.notifFail).toEqual({
      bind: {type: envelopes, data: {type: 'AgentChannelStateChangeFailed'}},
      errId: 'Service.aqm.agent.stateChange',
    });
  });

  it('buddyAgents', async () => {
    const reqSpy = jest.spyOn(fakeAqm, 'req');
    const req = await agent.buddyAgents({data: {} as any});
    expect(req).toBeDefined();
    expect(reqSpy).toHaveBeenCalled();
  });
});
