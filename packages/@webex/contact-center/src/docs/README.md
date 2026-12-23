---
type: Module Spec
title: 'Contact Center plugin specification'
description: Responsibilities, boundaries, design, state, invariants, and verification for the ContactCenter WebexPlugin (webex.cc) and the package entry of @webex/contact-center.
tags: [module, specification]
---
<!-- sdd-generated-metadata
doc_kind: module-spec
generated_from: module-spec@0.3.0
generated_by: claude-code
approved_by: rarajes2@cisco.com
updated_at: 2026-11-17T03:03:58Z
validation_status: pass-with-warnings
-->

# Contact Center plugin

This source-local document at `src/docs/README.md` owns the stable specification for **the Contact
Center plugin**: the `ContactCenter` WebexPlugin registered as `webex.cc`, the package entry
`src/index.ts`, the standalone `Webex` constructor in `src/webex.js`, and the package-level config,
constants, types, and logger. The transport, agent, configuration, task, and calling collaborators
belong to the [services module](../services/docs/README.md); telemetry to the
[metrics module](../metrics/docs/README.md); pagination caching to the
[utils module](../utils/docs/README.md). Ground every claim in package evidence and link to the
[package architecture](../../docs/architecture.md) instead of repeating broader facts. No service
specification exists because this package is a client library.

Related context: [documentation index](../../docs/index.md) ·
[package agent instructions](../../AGENTS.md)

## Metadata

| Field | Value |
|---|---|
| Owner | @webex/web-sdk |
| Source path | `src` |
| Resource kind | package |
| Status | Active |
| Last verified | 2026-11-16 at `0b8c34db7f` |
| Module id | `contact-center` |
| Parent spec | — |
| Doc kind | Module spec |
| Coverage score | Pending coverage assessment |
| Validation status | pass-with-warnings — assessed 2026-11-17; validator runtime 01a1e76f-2293-79a0-9f8f-f060038448dd; 0 Blocking, 0 Important, 4 Minor findings. |

## Applicability

| Condition ID | Status | Evidence or reason | Owned section |
| ------------ | ------ | ------------------ | ------------- |
| `module.has_tiers` | N/A | No tier policy exists in `package.json` or under src | Tier |
| `module.has_ui` | N/A | `src/cc.ts` renders nothing; every public method returns a promise or a value. The browser sample lives outside this package | UI use-case flow |
| `module.crosses_service_boundaries` | Applicable | `src/cc.ts` drives the Contact Center REST gateway and notification WebSockets through Services, Mercury, and the Webex device | Cross-boundary use-case flow |
| `module.holds_client_state` | Applicable | `src/cc.ts` keeps the agent profile, wellness session, idle-code cache, wxApp flags, and listener registrations in memory | Client state model |
| `module.enforces_domain_rules` | Applicable | Preview skip and remove guards, the event allow-list, the Available voice guard, and wellness identity checks in `src/cc.ts` | Business rules and invariants |
| `module.is_concurrent_async` | Applicable | `src/cc.ts` reacts to READY, WebSocket messages, TaskManager events, and ConnectionService events | Concurrency and reactive flow |
| `module.owns_persistence` | N/A | Nothing under src writes durable storage; `src/webex-config.ts` selects memory store adapters | Data, schema, and migration discipline |
| `module.stateful_transitions` | Applicable | Bootstrap, register, recovery, and deregister lifecycle in `src/cc.ts` | State machine |
| `module.exposes_wire_protocol` | Applicable | Subscribe request, Welcome event, notification envelopes, and Wellness_Break_Handler parsing in `src/cc.ts` and `src/constants.ts` | Protocol and wire format |
| `module.ui_multi_screen` | N/A | No UI | UI flow |
| `module.large_data_model` | N/A | The large payload types belong to child modules; `src/types.ts` holds request, config, and event shapes only | Data model |
| `module.returns_caller_errors` | Applicable | `src/cc.ts` rethrows detailed errors from getErrorDetails and throws local validation errors | Caller-visible failure modes |
| `module.module_specific_conventions` | Applicable | LoggerProxy context, metric timing, and error wrapping repeated by every public method of `src/cc.ts` | Module-specific rules |
| `module.published_package` | Applicable | `package.json` names @webex/contact-center and declares main, exports, types, and the deploy:npm script | Export stability |
| `module.embedded_in_host` | Applicable | `src/index.ts` registers the plugin into a host Webex SDK instance | Host integration and theming |
| `module.has_design_tradeoff` | Applicable | `src/cc.ts` is one façade over many collaborators that it builds at READY | Key design trade-off |
| `module.has_submodules` | Applicable | The metrics, services, and utils folders under src own their own specs (has_submodules computed by module_tree.py) | Sub-modules |

## Evidence register

Every requirement cites stable source and test file paths. Code and tests are the behavioral referee;
missing or contradictory evidence blocks promotion.

| Evidence | What it establishes |
| -------- | ------------------- |
| `src/cc.ts` | `ContactCenter` (namespace `cc`): READY-time construction, `register`, `deregister`, station login and logout, agent state, preview campaign, outdial, wellness, voice readiness, wxApp Better Together, WebSocket routing, and silent relogin; its JSDoc and comments are the recorded rationale. It also justifies the extension subsections under Design overview (Agent Wellness Break, wxApp Better Together) and under Data flow and sequence coverage (Bootstrap, Register, Deregister, Recovery, Station login, logout, and agent state, Preview campaign and outdial, Wellness notifications) |
| `src/index.ts` | `registerPlugin('cc', ContactCenter, {config})` and the root barrel of classes, enums, value objects, and types |
| `src/webex.js` | The npm `main`: side-effect imports of authorization, Mercury, logger, support, and `./index`; `WebexCore.extend`; `Webex.init` merge; constants attached to the constructor |
| `src/config.ts` | Registered plugin defaults under `cc` |
| `src/webex-config.ts` | Standalone constructor defaults (Hydra URL, device, memory storage) |
| `src/constants.ts` | `READY`, `WELLNESS_BREAK_HANDLER`, `DEFAULT_VOICE_CONNECTION_STATE`, `METHODS`, `AI_SUMMARY_ERROR_CODES`, outdial constants |
| `src/types.ts` | `IContactCenter`, `CCPluginConfig`, `WebexSDK`, `LoginOption`, voice connection enums, wellness value objects, `GenericError` |
| `src/logger-proxy.ts` | Static `LoggerProxy` that formats every log line with `PLUGIN_CC`, module, method, and optional ids |
| `src/services/ApiAiAssistant.ts` | Wellness action validation and the direct `/event` POST that must return 202 |
| `src/services/config/Util.ts` | The `isWellnessBreakEnabled` gate computed from the AI feature row and the organization licence count |
| `src/services/WebCallingService.ts` | Voice connection snapshot, readiness check, and reset on line deregistration |
| `src/services/core/websocket/connection-service.ts` | Ordinary connection monitoring, primary subscribe/U2C recovery, and connection notifications |
| `package.json` | Name, `main`, `exports`, `types`, `devMain`, dependencies, and scripts |
| `jest.config.js` | 85% global branch, function, line, and statement threshold |
| `test/unit/spec/cc.ts` | ContactCenter behavior: construction, register, station login and logout, agent state, wellness contracts, buddy agents, silent relogin, outdial, queues, upload logs, deregister, WebSocket events, API properties, profile update, outdial ANI, preview campaign, and the private wxApp toggle |
| `test/unit/spec/index.ts` | TypeScript-compiler checks of the exact root export list, rejected internals, AI summary literals, and retained ITask signatures |
| `test/unit/spec/logger-proxy.ts` | LoggerProxy formatting |
| `test/unit/spec/wellnessSampleUtils.ts` | Transition helpers and surface guards of the monorepo wellness browser sample |

## Purpose and boundary

Contact Center is one of nine confirmed Contact Center SDK modules and the root of the module tree.

- Responsibility: Own the published Webex Contact Center SDK plugin surface, registration lifecycle, public method delegation, and application-facing event routing.
- In scope: the `ContactCenter` plugin and its public methods and properties; plugin registration and
  the root barrel; the standalone `Webex` constructor; plugin config validation and defaults;
  WebSocket message mapping to SDK events; wellness notification normalization; ordinary relogin;
  wxApp Better Together session hooks; `LoggerProxy`.
- Out of scope: request/notification correlation, sockets, and REST clients (services); task
  objects and the task state machine (services task modules); metric submission (metrics);
  page caching (utils); backend records, which remain owned by Webex Contact Center.
- Consumers: agent desktop applications and widgets through `webex.cc`, script-tag pages through the
  UMD bundle `umd/contact-center.min.js`, and the monorepo browser sample.

The `@webex/contact-center` package is a Webex SDK plugin that provides a TypeScript/JavaScript API for building Contact Center agent applications. It enables:

- **Agent Session Management**: Register, login, logout, state changes
- **Task Handling**: Inbound/outbound calls, chat, transfers, conferences
- **Real-time Events**: WebSocket-based notifications for agent and task events
- **Browser-based Calling**: WebRTC integration for browser softphone
- **Metrics & Diagnostics**: Built-in telemetry and log upload

Answer on Webex, Agent Wellness Break, and browser voice readiness are listed as Public surface rows.

## Structure and key files

| Path | Responsibility |
| ---- | -------------- |
| `src/index.ts` | Package entry: Contact Center root exports and the `registerPlugin('cc', ContactCenter, {config})` call |
| `src/cc.ts` | The `ContactCenter` WebexPlugin class: façade and lifecycle orchestration |
| `src/types.ts` | Package-level public types and value objects (`IContactCenter`, `CCPluginConfig`, `LoginOption`, voice enums, wellness value objects) |
| `src/constants.ts` | Package constants: `READY`, `WELLNESS_BREAK_HANDLER`, `METHODS`, `DEFAULT_VOICE_CONNECTION_STATE`, `AI_SUMMARY_ERROR_CODES` |
| `src/config.ts` | Registered plugin defaults: `allowMultiLogin` false, `allowAutomatedRelogin` true, `disableWebRTCRegistration` false, `enableWxBetterTogether` false, `clientType` `WebexCCSDK`, `isKeepAliveEnabled` false, `force` true, metrics client name and type |
| `src/logger-proxy.ts` | Static logger that drops messages until `initialize` and formats each line as timestamp, `PLUGIN_CC`, level, module, method, ids, data, and error |
| `src/webex.js` | npm `main` and UMD entry: `Webex` constructor, `Webex.init`, constants attached for browser samples |
| `src/webex-config.ts` | Standalone defaults: Hydra URL, ephemeral validated device, memory storage adapters |
| `src/docs/README.md` | This module specification |
| `src/services/UserPreference.ts` | User-preference CRUD implementation exposed through `cc.userPreference` (services module) |
| `src/services/task/dialer.ts` | Preview-campaign AQM request implementations (services task module) |
| `src/services/task/types.ts` | `PreviewContactPayload`, `DropConferenceParticipantPayload`, `TaskResponse`, and task contract types (services task module) |
| `package.json` | Package name, entry points, scripts, dependencies |
| `jest.config.js` | Jest configuration and the coverage threshold |
| `typedoc.json` | API reference build from `src/index.ts` |
| `umd/contact-center.min.js` | Tracked UMD build of `src/webex.js` (workspace webpack entry `contact-center`) |
| `test/unit/spec/cc.ts` | ContactCenter unit cases |
| `test/unit/spec/index.ts` | Root barrel contract cases |

The three child-module rows name files that back façade methods; their behavior is specified by the
child module that owns them (Sub-modules). dist/ is generated by `build:src` and never edited by hand.

## Sub-modules

| Sub-module | Responsibility | Specification |
| ---------- | -------------- | ------------- |
| `src/metrics` | `MetricsManager` and the metric event taxonomy used by every ContactCenter method | [metrics module spec](../metrics/docs/README.md) |
| `src/services` | Services composition root, transport core, agent, config, task, calling, wxApp, AI assistant, address book, entry point, queue, and user preference clients | [services module spec](../services/docs/README.md) |
| `src/utils` | `PageCache` and pagination defaults | [utils module spec](../utils/docs/README.md) |

## Public surface

The `contact-center-region-recovery` contract exports the runtime constants `REGION_RECOVERY_EVENTS`
and `REGION_RECOVERY_ERROR_CODES` and the `RegionRecoveryState` type from `src/index.ts`.
`region:stateChange` carries the whole `RegionRecoveryState` snapshot. Status is `recovering`,
`ready`, `stationLoginRequired`, or `unavailable`. Missing optional fields clear
previous tracking, scope, home-region, retry, and auto-Available metadata. Hosts use these snapshots
to pause station actions during recovery. Requests already sent follow their existing completion
or timeout path.

Station readiness uses reason `initial-login`, `reconnect`, or `region-switch` for the corresponding
flow. Ordinary reconnect keeps the `ready` notification and automatic Available restoration.

| Contract ID | Type | Surface | Purpose | Compatibility / deprecation | Schema / detail link | Root index |
|---|---|---|---|---|---|---|
| `contact-center-sdk` | SDK / event / internal API | Published `@webex/contact-center` exports and the `ContactCenter` (`cc`) WebexPlugin API. | Stable module consumption boundary. | Additive changes by default; breaking package exports require a major-version transition. | `src/index.ts`, `package.json` | [package architecture](../../docs/architecture.md) |
| `contact-center-sdk` | SDK API / event | `getVoiceConnectionState()`, `voice:connectionStateChange`, and exported voice status/error symbols. | Let hosts observe local browser voice readiness and allow the SDK to reject only transitions into `Available` while required voice is unavailable. | Additive API/event; local login controls requirement and line deregistration on station logout resets the snapshot. | `src/cc.ts`, `src/services/WebCallingService.ts`, `src/types.ts`, `src/services/config/types.ts` | [package architecture](../../docs/architecture.md) |
| `contact-center-sdk` | SDK data API | Existing `getQueues` and `getEntryPoints` methods, their existing search/response types, and full `ContactServiceQueue` / `EntryPointRecord` rows. | Provide consult/transfer telephony defaults without adding a parallel list API or projected destination model. | Defaults are overridable through the existing filter/sort/profile parameters; full record types remain the response contract. | `src/cc.ts`, `src/services/Queue.ts`, `src/services/EntryPoint.ts`, `src/types.ts` | [package architecture](../../docs/architecture.md) |
| `contact-center-sdk` | SDK task control API | Ordered `TaskUIControls.consultTransferDestinations` arrays using the existing destination values. | Give all Task consumers the same ordered, action-specific destination visibility without a second policy call. | Additive public field; consumers may hide SDK-allowed categories but must not enable omitted categories. | `src/cc.ts`, `src/services/task/types.ts`, `src/services/task/state-machine/uiControlsComputer.ts`, `src/index.ts` | [package architecture](../../docs/architecture.md) |
| `contact-center-sdk` | SDK data API | Exported `UserPreference`, `cc.userPreference`, and user-preference request/response types. | Read and mutate user preferences through authenticated REST operations. | Additive public API; removals or signature changes are breaking. | `src/services/UserPreference.ts`, `src/services/config/types.ts` | [package architecture](../../docs/architecture.md) |
| `contact-center-sdk` | SDK task API | `acceptPreviewContact`, `skipPreviewContact`, `removePreviewContact`. | Resolve campaign preview reservations through typed AQM operations. | Additive public API; removals or signature changes are breaking. | `src/cc.ts`, `src/services/task/dialer.ts`, `src/services/task/types.ts` | [package architecture](../../docs/architecture.md) |
| `contact-center-sdk` | SDK task API | Exported `DropConferenceParticipantPayload` and `ITask.dropConferenceParticipant`. | Remove a conference participant through the media-specific task implementation and correlated AQM completion. | Additive public API; removals or signature changes are breaking. | `src/index.ts`, `src/services/task/types.ts`, `src/services/task/voice/Voice.ts` | [package architecture](../../docs/architecture.md) |
| `contact-center-sdk` | SDK API / events | `Profile.isWellnessBreakEnabled`, `cc.apiAIAssistant.requestWellnessBreak`, `cc.apiAIAssistant.respondToWellnessBreak`, `getWellbeingBreakIdleCode`, and the wellness notification event contract. | Let hosts implement the public wellness-break lifecycle without reproducing backend payloads, routing rules, or session validation. | Additive public API; the effective gate is false unless all supported configuration inputs are affirmative. | `src/cc.ts`, `src/types.ts`, `src/services/ApiAiAssistant.ts`, `src/services/config/types.ts` | [package architecture](../../docs/architecture.md) |
| `contact-center-sdk` | SDK API / config | `enableWxBetterTogether` init flag and `isWxBetterTogetherEnabled()` (wxApp Better Together, WXCC-6026). | Let hosts opt into Webex App answer, mute, and DTMF routing at init and read the flag. | Init-only in Phase 1; the private runtime setter is not public. | `src/cc.ts`, `src/config.ts`, `src/types.ts` | [package architecture](../../docs/architecture.md) |
| `contact-center-sdk` | SDK entry | Package `main` and `exports['.']`: `dist/webex.js`, the `Webex` constructor with `Webex.init(attrs)`, the re-exported barrel, and `Webex.CC_AGENT_EVENTS`, `Webex.WELLNESS_BREAK_NOTIFICATION_ACTIONS`, `Webex.WELLNESS_BREAK_USER_ACTIONS`. | One import gives a configured SDK with `webex.cc`; the UMD build exposes the constants to script-tag pages. | Default export `Webex`; `types` points at the declarations of `src/index.ts`. | `src/webex.js`, `package.json` | [package architecture](../../docs/architecture.md) |
| `contact-center-cc-events` | Event enums | `CC_EVENTS`, `CC_AGENT_EVENTS`, `CC_TASK_EVENTS`, `VOICE_CONNECTION_EVENTS` re-exported from the root. | Name the notification types the plugin re-emits and the voice state event. | Additive values; renames are breaking. | `src/services/config/types.ts`, `src/index.ts` | [package architecture](../../docs/architecture.md) |
| `contact-center-agent-events` | Event enum and types | `AGENT_EVENTS` (also as type `AgentEvents`) and the agent request/response types re-exported from the root. | Name the agent events `cc` emits after mapping notifications. | Additive values; renames are breaking. | `src/services/agent/types.ts`, `src/index.ts` | [package architecture](../../docs/architecture.md) |
| `contact-center-task-events` | Event enum and types | `TASK_EVENTS` (also as type `TaskEvents`), `ITask`, `TaskData`, `TaskResponse`, the task payload and UI-control types, and `getDefaultUIControls`. | Name the task events `cc` and Task emit and the task payload contracts. | Additive values; renames are breaking. | `src/services/task/types.ts`, `src/index.ts` | [package architecture](../../docs/architecture.md) |

The contracts are indexed in the [package architecture](../../docs/architecture.md). The event
contracts are owned by the services modules that declare them; this module re-exports them.

## Dependencies

| Dependency | Why it is required | Failure behavior |
| ---------- | ------------------ | ---------------- |
| Webex SDK host/plugin lifecycle (`@webex/webex-core`, contract `webex-core-plugin-runtime`) | `WebexPlugin`, `registerPlugin`, `webex.request`, credentials, logger, and the `ready` event | Nothing is constructed until READY; a config validation error thrown in the READY handler leaves the plugin without collaborators |
| Contact Center REST and WebSocket backends (`wxcc-api-gateway`, `wxcc-websocket-notifications`) | Agent, task, configuration, and AI assistant operations and the notifications that settle them | Errors are rethrown as detailed errors; see Caller-visible failure modes |
| Services, TaskManager, MetricsManager, WebCallingService, UserPreference, and data-service modules | Collaborators the façade delegates to (services and metrics modules) | Their rejections propagate through `getErrorDetails` |
| `@webex/calling` (contract `webex-calling-sdk`) | Browser line registration for BROWSER login, used through WebCallingService | Line registration failure fails station login or silent relogin |
| `@webex/internal-plugin-mercury` (contract `webex-internal-mercury`) and the Webex device | Mercury for browser calling and for wxApp mute sync | A `mercury.connect()` failure during register is logged and contained; wxApp failures roll back without failing login |
| `@webex/internal-plugin-support` (contract `webex-internal-support`) | Log upload through WebexRequest | `uploadLogs()` rejects with the support error |
| `@webex/plugin-authorization`, `@webex/plugin-logger` | Loaded by `src/webex.js` for the standalone constructor | A missing install fails at import time |

## Requirements

| ID | WHAT | WHY | Source Evidence | Test / Example Evidence | Assumptions / Gaps | Confidence |
|---|---|---|---|---|---|---|
| CONTACT_CENTER-R-001 | Construct the service graph once after the host Webex SDK emits READY, before `register()` is invoked. | Collaborators require initialized host request, logger, and plugin configuration state. | `src/cc.ts` | `test/unit/spec/cc.ts` | None; the READY handler and its construction assertions were rechecked at 0b8c34db7f. | PRESENT |
| CONTACT_CENTER-R-002 | `register()` must attach connection/message listeners, connect the primary WebSocket, and return the fetched Profile or rethrow a logged failure. A failure also tracks the register-failed metric and starts a log upload correlated with the error tracking id. | Applications need an explicit readiness boundary and must never observe a synthetic successful registration. | `src/cc.ts` | `test/unit/spec/cc.ts` | The log upload is started without being awaited. | PRESENT |
| CONTACT_CENTER-R-003 | Delegate agent, task, data, user-preference, preview-campaign, AI-assistant, calling, and telemetry behavior to their owning collaborators while preserving typed package methods and events. Existing `getQueues` and `getEntryPoints` delegate to their services with unchanged signatures and full-record responses; the services own consult/transfer telephony filter, profile-view, ordering, and cache defaults while honoring explicit existing-parameter overrides. Before preview delegation, reject disabled skip/remove actions from task campaign flags. | A thin stable façade avoids parallel consumer APIs while service-owned defaults keep ordinary widget calls consistent and preserve an override path for other consumers. | `src/cc.ts`, `src/types.ts`, `src/services/Queue.ts`, `src/services/EntryPoint.ts`, `src/services/UserPreference.ts`, `src/services/task/dialer.ts` | `test/unit/spec/cc.ts`, `test/unit/spec/services/Queue.ts`, `test/unit/spec/services/EntryPoint.ts`, `test/unit/spec/services/UserPreference.ts`, `test/unit/spec/services/task/dialer.ts` | Public preview delegation is covered; the `campaignPreviewSkipDisabled` and `campaignPreviewRemoveDisabled` early-exit guards still lack direct unit coverage (the skip and remove cases cover success and failure only). | PRESENT |
| CONTACT_CENTER-R-004 | `deregister()` ends registration ownership, stops retry and closes both sockets before downstream cleanup. It removes owned listeners and clears the profile on successful teardown. It surfaces cleanup failures, including a wxApp usersub publish failure after local cleanup. | Listener or connection leaks create duplicate events and stale authenticated sessions in long-lived hosts. | `src/cc.ts` | `test/unit/spec/cc.ts` | All five task-forwarding events and the incoming Calling hook share registration teardown. | PRESENT |
| CONTACT_CENTER-R-005 | On a `connectionLost` event that reports `isSocketReconnected`, ContactCenter invokes private `silentRelogin()` only when configuration allows it, the profile does not mark the station logged out, and the published status is not `stationLoginRequired`. ConnectionService stops ordinary monitoring during regional recovery; terminal transport failure stops reconnects. Monitoring starts after registration setup completes. A lost-connection event is logged. | ConnectionService owns transport recovery; ContactCenter owns ordinary and regional station restoration. | `src/cc.ts` | `test/unit/spec/cc.ts` | Tests cover ordinary reconnect policy and distinguish it from eligible region recovery. | PRESENT |
| CONTACT_CENTER-R-006 | Expose Agent Wellness Break actions through `cc.apiAIAssistant` (`requestWellnessBreak`, `respondToWellnessBreak`), the lookup `cc.getWellbeingBreakIdleCode()`, and the action-value objects and types through the package exports. Derive the public action unions from those `as const` value objects. Action calls accept no identity or context-mutating API; ApiAIAssistant reads effective enablement and agent/session identity from a read-only provider supplied by ContactCenter at construction, reads the organization from the Webex credentials, and rejects when that context is incomplete. Logout, deregistration entry, a current-session multi-login close, and relogin update the provider's source state. The exact system idle-code cache and its in-flight lookup are owned by one registration generation; a newer registration or deregistration rejects a late result instead of caching it. | Wellness actions and cached configuration are registration-scoped and must not leak across agents, relogins, multi-login closures, organizations, or registrations; one public value/type source prevents wire-value drift. | `src/cc.ts`, `src/types.ts`, `src/services/ApiAiAssistant.ts`, `src/index.ts` | `test/unit/spec/cc.ts`, `test/unit/spec/services/ApiAiAssistant.ts` | The backend-delivered `agentWellbeing.enable` value is treated as the server rollout decision because no distinct rollout field exists in the supported SDK response contracts. | PRESENT |
| CONTACT_CENTER-R-007 | When wellness is effectively enabled, connect the RTD WebSocket even if transcripts and suggested responses are disabled. Route valid `Wellness_Break_Handler` messages from the primary or RTD data-notification socket to `CC_AGENT_EVENTS.WELLNESS_BREAK`. Notification eligibility is scoped to the current agent and organization and deliberately does not compare the notification-provided `agentSessionId` with the active session; outbound wellness APIs remain active-session validated. Ignore malformed or foreign-identity messages without logging the full payload. | A long-lived host needs parity with Desktop notification routing without dropping legitimate nudges whose backend session metadata differs, while actions must still be sent only for the active local session. | `src/cc.ts`, `src/constants.ts`, `src/services/config/types.ts`, `src/services/ApiAiAssistant.ts` | `test/unit/spec/cc.ts`, `test/unit/spec/services/ApiAiAssistant.ts` | Notification delivery remains best-effort; the backend owns offer generation and ordering. | PRESENT |
| CONTACT_CENTER-R-008 | The standalone constructor in `src/webex.js` exposes `CC_AGENT_EVENTS`, `WELLNESS_BREAK_NOTIFICATION_ACTIONS`, and `WELLNESS_BREAK_USER_ACTIONS` as static properties of `Webex`, so the UMD bundle gives script-tag pages, including the monorepo wellness browser sample, the same wire values as module consumers. The sample's own lifecycle is an external consumer flow (Use cases and flows), not a requirement of this module. | The `src/webex.js` comment: browser samples must use the same constants as module consumers, which avoids duplicated wire literals. | `src/webex.js`, `src/types.ts`, `src/services/config/types.ts` | `test/unit/spec/wellnessSampleUtils.ts` | The surface guard case checks the constants the sample consumes; no unit case loads `src/webex.js` itself. | PRESENT |
| CONTACT_CENTER-R-009 | Expose `getVoiceConnectionState()` and `voice:connectionStateChange` through the Contact Center package façade. Track local browser line registration separately from Mobius socket status; mark voice required only when the local BROWSER login enables WebRTC registration; preserve the socket failure reason across line keepalive events; detach all line listeners and reset the snapshot on logout. Keep the `REGISTERED` listener active for later registration recovery. Preserve browser line registration during silent relogin unless `disableWebRTCRegistration` is enabled, even when voice is not required by the profile. Clear a stale local voice requirement when a station login notification reports `EXTENSION` or `AGENT_DN`. Reject only transitions into `Available` while required browser voice is unavailable, and send the `BROWSER_VOICE_NOT_READY` validation error through the existing failure metric/log path. | Contact Center hosts need reliable local readiness signals and agents must be able to leave `Available` during outages; multi-login notifications from another SDK instance must not create or retain a false local requirement. | `src/cc.ts`, `src/services/WebCallingService.ts`, `src/types.ts`, `src/services/config/types.ts`, `src/index.ts` | `test/unit/spec/cc.ts`, `test/unit/spec/services/WebCallingService.ts` | The sample displays the current state; registration retries and socket recovery are reflected independently. | PRESENT |
| CONTACT_CENTER-R-010 | Importing the package registers `ContactCenter` as public plugin `cc` with the `src/config.ts` defaults, and `src/index.ts` exports exactly the root barrel list pinned by `test/unit/spec/index.ts`, without the AI-summary internals (`AIAssistantEventName`, `AISummaryTimeoutCodeByInboundType`, `AI_SUMMARY_DURATION_MS`, `AI_SUMMARY_REQUEST_CANCELLED`, `AI_ASSISTANT_CLIENT_TYPE`). The npm `main` is the built `src/webex.js`, which imports authorization, Mercury, logger, and support and re-exports the barrel. | Applications reach the API as `webex.cc`; the barrel test fails on any added, removed, or leaked export so the published surface changes only deliberately. | `src/index.ts`, `src/webex.js`, `src/config.ts`, `package.json` | `test/unit/spec/index.ts` | No unit case loads `src/webex.js` itself. | PRESENT |
| CONTACT_CENTER-R-011 | `enableWxBetterTogether` (default false) is an init-only flag read by `isWxBetterTogetherEnabled()`. After station login and silent relogin, ContactCenter applies the wxApp session hooks described under Design overview without failing the login, and `deregister()` clears the flag. | The private setter's JSDoc makes the init flag the Phase 1 host contract and keeps the runtime toggle internal; usersub state suppresses Webex App toasts, so a stale value must be cleared after a page refresh. | `src/cc.ts`, `src/config.ts`, `src/services/WebexCrossClientService.ts`, `src/services/WxAppTelephonyMercurySync.ts` | `test/unit/spec/cc.ts`, `test/unit/spec/services/WebexCrossClientService.ts`, `test/unit/spec/services/WxAppTelephonyMercurySync.ts` | Compatibility with `allowMultiLogin: true` is stated by the design but has no dedicated case. | PRESENT |
| CONTACT_CENTER-R-012 | At READY, ContactCenter throws `Invalid Contact Center configuration: disableWebRTCRegistration cannot be true when allowMultiLogin is false. …` when that combination is configured, before any collaborator is created. The subscribe request carries `force`, `isKeepAliveEnabled`, `clientType`, and `allowMultiLogin` from the plugin config. | The error text states the reason: an SDK instance can receive Mobius/WebRTC task events only when it registers WebRTC or allows multi-login. | `src/cc.ts`, `src/config.ts`, `src/types.ts` | `test/unit/spec/cc.ts` | `getConnectionConfig` falls back to `allowMultiLogin` true when no config is present, while the registered default is false. | PRESENT |
| CONTACT_CENTER-R-013 | `register()` reads eligibility from the optional internal `Profile.multiRegionSettings` populated by the organization desktop-login response. ContactCenter passes the accepted settings privately to ConnectionService. Literal `true` enables recovery for a current-org switch; literal `false` yields `unavailable` with reason `not-eligible`; unknown eligibility ignores the switch. ConnectionService ignores the last accepted switch tracking ID and registration replacement clears its settings and tracking. Ordinary reconnect does not reread eligibility. | Reuse the existing registration request and protect the current station from duplicate or foreign switch events. | `src/cc.ts`, `src/services/config/index.ts`, `src/services/core/websocket/connection-service.ts` | `test/unit/spec/cc.ts`, `test/unit/spec/services/config/index.ts` | `register()` removes `multiRegionSettings` before returning the profile. | PRESENT |
| CONTACT_CENTER-R-014 | ConnectionService stops ordinary monitoring, requests ContactCenter application cleanup, publishes `recovering`, and schedules ORG attempts at a 50-second base delay and REGION attempts at 100/60/50-second base delays with repeated 50-second slots. Missing or unknown scope follows the REGION schedule. All delays include up to 50 percent jitter. Each attempt awaits transport and emits `sessionRestoreRequired`; ContactCenter acknowledges its station-restoration result before the coordinator advances. A previously signed-in station with automatic relogin enabled gets up to four transient reload attempts with 2/4/8-second spacing, one fallback login using Profile station details, and one further reload after recognized 1035. Publish `ready` or `stationLoginRequired` after station recovery completes on the connected socket. Org-related primary subscribe mismatches refresh U2C first; `REGION_MISMATCH_REGION_FAILOVER` follows the effective-region header without refreshing U2C. A valid `x-wxcc-effective-region` corrects only services that discovery still leaves in another region, preferring the advertised service host and using constrained hostname construction when absent. Initial registration gets four retries at 1/2/4/8-second bases with up to 50 percent jitter; established sessions retain the ordinary or regional retry driver. ContactCenter cleans up only after an accepted gateway change on a signed-in session. | Hosts use the station outcome to resume actions with current station and Task data. | `src/cc.ts`, `src/services/core/websocket/connection-service.ts` | `test/unit/spec/cc.ts` | See `docs/getting-started.md` and the Contact Center sample for automatic discovery recovery and host loading behavior. | PRESENT |
| CONTACT_CENTER-R-015 | ContactCenter forwards complete ConnectionService snapshots through `region:stateChange`. Station acceptance produces `ready`. When reload restores the disconnect state, ContactCenter requests Available once through `setAgentState`, waiting for required browser voice. Socket loss, logout, or session replacement clears a waiting automatic request. `autoAvailable` reports this action independently of station readiness. | Hosts can use station and voice readiness to decide when to enable controls. | `src/cc.ts`, `src/services/core/websocket/connection-service.ts`, `src/types.ts`, `src/index.ts` | `test/unit/spec/cc.ts`, `test/unit/spec/index.ts` | Local evidence covers browser voice readiness and the Available request. Live media continuity remains unverified. | PRESENT |
| CONTACT_CENTER-R-016 | ContactCenter normalizes connection/station recovery diagnostics and submits mapped operational metrics using elapsed time and bounded fields. Optional RTD failures stay within the RTD lifecycle. | Recovery telemetry summarizes the attempt and protects credentials. | `src/cc.ts`, `src/services/core/websocket/connection-service.ts`, `src/services/core/Utils.ts`, `src/metrics/constants.ts` | `test/unit/spec/cc.ts` | The wiring test checks independent RTD recovery. Recovery metrics have no dedicated assertion. | PRESENT |
| CONTACT_CENTER-R-017 | Each station session is pinned to V1 or V2 (granular) agent requests: V2 when `Profile.manageChannelAvailability` is `true` at login, or from the relogin notification type (`AgentChannelReloginSuccess` → V2). `stationLogout`, `setAgentState`, reload, and silent relogin route from that pin rather than re-reading the flag; `stationLogin` still uses the flag so a fresh login is never stuck on a stale pin. `setAgentState({channelType})` on a V2 session targets the given channels (every known channel when omitted) and rejects with an `SDK_VALIDATION_ERROR` (`NO_ACTIVE_CHANNELS`) when none can be targeted, applies the browser-voice check only when telephony is targeted, and resolves on the first channel notification via the AQM `stateChangeV2` `notifSuccess`/`notifFail` binds (rejecting on `AgentChannelStateChangeFailed` or after `TIMEOUT_REQ`), matching the V1 and desktop plan-SDK resolution model. Each V2 channel notification is emitted as `agent:stateChangeSuccess`: `type` is `'AgentStateChangeSuccess'`, `subStatus` and the flat V1 state fields come from that channel's `agentChannelStateDetail`, every other wire field is passed through, the detail object is stored on `channelStates[channelType]`, and the envelope tracking id is added as `notifsTrackingId`. Failures are emitted as `agent:stateChangeFailed` with the wire failure fields plus `notifsTrackingId`; login and relogin payloads add `channelStates`, and a V2 relogin fills missing V1 state fields from the primary channel (first with capacity in telephony, chat, email, social). V2 wire event names are not re-emitted. Silent relogin returns only channels idled with `agent-wss-disconnect` to Available. | Granular agent state (WXCC-15791) is additive: V1 sessions are unchanged and V2 sessions keep the V1 event names, types, and required fields. Resolving on the first channel notification (like V1 and the desktop plan SDK) avoids custom request-correlation state; per-channel truth is still delivered through the `agent:stateChangeSuccess` emits. | `src/cc.ts`, `src/services/agent/types.ts`, `src/services/core/constants.ts` | `test/unit/spec/cc.ts` | An admin change of the flag applies only after re-login. Multi-channel partial failures surface through the per-channel events rather than the `setAgentState` promise, which resolves on the first channel. Automatic recovery waits for required browser voice before returning disconnected telephony to Available; digital-only restoration does not wait for voice. | PRESENT |

## Design overview

`ContactCenter` is the package façade and lifecycle owner. Its constructor waits for the host Webex SDK `READY` event, validates plugin configuration, initializes `WebexRequest`, obtains the singleton `Services` graph, and constructs calling, wxApp (AnswerCallOnWebexService, WebexCrossClientService, WxAppTelephonyMercurySync), AI-assistant, metrics, task-management, `UserPreference`, and data-service collaborators. `register()` is deliberately narrower: it attaches runtime listeners and establishes the primary Contact Center WebSocket subscription.

Task forwarding, primary-message handling, and ConnectionService notifications attach once per
registration through `setupEventListeners()`. `removeEventListeners()` removes those same handlers
when registration fails, is replaced, or ends. This includes all five task-forwarding events and the
incoming Calling hook. TaskManager construction leaves the Calling hook unbound; registration binds
it after accepting the profile. Regional recovery reuses these listeners while replacing transport.

Direct data/configuration and user-preference operations return authenticated REST responses. Enabled agent/task AQM operations, including preview-campaign accept/skip/remove, send authenticated HTTP requests but resolve or reject only after a matching WebSocket notification. Before delegating preview skip/remove, ContactCenter checks the task's campaign-disable flags and throws locally when the corresponding flag is `'true'`. TaskManager converts backend task events into Task instances and typed state-machine events. ContactCenter maps package-facing events through WebexPlugin `trigger` (task and voice events) or WebexPlugin `emit` (WebSocket agent events and wellness events); the private `eventEmitter` it constructs is not used.

Stack: TypeScript 5.4, WebexPlugin, Node EventEmitter, WebSocket/WebRTC integrations, Jest 27, Yarn 3.4.1.

### Agent Wellness Break

The public enablement signal is `Profile.isWellnessBreakEnabled`. It is true only when the backend-delivered AI feature row has `agentWellbeing.enable === true`, `wellnessBreakReminders === 'ENABLED'`, and the organization reports `aiAssistantQuantity > 0`. The SDK does not create a Desktop Split client or invent a rollout response field: the backend controls rollout by deciding whether the delivered AI feature configuration enables wellness for the organization.

When registration silently restores an already logged-in station, the returned `Profile.agentSessionId` projects that active session. It is absent when registration has no active session. This lets hosts recover session-scoped state after refresh without reading SDK internals or trusting a notification's session id.

Design rationale: ContactCenter, not the caller, owns wellness identity. ApiAIAssistant receives a
read-only provider instead of a setter, so a host cannot send an action for another agent or session
(CONTACT_CENTER-R-006, `INV-008`). Notification session metadata is diagnostic only, so a legitimate
nudge is not dropped when the backend's session id differs, while outbound actions still use the
active local session (CONTACT_CENTER-R-007, `INV-010`).

### wxApp Better Together (WXCC-6026)

Contract ID: `contact-center-sdk` ([package architecture](../../docs/architecture.md)). Task telephony routing, UI controls, and mute events are specified in the [task module spec](../services/task/docs/README.md). Service collaborators: [services module spec](../services/docs/README.md).

- **Init flag:** `webex.init({ cc: { enableWxBetterTogether: boolean } })` — default `false`. When `true`, ContactCenter enables wxApp telephony routing on tasks after supported station login. **Compatible with `allowMultiLogin: true`** (multiple SDK sessions may receive offers; wxApp telephony is routed per active task instance). **Phase 1 is init-only** — to change the flag after SDK init, re-init with updated config.
- **Read API:** `cc.isWxBetterTogetherEnabled()` returns the current init flag value.
- **Phase 2 (internal/private):** `setManageWebexCallingInWxcc(enabled)` remains as a private implementation for future runtime toggle; hosts must not call it in Phase 1.
- **Post-login hooks:** `ensureWxAppPostStationLogin()` runs after successful `stationLogin()` and after `silentRelogin()` on socket reconnect. A BROWSER login is skipped (with a skip metric when the flag is on). When the init flag is ON, it publishes usersub `true`, connects Mercury/device for mute sync, and backfills mute state on active tasks. Failures roll back wxApp config and release partial Mercury/device resources without failing station login. When OFF, it force-publishes usersub `false` (clears stale suppression after page refresh) and tears down wxApp Mercury resources; a failed false publish is retried (Concurrency and reactive flow).
- **Teardown:** `deregister()`, station logout, and wxApp teardown paths call `teardownWxAppLocalState()` — publish usersub `false`, unsubscribe Mercury, release CC-owned device/Mercury connections, and reset **session runtime** state (usersub active flag, Mercury subscriptions, task-manager wxApp routing) so stale session flags do not apply on relogin. The host init flag (`enableWxBetterTogether`) is **not** cleared on station logout — it persists until `deregister()` or re-init per Phase 1 contract. Local cleanup runs even when usersub publish fails; `deregister()` rethrows the publish error after its local cleanup.
- **Host telephony surface:** Hosts call unified `task.accept()`, `task.decline()`, `task.toggleMute({ muted? })`, and `task.transmitDtmf({ dtmf })`; SDK `Voice` routes wxApp legs internally when the flag is active. Shared-line `lineOwnerId` defaults from the wxApp agent participant when omitted.

Evidence: `src/cc.ts`, `src/config.ts`, `src/services/WebexCrossClientService.ts`, `src/services/WxAppTelephonyMercurySync.ts`, `test/unit/spec/cc.ts`.

## Data flow and sequence coverage

Call style: in-process promise methods on `webex.cc`. Collaborators make authenticated HTTPS calls
through `webex.request`, and the primary and RTD WebSockets deliver notifications that settle AQM
operations and drive events.

Sequence coverage:

| Operation group | Entry and outcome | Diagram or evidence | Failure and recovery coverage |
| --------------- | ----------------- | ------------------- | ----------------------------- |
| READY-time bootstrap | Host `ready` event; collaborators built once | Bootstrap | Invalid configuration throws in the READY handler before any collaborator exists, so later readiness-dependent use fails |
| Registration | `register()`; resolves the Profile | Register | Connection/subscription failure is logged, metrics record failure, logs upload, and the error is rethrown; RTD and Mercury failures are contained |
| Deregistration | `deregister()`; resolves void | Deregister | Cleanup failure is measured, logged, and rethrown; no synthetic success; a throw after listener removal leaves a partial teardown (State machine) |
| Connection recovery | ConnectionService coordinates regional recovery and requests ContactCenter station operations | Recovery | ContactCenter applies accepted sessions and gates ordinary silent relogin; `AGENT_NOT_FOUND` is silent |
| Station login, logout, and agent state | `stationLogin`, `stationLogout`, `setAgentState`, `updateAgentProfile`; resolve the AQM response | Station login, logout, and agent state | Dial-number and browser-voice validation, AQM failure or timeout, and line registration failure reject with detailed errors |
| Preview campaign and outdial | `acceptPreviewContact`, `skipPreviewContact`, `removePreviewContact`, `startOutdial`; resolve `TaskResponse` | Preview campaign and outdial | Disabled skip or remove throws before transport; AQM failures are tracked and rethrown |
| Wellness notifications | `Wellness_Break_Handler` on the primary or RTD socket; emits `WellnessBreak` | Wellness notifications | Invalid notifications are dropped and measured |

### Bootstrap

```mermaid
sequenceDiagram
  participant Host as Host Webex SDK
  participant CC as ContactCenter
  participant S as Services
  participant TM as TaskManager
  Host-->>CC: READY
  CC->>CC: validatePluginConfig()
  alt configuration valid
    CC->>CC: WebexRequest.getInstance(webex)
    CC->>S: Services.getInstance({webex, connectionConfig})
    CC->>CC: create WebCallingService + wxApp services + ApiAIAssistant + MetricsManager
    CC->>TM: getTaskManager(aiAssistant, contact, calling, primaryWS, rtdWS)
    CC->>CC: listen to TaskManager task events
    CC->>CC: create EntryPoint + AddressBook + Queue + UserPreference; initialize LoggerProxy
  else invalid configuration
    CC-->>Host: validatePluginConfig() throws; no collaborator is created
  end
```

### Register

```mermaid
sequenceDiagram
  participant App
  participant CC as ContactCenter
  participant CS as ConnectionService
  participant WS as Primary WebSocketManager
  participant Cfg as AgentConfigService
  participant Agent as Services.agent
  participant Metrics
  App->>CC: register()
  CC->>CC: terminateRegistration(): stop prior transports/listeners and clear registration state
  CC->>Metrics: time register success/failure
  CC->>CC: setupEventListeners(); listen for WS messages
  CC->>CS: connect()
  CS->>WS: initWebSocket({body, resource: SUBSCRIBE_API})
  WS->>WS: Subscribe and connect the returned URL
  WS-->>CS: Welcome data containing agentId
  CS-->>CC: Welcome data containing agentId
  CC->>Cfg: getAgentConfig(orgId, agentId)
  alt profile fetched
    Cfg-->>CC: Profile with optional internal recovery settings
    CC->>CC: consume recovery settings and set Profile, TaskManager and AI flags
    opt browser calling applicable
      CC->>CC: mercury.connect(); log but contain failure
    end
    opt allowAutomatedRelogin
      CC->>Agent: reload()
      Agent-->>CC: relogin result, AGENT_NOT_FOUND, or error
    end
    CC->>CC: Start ordinary monitoring
    opt applicable AI feature or wellness enabled
      CC->>CC: start RTD WebSocket; log but contain RTD failure
    end
    CC->>Metrics: track registration success
    CC-->>App: Profile (with agentSessionId when a logged-in session was restored)
  else primary subscription/profile/relogin failure
    CC->>Metrics: track registration failure
    CC->>CC: uploadLogs(correlationId)
    CC-->>App: throw error
  end
```

### Deregister

```mermaid
sequenceDiagram
  participant App
  participant CC as ContactCenter
  participant Host as Mercury/device
  participant WS as Primary + RTD WebSockets
  App->>CC: deregister()
  CC->>CC: invalidate registration and stop retry
  CC->>WS: close primary and RTD with shouldReconnect false
  CC->>CC: clear recovery and wellness state; remove owned message and connection listeners
  CC->>CC: teardownWxAppLocalState(clearInitFlag)
  opt browser calling resources active
    CC->>Host: disconnect Mercury; unregister device
  end
  CC->>CC: agentConfig = null after successful cleanup
  alt cleanup succeeds
    CC-->>App: void
  else wxApp usersub publish failed
    CC-->>App: throw publish error after local cleanup
  else cleanup error (Mercury or device failure)
    CC-->>App: throw error after ordinary and RTD transports close
  end
```

### Recovery

Ordinary reconnect uses the existing relogin path shown below. ContactCenter forwards system region
messages to ConnectionService, which owns eligibility, switch deduplication, regional retry timing,
and recovery snapshots. `recoveryStarted` asks ContactCenter to pause RTD and retire failed-region Tasks.
After subscribe/Welcome, `sessionRestoreRequired` asks it to restore the station and acknowledge the result
with `sessionRestored()` or `sessionRestoreFailed()`. ConnectionService publishes the final snapshot only
after that acknowledgement; ContactCenter forwards it through `region:stateChange` and resumes RTD and
conditional Available. Hosts pause new station actions during recovery.

ContactCenter owns station reload retries, fallback login, and existing-session recovery. Each
station-recovery call has its own bounded retry budget, as in Desktop. Public station
login and recovery fallback share the private `stationLoginInternal()` request. The retry loop selects
the accepted reload or fallback response. After the loop, ContactCenter applies that session once and
restores Calling and the existing Webex App hooks. Station values are resolved in the reload path.
The accepted Profile holds the station team, device type, and dial preferences; DN/Extension login
and reload update returned dial values. Browser login and recovery preserve the saved preferences
and derive the WebRTC device ID when building the login request.
Logout marks the station logged out without clearing its team, device, or dial-number preferences;
the logged-in flag determines whether recovery can restore it.
After station acknowledgement, ConnectionService resumes ordinary monitoring and publishes
`ready` or `stationLoginRequired`; ContactCenter reconnects RTD for either outcome. A recognized primary subscribe
mismatch is handled inside ConnectionService. Org-related reasons refresh U2C first;
`REGION_MISMATCH_REGION_FAILOVER` uses the effective-region header without a discovery request.
If gateway or AI routing still differs
from a valid `x-wxcc-effective-region`, the SDK uses an advertised regional host or constructs it
from the trusted service base URL. Only that correction uses the existing catalogue override API.
Application overrides and unrelated services are preserved; SDK fallback overrides are removed
when refreshed discovery catches up. No fixed data-center inventory is maintained.
Initial registration has four short retries; established connections retain their ordinary or regional
retry driver. Only an actual gateway change from discovery or the fallback on a signed-in session triggers task/RTD cleanup.
Ordinary reconnect then uses the existing reload/fallback policy and reconnects RTD after station
restoration. If automatic relogin is disabled or the station is logged out, it publishes
`stationLoginRequired` and resumes RTD. An unexpected restoration failure ends recovery as unavailable.
Network errors, offline checks, timeouts and HTTP 429/5xx subscribe or discovery failures keep the
existing ordinary reconnect interval running after a mismatch.

`rtdSubscriptionStarted` starts false and records pending or active RTD setup. Setup failure,
socket closure, and explicit teardown clear it so later initialization can subscribe again.
Socket closure also removes the old message listener before a replacement subscription.

Station reload, login, and agent-state requests retain the existing AQM matching and timeout.
ContactCenter schedules Auto-Available after required browser voice is ready and invokes the existing
`setAgentState()` (CONTACT_CENTER-R-015). Initial reload, ordinary reconnect, and regional recovery
share this path. The pending flag is cleared before sending the request, and the accepted response
updates the profile. If no V2 channel still needs disconnect recovery, the pending action is cancelled
without a state-change request. Completion updates the Available outcome on the latest recovery snapshot,
preserving its current status and switch details. A confirmed station logout after recovery retains
the recovered socket.

```mermaid
sequenceDiagram
  participant CS as ConnectionService
  participant CC as ContactCenter
  participant Agent as Services.agent
  CS-->>CC: connectionLost(details)
  CC->>CC: handleConnectionLost(details)
  alt details.isConnectionLost
    CC->>CC: Cancel pending automatic Available and log loss
  else eligible ordinary reconnect
    CC->>CC: silentRelogin()
    CC->>Agent: reload()
    alt relogin succeeds
      Agent-->>CC: relogin result; update agent config/device state
      opt lastStateChangeReason is agent-wss-disconnect
        CC->>CC: setAgentState(Available); log but contain failure
      end
      CC->>CC: ensureWxAppPostStationLogin()
    else AGENT_NOT_FOUND
      Agent-->>CC: handled silently
    else other failure
      Agent--xCC: throw detailed error
    end
  else relogin disabled
    CC->>CC: make no relogin call; retain reported transport state
  end
```

### Station login, logout, and agent state

`stationLoginInternal()` constructs and sends the station request. `configureStationCalling()`
sets the selected login option and local voice requirement; `initializeWebCalling()` uses it for
normal station-login Calling setup. `handleDeviceType()` retains the existing reload Calling setup.
`updateWellnessSession()` accepts the backend session ID. `initializeRTDWebSocket()` owns RTD setup.
`removeEventListeners()` groups deregistration cleanup. The connection-lost listener uses the same
callback reference for subscription and removal, fixing the previous listener leak so reconnect
events after deregistration no longer trigger silent relogin.

```mermaid
sequenceDiagram
  participant App
  participant CC as ContactCenter
  participant Agent as Services.agent
  participant Calling as WebCallingService
  App->>CC: stationLogin({teamId, loginOption, dialNumber})
  alt AGENT_DN and number outside the dial plan
    CC-->>App: throw INVALID_DIAL_NUMBER
  end
  CC->>CC: stationLoginInternal(data); shared with recovery fallback
  CC->>Agent: stationLogin (AQM; deviceId webrtc- prefix for BROWSER)
  Agent-->>CC: StationLoginSuccess or failure notification
  CC->>Calling: setLoginOption; setBrowserVoiceRequired
  opt browser voice required
    CC->>Calling: registerWebCallingLine()
  end
  CC->>CC: keep agentSessionId; update agentConfig; ensureWxAppPostStationLogin()
  CC-->>App: response with mmProfile counts and notifsTrackingId
  App->>CC: setAgentState({state, auxCodeId})
  alt Available while required browser voice is not ready
    CC-->>App: throw BROWSER_VOICE_NOT_READY
  else
    CC->>Agent: stateChange (AQM)
    Agent-->>CC: StateChangeSuccess or failure
    CC-->>App: response
  end
  App->>CC: stationLogout({logoutReason})
  CC->>Agent: logout (AQM)
  CC->>Calling: deregisterWebCallingLine()
  CC->>CC: teardownWxAppLocalState(); clear wellness session
  CC-->>App: LogoutSuccess
```

When an AGENT_DN login supplies a dial number that fails dial-plan validation, `stationLogin` rejects
with `INVALID_DIAL_NUMBER` and the validation-failure log records only the dial-plan entry count; the
caller-supplied dial number is never written to any log.

Caught station-operation failures track the failed metric and rethrow the `getErrorDetails` error.
See Caller-visible failure modes for the lifecycle-error exceptions.
`updateAgentProfile()` runs `stationLogout()` then `stationLogin()` and returns the login response
typed `AgentDeviceTypeUpdateSuccess`.

### Preview campaign and outdial

```mermaid
sequenceDiagram
  participant App
  participant CC as ContactCenter
  participant TM as TaskManager
  participant Dialer as Services.dialer
  App->>CC: skipPreviewContact(payload) or removePreviewContact(payload)
  CC->>TM: getTask(interactionId)
  alt campaignPreviewSkipDisabled or campaignPreviewRemoveDisabled is 'true'
    CC-->>App: throw Error (action is disabled), no request sent
  else allowed
    CC->>Dialer: skipPreviewContact or removePreviewContact (AQM)
    Dialer-->>CC: TaskResponse or failure
    CC-->>App: TaskResponse or detailed error
  end
  App->>CC: acceptPreviewContact(payload) (no pre-guard)
  CC->>Dialer: acceptPreviewContact (AQM)
  App->>CC: startOutdial(destination, origin)
  CC->>Dialer: startOutdial with entryPointId outDialEp, OUTBOUND, telephony, OUTDIAL
  Dialer-->>CC: TaskResponse or failure
  CC-->>App: TaskResponse or detailed error
```

`cc.startOutdial(destination, origin)` places an outbound call from the logged-in agent:

- `destination` is the number to call (the customer DN; `DialerPayload` documents at most 36
  characters). ContactCenter does not validate or normalize it.
- `origin` is the outbound ANI (caller ID) shown to the customer, typically one of the numbers
  returned by `cc.getOutdialAniEntries({outdialANI})`. The TypeScript signature requires it, but the
  method forwards `undefined` unchanged when it is omitted, and the unit spec covers both calls.
- The method sends one AQM request through `Services.dialer.startOutdial`: a POST to `/v1/tasks/` on
  the Contact Center API gateway with body `{destination, origin, entryPointId, direction, attributes,
  mediaType, outboundType}`, where `entryPointId` is the profile's `outDialEp`, `direction` is
  `OUTBOUND`, `attributes` is `{}`, `mediaType` is `telephony`, and `outboundType` is `OUTDIAL`.
- It resolves with the `AgentOfferContact` notification (`TaskResponse`) and rejects with the
  `getErrorDetails` error when `AgentOutboundFailed` arrives or the request times out. The `Task`
  object reaches the application through the task events owned by the task module, not as this
  return value.
- The `TASK_OUTDIAL_SUCCESS` and `TASK_OUTDIAL_FAILED` metrics carry only the common AQM tracking
  fields, `mediaType`, and a boolean `hasOrigin` indicating whether an ANI was supplied; neither the
  destination number nor the origin ANI is placed in a metric. The request payload sent to the backend
  is unchanged.

```typescript
const cc = webex.cc;
await cc.register();
await cc.stationLogin({teamId: 'team123', loginOption: 'BROWSER'});

// destination is the number to call; origin is the outbound ANI (caller ID)
const response = await cc.startOutdial('+14155550100', '+14155550199');
console.log(response);
```

### Wellness notifications

```mermaid
sequenceDiagram
  participant WS as Primary or RTD WebSocket
  participant CC as ContactCenter
  participant TM as TaskManager
  participant Metrics as MetricsManager
  participant App
  WS-->>CC: message (primary: handleWebsocketMessage; RTD: handleRTDWebsocketMessage)
  alt type is Wellness_Break_Handler
    CC->>CC: normalizeWellnessBreakEvent(payload)
    alt flag on, known actionEvent, agent and organization ids match
      CC-->>App: emit WellnessBreak (WellnessBreakEvent)
    else disabled, malformed, unknown action, missing or mismatched identity
      CC->>Metrics: AI_ASSISTANT_WELLNESS_EVENT_INVALID with reason
    end
  else RTD message of another type
    CC->>TM: handleRealtimeWebsocketEvent(event)
  else primary message of another type
    CC->>CC: map agent events
  end
```

## Class and component relationships

```mermaid
classDiagram
  class WebexPlugin
  class ContactCenter
  class Services
  class WebexRequest
  class MetricsManager
  class TaskManager
  class WebCallingService
  class ApiAIAssistant
  class AnswerCallOnWebexService
  class WebexCrossClientService
  class WxAppTelephonyMercurySync
  class EntryPoint
  class AddressBook
  class Queue
  class UserPreference
  class LoggerProxy
  WebexPlugin <|-- ContactCenter
  ContactCenter --> WebexRequest : initializes/uses for log upload
  ContactCenter --> Services : agent/config/contact/dialer + WebSockets
  ContactCenter --> MetricsManager : timings and tracking
  ContactCenter --> TaskManager : task lifecycle/events
  ContactCenter --> WebCallingService : browser calling
  ContactCenter --> ApiAIAssistant : transcript/suggestion/wellness API
  ContactCenter --> WebexCrossClientService : wxApp usersub
  ContactCenter --> WxAppTelephonyMercurySync : wxApp mute sync
  ContactCenter --> EntryPoint
  ContactCenter --> AddressBook
  ContactCenter --> Queue
  ContactCenter --> UserPreference
  ContactCenter ..> LoggerProxy : initialize(webex.logger)
  TaskManager --> ApiAIAssistant
  TaskManager --> WebCallingService
  TaskManager --> AnswerCallOnWebexService
```

`Services`, `WebexRequest`, `MetricsManager`, and `TaskManager` are obtained through their singleton
accessors; the other collaborators are constructed per plugin instance at READY.

## Use cases and flows

| Use case | Actor or caller | Primary steps and outcome | Failure or boundary behavior | Evidence |
| -------- | --------------- | ------------------------- | ---------------------------- | -------- |
| `UC-1` | Host application | Host bootstrap: after host READY, initialize the complete collaborator graph exactly once. | Invalid plugin configuration throws in the READY handler | `src/cc.ts`, `test/unit/spec/cc.ts` |
| `UC-2` | Host application | Register: attach listeners and establish the primary WebSocket subscription before returning Profile. | Failure is measured, logs upload, and the error is rethrown | `src/cc.ts`, `test/unit/spec/cc.ts` |
| `UC-3` | Host application or widget | Delegate SDK operations: validate/map public inputs, call the owning collaborator, track metrics, and return or emit typed results. | Detailed errors from `getErrorDetails` | `src/cc.ts`, `src/index.ts`, `test/unit/spec/cc.ts` |
| `UC-4` | ConnectionService | Report ordinary reconnection to ContactCenter for optional relogin; regional recovery requests station restoration from ContactCenter and waits for its acknowledgement before publishing the outcome. | ContactCenter owns station policy; ConnectionService owns transport retry and terminal recovery. | `src/cc.ts`, `src/services/core/websocket/connection-service.ts`, `test/unit/spec/cc.ts` |
| `UC-5` | Host application | Deregister: remove the same listener identities, shut down applicable host/WebSocket resources, and clear in-memory profile state. | Cleanup errors are rethrown; listener identity gaps in Pitfalls and constraints | `src/cc.ts`, `test/unit/spec/cc.ts` |
| `UC-6` | Host application and agent | Wellness lifecycle: consume an agent/org-scoped offer regardless of its notification session metadata, report a user action using the active local session, resolve the system idle code, and demonstrate legacy Idle/Available transitions. | Disabled or incomplete context rejects before transport | `src/cc.ts`, `src/services/ApiAiAssistant.ts`, `src/services/config/index.ts`, `test/unit/spec/cc.ts` |

External consumer flow, not owned by this module: the monorepo wellness browser sample (docs/samples/contact-center: app.js, wellness-utils.js, index.html) drives `UC-6`. Its helpers are pinned by `test/unit/spec/wellnessSampleUtils.ts`.

The standalone SDK browser sample keeps `WellbeingBreak` out of the ordinary status selector. It reads the exported wellness wire constants from the standalone `Webex` constructor, seeds its current session and legacy state from a logged-in registration profile after silent relogin, and shows only the action name in its latest-event display. It creates a session-scoped recovery marker before changing legacy state, clears manual-request eligibility when a break starts so the request control remains disabled after restoration until another `SUGGEST_WELLNESS_BREAK`, confirms the transition, sends `ACCEPTED` only after state success, and waits for every task to leave incoming, active, consult, conference, campaign, and wrap-up work before starting its 60-second demonstration timer. Restoration targets `Available / 0`, retries bounded failures, and retains reconnect recovery ownership after exhaustion. Authoritative external Available changes end the local lifecycle, while refresh recovery restores a matching current session without replaying the offer, response action, or break. Pure helpers own notification, response, logout, and deregistration transition decisions; a failed rejection/no-response delivery retains and re-arms its offer. If SDK deregistration completes its local teardown but reports a deferred error, the sample still detaches listeners and resets its local controls. It revokes manual-request eligibility on `WELLNESS_BREAK_NOT_ALLOWED`, and its logout cleanup ignores a different agent session.

### Cross-boundary use-case flow

| Boundary | Transport and ordering | Compatibility | Timeout, retry, and recovery |
| -------- | ---------------------- | ------------- | ---------------------------- |
| Contact Center notification WebSocket (`UC-2`, `UC-4`) | Subscribe over HTTPS, then one primary socket; messages are handled in arrival order by AqmReqs, ContactCenter, and TaskManager listeners | Notification type names mirrored in `CC_EVENTS` | ConnectionService reconnects; ContactCenter reloads the session on reconnect when allowed |
| RTD WebSocket (`UC-6`) | Started after the profile when an AI feature or wellness is enabled; not awaited by `register()` | Same subscribe body, `RTD_SUBSCRIBE_API` resource | A failure is logged and registration continues |
| Contact Center REST gateway (`UC-3`) | `webex.request` through the services clients | Owned by the backend; the package owns no route | Errors become detailed errors; no automatic retry here |
| Mercury and the Webex device (`UC-2`, wxApp) | Connected for browser voice during register and for wxApp mute sync after login | Host internal plugins | Connect failures are logged; wxApp failures roll back |
| AI assistant `/event` (`UC-6`) | Direct POST of a `CUSTOM_EVENT` | HTTP 202 required | Other statuses reject; no retry |

## Client state model

ContactCenter retains in-memory `agentConfig`, collaborator references and event listeners; TaskManager holds tasks and ConnectionService holds ordinary transport state. Remote Webex services remain authoritative for agent, task, and organization data. Registration establishes runtime connectivity but does not imply station login; deregistration tears down SDK resources but does not itself perform station logout. The package owns only in-memory profile/task/listener/cache/connection state.

| State or slice | Owner | Initial state | Transition triggers | Reset or persistence boundary |
| -------------- | ----- | ------------- | ------------------- | ----------------------------- |
| `agentConfig` (Profile) | `ContactCenter` | undefined | Set by `register()` with the registration organization ID; updated by station login, silent relogin, and login notifications | Replaced when a new profile is accepted; cleared after deregistration; memory only |
| `currentAgentSessionId` | `ContactCenter` | undefined | Station login, relogin, and login-success notifications set it | Cleared on logout, current-session multi-login close, registration failure, each profile fetch during register, and deregister |
| `wellbeingBreakIdleCode`, `wellnessRegistrationGeneration` | `ContactCenter` | undefined, 0 | A lookup fills the cache; each `register()` and `deregister()` increments the generation | The cache is cleared on every register, profile fetch, and deregister |
| `multiRegionSettings` and the last accepted switch tracking ID | ConnectionService | Unknown eligibility, no tracking ID | Accepted registration config and validated switch | Registration reset clears both; each accepted switch replaces the previous tracking ID. |
| Active recovery and the last published region snapshot | ConnectionService | No active recovery or snapshot | Eligible switch, restore, mismatch, terminal failure or teardown | Completing recovery clears its timer and resumes ordinary monitoring. ConnectionService publishes the ready, manual-login or terminal snapshot after the station acknowledgement; ContactCenter forwards it. Registration teardown clears it. |
| Station retry budget and pending Available flag | ContactCenter | Fresh budget per recovery call; no pending Available | Station recovery and qualifying reload | A replacement socket starts a fresh recovery call. Socket loss, logout, or session replacement clears waiting Available; dispatch clears the flag. |
| `$config.enableWxBetterTogether` | `ContactCenter` | From init config | Rolled back to false when an enabled post-login hook fails | Cleared by `deregister()` |
| wxApp ownership flags and retry timer | `ContactCenter` | false, none | Set when wxApp opened Mercury or registered the device; timer set on a failed false publish | Cleared on release and teardown |
| Voice connection snapshot | `WebCallingService` | `DEFAULT_VOICE_CONNECTION_STATE` (`not-required`) | Line and Mobius socket events | Reset on line deregistration at station logout; `getVoiceConnectionState()` returns the default when no service exists |

## Business rules and invariants

| ID | Invariant | WHY | Enforcement source | Test evidence |
| -- | --------- | --- | ------------------ | ------------- |
| `INV-001` | Collaborators are initialized after host READY and before their use; `register()` must not be documented as their constructor boundary. | Collaborators need the host request, logger, and configuration that exist only after READY (CONTACT_CENTER-R-001). | `src/cc.ts` | `test/unit/spec/cc.ts` |
| `INV-002` | Ordinary AQM promises settle once on a matching notification, host rejection, or timeout. HTTP acknowledgement keeps the notification pending. | The HTTP response only acknowledges the request; the backend reports the outcome on the socket. | `src/services/core/aqm-reqs.ts` | `test/unit/spec/services/core/aqm-reqs.ts` |
| `INV-003` | `skipPreviewContact` checks `campaignPreviewSkipDisabled` and `removePreviewContact` checks `campaignPreviewRemoveDisabled` on the matching task. When the applicable value is `'true'`, ContactCenter throws before initiating an HTTP or WebSocket-correlated AQM operation; `acceptPreviewContact` has no equivalent pre-guard. | The campaign disables those actions for the reservation; a local throw avoids a request the backend would reject. | `src/cc.ts` | None found (CONTACT_CENTER-R-003 gap) |
| `INV-004` | `handleWebsocketMessage` only re-emits event names that belong to the typed `CC_EVENTS` allow-list (the values of `CC_AGENT_EVENTS` and `CC_TASK_EVENTS`); an untrusted `eventData.data.type` outside that allow-list is not emitted as an event name. Mapped `AGENT_EVENTS` names come only from fixed switch cases. | The comment on `CC_EVENT_ALLOW_LIST`: guard against emitting an arbitrary event name supplied by the socket payload. | `src/cc.ts` | `test/unit/spec/cc.ts` |
| `INV-005` | ConnectionService owns regional scheduling, snapshots, diagnostics, subscribe/connect, recognized 409 U2C refresh with effective-region fallback, and ordinary reconnect notifications. ContactCenter owns station restoration, deferred Available, and accepted profile/device state. | ConnectionService coordinates recovery; agent, wellness and calling operations stay with ContactCenter (CONTACT_CENTER-R-005). | `src/cc.ts`, `src/services/core/websocket/connection-service.ts` | `test/unit/spec/cc.ts` |
| `INV-006` | Deregistration does not station-logout the agent. | Deregistration tears down SDK resources; the agent session stays on the backend for relogin. | `src/cc.ts` | `test/unit/spec/cc.ts` |
| `INV-007` | Published methods/types/events remain semver-sensitive through `src/index.ts`. | The barrel is the published declaration surface. | `src/index.ts`, `package.json` | `test/unit/spec/index.ts` |
| `INV-008` | Wellness actions take no public identity or context-mutating input and require the effective profile flag plus non-empty organization (from the Webex credentials), registered-agent, and current-session context (from the internal live provider); all checks fail closed after current-session logout, multi-login close, or deregistration. | CONTACT_CENTER-R-006 | `src/cc.ts`, `src/services/ApiAiAssistant.ts` | `test/unit/spec/services/ApiAiAssistant.ts`, `test/unit/spec/cc.ts` |
| `INV-009` | Wellness action unions derive from exported `as const` value objects; backend message-type and enablement sentinels use internal constants rather than duplicated literals. | One public value source prevents wire-value drift (CONTACT_CENTER-R-006). | `src/types.ts`, `src/constants.ts`, `src/services/config/constants.ts` | `test/unit/spec/cc.ts` |
| `INV-010` | Malformed, unknown-action, stale-agent, and stale-org wellness notifications are ignored and measured without logging the full payload. A different notification `agentSessionId` is retained as diagnostic metadata and does not make an otherwise valid current-agent/current-org wellness event stale. | CONTACT_CENTER-R-007 | `src/cc.ts` | `test/unit/spec/cc.ts` |
| `INV-011` | `setAgentState` rejects a transition into `Available` with `BROWSER_VOICE_NOT_READY` only while browser voice is required and not ready; other states are never blocked. | Agents must be able to leave `Available` during outages (CONTACT_CENTER-R-009). | `src/cc.ts`, `src/services/WebCallingService.ts` | `test/unit/spec/cc.ts` |

## Concurrency and reactive flow

READY initialization, REST promises, AQM WebSocket correlation, TaskManager events, calling events, and connection timers execute asynchronously. Listener cleanup must use the registered function identity. Message listeners are independent: AqmReqs correlates pending requests, ContactCenter maps package events, TaskManager owns task lifecycle, and ConnectionService owns ordinary and regional recovery state; ContactCenter owns station retry and automatic state-change state.

- Execution model: one JavaScript event loop; public methods are `async` except `getVoiceConnectionState()` and `isWxBetterTogetherEnabled()`.
- Ordering guarantees: within `register()`, the profile is fetched before Mercury connect and optional silent relogin. Ordinary monitoring and RTD start afterward; RTD is not awaited. Within a WebSocket message, wellness handling runs before agent event mapping.
- Hosts await `register()` and `deregister()` before starting another lifecycle operation and pause station/task actions during recovery. ConnectionService.stop() clears the regional retry timer and outstanding station acknowledgement on teardown. Repeated registration uses the same connection listener identities. A failed wxApp usersub false publish retains its separate retry policy.
- Shared-state protection: `wellnessRegistrationGeneration` and the captured organization reject a stale idle-code lookup; there is no lock.
- `handleConnectionLost` catches ordinary relogin failures and routes 401/403 failures to terminal recovery. Hosts wait for registration and recovery to finish before starting station actions.

## State machine

```mermaid
stateDiagram-v2
  [*] --> AwaitingHostReady
  AwaitingHostReady --> Initialized: host READY and collaborators created
  Initialized --> Registering: register
  Registering --> Registered: current Welcome and complete Profile
  Registering --> Initialized: registration failure
  Registered --> OrdinaryRelogin: ordinary socket restored and relogin allowed
  OrdinaryRelogin --> Registered: relogin settles
  Registered --> RecoveringRegion: eligible current-org switch
  RecoveringRegion --> RegionReady: current station restore accepted
  RecoveringRegion --> StationLoginRequired: manual station entry required
  RecoveringRegion --> RecoveringRegion: org mismatch: refresh U2C; region failover: follow the effective-region header
  RecoveringRegion --> Unavailable: terminal recovery or eligibility result
  StationLoginRequired --> RegionReady: accepted station login
  Registered --> Deregistering: deregister
  RegionReady --> Deregistering: deregister
  Deregistering --> Initialized: current transport is closed and cleanup settles
```

Ordinary reconnect status is separate from the regional recovery snapshots. Auto-Available can
be pending after a station is ready. Deregistration closes both sockets and ends the current
registration. Missing profile data or a host cleanup error can still cause a teardown failure.

## Protocol and wire format

Authenticated REST initiates direct data/config operations and AQM agent/task operations. For AQM, the HTTP response is acknowledgement only; `notifSuccess.bind`/`notifFail.bind` match WebSocket payloads that settle the promise. Wellness actions are the exception: ApiAIAssistant posts a direct `CUSTOM_EVENT` to `/event` and requires HTTP 202. The primary and RTD WebSockets can carry `Wellness_Break_Handler`; ContactCenter routes it before task-specific traffic. Payload and event names are owned by `src/types.ts`, `src/services/config/types.ts`, `src/services/agent/types.ts`, and `src/services/task/types.ts`.

| Message or frame | Version | Producer or serializer | Consumer or parser | Compatibility and ordering rule |
| ---------------- | ------- | ---------------------- | ------------------ | ------------------------------- |
| Subscribe request `{force, isKeepAliveEnabled, clientType, allowMultiLogin}` | — | `getConnectionConfig` in `src/cc.ts` | Contact Center subscribe endpoint (`SUBSCRIBE_API`, `RTD_SUBSCRIBE_API`) | Defaults from `src/config.ts` |
| Welcome event with `agentId` | — | Contact Center backend | `connectWebsocket` in `src/cc.ts` | First message after subscribe; `agentId` keys the profile fetch |
| Notification envelope `{type, data: {type, ...}, keepalive, trackingId}` | — | Contact Center backend | `handleWebsocketMessage` in `src/cc.ts` | A frame that is not valid JSON is dropped without throwing back into the socket callback; keepalives are not re-emitted; `data.type` is re-emitted only from the allow-list (`INV-004`) |
| `Wellness_Break_Handler` notification | — | Contact Center backend (primary or RTD socket) | `normalizeWellnessBreakEvent` in `src/cc.ts` | Requires matching `notifType`, a known `actionEvent`, and agent and three organization ids equal to the current ones |
| `WellnessBreakEvent` `{agentId, orgId, agentSessionId, actionEvent, actionText?, interactionId?, trackingId?}` | — | `src/cc.ts` | Applications listening for `WellnessBreak` | Optional fields appear only when present as strings |

## Caller-visible failure modes

Recovery failures expose a code in `error.data.reason`. The shared error helper preserves these
errors. See [Core error handling](../services/core/docs/README.md#caller-visible-failure-modes) for
the ordinary backend-error handling.

| Condition | Signal or result | Caller behavior | Retry or recovery | Evidence |
| --------- | ---------------- | --------------- | ----------------- | -------- |
| Region recovery is active | `region:stateChange` with status `recovering` | Pause task and station actions in the app | Wait for `ready`. When `stationLoginRequired` is emitted, use the existing station login flow | `src/cc.ts`, [getting started](../../docs/getting-started.md#multi-region-recovery) |
| A recognized primary subscribe region mismatch occurs | Org-related mismatches refresh U2C; REGION_MISMATCH_REGION_FAILOVER uses the effective-region header directly; all four recognized reasons share the four-retry initial budget and the current established-session retry driver. | Keep recovery controls paused until the SDK settles. | Wait while recovery is pending; initial retry exhaustion, authentication, or another terminal failure ends recovery. | `src/cc.ts`, `src/services/core/websocket/connection-service.ts`, `test/unit/spec/cc.ts` |
| The primary socket disconnects during registration setup | `register()` rejects with `Error('WebSocket disconnected during registration')` before station reload | Wait for registration to settle | Retry through the normal registration flow | `src/cc.ts`, `test/unit/spec/cc.ts` |
| A pending WebRTC microphone request completes after its Task is retired by regional recovery | The SDK releases the granted tracks and rejects `accept()` with `data.reason = STALE_TASK` | Drop the retained Task reference and read current tasks again | Invoke commands on a fresh Task once the station is ready | `src/services/task/voice/WebRTC.ts`, `test/unit/spec/services/task/voice/WebRTC.ts` |
| `stationLogout()` fails or times out | The usual AQM failure or timeout reaches the caller. The accepted station clears on a confirmed logout. | Check the current agent session. | Use the existing station logout flow after reconnect. | `src/cc.ts`, `test/unit/spec/cc.ts` |
| Invalid plugin configuration at READY | `Error` `Invalid Contact Center configuration: …` thrown in the READY handler | Fix the config (allow multi-login or WebRTC registration) | Re-init; no collaborator exists | `src/cc.ts`, `test/unit/spec/cc.ts` |
| An AQM operation gets no correlated notification before its timeout | AqmReqs rejects `Service.aqm.reqs.Timeout`; the façade logs, uploads logs, and rethrows `Error` with the backend reason or `Error while performing` plus the method name | Treat the outcome as unknown and wait for the next agent or task notification | Retry only operations that are safe to repeat | `src/services/core/aqm-reqs.ts`, `src/services/core/Utils.ts` |
| The same AQM request is already pending | `Service.aqm.reqs.Pending` | Wait for the first request to settle | Retry after it settles | `src/services/core/aqm-reqs.ts` |
| Ordinary backend failure notification or REST error translated by `getErrorDetails` | New `Error` whose message is `details.data.reason` or the method fallback; station login also sets `data.message` and `data.fieldName`. This path logs and uploads logs except for silent-relogin `AGENT_NOT_FOUND` | Show the reason; read the tracking id from the log | Caller decides; lifecycle codes follow the unchanged-error handling above | `src/services/core/Utils.ts`, `src/cc.ts` |
| AGENT_DN login with a number outside the dial plan | `INVALID_DIAL_NUMBER`, wrapped by `getErrorDetails` | Correct the dial number | Retry the login | `src/cc.ts`, `test/unit/spec/cc.ts` |
| `setAgentState` to `Available` while required browser voice is not ready | `BROWSER_VOICE_NOT_READY` with `details.type` `SDK_VALIDATION_ERROR` | Wait for `voice:connectionStateChange` to report ready | Retry after ready | `src/cc.ts`, `test/unit/spec/cc.ts` |
| Wellness lookup while disabled, or after the registration or organization changed | `WELLNESS_BREAK_NOT_ENABLED` or `WELLNESS_BREAK_REGISTRATION_CHANGED` (`SDK_VALIDATION_ERROR`) | Re-read the profile | Retry after the new registration | `src/cc.ts`, `test/unit/spec/cc.ts` |
| Preview skip or remove disabled by the campaign | Plain `Error` `Skip action is disabled …` or `Remove action is disabled …`, not wrapped | Hide the action | None | `src/cc.ts` |
| `getOutdialAniEntries` with no organization id | Plain `Error('Org ID not found.')` | Authorize the host SDK first | Retry after authorization | `src/cc.ts`, `test/unit/spec/cc.ts` |
| Silent relogin reports an unsupported device type | `Unsupported device type: …`, wrapped; `AGENT_NOT_FOUND` is swallowed | Station login again | None automatic | `src/cc.ts`, `test/unit/spec/cc.ts` |
| Ordinary failure inside `register()`, `deregister()`, or `updateAgentProfile()` | The caught error is rethrown after failure logging and metrics; ordinary registration failures also upload logs. Errors before a method's `try` block bypass those diagnostics | Inspect the error and current state | Retry after the operation settles; a failed `deregister()` may leave a partial teardown (State machine) | `src/cc.ts`, `test/unit/spec/cc.ts` |

## Pitfalls and constraints

- READY-time construction and `register()` are different lifecycle boundaries; moving collaborator creation into `register()` can duplicate listeners and use uninitialized host services.
- `setupEventListeners()` and `deregister()` use the same `handleConnectionLost` property for replacement and removal. `deregister()` does not remove the façade's `TASK_MERGED` listener.
- `types` resolves to the declarations of `src/index.ts`, whose default export is `ContactCenter`, while `main` loads the built `src/webex.js`, whose default export is the `Webex` constructor; the named exports agree because `src/webex.js` re-exports the barrel.
- The `startOutdial` JSDoc in `src/cc.ts` lists errors (agent not configured for outbound, invalid E.164 number, agent not Available) and an example that calls `task.on` on the result; the method performs none of those checks and resolves with the offer notification, not a `Task`.
- `IContactCenter` in `src/types.ts` declares only `register`, `getWellbeingBreakIdleCode`, and `getVoiceConnectionState`; the rest of the public API is declared by the class alone.
- `getEntryPoints` and `getQueues` are façade wrappers; `entryPoint` is private while `addressBook`, `queue`, `userPreference`, and `apiAIAssistant` are public properties.

## Module-specific rules

- Do: log through `LoggerProxy` with `module: CC_FILE` and a `METHODS` name, and never log a full notification payload.
- Do: keep caller-supplied sensitive values out of logs and metrics. An AGENT_DN dial-number validation failure logs only the dial-plan entry count, not the dial number, while still rejecting with `INVALID_DIAL_NUMBER`.
- Do: preserve each operation's existing timing, failure metrics, and error handling. Lifecycle errors passed through `getErrorDetails` retain their identity and data without log upload, while pre-`try` failures bypass catch diagnostics.
- Do: add or remove a root export in `src/index.ts` and in the expected list of `test/unit/spec/index.ts` in the same change.
- DO keep regional coordination and snapshots in ConnectionService; acknowledge its station-restoration request from ContactCenter and keep profile/wellness/calling effects there.
- DON'T synthesize successful register/deregister results after a dependency or cleanup failure.
- DON'T let transport services call `silentRelogin()` directly.

## Export stability

The npm export/type-declaration surface is semver-sensitive. Additive optional types are compatible; removals, renames, or semantic changes require a major-version migration.

Compatibility notes:

- Do not remove or reinterpret exported symbols/events without a documented consumer migration.

| Export or entry point | Consumer | Stability | Versioning and deprecation rule | Declaration or API report |
| --------------------- | -------- | --------- | ------------------------------- | ------------------------- |
| `main` and `exports['.']` (`dist/webex.js`): default `Webex` and the re-exported barrel | Applications | Public | Workspace release process; breaking changes need a major version | `package.json`, `src/webex.js` |
| `types` (`dist/types/index.d.ts`): the root barrel of `src/index.ts` | TypeScript consumers | Public, pinned by the barrel test | Same | `package.json`, `src/index.ts` |
| Public plugin `cc` and its methods and properties | Applications | Public | Same | `src/cc.ts`, `src/index.ts` |
| `exports['./package']` | Tooling | Public | Same | `package.json` |
| `umd/contact-center.min.js` | Script-tag pages | Public | Rebuilt by the workspace webpack entry | `src/webex.js` |

`yarn workspace @webex/contact-center build` writes the declarations to dist/types; `yarn workspace @webex/contact-center build:docs` publishes the typedoc API
reference. No API report exists.

## Host integration and theming

The module registers as `cc` through the Webex SDK plugin system and depends on host-provided Webex credentials, configuration, request routing, and lifecycle events. It renders no UI and defines no theme contract.

- Mount or entry contract: `registerPlugin('cc', ContactCenter, {config})` on import; reached as `webex.cc`.
- Required providers, peers, or host versions: an authorized host with `credentials.getOrgId()`, `request`, `logger`, `internal.mercury`, `internal.device`, and `internal.support`; Node 20 or later per `package.json` engines.
- Theme and design-token contract: none.
- Accessibility and lifecycle obligations: call `register()` after READY and `deregister()` at teardown.

## Key design trade-off

| Chosen trade-off | Preserved invariant or benefit | Cost or limitation | Decision evidence |
| ---------------- | ------------------------------ | ------------------ | ----------------- |
| A single plugin surface centralizes compatibility and event routing, while specialized modules retain implementation ownership | One typed consumption boundary and one place for relogin policy | This costs careful bootstrap and cleanup ordering | `src/cc.ts` |
| Singleton `Services`, `WebexRequest`, `MetricsManager`, and `TaskManager` | Every collaborator shares one socket set and one task registry | Two plugin instances in one process share them | `src/cc.ts`, `src/services/index.ts` |

## Verification

`test/unit/spec/cc.ts` is the characterization baseline. Cover READY-time construction, registration success/failure, listener identity, existing queue/entry-point method delegation, WebSocket event mapping, preview-campaign operations (including disabled skip/remove pre-guards, which still need cases), automated-relogin enabled/disabled branches, browser-calling conditions, and deregistration cleanup/error paths. Use Queue and EntryPoint service tests for default policy and explicit existing-parameter overrides, `test/unit/spec/services/UserPreference.ts` for user-preference CRUD, and `test/unit/spec/services/task/dialer.ts` for preview AQM request contracts. Preserve the package-wide 85% branch/function/line/statement threshold.

All rows are unit level (Jest through `yarn workspace @webex/contact-center test:unit`).

| Requirement or invariant | Test level | Positive evidence | Negative or boundary evidence | Gap |
| ------------------------ | ---------- | ----------------- | ----------------------------- | --- |
| CONTACT_CENTER-R-001, `INV-001` | Unit | `test/unit/spec/cc.ts` | `test/unit/spec/cc.ts` | READY-time ownership and initialization order are asserted; none |
| CONTACT_CENTER-R-002 | Unit | `test/unit/spec/cc.ts` | `test/unit/spec/cc.ts` | register success/failure and log-upload path are covered; none |
| CONTACT_CENTER-R-003, `INV-003` | Unit | `test/unit/spec/cc.ts`, `test/unit/spec/services/UserPreference.ts`, `test/unit/spec/services/task/dialer.ts`, `test/unit/spec/services/Queue.ts`, `test/unit/spec/services/EntryPoint.ts` | `test/unit/spec/cc.ts` | Add direct tests proving disabled skip/remove flags throw before dialer invocation |
| CONTACT_CENTER-R-004 | Unit | `test/unit/spec/cc.ts` | `test/unit/spec/cc.ts` | The registration lifecycle test covers failure, replacement, teardown without a profile, all five task forwarders, and re-registration. |
| CONTACT_CENTER-R-005, `INV-005` | Unit | `test/unit/spec/cc.ts` covers restored registration and ordinary reconnect after completed regional station recovery. | The silent relogin suite covers `AGENT_NOT_FOUND` and other errors. | Live reconnect behavior remains separate. |
| CONTACT_CENTER-R-006, `INV-008`, `INV-009` | Unit | `test/unit/spec/cc.ts`, `test/unit/spec/services/ApiAiAssistant.ts` | `test/unit/spec/cc.ts`, `test/unit/spec/services/ApiAiAssistant.ts` | Effective-gate and organization/agent/session validation, current-session multi-login invalidation, registration-generation idle-code cache ownership, identity-free public input, exact request body, action validation, and direct-HTTP failure paths are covered; none |
| CONTACT_CENTER-R-007, `INV-010` | Unit | `test/unit/spec/cc.ts` | `test/unit/spec/cc.ts`, `test/unit/spec/services/ApiAiAssistant.ts` | Wellness normalization on primary and RTD notification sockets, notification-session mismatch acceptance, invalid agent/org filtering, and active-session outbound validation are covered; none |
| CONTACT_CENTER-R-008 | Unit | `test/unit/spec/wellnessSampleUtils.ts` | `test/unit/spec/wellnessSampleUtils.ts` | Standalone browser constant exposure is checked through the sample surface guard; `src/webex.js` is not loaded by a unit case |
| CONTACT_CENTER-R-009, `INV-011` | Unit | `test/unit/spec/cc.ts`, `test/unit/spec/services/WebCallingService.ts` | `test/unit/spec/cc.ts` | none |
| CONTACT_CENTER-R-010, `INV-007` | Unit (TypeScript compiler) | `test/unit/spec/index.ts` | `test/unit/spec/index.ts` | no case loads `src/webex.js` |
| CONTACT_CENTER-R-011 | Unit | `test/unit/spec/cc.ts`, `test/unit/spec/services/WebexCrossClientService.ts` | `test/unit/spec/cc.ts` | no case for `allowMultiLogin: true` with the flag on |
| CONTACT_CENTER-R-012 | Unit | `test/unit/spec/cc.ts` | `test/unit/spec/cc.ts` | none |
| CONTACT_CENTER-R-013 | Unit | `test/unit/spec/cc.ts` (V2 granular agent state) | `test/unit/spec/cc.ts` (failure, timeout, other-agent and system notifications, V1 sessions unchanged) | Live V2 tenant behavior |
| `INV-002` | Unit | `test/unit/spec/services/core/aqm-reqs.ts` | `test/unit/spec/services/core/aqm-reqs.ts` | owned by the services core module |
| `INV-004` | Unit | `test/unit/spec/cc.ts` | `test/unit/spec/cc.ts` | none |
| `INV-006` | Unit | `test/unit/spec/cc.ts` | None found | no case asserts that deregister sends no logout |
| CONTACT_CENTER-R-013 | Unit | `test/unit/spec/services/config/index.ts` covers literal eligibility and region normalization. `test/unit/spec/cc.ts` covers entitled failover and failback. | The config suite covers missing and invalid values. The CC suite covers an organization with recovery disabled. | Live evidence for enabled recovery remains pending. |
| CONTACT_CENTER-R-014 | Unit | `test/unit/spec/cc.ts` covers failover/failback, fresh Profile-based station fallback, and AQM requests on the replacement socket. | Recognized 409 during registration/reconnect/regional recovery; bounded retries and 1035 fallback; station-authentication failure; socket loss during reload/fallback; retry teardown. | The Contact Center sample demonstrates recovery loading and registration retry. A live drill verifies deployed routing. |
| CONTACT_CENTER-R-015 | Unit | `test/unit/spec/cc.ts` covers deferred Available after initial reload, ordinary reconnect, and regional recovery. `test/unit/spec/index.ts` checks the public state type. | One request after voice readiness; success/failure outcomes; waiting intent cleared on socket loss or confirmed logout. | Live media continuity remains outside unit scope. |
| CONTACT_CENTER-R-016 | Unit (partial) | `test/unit/spec/cc.ts` covers independent RTD readiness and resubscription after ordinary 409 effective-region routing. | No dedicated recovery metrics assertions. | Deployed observability remains outside unit scope. |

Coverage stays Partial.
