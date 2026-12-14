const {
  applyStateChangeChannelStates,
  buildChannelViews,
  getChannelsToChange,
  getLastSetIdleCode,
  getPrimaryChannelState,
  getSelectableIdleCodes,
  noteChannelFailure,
  resolveSessionChannelStates,
} = require('../../../../../../docs/samples/contact-center/granular-agent-state-utils');

const idleCodes = [
  {id: '0', name: 'Available', isSystem: false, isDefault: false},
  {id: 'break', name: 'Break', isSystem: false, isDefault: true},
  {id: 'lunch', name: 'Lunch', isSystem: false, isDefault: false},
  {id: 'rona', name: 'RONA', isSystem: true, isDefault: false},
];

const channel = (agentState, extra = {}) => ({
  agentState,
  auxCodeId: '0',
  ...extra,
});

describe('granular agent state sample utils', () => {
  describe('session snapshot', () => {
    const channelStates = {telephony: channel('Available'), chat: channel('Idle', {auxCodeId: 'break'})};

    it('treats a non-empty channel map as the granular session', () => {
      expect(resolveSessionChannelStates({channelStates})).toEqual({channelStates, granular: true});
    });

    it.each([
      ['omitted', {}],
      ['empty', {channelStates: {}}],
    ])('clears the map when channel states are %s', (_label, payload) => {
      expect(resolveSessionChannelStates(payload)).toEqual({channelStates: {}, granular: false});
    });

    it('replaces the map from a state event that carries channel states', () => {
      expect(applyStateChangeChannelStates({}, {channelStates})).toEqual({
        channelStates,
        granular: true,
        applied: true,
      });
    });

    it('keeps the current map when a V1 state event has no channel states', () => {
      expect(applyStateChangeChannelStates(channelStates, {auxCodeId: 'break', subStatus: 'Idle'})).toEqual({
        channelStates,
        granular: true,
        applied: false,
      });
    });

    it('clears the granular session when a state event carries an empty map', () => {
      expect(applyStateChangeChannelStates(channelStates, {channelStates: {}})).toEqual({
        channelStates: {},
        granular: false,
        applied: true,
      });
    });
  });

  describe('channel views', () => {
    it('keeps the real state while idle is pending and shows the pending label separately', () => {
      const [view] = buildChannelViews(
        {chat: channel('Engaged', {pendingIdle: true, auxCodeId: 'break'})},
        idleCodes
      );

      expect(view.displayState).toBe('Engaged');
      expect(view.pendingIdleLabel).toBe('Pending Break');
      expect(view.isAvailable).toBe(false);
      expect(view.presence).toBe('busy');
    });

    it('uses the idle-code name, RONA presence, and wrap-up presence', () => {
      const views = buildChannelViews(
        {
          telephony: channel('Idle', {auxCodeId: 'rona'}),
          chat: channel('WrapUp'),
        },
        idleCodes
      );

      expect(views.map((view) => [view.channelType, view.displayState, view.presence])).toEqual([
        ['telephony', 'RONA', 'dnd'],
        ['chat', 'WrapUp', 'wrapup'],
      ]);
    });

    it('shows capacity only for a busy digital channel', () => {
      const views = buildChannelViews(
        {
          telephony: channel('Engaged', {totalChannelCount: 1, availableChannelCount: 0}),
          chat: channel('Engaged', {
            totalChannelCount: 5,
            availableChannelCount: 3,
            totalManuallyAssignedChannelCount: 1,
            manuallyAssignedChannelCount: 1,
          }),
          email: channel('Available', {totalChannelCount: 2, availableChannelCount: 2}),
        },
        idleCodes
      );

      expect(views.map((view) => view.capacity)).toEqual([undefined, '(3/6)', undefined]);
    });

    it('shows the idle-code timer only when the idle code changed at least a second later', () => {
      const views = buildChannelViews(
        {
          chat: channel('Idle', {auxCodeId: 'break', stateChangeTimestamp: 1000, lastIdleCodeChangeTimestamp: 1500}),
          email: channel('Idle', {auxCodeId: 'break', stateChangeTimestamp: 1000, lastIdleCodeChangeTimestamp: 2500}),
        },
        idleCodes
      );

      expect(views.map((view) => view.hasIdleCodeTimer)).toEqual([false, true]);
    });

    it('uses the login timestamp when a channel has none', () => {
      const [view] = buildChannelViews({telephony: channel('Available')}, idleCodes, 5000);

      expect(view.stateChangeTimestamp).toBe(5000);
    });

    it('uses the first present channel as the primary channel', () => {
      expect(getPrimaryChannelState({email: channel('Idle'), chat: channel('Available')}).agentState).toBe('Available');
    });
  });

  describe('state changes', () => {
    const states = {
      telephony: channel('Available'),
      chat: channel('Engaged'),
      email: channel('Idle', {auxCodeId: 'break', pendingIdle: true}),
    };

    it('sends Available for every channel that is not already Available', () => {
      expect(getChannelsToChange(states, ['telephony', 'chat', 'email'], 'Available', '0')).toEqual([
        'chat',
        'email',
      ]);
    });

    it('skips a channel that is already Idle on the requested code', () => {
      expect(getChannelsToChange(
        {...states, chat: channel('Idle', {auxCodeId: 'lunch'})},
        ['telephony', 'chat', 'email'],
        'Idle',
        'lunch'
      )).toEqual(['telephony', 'email']);
    });

    it('picks the most recently set selectable idle code', () => {
      expect(getLastSetIdleCode({
        telephony: channel('Idle', {auxCodeId: 'break', lastIdleCodeChangeTimestamp: 1000}),
        chat: channel('Idle', {auxCodeId: 'lunch', lastIdleCodeChangeTimestamp: 3000}),
        email: channel('Idle', {auxCodeId: 'rona', stateChangeTimestamp: 9000}),
      }, idleCodes).id).toBe('lunch');
    });

    it('excludes Available and system idle codes from the menu', () => {
      expect(getSelectableIdleCodes(idleCodes).map((code) => code.id)).toEqual(['break', 'lunch']);
    });
  });

  describe('partial failure', () => {
    it('shows a failure for a channel that was in the request', () => {
      expect(noteChannelFailure(new Set(['chat', 'email']), {channelType: 'chat'})).toEqual({
        pending: new Set(['email']),
        failed: true,
      });
    });

    it('ignores a failure for a channel that was not requested', () => {
      const pending = new Set(['chat']);

      expect(noteChannelFailure(pending, {channelType: 'telephony'})).toEqual({pending, failed: false});
    });

    it('shows a failure that has no channel type while a request is pending', () => {
      expect(noteChannelFailure(new Set(['chat']), {}).failed).toBe(true);
    });

    it('ignores a failure when nothing is pending', () => {
      expect(noteChannelFailure(new Set(), {channelType: 'chat'}).failed).toBe(false);
    });
  });
});
