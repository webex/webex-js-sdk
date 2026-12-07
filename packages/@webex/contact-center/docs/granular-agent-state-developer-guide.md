# Granular Agent State (WXCC-15791): Developer Guide

**Audience:** client developers integrating `webex.cc`, plus engineers who need the feature's purpose and flow.
**Applies to:** `@webex/contact-center` with granular agent state support.
**Sources:** the current SDK implementation (`src/cc.ts`, `src/services/agent/`), backend notifications captured on a V2 tenant, and the WXCC Desktop source. Statements marked ⚠ **Not confirmed by code** rely on something other than SDK code and are listed in [Open items](#9-open-items).

---

## 1. Summary

In V1 an agent has **one state** (for example *Available* or *Idle – Lunch*) that applies to every channel. Granular agent state (V2) gives the agent **a state per channel**: telephony, chat, email and social. For example, an agent can stay *Available* on chat while being *Idle* on voice.

- **Who gets it:** agents whose profile has **`manageChannelAvailability: true`**. All other agents stay on V1, with no change in behavior.
- **What clients use:** the same methods and events as before. V2 adds an optional `channelType` input to `setAgentState()` and a `channelStates` map on the login, relogin and state-change payloads.
- **What clients must do:** subscribe to `agent:stateChangeSuccess` and `agent:stateChangeFailed`. V2 does **not** emit `agent:stateChange`. Read `channelStates` for the full map. The flat V1 fields (`subStatus`, `auxCodeId`, timestamps, reason) describe the channel in `channelType`.

| | V1 (unchanged) | V2 (granular) |
|---|---|---|
| Enabled when | `manageChannelAvailability` is missing or `false` | `manageChannelAvailability === true` on the profile returned by `cc.register()` |
| State scope | One state for the agent | One state per channel that has capacity |
| `setAgentState()` | Changes the single state | Changes the channels in `channelType`, or every channel in the map if `channelType` is omitted |
| Notifications per change | One | One **per channel**. All notifications from one request share `data.trackingId` |
| `setAgentState()` resolves | On the single success notification (AQM) | On the **first** channel notification (AQM). The other channels still emit their own events |
| Events emitted | `agent:stateChange`, `agent:stateChangeSuccess`, `agent:stateChangeFailed` | `agent:stateChangeSuccess` once per channel notification. `agent:stateChangeFailed` for a failure. `agent:stateChange` is **not** emitted |
| Emitted `type` | `'AgentStateChangeSuccess'` / `'AgentStateChangeFailed'` | Rewritten to those same V1 values |
| Extra payload fields | None | `channelType`, `channelStates`, `isClientInitiated`, `notifsTrackingId`, plus the other V2 wire fields (`agentSystemId`, `isAgentLogin`, `isNoOpResponse`, `queueId`) |
| Methods / event names | Existing | Same names. No new events. There is no `cc.getChannelStates()`; read `channelStates` from the events |

The mode is chosen at registration and used for the whole station session. If an administrator changes the profile flag, it takes effect only after the agent logs out, the client calls `cc.deregister()` and `cc.register()` again, and the agent logs in again.

## 2. How it works

### Top-level overview

```mermaid
flowchart TD
  REG["cc.register()"] --> FLAG{manageChannelAvailability = true?}

  FLAG -- "No = V1" --> V1_LOGIN["cc.stationLogin()<br/>POST /v1/agents/login"]
  V1_LOGIN --> V1_SET["cc.setAgentState(state, auxCodeId)<br/>services.agent.stateChange<br/>PUT /v1/agents/session/state"]
  V1_SET --> V1_WS["ONE WS notification<br/>envelope type = AgentStateChange"]
  V1_WS --> V1_SC["First switch: emit agent:stateChange with eventData.data"]
  V1_SC --> V1_SS["Second switch: emit agent:stateChangeSuccess<br/>or agent:stateChangeFailed with eventData.data"]
  V1_SS --> V1_AQM["AQM resolves or rejects on that notification"]
  V1_AQM --> V1_OK["Payload is the backend data, no transformation"]

  FLAG -- "Yes = V2" --> V2_LOGIN["cc.stationLogin()<br/>POST /v2/agents/login<br/>channelStates seeded from channelsMap"]
  V2_LOGIN --> V2_SET["cc.setAgentState(state, auxCodeId, channelType?)<br/>services.agent.stateChangeV2<br/>PUT /v2/agents/session/state"]
  V2_SET --> V2_WS["N WS notifications, one per targeted channel<br/>envelope type = AgentChannelStateChange<br/>same data.trackingId"]
  V2_WS --> V2_EACH["Every AgentChannelStateChanged"]
  V2_EACH --> V2_GUARD["Drop if data.agentId is not this agent"]
  V2_GUARD --> V2_MAP["channelStates channelType = agentChannelStateDetail"]
  V2_MAP --> V2_EMIT["buildV1StateChange then emit agent:stateChangeSuccess<br/>type = AgentStateChangeSuccess<br/>flat V1 fields lifted from the detail<br/>every other wire field kept<br/>detail stored on channelStates channelType"]
  V2_WS --> V2_FIRST["AQM resolves setAgentState on the FIRST success"]
  V2_WS -. "AgentChannelStateChangeFailed" .-> V2_FAIL["emit agent:stateChangeFailed<br/>type rewritten to AgentStateChangeFailed<br/>AQM rejects the in-flight request"]
  V2_WS -. "no notification within 20 s" .-> V2_TO["AQM timeout, setAgentState rejects"]
```

### V1 flow: `setAgentState()`

V1 has a single agent state. The SDK sends one HTTP request and waits for one WebSocket notification.

**Code path:** `setAgentState()` → `services.agent.stateChange()` (AQM) → `PUT /v1/agents/session/state`

**WebSocket routing (in `handleWebsocketMessage`):**
1. **Generic re-emit:** `data.type` is in `CC_EVENT_ALLOW_LIST`, so the SDK also emits the wire name (`AgentStateChangeSuccess` or `AgentStateChangeFailed`) with `eventData.data`.
2. **First switch on `eventData.type`:** `'AgentStateChange'` → emit `agent:stateChange` with `eventData.data`.
3. **Second switch on `eventData.data.type`:** `'AgentStateChangeSuccess'` → emit `agent:stateChangeSuccess`. `'AgentStateChangeFailed'` → emit `agent:stateChangeFailed`. Both use `eventData.data` unchanged.
4. **AQM** matches the same notification and resolves or rejects the promise.

**V1 applies no transformation.** The backend `data` object is the event payload.

### V2 flow: `setAgentState()`

V2 sends one HTTP request and receives **one notification per targeted channel**. Those notifications share `data.trackingId`. Each has its own envelope `trackingId` (`notifs_...`).

**Code path:** `setAgentState()` → `services.agent.stateChangeV2()` (AQM) → `PUT /v2/agents/session/state`

There is no `changeChannelState`, no pending-request object, and no "wait until every channel reports" step. AQM owns the promise:

- **Resolve** on the first `AgentChannelStateChanged` whose envelope matches the V2 bind (`type` in the channel-state envelopes, `data.type === 'AgentChannelStateChanged'`).
- **Reject** on the first `AgentChannelStateChangeFailed`, or after the AQM timeout (20 seconds) if no matching notification arrives.
- The bind is **shape-only**. It does not match `data.trackingId` or `agentId`.

Each success notification is still handled on its own, including notifications that arrive after the promise has already resolved:

1. **Generic re-emit and the first switch are skipped.** `'AgentChannelStateChanged'` is not in `CC_EVENT_ALLOW_LIST`, and the envelope type `'AgentChannelStateChange'` has no case. So V2 does **not** emit `agent:stateChange` and does **not** emit the wire name.
2. **`handleChannelStateChanged`:** if `data.agentId` is not this agent, return. Otherwise store `agentChannelStateDetail` on `channelStates[channelType]`.
3. **`buildV1StateChange`** builds the emitted object:
   - `type` becomes `'AgentStateChangeSuccess'`.
   - One normalized `agentChannelStateDetail` is stored on `channelStates[channelType]`. A missing `auxCodeId` or `stateChangeReason` becomes `''` on that object.
   - The flat V1 fields are that same object: `subStatus` is `agentState` (wire `subStatus` only when `agentState` is missing), `auxCodeId` is `auxCodeId`, and the three `last*` fields are `stateChangeTimestamp`, `lastIdleCodeChangeTimestamp`, and `stateChangeReason`.
   - Every other field on `data` is copied unchanged (`channelType`, `isClientInitiated`, `agentSystemId`, `isAgentLogin`, `isNoOpResponse`, `queueId`, `connectedChannels`, `eventTime`, `changedBy`, `trackingId`, and so on).
   - The event does not also carry a top-level `agentChannelStateDetail` or a `changedChannels` array.
   - `notifsTrackingId` is the envelope `trackingId` (`notifs_...`).
4. Emit that object as `agent:stateChangeSuccess`.

A failure emits `agent:stateChangeFailed` with the wire `data`, `type` rewritten to `'AgentStateChangeFailed'`, and `notifsTrackingId` set from the envelope. Failures are **not** filtered by `agentId`.

```mermaid
sequenceDiagram
  participant App
  participant CC as webex.cc
  participant AQM as aqm-reqs
  participant BE as Backend

  App->>CC: setAgentState(state, auxCodeId, channelType?)
  CC->>AQM: stateChangeV2(data)
  AQM->>BE: PUT /v2/agents/session/state
  BE-->>AQM: HTTP 200 acknowledgement

  loop one notification per targeted channel, same data.trackingId
    BE-->>CC: WS AgentChannelStateChange / AgentChannelStateChanged
    Note over CC: agentId guard, update channelStates, buildV1StateChange
    CC-->>App: agent:stateChangeSuccess (V1 field names, this channel's values, full channelStates)
  end

  Note over AQM: Resolves on the FIRST AgentChannelStateChanged
  CC-->>App: setAgentState resolves with that first channel's mapped data

  alt a failure notification
    BE-->>CC: WS AgentChannelStateChange / AgentChannelStateChangeFailed
    CC-->>App: agent:stateChangeFailed (type = AgentStateChangeFailed, plus notifsTrackingId)
    Note over AQM: Rejects the in-flight request if it has not already resolved
  else no notification within 20 s
    Note over AQM: Timeout, setAgentState rejects
  end
```

### V1 vs V2: event emit comparison

| | V1 | V2 |
|---|---|---|
| **Wire envelope `type`** | `'AgentStateChange'` | `'AgentChannelStateChange'` |
| **Wire `data.type` (success)** | `'AgentStateChangeSuccess'` | `'AgentChannelStateChanged'` |
| **Wire `data.type` (failure)** | `'AgentStateChangeFailed'` | `'AgentChannelStateChangeFailed'` |
| **Generic re-emit of the wire name** | Yes | No |
| **`agent:stateChange` emitted?** | Yes, from the first switch | No |
| **`agent:stateChangeSuccess`** | `eventData.data` as-is | `buildV1StateChange` result, one event per channel notification |
| **`agent:stateChangeFailed`** | `eventData.data` as-is | Wire `data`, `type` rewritten to `'AgentStateChangeFailed'`, plus `notifsTrackingId` |
| **Emitted `type`** | `'AgentStateChangeSuccess'` / `'AgentStateChangeFailed'` | Same V1 values |
| **Payload transformation** | None | Success lifts the flat V1 fields from `agentChannelStateDetail`, sets `subStatus` from `agentState`, keeps every other wire field, and adds `channelStates` and `notifsTrackingId` |
| **Promise resolution** | The single notification (AQM) | The **first** channel notification (AQM) |

### Reconnect flow: V1 and V2

```mermaid
flowchart TD
  R["Socket reconnects, silentRelogin"] --> M{manageChannelAvailability?}

  M -- V1 --> V1A["POST /v1/agents/reload"]
  V1A --> V1B["WS AgentReloginSuccess"]
  V1B --> V1C["emit agent:reloginSuccess"]
  V1C --> V1D["handleDeviceType"]
  V1D --> V1E{lastStateChangeReason = agent-wss-disconnect?}
  V1E -- Yes --> V1F["setAgentState(state=Available)"]
  V1E -- No --> V1G["Keep state"]

  M -- V2 --> V2A["POST /v2/agents/reload"]
  V2A --> V2B["WS AgentChannelReloginSuccess"]
  V2B --> V2C["channelStates = agentChannelStateDetailMap<br/>emit agent:reloginSuccess with channelStates<br/>and V1 fields filled from the primary channel"]
  V2C --> V2D["handleDeviceType"]
  V2D --> V2E["disconnected = channels whose stateChangeReason<br/>is agent-wss-disconnect in the map NOW"]
  V2E --> V2F{disconnected empty?}
  V2F -- No --> V2G["setAgentState(state=Available, channelType=disconnected)"]
  V2F -- Yes --> V2H["Keep every channel state"]
```

`reload({useV2: true})` accepts `AgentReloginSuccess` or `AgentChannelReloginSuccess`. On a V2 relogin the SDK replaces `channelStates` with `agentChannelStateDetailMap` and fills missing `subStatus`, `auxCodeId`, `lastStateChangeTimestamp`, and `lastIdleCodeChangeTimestamp` from the primary channel (first of telephony, chat, email, social that has a state).

### Unsolicited notifications

Changes the client did not request also arrive as events. Examples are system idling (such as RONA) and supervisor changes.

| | V1 | V2 |
|---|---|---|
| **Event** | `agent:stateChange` and `agent:stateChangeSuccess` | `agent:stateChangeSuccess` only |
| **Identification** | `changedBy` | `isClientInitiated: false` and `changedBy` |
| **Other agents** | Emitted. The payload has a different `agentId` | Success notifications are dropped by the `agentId` guard. Failures are not filtered |
| **Timing** | Immediate | Immediate. One event per channel. No batching and no dedup |

### Per-channel emit model

| Aspect | Behavior |
|---|---|
| **Emit timing** | Immediate. One `agent:stateChangeSuccess` per `AgentChannelStateChanged` |
| **`channelType`** | The channel this notification is about |
| **Flat V1 fields** | Describe that channel. Lifted from its `agentChannelStateDetail` |
| **`channelStates`** | Snapshot of every known channel. `channelStates[channelType]` is that notification's detail object |
| **`setAgentState()` resolves** | On the first channel notification. Later channels still emit |
| **`data.trackingId`** | Present on the event as `trackingId` so a client can group one request. The SDK does not wait on it |
| **Duplicates** | A redelivered notification updates the map and emits again |

## 3. Public interface changes

| Name | Kind | V1 | V2 |
|---|---|---|---|
| `Profile.manageChannelAvailability` | Field on the `cc.register()` result | `false` or missing means V1 | `true` means this session uses V2. Only a boolean `true` turns V2 on |
| `StateChange.channelType` | Optional input on `setAgentState()` | Removed before the V1 request | Channels to change. Omit it, or pass `[]`, to target every channel currently in the map |
| `StationLoginSuccessResponse.channelStates` | Field | Absent | Initial map, seeded from the login `channelsMap`. Also on `agent:stationLoginSuccess` |
| `ReloginSuccess.channelStates` | Field | Absent | Full map from `agentChannelStateDetailMap`. Also on `agent:reloginSuccess` |
| `StateChangeSuccess.channelType` | Field | Absent | The channel this notification is about |
| `StateChangeSuccess.channelStates` | Field | Absent | Every known channel after this notification. `channelStates[channelType]` is the backend detail |
| `StateChangeSuccess.isClientInitiated` | Field | Absent | `false` when the system or a supervisor made the change |
| `StateChangeSuccess.notifsTrackingId` | Field | Absent | Envelope `trackingId` (`notifs_...`) of this notification |
| `StateChangeSuccess.agentSystemId`, `isAgentLogin`, `isNoOpResponse`, `queueId` | Fields | Absent | Copied from the V2 wire when the backend sends them |
| `ChannelType` | Exported type | — | `'telephony' \| 'chat' \| 'email' \| 'social'` |
| `AgentChannelTypeStates` | Exported type | — | One channel's backend detail |
| `ChannelStates` | Exported type | — | `Partial<Record<ChannelType, AgentChannelTypeStates>>` |
| `stationLogin()`, `stationLogout()`, `setAgentState()`, silent relogin | Existing | Unchanged | Call the V2 endpoints when the profile flag is true |

The V2 wire names (`AgentChannelStateChanged`, `AgentChannelStateChangeFailed`, `AgentChannelReloginSuccess`) are internal. Clients subscribe to the `agent:*` events.

### V1 vs V2: every event

| Event | V1 | V2 | Payload difference in V2 |
|---|---|---|---|
| `agent:stationLoginSuccess` | `AgentStationLoginSuccess` | Same notification | Adds `channelStates`, seeded from `channelsMap` |
| `agent:stationLoginFailed` | `AgentStationLoginFailed` | Same | None |
| `agent:logoutSuccess` | `AgentLogoutSuccess` | Same | None. The current session also clears the channel map |
| `agent:logoutFailed` | `AgentLogoutFailed` | Same | None |
| `agent:dnRegistered` | `AgentDNRegistered` | Same | None |
| `agent:multiLogin` | `AgentMultiLogin` | Same | A session-close for the current session clears the channel map |
| `agent:reloginSuccess` | `AgentReloginSuccess` | `AgentReloginSuccess` or `AgentChannelReloginSuccess` | Adds `channelStates`. Missing V1 state fields are filled from the primary channel. `type` is `'AgentReloginSuccess'` |
| `agent:stateChange` | Every `AgentStateChange` envelope | **Not emitted** | — |
| `agent:stateChangeSuccess` | `data.type: AgentStateChangeSuccess` | Once per `AgentChannelStateChanged` | `type` is `'AgentStateChangeSuccess'`. Flat V1 fields describe `channelType`. Adds `channelStates` and `notifsTrackingId`. Other V2 wire fields are kept |
| `agent:stateChangeFailed` | `data.type: AgentStateChangeFailed` | `AgentChannelStateChangeFailed` | `type` is `'AgentStateChangeFailed'`. Includes the wire failure fields (such as `channelType` and `reason`) and `notifsTrackingId` |

### V1 vs V2: behavior

| Topic | V1 | V2 |
|---|---|---|
| State endpoint | `PUT /v1/agents/session/state` | `PUT /v2/agents/session/state` with `channelType[]` |
| `setAgentState()` resolves | On the success notification | On the first channel success |
| `setAgentState()` rejects | Failure notification or 20 s timeout | Failure notification, 20 s timeout, or `BROWSER_VOICE_NOT_READY` before the request |
| Overlapping calls | A second in-flight request of the same AQM shape is rejected | Same. AQM rejects the second call while the first is still pending |
| Multi-channel result | N/A | The promise settles on the first channel. Later successes still emit `agent:stateChangeSuccess`. A later failure still emits `agent:stateChangeFailed` and does not change an already resolved promise |
| `BROWSER_VOICE_NOT_READY` | Any change to Available while required browser voice is not ready | Only when telephony is targeted, including when `channelType` is omitted |
| Other agents | Emitted | Success is dropped by `agentId`. Failures are not filtered. See [Open items](#9-open-items) |
| Duplicate notifications | Emitted again | Emitted again. Each one updates `channelStates` |
| Current state | Profile fields | `channelStates` on the latest `agent:stateChangeSuccess`, `agent:stationLoginSuccess`, or `agent:reloginSuccess` |
| Reconnect recovery | Available when the agent-level reason is `agent-wss-disconnect` | Available only for channels still marked `agent-wss-disconnect` after browser-line setup |

**`AgentChannelTypeStates` fields:** `agentState`, `pendingIdle`, `auxCodeId`, `availableChannelCount`, `totalChannelCount`, `manuallyAssignedChannelCount`, `totalManuallyAssignedChannelCount`, `stateChangeReason`, `stateChangeTimestamp`, `lastIdleCodeChangeTimestamp`. Only `agentState` and `pendingIdle` are always present.

The SDK clears its channel map on logout, on a multi-login close of the current session, and on deregister.

## 4. Using it

```js
const cc = webex.cc;

cc.on('agent:stateChangeSuccess', (event) => {
  if (event.isClientInitiated === false) {
    // System or supervisor change. event.changedBy says who.
  }
  // V2: event.channelType is this notification.
  // event.subStatus and event.auxCodeId describe that channel.
  // event.channelStates is every known channel. Replace your local map with it.
});

cc.on('agent:stateChangeFailed', (failure) => {
  console.error(failure.channelType, failure.reason);
});

const profile = await cc.register();
const isGranular = profile.manageChannelAvailability === true;

await cc.stationLogin({teamId, loginOption, dialNumber});

await cc.setAgentState({state: 'Available', auxCodeId: '', channelType: ['chat']});
await cc.setAgentState({state: 'Idle', auxCodeId: lunchCodeId, channelType: ['telephony', 'email']});

// Every channel with capacity. The same call works in V1.
await cc.setAgentState({state: 'Available', auxCodeId: ''});
```

**Behavior to plan for:**

- **Initial map at login.** Each login `channelStates` entry has `agentState`, `auxCodeId`, `pendingIdle: false`, and `totalChannelCount` taken from the agent's login state. The full detail arrives on the first `agent:stateChangeSuccess` for that channel. Only channels with capacity are seeded.
- **Resolution.** `await cc.setAgentState(...)` finishes when the **first** targeted channel reports. Drive per-channel UI from the events, not from the resolved value alone. The resolved `data` is that first channel's mapped payload.
- **One request at a time.** A second `setAgentState()` while the first is still in flight is rejected by AQM (`Service.aqm.reqs.Pending`). Serialize calls.
- **Errors.** `setAgentState()` rejects when:
  - the backend sends `AgentChannelStateChangeFailed` before a success has resolved the request;
  - no matching notification arrives within **20 seconds**;
  - the request targets telephony with state Available and required browser voice is not ready (`BROWSER_VOICE_NOT_READY`). Other channels are not blocked by that check.
- **Empty `channelType`.** `[]` targets every channel currently in the map. If the map is empty, the request body has an empty `channelType` list. ⚠ The backend result of that case is untested; the request is expected to reject on the 20-second timeout.
- **Reconnect.** After reload, only channels still marked `agent-wss-disconnect` are set back to Available. The list is read after browser-line setup.
- **Other agents.** Another agent's channel success is ignored. Another agent's failure still emits `agent:stateChangeFailed` and can reject an in-flight `setAgentState()`. See [Open items](#9-open-items).
- **`pendingIdle: true`.** The channel stays in its current state until its work ends, then becomes Idle with the queued `auxCodeId`.

## 5. Payloads

### Request body (`PUT /v2/agents/session/state`)

```json
{
  "channelType": ["telephony", "email"],
  "state": "Idle",
  "auxCodeId": "<idle-code-id>",
  "reason": "<lastStateChangeReason>",
  "agentId": "<agent-id>"
}
```

`channelType` is always an array. `reason` comes from `lastStateChangeReason`. `agentId` comes from the profile when the caller omits it.

### V1 `agent:stateChangeSuccess`

V1 emits `eventData.data` with no transformation. The same object is also emitted on `agent:stateChange`.

```json
{
  "type": "AgentStateChangeSuccess",
  "eventType": "AgentDesktopMessage",
  "agentId": "<agent-id>",
  "agentSessionId": "<session-id>",
  "orgId": "<org-id>",
  "status": "LoggedIn",
  "subStatus": "Available",
  "auxCodeId": "",
  "lastStateChangeReason": "",
  "lastStateChangeTimestamp": 1795608147456,
  "lastIdleCodeChangeTimestamp": 1795607990121,
  "changedBy": "SELF",
  "changedById": "<agent-id>",
  "changedByName": "<agent-name>",
  "connectedChannels": [],
  "eventTime": 1795608147456,
  "trackingId": "b3786b76-ba30-4a29-8b31-bd7365d7e275"
}
```

### V2 backend notification (not what the client receives)

```json
{
  "type": "AgentChannelStateChange",
  "orgId": "<org-id>",
  "trackingId": "notifs_37effd3b-badc-4d75-89ce-095804ea3a3c",
  "data": {
    "type": "AgentChannelStateChanged",
    "eventType": "AgentDesktopMessage",
    "agentId": "<agent-id>",
    "agentSessionId": "<session-id>",
    "agentSystemId": "<agent-system-id>",
    "orgId": "<org-id>",
    "channelType": "chat",
    "status": "LoggedIn",
    "subStatus": "Available",
    "changedBy": "SELF",
    "changedById": "<agent-id>",
    "changedByName": "<agent-name>",
    "connectedChannels": [],
    "eventTime": 1795607774791,
    "isAgentLogin": null,
    "isClientInitiated": true,
    "isNoOpResponse": false,
    "queueId": null,
    "trackingId": "40ce637d-4c84-4394-939c-1e0d223fe8a4",
    "agentChannelStateDetail": {
      "agentState": "Available",
      "auxCodeId": "",
      "availableChannelCount": 4,
      "lastIdleCodeChangeTimestamp": 1795607685916,
      "manuallyAssignedChannelCount": 0,
      "pendingIdle": false,
      "stateChangeReason": "",
      "stateChangeTimestamp": 1795607774790,
      "totalChannelCount": 4,
      "totalManuallyAssignedChannelCount": 0
    }
  }
}
```

### V2 `agent:stateChangeSuccess` (what the client receives)

```json
{
  "type": "AgentStateChangeSuccess",
  "eventType": "AgentDesktopMessage",
  "agentId": "<agent-id>",
  "agentSessionId": "<session-id>",
  "orgId": "<org-id>",
  "status": "LoggedIn",
  "subStatus": "Available",
  "auxCodeId": "",
  "lastStateChangeReason": "",
  "lastStateChangeTimestamp": 1795607774790,
  "lastIdleCodeChangeTimestamp": 1795607685916,
  "changedBy": "SELF",
  "changedById": "<agent-id>",
  "changedByName": "<agent-name>",
  "connectedChannels": [],
  "eventTime": 1795607774791,
  "trackingId": "40ce637d-4c84-4394-939c-1e0d223fe8a4",
  "channelType": "chat",
  "isClientInitiated": true,
  "agentSystemId": "<agent-system-id>",
  "isAgentLogin": null,
  "isNoOpResponse": false,
  "queueId": null,
  "notifsTrackingId": "notifs_37effd3b-badc-4d75-89ce-095804ea3a3c",
  "channelStates": {
    "chat": {
      "agentState": "Available",
      "auxCodeId": "",
      "availableChannelCount": 4,
      "lastIdleCodeChangeTimestamp": 1795607685916,
      "manuallyAssignedChannelCount": 0,
      "pendingIdle": false,
      "stateChangeReason": "",
      "stateChangeTimestamp": 1795607774790,
      "totalChannelCount": 4,
      "totalManuallyAssignedChannelCount": 0
    }
  }
}
```

`channelStates[channelType]` is the only channel object. The flat V1 fields are that same object's released names, not a second copy from another source. A missing `auxCodeId` or `stateChangeReason` is `''` in both places.

| V1 field | Same value on `channelStates[channelType]` |
|---|---|
| `subStatus` | `agentState` |
| `auxCodeId` | `auxCodeId` |
| `lastStateChangeTimestamp` | `stateChangeTimestamp` |
| `lastIdleCodeChangeTimestamp` | `lastIdleCodeChangeTimestamp` |
| `lastStateChangeReason` | `stateChangeReason` |

| Emitted field | Source |
|---|---|
| `type` | Set to `'AgentStateChangeSuccess'` |
| `status`, `agentId`, `agentSessionId`, `orgId`, `trackingId`, `changedBy`, `changedById`, `changedByName`, `eventType`, `connectedChannels`, `eventTime` | Wire `data`, unchanged |
| `channelType`, `isClientInitiated`, `agentSystemId`, `isAgentLogin`, `isNoOpResponse`, `queueId` | Wire `data`, unchanged |
| `channelStates` | SDK snapshot. The entry for `channelType` is the normalized backend detail, including `pendingIdle` and the capacity counts |
| `notifsTrackingId` | Envelope `trackingId` |
| `agentChannelStateDetail`, `changedChannels` | Not emitted |

### One request, four notifications

| Order | `channelType` | `data.trackingId` (request, emitted as `trackingId`) | Envelope `trackingId` (emitted as `notifsTrackingId`) |
|---|---|---|---|
| 1 | telephony | `40ce637d-...` | `notifs_a6088daa-...` |
| 2 | chat | `40ce637d-...` | `notifs_37effd3b-...` |
| 3 | email | `40ce637d-...` | `notifs_0316148a-...` |
| 4 | social | `40ce637d-...` | `notifs_fee0f97c-...` |

The client receives four `agent:stateChangeSuccess` events. `setAgentState()` resolves on the first. Its return value keeps the AQM envelope (`type`, `orgId`, envelope `trackingId`) and replaces `data` with that first channel's mapped payload.

`trackingId` on the event is the shared request id. `notifsTrackingId` is the per-notification id. The SDK does not use either value to decide when the promise completes.

### Failure and relogin

- **`agent:stateChangeFailed` (V2):** wire failure `data`, `type` set to `'AgentStateChangeFailed'`, plus `notifsTrackingId`. Includes `channelType` and `reason` when the backend sends them. Not filtered by `agentId`. AQM rejects the in-flight request on this notification. No `agent:stateChange` is emitted. ⚠ **Not confirmed by code:** no live failure capture exists; the fields come from SDK unit-test fixtures.
- **`agent:reloginSuccess` (V2):** relogin payload plus `channelStates`. Missing V1 state fields are filled from the primary channel. ⚠ **Not confirmed by code:** no live relogin capture exists.

## 6. Migrating a V1 integration

V1 calls keep working. Two V1 assumptions do not hold in V2: `agent:stateChange` is not emitted, and one `setAgentState()` can produce one event per channel.

```js
cc.on('agent:stateChangeSuccess', (event) => {
  if (event.channelStates && Object.keys(event.channelStates).length) {
    renderChannels(event.channelStates);
  } else {
    render(event.subStatus, event.auxCodeId);
  }
});

await cc.setAgentState({
  state: 'Idle',
  auxCodeId: lunchCodeId,
  ...(isGranular ? {channelType: selectedChannels} : {}),
});
```

Checklist:

1. Listen on `agent:stateChangeSuccess` and `agent:stateChangeFailed`. Move any failure handling that used `agent:stateChange`.
2. Treat `subStatus`, `auxCodeId`, and the `last*` fields as the state of `channelType`. Replace your local map with `event.channelStates`.
3. Read `profile.manageChannelAvailability` after `register()`. Show per-channel UI only when it is `true`.
4. Pass `channelType` to change specific channels. Omit it to change every channel with capacity.
5. Serialize `setAgentState()`. The promise resolves on the first channel. A second overlapping call is rejected.
6. Use `isClientInitiated === false` for system and supervisor changes.
7. `type` is the V1 value in both modes (`'AgentStateChangeSuccess'` or `'AgentStateChangeFailed'`). Use the event name to tell success from failure.
8. Read one channel's backend detail from `channelStates[channelType]`. It includes `pendingIdle` and the capacity counts.
9. Supervisor UIs that followed other agents through `agent:stateChange` do not receive those agents' V2 channel successes.

## 7. Internal architecture

### Endpoint routing

`stationLogin`, `logout`, and `reload` take `useV2`. `stateChange` is V1 only. `stateChangeV2` is V2 only.

| Method | V1 | V2 |
|---|---|---|
| `stationLogin` | `POST /v1/agents/login` | `POST /v2/agents/login` |
| `logout` | `POST /v1/agents/logout` | `POST /v2/agents/logout` |
| `reload` | `POST /v1/agents/reload` | `POST /v2/agents/reload` |
| `stateChange` | `PUT /v1/agents/session/state` | — |
| `stateChangeV2` | — | `PUT /v2/agents/session/state` |

`stateChangeV2` `notifSuccess` binds to `AgentChannelStateChanged`. `notifFail` binds to `AgentChannelStateChangeFailed`. ContactCenter passes `useV2: this.agentConfig?.manageChannelAvailability` to login, logout, and reload.

### Helpers (`src/services/agent/Utils.ts`)

| Function | Purpose |
|---|---|
| `seedChannelStates` | Builds the login channel map from `channelsMap` when V2 is on |
| `withPrimaryChannelState` | Fills missing V1 relogin fields from the primary channel |

### State and methods in ContactCenter (`src/cc.ts`)

| Member | Purpose |
|---|---|
| `channelStates` | Current per-channel map |
| `currentAgentSessionId` | Session from the last login or relogin. Used by logout, multi-login, and wellness. Channel success notifications are filtered by `agentId`, not by this session id |
| `buildV1StateChange(eventData, channelStates)` | Maps one `AgentChannelStateChanged` to the V1 success shape and attaches the channel snapshot |
| `handleChannelStateChanged(eventData)` | Drops other agents, updates `channelStates`, emits `agent:stateChangeSuccess` |

Request completion is entirely in AQM. There is no pending-request registry in ContactCenter.

### Constants (`src/constants.ts`)

| Constant | Value | Purpose |
|---|---|---|
| `PRIMARY_CHANNEL_PRIORITY` | `['telephony', 'chat', 'email', 'social']` | Primary channel order for V2 relogin |
| `WSS_DISCONNECT_REASON` | `'agent-wss-disconnect'` | Reason used to choose channels to restore after reconnect |

## 8. Comparison with WXCC Desktop

| Topic | WXCC Desktop | Web SDK | Impact |
|---|---|---|---|
| Choosing V1 or V2 | Org feature flags, fixed for the session | `manageChannelAvailability === true` on the agent profile | ⚠ The same agent can be V1 in one client and V2 in the other. See [Open items](#9-open-items) |
| Missing `manageChannelAvailability` | Treated as enabled | Treated as V1 | ⚠ Opposite defaults |
| Request body | `channelType[]`, `state`, `auxCodeId`, `reason`, `agentId` | Same | None |
| Multi-channel completion | Resolves on the first channel notification | Same. Later channels still emit `agent:stateChangeSuccess` | Aligned |
| Notification correlation | AQM bind is shape-only. `data.trackingId` is not part of the bind | Same | Aligned |
| Overlapping requests | A duplicate pending request is rejected | AQM rejects a second in-flight request of the same shape | Both require serialized calls |
| Reconnect | Restores `agent-wss-disconnect` channels. Telephony waits for WebRTC | Restores `agent-wss-disconnect` channels. Telephony can fail with `BROWSER_VOICE_NOT_READY` | The SDK does not defer telephony |

Desktop can show a supervisor banner and a per-channel RONA dialog from `changedBy`, `isClientInitiated`, and `channelType`. SDK clients can do the same from those fields.

## 9. Open items

⚠ **Not confirmed by code.** Confirm these before relying on them:

1. **Enablement.** Should V2 follow the agent-profile flag (this SDK) or the org feature flags (Desktop)?
2. **Default.** Desktop treats a missing `manageChannelAvailability` as enabled. This SDK treats it as V1.
3. **Failure payload.** A live V2 `AgentChannelStateChangeFailed` has not been captured. The failure description uses the SDK unit-test fixture.
4. **Relogin payload.** A live V2 `AgentChannelReloginSuccess` has not been captured.
5. **System changes.** A live `isClientInitiated: false` notification (RONA or supervisor) has not been captured. The event path is the same as any other channel notification.
6. **Other agents.** V2 drops another agent's channel **success** (`agentId` guard) and does not drop another agent's **failure**. V1 emits both. Decide whether failures should be filtered by `agentId`.
7. **Empty channel map.** Omitting `channelType` when the SDK has no channels sends `channelType: []`. Backend behavior is untested. The request is expected to hit the 20-second AQM timeout.
8. **Uncorrelated resolution.** AQM settles `setAgentState` on the first notification with the V2 success or failure shape. An unsolicited channel notification can resolve or reject the in-flight call. The event path still applies the `agentId` guard on success.
