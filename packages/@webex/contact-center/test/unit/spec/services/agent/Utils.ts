import {seedChannelStates, withPrimaryChannelState} from '../../../../../src/services/agent/Utils';
import type {ChannelStates, AgentChannelTypeStates, ReloginSuccess} from '../../../../../src/services/agent/types';

const channelDetail = (overrides: Partial<AgentChannelTypeStates> = {}): AgentChannelTypeStates => ({
  agentState: 'Idle',
  pendingIdle: false,
  auxCodeId: 'idle-1',
  totalChannelCount: 1,
  ...overrides,
});

describe('seedChannelStates', () => {
  const SUB_STATUS = 'Idle';
  const AUX_CODE = 'idle-1';

  it.each([
    [false],
    [undefined],
    [null],
  ])('returns empty channelStates and payload when manageChannelAvailability is %p', (flag) => {
    const channelsMap = {telephony: ['t1'], chat: ['c1'], email: [], social: []};

    const result = seedChannelStates(channelsMap, SUB_STATUS, AUX_CODE, flag as any);

    expect(result).toEqual({channelStates: {}, payload: {}});
  });

  it('seeds channels that have capacity and skips those without', () => {
    const channelsMap = {telephony: ['t1'], chat: ['c1', 'c2'], email: [], social: []};

    const result = seedChannelStates(channelsMap, SUB_STATUS, AUX_CODE, true);

    expect(result.channelStates).toEqual({
      telephony: {agentState: SUB_STATUS, auxCodeId: AUX_CODE, pendingIdle: false, totalChannelCount: 1},
      chat: {agentState: SUB_STATUS, auxCodeId: AUX_CODE, pendingIdle: false, totalChannelCount: 2},
    });
    expect(result.channelStates).not.toHaveProperty('email');
    expect(result.channelStates).not.toHaveProperty('social');
  });

  it('returns a shallow copy of channelStates in payload', () => {
    const channelsMap = {telephony: ['t1'], chat: [], email: [], social: []};

    const result = seedChannelStates(channelsMap, SUB_STATUS, AUX_CODE, true);

    expect(result.payload).toEqual({channelStates: result.channelStates});
    expect(result.payload.channelStates).not.toBe(result.channelStates);
  });

  it('returns empty channelStates when all channels have empty arrays', () => {
    const channelsMap = {telephony: [], chat: [], email: [], social: []};

    const result = seedChannelStates(channelsMap, SUB_STATUS, AUX_CODE, true);

    expect(result.channelStates).toEqual({});
    expect(result.payload).toEqual({channelStates: {}});
  });

  it('handles partial channelsMap with only some known channels present', () => {
    const channelsMap = {telephony: ['t1'], social: ['s1']} as Record<string, string[]>;

    const result = seedChannelStates(channelsMap, 'Available', '0', true);

    expect(result.channelStates).toEqual({
      telephony: {agentState: 'Available', auxCodeId: '0', pendingIdle: false, totalChannelCount: 1},
      social: {agentState: 'Available', auxCodeId: '0', pendingIdle: false, totalChannelCount: 1},
    });
    expect(result.channelStates).not.toHaveProperty('chat');
    expect(result.channelStates).not.toHaveProperty('email');
  });

  it('does not crash when channelsMap is undefined', () => {
    const result = seedChannelStates(undefined as any, SUB_STATUS, AUX_CODE, true);

    expect(result.channelStates).toEqual({});
  });

  it('respects PRIMARY_CHANNEL_PRIORITY order (telephony > chat > email > social)', () => {
    const channelsMap = {social: ['s1'], email: ['e1'], chat: ['c1'], telephony: ['t1']};

    const result = seedChannelStates(channelsMap, SUB_STATUS, AUX_CODE, true);

    expect(Object.keys(result.channelStates)).toEqual(['telephony', 'chat', 'email', 'social']);
  });
});

describe('withPrimaryChannelState', () => {
  it('returns data unchanged when channelStates is empty', () => {
    const data = {agentId: 'a1', type: 'AgentReloginSuccess'} as Partial<ReloginSuccess['data']>;

    const result = withPrimaryChannelState(data, {});

    expect(result).toEqual(data);
  });

  it('fills missing V1 fields from the primary channel (telephony)', () => {
    const channelStates: ChannelStates = {
      telephony: channelDetail({
        agentState: 'Available',
        auxCodeId: '0',
        stateChangeTimestamp: 1000,
        lastIdleCodeChangeTimestamp: 900,
      }),
      chat: channelDetail({agentState: 'Idle'}),
    };
    const data = {agentId: 'a1'} as Partial<ReloginSuccess['data']>;

    const result = withPrimaryChannelState(data, channelStates);

    expect(result).toEqual({
      agentId: 'a1',
      auxCodeId: '0',
      subStatus: 'Available',
      lastStateChangeTimestamp: 1000,
      lastIdleCodeChangeTimestamp: 900,
    });
  });

  it('keeps existing V1 fields when already present on data', () => {
    const channelStates: ChannelStates = {
      telephony: channelDetail({
        agentState: 'Available',
        auxCodeId: '0',
        stateChangeTimestamp: 1000,
        lastIdleCodeChangeTimestamp: 900,
      }),
    };
    const data = {
      agentId: 'a1',
      auxCodeId: 'existing-aux',
      subStatus: 'Idle' as const,
      lastStateChangeTimestamp: 2000,
      lastIdleCodeChangeTimestamp: 1500,
    } as Partial<ReloginSuccess['data']>;

    const result = withPrimaryChannelState(data, channelStates);

    expect(result.auxCodeId).toBe('existing-aux');
    expect(result.subStatus).toBe('Idle');
    expect(result.lastStateChangeTimestamp).toBe(2000);
    expect(result.lastIdleCodeChangeTimestamp).toBe(1500);
  });

  it('falls back to chat when telephony has no state', () => {
    const channelStates: ChannelStates = {
      chat: channelDetail({
        agentState: 'Available',
        auxCodeId: 'chat-aux',
        stateChangeTimestamp: 500,
        lastIdleCodeChangeTimestamp: 400,
      }),
    };
    const data = {agentId: 'a1'} as Partial<ReloginSuccess['data']>;

    const result = withPrimaryChannelState(data, channelStates);

    expect(result.auxCodeId).toBe('chat-aux');
    expect(result.subStatus).toBe('Available');
    expect(result.lastStateChangeTimestamp).toBe(500);
    expect(result.lastIdleCodeChangeTimestamp).toBe(400);
  });

  it.each([
    ['telephony', {telephony: channelDetail(), chat: channelDetail(), email: channelDetail(), social: channelDetail()}],
    ['chat', {chat: channelDetail(), email: channelDetail(), social: channelDetail()}],
    ['email', {email: channelDetail(), social: channelDetail()}],
    ['social', {social: channelDetail()}],
  ] as [string, ChannelStates][])('respects priority order: picks %s as primary', (expected, states) => {
    const data = {} as Partial<ReloginSuccess['data']>;

    const result = withPrimaryChannelState(data, states);

    expect(result.subStatus).toBe(states[expected as keyof typeof states]!.agentState);
  });

  it('leaves timestamp fields undefined when primary channel has no timestamps', () => {
    const channelStates: ChannelStates = {
      telephony: channelDetail({
        stateChangeTimestamp: undefined,
        lastIdleCodeChangeTimestamp: undefined,
      }),
    };
    const data = {agentId: 'a1'} as Partial<ReloginSuccess['data']>;

    const result = withPrimaryChannelState(data, channelStates);

    expect(result.lastStateChangeTimestamp).toBeUndefined();
    expect(result.lastIdleCodeChangeTimestamp).toBeUndefined();
    expect(result.auxCodeId).toBe('idle-1');
    expect(result.subStatus).toBe('Idle');
  });
});
