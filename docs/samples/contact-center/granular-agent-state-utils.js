(function exposeGranularAgentStateSampleUtils(root, factory) {
  const utils = factory();

  if (typeof module === 'object' && module.exports) {
    module.exports = utils;
  }

  if (root) {
    root.GranularAgentStateSampleUtils = utils;
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function createGranularAgentStateSampleUtils() {
  const CHANNEL_ORDER = ['telephony', 'chat', 'email', 'social'];
  const AVAILABLE_AUX_CODE_ID = '0';
  const AGENT_STATE_AVAILABLE = 'Available';
  const AGENT_STATE_IDLE = 'Idle';
  const ERROR_TRIGGERING_IDLE_CODES = [
    'Invalid_Number',
    'Agent_Unavailable',
    'Agent_Declined',
    'Agent_Busy',
    'Channel_Failure',
    'RONA',
  ];
  const PRESENCE_BY_AGENT_STATE = {
    available: 'active',
    idle: 'away',
    engaged: 'busy',
    engagedother: 'busy',
    reserved: 'busy',
    wrapup: 'wrapup',
  };

  function isIdle(state) {
    return state.agentState === AGENT_STATE_IDLE;
  }

  function getIdleCodeName(auxCodeId, idleCodes) {
    return auxCodeId ? (idleCodes || []).find((code) => code.id === auxCodeId)?.name : undefined;
  }

  /** Pending idle keeps the real state. The idle-code name is shown only once the channel is Idle. */
  function getDisplayState(state, idleCodes) {
    if (isIdle(state) && !state.pendingIdle) {
      return getIdleCodeName(state.auxCodeId, idleCodes) ?? 'Idle';
    }
    return state.agentState;
  }

  function getPendingIdleLabel(state, idleCodes) {
    if (!state.pendingIdle) return undefined;
    return `Pending ${getIdleCodeName(state.auxCodeId, idleCodes) ?? 'Idle'}`;
  }

  function getPresence(state, idleCodes) {
    if (isIdle(state) && getIdleCodeName(state.auxCodeId, idleCodes) === 'RONA') return 'dnd';
    return PRESENCE_BY_AGENT_STATE[state.agentState.toLowerCase()] ?? 'away';
  }

  function getChannelCapacity(state) {
    const manualTotal = state.totalManuallyAssignedChannelCount ?? 0;
    const total = (state.totalChannelCount ?? 0) + manualTotal;
    const available =
      (state.availableChannelCount ?? 0) + (manualTotal - (state.manuallyAssignedChannelCount ?? 0));
    return {used: total - available, total};
  }

  function shouldShowCapacity(channelType, state) {
    return channelType !== 'telephony' &&
      !state.pendingIdle &&
      !isIdle(state) &&
      state.agentState !== AGENT_STATE_AVAILABLE;
  }

  function getCapacityLabel(channelType, state) {
    if (!shouldShowCapacity(channelType, state)) return undefined;
    const {used, total} = getChannelCapacity(state);
    return `(${used}/${total})`;
  }

  function buildChannelViews(channelStates, idleCodes, fallbackStateChangeTimestamp) {
    return CHANNEL_ORDER.filter((channelType) => channelStates[channelType]).map((channelType) => {
      const state = channelStates[channelType];
      const stateChangeTimestamp = state.stateChangeTimestamp ?? fallbackStateChangeTimestamp;
      return {
        channelType,
        label: {telephony: 'Voice', chat: 'Chat', email: 'Email', social: 'Social'}[channelType],
        agentState: state.agentState,
        displayState: getDisplayState(state, idleCodes),
        pendingIdleLabel: getPendingIdleLabel(state, idleCodes),
        isAvailable: !isIdle(state) && !state.pendingIdle,
        presence: getPresence(state, idleCodes),
        capacity: getCapacityLabel(channelType, state),
        stateChangeTimestamp,
        lastIdleCodeChangeTimestamp: state.lastIdleCodeChangeTimestamp,
        hasIdleCodeTimer:
          isIdle(state) &&
          Boolean(state.lastIdleCodeChangeTimestamp) &&
          Math.abs(state.lastIdleCodeChangeTimestamp - (stateChangeTimestamp ?? 0)) >= 1000,
      };
    });
  }

  function getChannelsToChange(channelStates, channelTypes, state, auxCodeId) {
    return channelTypes.filter((channelType) => {
      const current = channelStates[channelType];
      if (!current) return false;
      if (state === AGENT_STATE_AVAILABLE) return current.agentState !== AGENT_STATE_AVAILABLE;
      return !isIdle(current) || current.pendingIdle || current.auxCodeId !== auxCodeId;
    });
  }

  function isSystemIdleCode(code) {
    return code.isSystem || ERROR_TRIGGERING_IDLE_CODES.includes(code.name);
  }

  function getSelectableIdleCodes(idleCodes) {
    return (idleCodes || []).filter(
      (code) => code.id !== AVAILABLE_AUX_CODE_ID &&
        code.name !== AGENT_STATE_AVAILABLE &&
        !isSystemIdleCode(code)
    );
  }

  function idleCodeChangedAt(state) {
    return state.lastIdleCodeChangeTimestamp ?? state.stateChangeTimestamp ?? Number.NEGATIVE_INFINITY;
  }

  function getLastSetIdleCode(channelStates, idleCodes) {
    const selectable = getSelectableIdleCodes(idleCodes);
    let lastIdleCode;
    let lastChangedAt = Number.NEGATIVE_INFINITY;
    CHANNEL_ORDER.forEach((channelType) => {
      const state = channelStates[channelType];
      if (!state || (!isIdle(state) && !state.pendingIdle)) return;
      const code = selectable.find((idleCode) => idleCode.id === state.auxCodeId);
      if (!code) return;
      const changedAt = idleCodeChangedAt(state);
      if (!lastIdleCode || changedAt >= lastChangedAt) {
        lastIdleCode = code;
        lastChangedAt = changedAt;
      }
    });
    return lastIdleCode ?? selectable.find((code) => code.isDefault) ?? selectable[0];
  }

  function getPrimaryChannelState(channelStates) {
    return CHANNEL_ORDER.map((channel) => channelStates?.[channel]).find((state) => Boolean(state));
  }

  /**
   * Widgets shows the granular UI only when the login or relogin payload has channel states.
   * A payload without them clears the map, including when the profile flag is still true.
   */
  function resolveSessionChannelStates(payload) {
    const channelStates = payload?.channelStates;
    if (channelStates && Object.keys(channelStates).length > 0) {
      return {channelStates, granular: true};
    }
    return {channelStates: {}, granular: false};
  }

  /**
   * A state event replaces the map only when it carries channelStates.
   * A V1 success has none, so the current map stays.
   */
  function applyStateChangeChannelStates(current, data) {
    if (!data || typeof data !== 'object' || !data.channelStates) {
      return {
        channelStates: current || {},
        granular: Object.keys(current || {}).length > 0,
        applied: false,
      };
    }
    return {
      channelStates: data.channelStates,
      granular: Object.keys(data.channelStates).length > 0,
      applied: true,
    };
  }

  /**
   * A failure after setAgentState resolved is still shown when it is for a channel
   * in the request. Another agent's channel, or a failure with nothing pending, is ignored.
   */
  function noteChannelFailure(pendingChannelTypes, data) {
    const pending = new Set(pendingChannelTypes || []);
    if (pending.size === 0) return {pending, failed: false};
    if (data?.channelType && !pending.has(data.channelType)) return {pending, failed: false};
    if (data?.channelType) pending.delete(data.channelType);
    return {pending, failed: true};
  }

  return {
    CHANNEL_ORDER,
    buildChannelViews,
    getChannelsToChange,
    getSelectableIdleCodes,
    getLastSetIdleCode,
    getPrimaryChannelState,
    resolveSessionChannelStates,
    applyStateChangeChannelStates,
    noteChannelFailure,
  };
});
