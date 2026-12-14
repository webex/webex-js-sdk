import MetricsManager from '../../../../../src/metrics/MetricsManager';
import routingAgent from '../../../../../src/services/agent';
import AqmReqs from '../../../../../src/services/core/aqm-reqs';
import {Details} from '../../../../../src/services/core/Err';

jest.mock('../../../../../src/services/core/Utils', () => ({
  createErrDetailsObject: jest.fn(),
  getRoutingHost: jest.fn(),
  normalizeRecoveryFailure: jest.requireActual('../../../../../src/services/core/Utils').normalizeRecoveryFailure,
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
    const reqSpy = jest.spyOn(fakeAqm, 'req');
    const req = await agent.logout({data: {logoutReason: 'User requested logout'}});
    expect(req).toBeDefined();
    expect(reqSpy).toHaveBeenCalled();
  });

  it('reload', async () => {
    const reqSpy = jest.spyOn(fakeAqm, 'req');
    const req = await agent.reload({});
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
    ['stationLogin', '/v2/agents/login', '/v1/agents/login', 'AgentStationLoginSuccess', 'AgentStationLoginFailed'],
    ['logout', '/v2/agents/logout', '/v1/agents/logout', 'AgentLogoutSuccess', 'AgentLogoutFailed'],
  ])('%s selects V2 or V1 endpoint based on useV2 flag', (method, v2Url, v1Url, success, failure) => {
    const data = {} as any;

    const v2Conf = (agent[method] as any)({data, useV2: true});
    expect(v2Conf.url).toBe(v2Url);
    expect(v2Conf.data).toBe(data);
    expect(v2Conf.notifSuccess.bind).toEqual(
      expect.objectContaining({data: {type: success}})
    );
    expect(v2Conf.notifFail).toEqual(
      expect.objectContaining({bind: expect.objectContaining({data: {type: failure}})})
    );

    const v1Conf = (agent[method] as any)({data});
    expect(v1Conf.url).toBe(v1Url);
  });

  it('reload selects V2 or V1 endpoint and binds based on useV2 flag', () => {
    const v2Conf = (agent.reload as any)({useV2: true});
    expect(v2Conf.url).toBe('/v2/agents/reload');
    expect(v2Conf.notifSuccess.bind).toEqual({
      type: ['AgentReloginSuccess', 'AgentChannelReloginSuccess'],
      data: {type: ['AgentReloginSuccess', 'AgentChannelReloginSuccess']},
    });
    expect(v2Conf.notifFail.errId).toBe('Service.aqm.agent.reload');

    const v1Conf = (agent.reload as any)({});
    expect(v1Conf.url).toBe('/v1/agents/reload');
    expect(v1Conf.notifSuccess.bind).toEqual({
      type: 'AgentReloginSuccess',
      data: {type: 'AgentReloginSuccess'},
    });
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

  it.each([
    {
      shape: 'fully populated HTTP error',
      failure: {
        statusCode: 503,
        body: {error: {reason: 'INTERNAL_ERROR', reasonCode: '1037'}},
        headers: {trackingid: 'WX_CC_SDK_full-request-id'},
        response: {data: {errorType: 'routing'}},
      },
      details: {
        status: 503, reason: 'INTERNAL_ERROR', reasonCode: 1037,
        trackingId: 'WX_CC_SDK_full-request-id', type: 'routing',
      },
    },
    {
      shape: 'opaque Error',
      failure: new Error('Opaque station login failure'),
      details: {status: 0, trackingId: '', type: undefined},
    },
    {
      shape: 'legacy response status and headers',
      failure: {response: {status: 502, headers: {trackingid: 'WX_CC_SDK_legacy-request-id'}}},
      details: {status: 502, trackingId: 'WX_CC_SDK_legacy-request-id', type: undefined},
    },
  ])('retains station HTTP diagnostics in the existing Err class for $shape', ({failure, details}) => {
    const config = agent.stationLogin({data: {} as any});
    const error = config.err(failure);
    expect(error).toBeInstanceOf(Details);
    expect(error.id).toBe('Service.aqm.agent.stationLogin');
    expect(error.details).toStrictEqual(details);
  });
});
