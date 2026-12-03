import {
  CHANNEL_BATCH_MAX_WAIT_MS,
  CHANNEL_BATCH_QUIET_MS,
  EMPTY_STRING,
  PRIMARY_CHANNEL_PRIORITY,
  WSS_DISCONNECT_REASON,
} from '../../constants';
import {CC_EVENTS} from '../config/types';
import type {
  ChannelBatch,
  ChannelStates,
  ChannelStateChangeSuccess,
  ChannelType,
  PendingChannelStateChange,
  ReloginSuccess,
  StateChangeSuccess,
} from './types';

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

/**
 * V2: true for a usable `data.trackingId` (a non-empty string). Notifications without one are
 * never batched or correlated.
 * @param value - The notification's `data.trackingId`
 * @returns Whether the value can key a batch
 * @ignore
 */
export const isTrackingId = (value: unknown): value is string =>
  typeof value === 'string' && value.length > 0;

/**
 * V2: true when a channel notification belongs to the accepted agent session. A notification
 * from an ended session (a late or redelivered one after a new login) must not update the
 * channel map or settle a request of the new session. A notification without a session id,
 * or one received before any session is known, is accepted.
 * @param agentSessionId - The notification's `data.agentSessionId`
 * @param currentAgentSessionId - The session id accepted by the last login or relogin
 * @returns Whether the notification may be applied
 * @ignore
 */
export const isCurrentAgentSession = (
  agentSessionId: unknown,
  currentAgentSessionId?: string
): boolean =>
  typeof agentSessionId !== 'string' ||
  !agentSessionId ||
  !currentAgentSessionId ||
  agentSessionId === currentAgentSessionId;

/**
 * V2: identity of one channel notification. Two notifications with the same key are the same
 * delivery, so the second is dropped as a duplicate.
 * @param event - The channel notification
 * @returns The dedupe key
 * @ignore
 */
export function getChannelNotificationKey({data}: ChannelStateChangeSuccess): string {
  const detail = data.agentChannelStateDetail;

  return [
    data.trackingId,
    data.channelType,
    detail?.agentState,
    detail?.auxCodeId,
    detail?.stateChangeTimestamp,
    detail?.pendingIdle,
  ].join('|');
}

/**
 * V2: picks the notification whose channel comes first in {@link PRIMARY_CHANNEL_PRIORITY};
 * falls back to the last one. Makes the consolidated event independent of arrival order.
 * @param events - The notifications of one batch, in arrival order (at least one)
 * @returns The primary notification
 * @ignore
 */
export function getPrimaryChannelNotification(
  events: ChannelStateChangeSuccess[]
): ChannelStateChangeSuccess {
  return (
    PRIMARY_CHANNEL_PRIORITY.map((channel) =>
      events.find(({data}) => data.channelType === channel)
    ).find(Boolean) ?? events[events.length - 1]
  );
}

/**
 * V2: channels a state change targets. An explicit non-empty list wins; otherwise every channel
 * with capacity (the keys of the channel map) is targeted.
 * @param channelStates - Current channel states
 * @param requested - The caller's optional `channelType` list
 * @returns The targeted channels
 * @ignore
 */
export function getTargetChannels(
  channelStates: ChannelStates,
  requested?: ChannelType[]
): ChannelType[] {
  return requested?.length ? requested : (Object.keys(channelStates) as ChannelType[]);
}

/**
 * V2: channels the backend idled because the agent's socket disconnected; silent relogin sets
 * them back to Available.
 * @param channelStates - Current channel states
 * @returns The disconnected channels
 * @ignore
 */
export function getDisconnectedChannels(channelStates: ChannelStates): ChannelType[] {
  return (Object.keys(channelStates) as ChannelType[]).filter(
    (channel) => channelStates[channel]?.stateChangeReason === WSS_DISCONNECT_REASON
  );
}

/**
 * V2: correlates one notification with the pending request. The first client-initiated
 * notification for a targeted channel locks the request's trackingId; system changes (e.g. RONA)
 * and other requests carry a different trackingId. Mutates `pending` when it matches.
 * @param pending - The pending request, if any
 * @param data - The notification data
 * @returns Whether the notification belongs to the pending request
 * @ignore
 */
export function correlateChannelNotification(
  pending: PendingChannelStateChange | undefined,
  data: ChannelStateChangeSuccess['data']
): boolean {
  if (
    !pending ||
    !pending.remaining.has(data.channelType) ||
    (pending.trackingId ? pending.trackingId !== data.trackingId : data.isClientInitiated === false)
  ) {
    return false;
  }
  pending.trackingId = data.trackingId;
  pending.remaining.delete(data.channelType);

  return true;
}

/**
 * V2: true when every targeted channel of the pending request reported under `trackingId`.
 * @param pending - The pending request, if any
 * @param trackingId - The batch's trackingId
 * @returns Whether the request can be resolved
 * @ignore
 */
export function isChannelRequestComplete(
  pending: PendingChannelStateChange | undefined,
  trackingId?: string
): boolean {
  return Boolean(trackingId) && pending?.trackingId === trackingId && pending.remaining.size === 0;
}

/**
 * V2: true when a channel failure belongs to the pending request: the failure carries no
 * trackingId (conservative), the request has not locked one yet, or both match. An unrelated
 * failure must not reject the wrong request.
 * @param pending - The pending request, if any
 * @param failureTrackingId - The failure's `data.trackingId`
 * @returns Whether the failure settles the pending request
 * @ignore
 */
export function isChannelRequestFailure(
  pending: PendingChannelStateChange | undefined,
  failureTrackingId?: string
): boolean {
  return Boolean(
    pending &&
      (!failureTrackingId || !pending.trackingId || failureTrackingId === pending.trackingId)
  );
}

/**
 * V2: true when the open batch must be emitted before `channelType` joins it: the max-wait cap
 * has passed (checked on arrival, so timer ordering does not matter) or the channel already
 * reported in this batch.
 * @param batch - The open batch
 * @param channelType - The arriving notification's channel
 * @param now - Arrival time in ms
 * @returns Whether to emit the batch first
 * @ignore
 */
export function shouldEmitChannelBatchFirst(
  batch: ChannelBatch,
  channelType: ChannelType,
  now: number
): boolean {
  return now - batch.firstAt >= CHANNEL_BATCH_MAX_WAIT_MS || batch.channels.has(channelType);
}

/**
 * V2: appends one notification to a batch, creating the batch when there is none.
 * @param batch - The open batch, if any
 * @param event - The notification
 * @param key - Its dedupe key ({@link getChannelNotificationKey})
 * @param now - Arrival time in ms
 * @returns The batch holding the notification
 * @ignore
 */
export function addToChannelBatch(
  batch: ChannelBatch | undefined,
  event: ChannelStateChangeSuccess,
  key: string,
  now: number
): ChannelBatch {
  const target = batch ?? {
    events: [],
    channels: new Set<ChannelType>(),
    keys: new Set<string>(),
    firstAt: now,
    lastAt: now,
  };
  target.events.push(event);
  target.channels.add(event.data.channelType);
  target.keys.add(key);
  target.lastAt = now;

  return target;
}

/**
 * V2: true when a batch has every channel it can contain: the targeted channels for the
 * caller's own request, or every channel with capacity for a system change or another client.
 * @param batch - The open batch
 * @param isOwnRequest - Whether the batch belongs to the pending request
 * @param pending - The pending request, if any
 * @param channelStates - Current channel states (keys are the channels with capacity)
 * @returns Whether the batch can be emitted at once
 * @ignore
 */
export function isChannelBatchComplete(
  batch: ChannelBatch,
  isOwnRequest: boolean,
  pending: PendingChannelStateChange | undefined,
  channelStates: ChannelStates
): boolean {
  if (isOwnRequest) {
    return pending.remaining.size === 0;
  }
  const capacity = Object.keys(channelStates) as ChannelType[];

  return capacity.length > 0 && capacity.every((channel) => batch.channels.has(channel));
}

/**
 * V2: delay until an incomplete batch is emitted. The own request waits only for the
 * max-wait cap; any other batch also ends after a quiet gap since its last notification.
 * @param batch - The open batch
 * @param isOwnRequest - Whether the batch belongs to the pending request
 * @param now - Current time in ms
 * @returns The delay in ms (never negative)
 * @ignore
 */
export function getChannelBatchDelay(
  batch: ChannelBatch,
  isOwnRequest: boolean,
  now: number
): number {
  const maxDeadline = batch.firstAt + CHANNEL_BATCH_MAX_WAIT_MS;
  const deadline = isOwnRequest
    ? maxDeadline
    : Math.min(batch.lastAt + CHANNEL_BATCH_QUIET_MS, maxDeadline);

  return Math.max(0, deadline - now);
}

/**
 * V2: builds the consolidated `agent:stateChange` payload for one batch. V1 fields come from the
 * primary channel so the result does not depend on arrival order; `changedChannels` lists every
 * channel in arrival order and `channelStates` is a snapshot.
 * @param events - The notifications of one batch, in arrival order (at least one)
 * @param channelStates - Current channel states
 * @returns The primary notification and the event payload
 * @ignore
 */
export function buildChannelStateChange(
  events: ChannelStateChangeSuccess[],
  channelStates: ChannelStates
): {primary: ChannelStateChangeSuccess; stateChange: StateChangeSuccess['data']} {
  const primary = getPrimaryChannelNotification(events);
  const {agentChannelStateDetail: detail, ...rest} = primary.data;
  const stateChange = {
    ...rest,
    type: CC_EVENTS.AGENT_STATE_CHANGE_SUCCESS,
    auxCodeId: detail?.auxCodeId ?? EMPTY_STRING,
    lastStateChangeTimestamp: detail?.stateChangeTimestamp,
    lastIdleCodeChangeTimestamp: detail?.lastIdleCodeChangeTimestamp,
    lastStateChangeReason: detail?.stateChangeReason ?? EMPTY_STRING,
    changedChannels: events.map(({data}) => data.channelType),
    channelStates: Object.fromEntries(
      Object.entries(channelStates).map(([key, value]) => [key, {...value}])
    ) as ChannelStates,
  } as StateChangeSuccess['data'];

  return {primary, stateChange};
}
