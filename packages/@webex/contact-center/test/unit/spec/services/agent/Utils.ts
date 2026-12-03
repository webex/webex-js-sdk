import {
  addToChannelBatch,
  buildChannelStateChange,
  correlateChannelNotification,
  getChannelBatchDelay,
  getChannelNotificationKey,
  getDisconnectedChannels,
  getPrimaryChannelNotification,
  getTargetChannels,
  isChannelBatchComplete,
  isChannelRequestComplete,
  isChannelRequestFailure,
  isCurrentAgentSession,
  isTrackingId,
  seedChannelStates,
  shouldEmitChannelBatchFirst,
  withPrimaryChannelState,
} from '../../../../../src/services/agent/Utils';
import type {
  ChannelStates,
  AgentChannelTypeStates,
  ChannelBatch,
  ChannelStateChangeSuccess,
  ChannelType,
  PendingChannelStateChange,
  ReloginSuccess,
} from '../../../../../src/services/agent/types';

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

const channelNotification = (
  channelType: ChannelType,
  detail: Partial<AgentChannelTypeStates> = {},
  trackingId: unknown = 'req-1'
): ChannelStateChangeSuccess =>
  ({
    data: {channelType, trackingId, agentChannelStateDetail: channelDetail(detail)},
  } as unknown as ChannelStateChangeSuccess);

describe('isTrackingId', () => {
  it.each([
    ['req-1', true],
    ['', false],
    [null, false],
    [undefined, false],
    [42, false],
  ])('returns %p -> %p', (value, expected) => {
    expect(isTrackingId(value)).toBe(expected);
  });
});

describe('isCurrentAgentSession', () => {
  // Cases: same session, different (stale) session, missing/empty/non-string on the wire
  // (fail-open so legitimate notifications without a session id are never dropped),
  // and no current session known yet (pre-login).
  it.each([
    ['s1', 's1', true],
    ['s1', 's2', false],
    [undefined, 's2', true],
    [null, 's2', true],
    ['', 's2', true],
    [42, 's2', true],
    ['s1', undefined, true],
    [undefined, undefined, true],
  ])('returns %p vs current %p -> %p', (agentSessionId, current, expected) => {
    expect(isCurrentAgentSession(agentSessionId, current)).toBe(expected);
  });
});

describe('getChannelNotificationKey', () => {
  it('is equal for a redelivery of the same notification', () => {
    expect(getChannelNotificationKey(channelNotification('chat', {stateChangeTimestamp: 1}))).toBe(
      getChannelNotificationKey(channelNotification('chat', {stateChangeTimestamp: 1}))
    );
  });

  it.each([
    ['trackingId', channelNotification('chat', {}, 'req-2')],
    ['channel', channelNotification('email')],
    ['agentState', channelNotification('chat', {agentState: 'Available'})],
    ['auxCodeId', channelNotification('chat', {auxCodeId: 'idle-2'})],
    ['stateChangeTimestamp', channelNotification('chat', {stateChangeTimestamp: 2})],
    ['pendingIdle', channelNotification('chat', {pendingIdle: true})],
  ])('differs when the %s differs', (_field, other) => {
    expect(getChannelNotificationKey(other)).not.toBe(
      getChannelNotificationKey(channelNotification('chat'))
    );
  });
});

describe('getPrimaryChannelNotification', () => {
  it.each([
    [['social', 'chat', 'telephony'], 'telephony'],
    [['email', 'chat'], 'chat'],
    [['social', 'email'], 'email'],
    [['social'], 'social'],
  ])('picks the highest-priority channel of %p', (channels, expected) => {
    const events = (channels as ChannelType[]).map((channel) => channelNotification(channel));

    expect(getPrimaryChannelNotification(events).data.channelType).toBe(expected);
  });
});

const pendingRequest = (
  remaining: ChannelType[],
  trackingId?: string
): PendingChannelStateChange => ({
  trackingId,
  remaining: new Set(remaining),
  resolve: jest.fn(),
  reject: jest.fn(),
  timer: undefined,
});

const batchOf = (channels: ChannelType[], firstAt = 0, lastAt = firstAt): ChannelBatch => ({
  events: channels.map((channel) => channelNotification(channel)),
  channels: new Set(channels),
  keys: new Set(),
  firstAt,
  lastAt,
});

describe('getTargetChannels', () => {
  const channelStates: ChannelStates = {telephony: channelDetail(), chat: channelDetail()};

  it.each([
    [undefined, ['telephony', 'chat']],
    [[], ['telephony', 'chat']],
    [['chat'], ['chat']],
  ])('targets %p -> %p', (requested, expected) => {
    expect(getTargetChannels(channelStates, requested as ChannelType[])).toEqual(expected);
  });
});

describe('getDisconnectedChannels', () => {
  it('returns only the channels idled by a socket disconnect', () => {
    expect(
      getDisconnectedChannels({
        telephony: channelDetail({stateChangeReason: 'agent-wss-disconnect'}),
        chat: channelDetail({stateChangeReason: ''}),
        email: channelDetail({stateChangeReason: 'agent-wss-disconnect'}),
      })
    ).toEqual(['telephony', 'email']);
  });
});

describe('correlateChannelNotification', () => {
  const data = (overrides = {}) =>
    ({channelType: 'chat', trackingId: 'req-1', isClientInitiated: true, ...overrides} as any);

  it('locks the trackingId and removes the channel on the first client-initiated match', () => {
    const pending = pendingRequest(['chat', 'email']);

    expect(correlateChannelNotification(pending, data())).toBe(true);
    expect(pending).toEqual(
      expect.objectContaining({trackingId: 'req-1', remaining: new Set(['email'])})
    );
  });

  it.each([
    ['no pending request', undefined, data()],
    ['an untargeted channel', pendingRequest(['email']), data()],
    ['a system change before the lock', pendingRequest(['chat']), data({isClientInitiated: false})],
    ['another trackingId after the lock', pendingRequest(['chat'], 'req-0'), data()],
  ])('does not correlate %s', (_name, pending, notification) => {
    const before = pending && {...pending, remaining: new Set(pending.remaining)};

    expect(correlateChannelNotification(pending, notification)).toBe(false);
    expect(pending).toEqual(before);
  });
});

describe('isChannelRequestComplete', () => {
  it.each([
    ['all channels reported', pendingRequest([], 'req-1'), 'req-1', true],
    ['channels remaining', pendingRequest(['chat'], 'req-1'), 'req-1', false],
    ['another trackingId', pendingRequest([], 'req-1'), 'req-2', false],
    ['no trackingId', pendingRequest([], 'req-1'), undefined, false],
    ['no pending request', undefined, 'req-1', false],
  ])('%s -> %p', (_name, pending, trackingId, expected) => {
    expect(isChannelRequestComplete(pending, trackingId)).toBe(expected);
  });
});

describe('isChannelRequestFailure', () => {
  it.each([
    ['a failure without trackingId', pendingRequest(['chat'], 'req-1'), undefined, true],
    ['a request not locked yet', pendingRequest(['chat']), 'req-2', true],
    ['matching trackingIds', pendingRequest(['chat'], 'req-1'), 'req-1', true],
    ['different trackingIds', pendingRequest(['chat'], 'req-1'), 'req-2', false],
    ['no pending request', undefined, 'req-1', false],
  ])('%s -> %p', (_name, pending, trackingId, expected) => {
    expect(isChannelRequestFailure(pending, trackingId)).toBe(expected);
  });
});

describe('shouldEmitChannelBatchFirst', () => {
  it.each([
    ['a new channel within the cap', 'email', 499, false],
    ['a new channel at the cap', 'email', 500, true],
    ['a channel already in the batch', 'chat', 10, true],
  ])('%s -> %p', (_name, channel, now, expected) => {
    expect(shouldEmitChannelBatchFirst(batchOf(['chat']), channel as ChannelType, now)).toBe(
      expected
    );
  });
});

describe('addToChannelBatch', () => {
  it('creates a batch, then appends in arrival order', () => {
    const first = channelNotification('chat');
    const second = channelNotification('email');

    const batch = addToChannelBatch(undefined, first, 'k1', 10);
    expect(addToChannelBatch(batch, second, 'k2', 30)).toBe(batch);

    expect(batch).toEqual({
      events: [first, second],
      channels: new Set(['chat', 'email']),
      keys: new Set(['k1', 'k2']),
      firstAt: 10,
      lastAt: 30,
    });
  });
});

describe('isChannelBatchComplete', () => {
  const capacity: ChannelStates = {telephony: channelDetail(), chat: channelDetail()};

  it.each([
    ['own request, all targets reported', true, pendingRequest([], 'T'), ['chat'], true],
    ['own request, targets remaining', true, pendingRequest(['telephony'], 'T'), ['chat'], false],
    ['system change, every channel with capacity', false, undefined, ['telephony', 'chat'], true],
    ['system change, some channels', false, undefined, ['chat'], false],
  ])('%s -> %p', (_name, isOwn, pending, channels, expected) => {
    expect(
      isChannelBatchComplete(batchOf(channels as ChannelType[]), isOwn, pending, capacity)
    ).toBe(expected);
  });

  it('is never complete for a system change when no channel has capacity', () => {
    expect(isChannelBatchComplete(batchOf(['chat']), false, undefined, {})).toBe(false);
  });
});

describe('getChannelBatchDelay', () => {
  it.each([
    ['own request: max wait only', true, 0, 40, 40, 460],
    ['system change: quiet gap after the last', false, 0, 20, 20, 200],
    ['system change: capped by max wait', false, 0, 400, 400, 100],
    ['already due', false, 0, 0, 500, 0],
  ])('%s', (_name, isOwn, firstAt, lastAt, now, expected) => {
    expect(getChannelBatchDelay(batchOf(['chat'], firstAt, lastAt), isOwn, now)).toBe(expected);
  });
});

describe('buildChannelStateChange', () => {
  it('builds the V1 fields from the primary channel and lists every channel', () => {
    const chat = channelNotification('chat', {agentState: 'Available', auxCodeId: ''});
    const telephony = channelNotification('telephony', {
      auxCodeId: 'idle-1',
      stateChangeTimestamp: 5,
      lastIdleCodeChangeTimestamp: 4,
      stateChangeReason: 'reason',
    });
    const channelStates: ChannelStates = {
      chat: chat.data.agentChannelStateDetail,
      telephony: telephony.data.agentChannelStateDetail,
    };

    const {primary, stateChange} = buildChannelStateChange([chat, telephony], channelStates);

    expect(primary).toBe(telephony);
    expect(stateChange).toEqual({
      channelType: 'telephony',
      trackingId: 'req-1',
      type: 'AgentStateChangeSuccess',
      auxCodeId: 'idle-1',
      lastStateChangeTimestamp: 5,
      lastIdleCodeChangeTimestamp: 4,
      lastStateChangeReason: 'reason',
      changedChannels: ['chat', 'telephony'],
      channelStates,
    });
    expect(stateChange.channelStates).not.toBe(channelStates);
  });

  it('defaults the aux code and reason to empty strings', () => {
    const event = channelNotification('chat', {auxCodeId: undefined, stateChangeReason: undefined});

    expect(buildChannelStateChange([event], {}).stateChange).toEqual(
      expect.objectContaining({auxCodeId: '', lastStateChangeReason: ''})
    );
  });

  it('deep-clones channelStates so consumer mutation does not affect the source', () => {
    const channelStates: ChannelStates = {
      telephony: channelDetail({agentState: 'Available'}),
      chat: channelDetail({agentState: 'Idle'}),
    };
    const {stateChange} = buildChannelStateChange(
      [channelNotification('telephony')],
      channelStates
    );

    expect(stateChange.channelStates).toEqual(channelStates);
    expect(stateChange.channelStates!.telephony).not.toBe(channelStates.telephony);
    expect(stateChange.channelStates!.chat).not.toBe(channelStates.chat);

    stateChange.channelStates!.telephony!.agentState = 'MUTATED';
    expect(channelStates.telephony!.agentState).toBe('Available');
  });
});
