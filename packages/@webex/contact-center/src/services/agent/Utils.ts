import {PRIMARY_CHANNEL_PRIORITY} from '../../constants';
import type {ChannelStates, ReloginSuccess} from './types';

/**
 * V2: seeds the channel map from the login `channelsMap` (the login notification carries
 * no per-channel state) and returns the `channelStates` field to add to login payloads.
 * @param channelsMap - Backend map of channel type to channel id arrays
 * @param subStatus - The agent sub-status at login (e.g. 'Idle')
 * @param auxCodeId - The auxiliary code id at login
 * @param manageChannelAvailability - Whether V2 channel management is enabled
 * @returns The new channel states and the payload fragment to merge into login responses
 * @ignore
 */
export function seedChannelStates(
  channelsMap: Record<string, string[]>,
  subStatus: string,
  auxCodeId: string,
  manageChannelAvailability?: boolean
): {channelStates: ChannelStates; payload: {channelStates?: ChannelStates}} {
  if (!manageChannelAvailability) {
    return {channelStates: {}, payload: {}};
  }
  const channelStates: ChannelStates = {};
  PRIMARY_CHANNEL_PRIORITY.filter((channel) => channelsMap?.[channel]?.length > 0).forEach(
    (channel) => {
      channelStates[channel] = {
        agentState: subStatus,
        auxCodeId,
        pendingIdle: false,
        totalChannelCount: channelsMap[channel].length,
      };
    }
  );

  return {channelStates, payload: {channelStates: {...channelStates}}};
}

/**
 * V2: fills the top-level V1 state fields a V2 relogin omits from the primary channel
 * (the first channel with capacity in {@link PRIMARY_CHANNEL_PRIORITY}). Values present on the wire win.
 * @param data - The relogin response data, possibly missing V1 fields
 * @param channelStates - Current channel states to pick the primary channel from
 * @returns The data with V1 fields filled from the primary channel
 * @ignore
 */
export function withPrimaryChannelState<T extends Partial<ReloginSuccess['data']>>(
  data: T,
  channelStates: ChannelStates
): T {
  const primary = PRIMARY_CHANNEL_PRIORITY.map((channel) => channelStates[channel]).find(Boolean);
  if (!primary) {
    return data;
  }

  return {
    ...data,
    auxCodeId: data.auxCodeId ?? primary.auxCodeId,
    subStatus: data.subStatus ?? primary.agentState,
    lastStateChangeTimestamp: data.lastStateChangeTimestamp ?? primary.stateChangeTimestamp,
    lastIdleCodeChangeTimestamp:
      data.lastIdleCodeChangeTimestamp ?? primary.lastIdleCodeChangeTimestamp,
  };
}
