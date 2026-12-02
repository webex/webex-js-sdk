---
type: Module Spec
title: 'request pipeline specification'
description: Responsibilities, boundaries, design, invariants, and verification for the http-core request pipeline and its Axios transport façade.
tags: [module, specification]
---
<!-- sdd-generated-metadata
doc_kind: module-spec
generated_from: module-spec@0.3.0
generated_by: claude-code
approved_by: pending
updated_at: 2026-12-02T12:00:00Z
validation_status: not-run
-->

# request pipeline

This source-local document at `src/request/docs/README.md` owns the stable specification for the
**request pipeline**: applying the interceptor chain around a transport, and the transport itself — a
façade over Axios with one platform module for Node and one for browsers.

The export surface, error taxonomy, and interceptor base class belong to the parent module and are
specified in [`src/docs/README.md`](../../docs/README.md).

Related context: [repository architecture](../../../docs/architecture.md) ·
[documentation index](../../../docs/index.md) · [agent instructions](../../../AGENTS.md) ·
[specification registry](../../../docs/specs/README.md)

## Metadata

| Field             | Value                                     |
| ----------------- | ------------------------------------------- |
| Owner             | Cisco Webex for Developers                 |
| Source path       | `src/request`                              |
| Resource kind     | Capability module                          |
| Status            | Active                                     |
| Last verified     | 2026-12-01                                 |
| Module id         | `src/request`                              |
| Parent spec       | [`src/docs/README.md`](../../docs/README.md) |
| Doc kind          | Module spec                                |
| Coverage score    | 100% (15/15; critical 8/8) assessed 2026-12-02 with the W12 delta applied; characterization baseline `test/unit/spec/characterization/request`, retargeted to the façade. Promotion to `Specced` waits for independent validation (W13 gate) |
| Validation status | not-run; reconciled through the owner-reviewed W06, W07, W10, and W12 deltas. The `codex` pass of 2026-09-23 (pass-with-warnings) applied to the replaced `request` and XHR-fork transports; the next independent validation is a W13 release gate. Identifiers such as CB-01, P10, or W06-6 are defined in [ADR-0003](../../../docs/adr/0003-axios-facade-replaces-request.md) |

## Applicability

| Condition ID                         | Status     | Evidence or reason                                                                                      | Owned section                 |
| ------------------------------------ | ---------- | --------------------------------------------------------------------------------------------------------- | ----------------------------- |
| `module.has_tiers`                   | N/A        | The repository assigns no operational or review tiers                                                    | Tier                          |
| `module.has_ui`                      | N/A        | No components or rendering                                                                               | UI use-case flow              |
| `module.crosses_service_boundaries`  | Applicable | This module performs the network I/O through Axios in `src/request/transport.ts`                          | Cross-boundary use-case flow  |
| `module.holds_client_state`          | N/A        | Emitters and options are per-request; the only long-lived state is the Node shared cookie jar and its cached agents in `src/request/platform.ts` | Client state model |
| `module.enforces_domain_rules`       | N/A        | Payloads are opaque; no domain entities or invariants                                                    | Business rules and invariants |
| `module.is_concurrent_async`         | Applicable | Promise-based dispatch with an interceptor fold in `src/request/utils.ts`, MIME detection awaited before dispatch, and streaming progress events | Concurrency and reactive flow |
| `module.owns_persistence`            | N/A        | No store, schema, or migration                                                                           | Data, schema, and migration   |
| `module.stateful_transitions`        | N/A        | A request is a single dispatch, not a lifecycle with states                                              | State machine                 |
| `module.exposes_wire_protocol`       | N/A        | Speaks standard HTTP; defines no protocol or binary format of its own                                    | Protocol and wire format      |
| `module.ui_multi_screen` | N/A | Gated by module.has_ui, which is N/A | UI flow |
| `module.large_data_model` | N/A | Gated by module.owns_persistence, which is N/A | Data model |
| `module.returns_caller_errors` | Applicable | The façade normalizes failures into a statusCode: 0 response the parent converts into an error, and rejects unsupported options | Caller-visible failure modes |
| `module.module_specific_conventions` | Applicable | The browser field in `package.json` swaps `src/request/platform.ts` for `src/request/platform.browser.ts` at build time, so shared behavior belongs in the façade | Module-specific rules |
| `module.published_package`           | N/A        | Not published independently; it ships inside the parent package                                          | Export stability              |
| `module.embedded_in_host`            | N/A        | Not mounted into a host application                                                                      | Host integration and theming  |
| `module.has_design_tradeoff`         | Applicable | Failure-as-response normalization, the façade over Axios, and the build-time platform swap are all non-obvious | Key design trade-off  |
| `module.has_submodules`              | N/A        | No child modules; computed from the manifest module tree                                                 | Sub-modules                   |

## Evidence register

| Evidence                                   | What it establishes                                                                              |
| ------------------------------------------ | -------------------------------------------------------------------------------------------------- |
| `src/request/index.ts`                     | Option normalization, emitter creation, the two interceptor passes, and custom-transport dispatch |
| `src/request/utils.ts`                     | The interceptor fold, its error routing, and fetch-option preparation                            |
| `src/request/transport.ts`                 | The façade: the private Axios instance, option translation, MIME detection before dispatch, response decoding, failure normalization, and logging |
| `src/request/platform.ts`                  | The Node platform module: cookie jars and agents, TLS and proxy options, Buffers, multipart, the SDK `ProgressEvent`, and option validation |
| `src/request/platform.browser.ts`          | The browser platform module: `FormData`, the credentials flag, native progress events, `rawRequest`, and Basic encoding with `btoa` |
| `src/request/platform-types.ts`, `src/request/headers.ts` | The `Platform` interface both modules implement, and the case-insensitive header lookup |
| `src/request/query-string.ts`              | The `qs` and `form` serializer, producing `qs` 6.17.1's default `stringify()` output |
| `package.json`                             | The build-time platform swap and every dependency the transport uses                             |
| `test/unit/spec/characterization/request/node-transport.ts` | Node transport behavior against local servers: payloads, auth, redirects, cookies, proxies, TLS, progress, failures, logging |
| `test/unit/spec/characterization/request/browser-transport.ts` | Browser transport behavior over Axios's XHR adapter and a recording fake XHR |
| `test/unit/spec/characterization/request/pipeline.ts` | Option normalization, interceptor ordering and error routing, and `prepareFetchOptions` |
| `test/unit/spec/request/index.ts`, `test/unit/spec/request/utils.ts`, `test/unit/spec/request/platform.browser.ts` | Pipeline dispatch, the interceptor fold, and browser Basic encoding |
| `test/unit/spec/request/query-string.ts`   | The serializer pinned to `qs` output, Buffers, the isBuffer gadget, and cycles |
| `test/integration/node/request.ts`, `test/integration/node/interceptor.ts` | End-to-end Node behavior against the fixture server, and interceptor logging |
| `test/integration/node/custom-transport.ts` | A caller-supplied transport (Node `fetch`) bracketed by both interceptor phases |
| `test/integration/browser/request.ts`, `test/integration/browser/frozen-environment.ts`, `test/integration/browser/membrane-environment.ts`, `test/integration/browser/bundle-resolution.ts` | Real-browser behavior in Chrome, Edge, Firefox, WebKit, and Safari for both bundles, frozen and sandboxed hosts, and the platform swap |

The `Configuration surface` subsection under `Public surface` is a repo-specific extension. It is
retained because this module's entire configuration surface is per-request option keys rather than
environment variables or a config file, and several keys apply only on one platform — a fact spread
across `src/request/transport.ts` and the two platform modules with no canonical home in the source
template. It adds no claim not already evidenced by those files and duplicates no other section's
content.

## Purpose and boundary

- **Responsibility:** turn a prepared options object into a response. That means folding the
  interceptor chain over it in both directions, sending the request through the transport façade,
  and normalizing whatever comes back into a uniform response shape.
- **In scope:** interceptor application order and error routing; per-request emitter creation;
  `options.url` to `options.uri` normalization; the façade over Axios and the translation of the
  SDK option vocabulary onto it; the two platform modules; MIME detection of binary request bodies;
  failure normalization to `statusCode: 0`; progress emission; fetch-option preparation for the
  metrics path.
- **Out of scope:** the public export surface, default option values, the `HttpError` taxonomy, the
  `Interceptor` base class, and status-to-error conversion — all owned by the parent module. Axios
  itself and the cookie helpers are external dependencies. The vendored XHR fork was removed in
  W07 ([ADR-0002](../../../docs/adr/0002-axios-xhr-adapter-replaces-xhr-fork.md)); browsers use Axios's own
  XHR adapter.
- **Consumers:** the parent module only. Nothing outside the package imports `src/request` directly.

## Structure and key files

| Path                          | Responsibility                                                                                                                  |
| ----------------------------- | --------------------------------------------------------------------------------------------------------------------------------- |
| `src/request/index.ts`        | The pipeline. Normalizes options, creates the progress emitters, runs request interceptors, dispatches, runs response interceptors in reverse |
| `src/request/utils.ts`        | `intercept()`, the fold that applies one interceptor phase; and `prepareFetchOptions()`, which shapes options for `fetch` without sending |
| `src/request/transport.ts`    | The façade shared by both platforms: builds the Axios configuration from SDK options, sends through one private Axios instance, and returns the SDK response shape |
| `src/request/platform.ts`     | Node platform module: cookie jar and agents, TLS agents, proxy parsing, Buffer conversion, multipart through `axios.toFormData`, the SDK `ProgressEvent` |
| `src/request/platform.browser.ts` | Browser platform module, substituted by the `browser` field: `FormData`, `withCredentials`, native progress events, `rawRequest`, the IE `1223` status |
| `src/request/platform-types.ts` | The `Platform` interface the two modules implement                                                                             |
| `src/request/headers.ts`      | `findHeader()`, the case-insensitive header lookup                                                                               |
| `src/request/query-string.ts` | `stringifyQuery()`, the native serializer for `qs` and `form` in the `qs` library's default format                              |

All sources are TypeScript, type-checked under `strict` by `test:types` and compiled by Babel.

## Public surface

| Surface | Contract | Consumer | Compatibility commitment | Source |
| --- | --- | --- | --- | --- |
| `default` (the pipeline) | `http-core-request-transport` | Parent module only | Internal. Takes an options object, returns a promise for a response | `src/request/index.ts` |
| `intercept` | `http-core-request-transport` | Parent module, own pipeline | Internal. `(options, interceptors, key, res?)` folds one interceptor phase | `src/request/utils.ts` |
| `prepareFetchOptions` | `http-core-request-transport` | Parent module | Internal. Returns the same mutated options object, fetch-ready | `src/request/utils.ts` |
| `default` (the transport) | `http-core-request-transport` | The pipeline only | Internal. Resolves for every outcome that reached the network layer; rejects only for unsupported options or a `qs` value that cannot be serialized | `src/request/transport.ts` |
| `options.request` hook | `http-core-sdk` | Any caller | **Caller-visible.** Supplying it replaces the built-in transport entirely while the interceptor chain still runs | `src/request/index.ts` |

Everything here is internal except the `options.request` hook, which any caller of the parent's
`request` export can set; its type, `CustomTransport`, is exported, so the hook belongs to
`http-core-sdk`, which the parent provides. Every other row routes to
`http-core-request-transport` in `contract_catalog.definitions`, the single contract this module
provides. It requires `http-core-sdk`, `http-core-progress-events`, `webex-common-sdk`,
`axios-http-client`, and `node-cookie-jar`, all recorded in the Dependencies table below. The
repository-wide index of the same ids is
[Public and consumer surfaces](../../../docs/architecture.md#public-and-consumer-surfaces).

### Configuration surface

The module reads no configuration file. Its configuration surface is per-request option keys, plus
the `HTTP_PROXY`/`HTTPS_PROXY`/`NO_PROXY` environment variables Axios reads in Node when
`options.proxy` is unset. No rollout or feature flags gate any of its behavior.

| Option | Platform | Effect | Default |
| --- | --- | --- | --- |
| `options.timeout` | Both | Milliseconds before the request resolves as a `statusCode: 0` timeout | `0`, meaning no timeout |
| `options.withCredentials` | Both | Node: same as `jar: true`. Browser: the XHR credentials flag | `false` |
| `options.jar` | Both | Node: `true` for the shared jar, or a tough-cookie `CookieJar`. Browser: truthy sends credentials | unset |
| `options.responseType` | Both | `buffer` and `blob` switch the response to binary handling | unset |
| `options.proxy` | Node | Proxy URL, or `false` to ignore the proxy environment variables | unset (environment) |
| `options.agent` | Node | Agent for the connection | unset |
| `options.ca`, `cert`, `key`, `rejectUnauthorized`, `strictSSL` | Node | TLS options, applied through an https agent | unset |
| `options.followRedirect`, `options.maxRedirects` | Node | Redirect following for GET and HEAD | follow, at most 10 |
| `options.gzip` | Node | Advertise and decode gzip and deflate | unset |
| `options.request` | Both | Replaces the transport entirely | unset |
| `options.interceptors` | Both | The chain folded around the dispatch | supplied by the parent module |

Other options of the former `request` library are ignored.

## Dependencies

| Dependency                                     | Why it is required                                                    | Failure behavior                                                            |
| ---------------------------------------------- | ----------------------------------------------------------------------- | ------------------------------------------------------------------------------ |
| `axios` (`axios-http-client`)                  | Sends every request: the HTTP adapter in Node, the XHR adapter in browsers | Its errors are caught and normalized into a `statusCode: 0` response; no `AxiosError` leaves the façade |
| `tough-cookie`, `http-cookie-agent` (`node-cookie-jar`) | Node cookie persistence for `jar` and `withCredentials`         | Load-time dependencies of the Node platform module only; unsupported jar combinations reject before sending |
| `src/lib/interceptor.ts` (`http-core-sdk`) | Type and `logOptions` contract for the fold in `utils.ts` | Compile-time dependency; `logOptions` is called per interceptor |
| `src/progress-event.ts` (http-core-progress-events) | The Node payload emitted for download and upload progress     | Emitted on the caller's emitter; no effect on the response promise              |
| `src/lib/detect.ts`                            | MIME detection for binary request bodies and Node binary responses, awaited before dispatch | A request-body detection failure falls back to `application/octet-stream` |
| `@webex/common` (`isBuffer`, `webex-common-sdk`) | Buffer detection in the Node platform module                           | Load-time dependency                                                            |
| `lodash`                                       | Logger-level and value guards                                         | Load-time dependency                                                            |
| `events` (`EventEmitter`)                      | The per-request download and upload emitters                           | Node built-in, polyfilled by bundlers for the browser                           |

## Requirements

| ID        | WHAT                                                                                                                       | WHY                                                                                                         | Source evidence               | Test or example evidence                     | Assumptions or gaps                                                        | Confidence |
| --------- | ---------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------- | ----------------------------- | -------------------------------------------- | ---------------------------------------------------------------------------- | ---------- |
| `MOD-001` | `options.url` is copied to `options.uri` and then set to `null`                                                              | Callers may use either name; the transports read only `uri`                                                  | `src/request/index.ts`        | `test/unit/spec/request/index.ts`, `test/unit/spec/characterization/request/pipeline.ts` | none                                     | Present    |
| `MOD-002` | `options.headers` defaults to an empty object                                                                                | Downstream code assigns into it unconditionally and would throw on `undefined`                               | `src/request/index.ts`        | `test/unit/spec/request/index.ts`, `test/unit/spec/characterization/request/pipeline.ts` | none                                     | Present    |
| `MOD-003` | A fresh `download` and `upload` `EventEmitter` is created on every request                                                   | Progress must be scoped to one request; a shared emitter would cross-report between concurrent requests      | `src/request/index.ts`        | `test/unit/spec/characterization/request/pipeline.ts` | none                                                                | Present    |
| `MOD-004` | Request interceptors run in array order before dispatch; response interceptors run in reverse order after it                 | Gives interceptors proper nesting, so the outermost sees the request first and the response last             | `src/request/index.ts`        | `test/unit/spec/characterization/request/pipeline.ts` | none                                                                | Present    |
| `MOD-005` | A caller-supplied `options.request` replaces the built-in transport, while the interceptor chain still runs                  | Lets a consumer route through a channel this package does not know about, such as an iframe `postMessage`    | `src/request/index.ts`        | `test/unit/spec/request/index.ts`, `test/unit/spec/characterization/request/pipeline.ts`, `test/integration/node/custom-transport.ts`, `test/integration/browser/request.ts` | none                                     | Present    |
| `MOD-006` | `intercept()` folds a phase over the chain, routing a rejection to the next interceptor's `on<Key>Error` handler             | An interceptor can observe and recover from a failure raised by an earlier one                               | `src/request/utils.ts`        | `test/unit/spec/characterization/request/pipeline.ts` | none                                                                | Present    |
| `MOD-007` | `intercept()` calls `logOptions` on every interceptor in both phases                                                         | Verbose network logging must show the options as each interceptor sees them                                  | `src/request/utils.ts`        | `test/integration/node/interceptor.ts`, `test/unit/spec/characterization/request/pipeline.ts` | none                             | Present    |
| `MOD-008` | `prepareFetchOptions` sets `accept` and `content-type` to `application/json` without overriding headers the caller set       | Caller intent wins; the default only fills a gap                                                             | `src/request/utils.ts`        | `test/unit/spec/request/utils.ts`            | none                                                                         | Present    |
| `MOD-009` | `prepareFetchOptions` skips the `content-type` header and body serialization for `GET` and `HEAD`                            | Those methods carry no body, and sending the header would misrepresent the request                           | `src/request/utils.ts`        | `test/unit/spec/characterization/request/pipeline.ts` | none                                                                | Present    |
| `MOD-010` | `prepareFetchOptions` sets `keepalive: true` and creates the two emitters                                                    | Metrics submissions must survive page unload, which `keepalive` enables                                      | `src/request/utils.ts`        | `test/unit/spec/request/utils.ts`            | none                                                                         | Present    |
| `MOD-011` | The Node platform module sets `encoding: null` on the options when `responseType` is `buffer` or `blob`                      | Amended in W06: nothing reads it since the `request` library was removed; it is kept so the options mutation callers could observe is unchanged | `src/request/platform.ts` | `test/unit/spec/characterization/request/node-transport.ts` | Candidate for removal once no caller is shown to read it | Present |
| `MOD-012` | In Node, `withCredentials` sets `jar: true` (the process-wide shared jar), replacing any `jar`, a caller `CookieJar` included; otherwise a tough-cookie `CookieJar` is used as is; any other truthy `jar` rejects with a `TypeError` before sending. Requests that share a jar without TLS options reuse one cached keep-alive agent pair (W11 R6) | Keeps one cookie option name across platforms. Amended in W06 (CB-08): `request.jar()` objects no longer exist to accept | `src/request/platform.ts` | `test/unit/spec/characterization/request/node-transport.ts`, `test/integration/node/request.ts` | none | Present |
| `MOD-013` | On both platforms a binary request body (Node `Buffer`; browser `Blob` or `ArrayBuffer`) has its MIME type detected and awaited before dispatch, only when the caller set no `content-type`; the detected type is sent and recorded in `options.headers`; a detection failure sends `application/octet-stream`; an untyped `Blob` sends no type | A binary body carries no type, and a wrong one makes services reject the upload; caller intent wins. Amended in W06 (CB-01, D09), which also fixed the browser race `MOD-024` recorded | `src/request/transport.ts` | `test/unit/spec/characterization/request/node-transport.ts`, `test/unit/spec/characterization/request/browser-transport.ts`, `test/integration/browser/request.ts` | In browsers ArrayBuffer detection still throws (parent `MOD-019`, CB-09), so those bodies go out as `application/octet-stream` | Present |
| `MOD-014` | Both platforms **resolve** `{statusCode: 0, options, headers: options.headers, method, url, body}` when no HTTP response arrives, where `url` is the request URI including `qs` and `body` is a plain `Error` carrying only `message` and `code` for every failure Axios reports; an error thrown while building the request (for example by `btoa`, an invalid proxy URL, or a `form` that cannot be serialized) is carried as thrown | Keeps rejection in one place — the parent's status interceptor. Amended in W06 (P9, CB-02): browsers previously resolved an undefined body and empty headers, Node a null URL; an `AxiosError` would expose request headers through its `config` | `src/request/transport.ts` | `test/unit/spec/characterization/request/node-transport.ts`, `test/unit/spec/characterization/request/browser-transport.ts`, `test/integration/browser/request.ts` | none | Present |
| `MOD-015` | Node emits a `ProgressEvent(loaded, total)` on `options.download` as the response arrives, with `total` `NaN` when `content-length` is absent; browsers forward the native XHR progress event | Callers downloading large payloads need incremental progress, and browser callers read native fields such as `timeStamp`. Amended in W06 (P1): Axios delivers progress, throttled | `src/request/transport.ts`, `src/request/platform.ts`, `src/request/platform.browser.ts` | `test/unit/spec/characterization/request/node-transport.ts`, `test/unit/spec/characterization/request/browser-transport.ts`, `test/integration/browser/request.ts` | Event cadence follows Axios's throttle rather than one event per chunk | Present |
| `MOD-016` | Superseded in W06 by `MOD-025` | Authorization headers are built by the shared façade on both platforms | `src/request/transport.ts` | — | — | Present |
| `MOD-017` | Superseded in W06 by `MOD-026` | The XHR fork's `cors` and `timeout` defaults no longer exist | `src/request/platform.browser.ts` | — | — | Present |
| `MOD-018` | In browsers `responseType: 'buffer'` maps to Axios `arraybuffer` and `'blob'` to `blob`; otherwise Axios's `json` type is used, which leaves `xhr.responseType` unset and hands over `responseText` | `buffer` is this package's cross-platform name, and Calling reads `rawRequest.response` as text. Amended in W06 | `src/request/platform.browser.ts` | `test/unit/spec/characterization/request/browser-transport.ts`, `test/unit/spec/request/platform.browser.ts`, `test/integration/browser/request.ts` | none | Present |
| `MOD-019` | Superseded in W06 by `MOD-027` | Payload translation is shared by both platforms | `src/request/transport.ts` | — | — | Present |
| `MOD-020` | Browsers register upload progress listeners only for `PATCH`, `POST`, and `PUT`; Node reports upload progress for any request body | A listener on `xhr.upload` makes a cross-origin request preflighted, so body-less methods must not register one. Amended in W06 (P2): Node never reported upload progress before | `src/request/platform.browser.ts`, `src/request/platform.ts` | `test/unit/spec/characterization/request/browser-transport.ts`, `test/unit/spec/characterization/request/node-transport.ts` | none | Present |
| `MOD-021` | Superseded in W06 by `MOD-028` | Responses are parsed only when `json` is truthy, on both platforms | `src/request/transport.ts` | — | — | Present |
| `MOD-022` | Both platforms log the request start at `debug`, a `>= 400` result with its body at `warn`, a success at `debug`, and a failure at `warn` (`HTTP error for …` in Node, `XHR error for …` in browsers); logger levels the caller's logger lacks are skipped | Gives operators a failure signal without logging every successful body. Amended in W06 (P10): Node previously logged only transport errors | `src/request/transport.ts` | `test/unit/spec/characterization/request/node-transport.ts`, `test/unit/spec/characterization/request/browser-transport.ts` | none | Present |
| `MOD-023` | The platform module is selected at build time by the `browser` field — `platform.ts` → `platform.browser.ts` for both `src` and `dist` — not by a runtime check | Bundlers exclude the Node platform module, its cookie helpers, and Axios's Node adapter from browser builds. Amended in W06 | `package.json` | `test/integration/browser/bundle-resolution.ts` | none | Present |
| `MOD-024` | Superseded in W06 by `MOD-013` | The unawaited browser MIME detection it recorded is fixed (D09) | `src/request/transport.ts` | — | — | Present |
| `MOD-025` | `options.auth` produces `Authorization: Bearer <token>`, or `Basic` from `user`/`pass` (or `username`/`password`) encoded by the platform — Node as UTF-8 base64, browsers with `btoa`, which fails for non-Latin-1 credentials as before — and replaces a caller `Authorization` header in any letter case | One auth vocabulary on both platforms; the explicit option wins over a stale header (CB-06) | `src/request/transport.ts`, `src/request/platform.ts`, `src/request/platform.browser.ts` | `test/unit/spec/characterization/request/node-transport.ts`, `test/unit/spec/characterization/request/browser-transport.ts`, `test/unit/spec/request/platform.browser.ts`, `test/integration/browser/request.ts` | A browser encoding failure resolves `statusCode: 0` | Present |
| `MOD-026` | Browsers set `withCredentials` explicitly to `Boolean(withCredentials \|\| jar)`, and Axios reads no XSRF cookie and adds no XSRF header | Cookies go only where the caller asked for them | `src/request/platform.browser.ts`, `src/request/transport.ts` | `test/unit/spec/characterization/request/browser-transport.ts`, `test/integration/browser/request.ts` | none | Present |
| `MOD-027` | One payload translation on both platforms: `qs` is serialized in the `qs` library's default format (indexed brackets, RFC 3986 encoding) by `stringifyQuery()` and merged into an existing query with `&`; `form` is urlencoded in the same format; `formData` is multipart (Node through `axios.toFormData`, honoring `{value, options}` file metadata; browsers through `FormData`, with ArrayBuffers sent as Blobs named `untitled`); an object `json` is sent serialized; with `json: true` a non-binary body is sent as JSON; binary bodies are sent raw whatever `json` is, unless `json` is an object, which is sent instead; with `json` absent the body is sent as given | Reproduces the payload vocabulary callers use, identically per platform (CB-04, CB-05, CB-07, owner decisions W06-7 and W06-8; W10 replaced the `qs` package with an equivalent native serializer) | `src/request/transport.ts`, `src/request/platform.ts`, `src/request/platform.browser.ts`, `src/request/query-string.ts` | `test/unit/spec/characterization/request/node-transport.ts`, `test/unit/spec/characterization/request/browser-transport.ts`, `test/integration/node/request.ts`, `test/integration/browser/request.ts`, `test/unit/spec/request/query-string.ts` | `form`, `formData`, and `body` may be combined; the first present in that order is sent | Present |
| `MOD-028` | A text response is JSON-parsed only when `json` is truthy: an empty body becomes `undefined` and invalid JSON stays text; without `json` the text is returned as is (`''` when empty) | One decoding rule per option on both platforms (P5, P6) | `src/request/transport.ts` | `test/unit/spec/characterization/request/node-transport.ts`, `test/unit/spec/characterization/request/browser-transport.ts` | none | Present |
| `MOD-029` | GET and HEAD follow up to 10 redirects (`followRedirect`, `maxRedirects`); other methods never follow; a cross-host hop drops `Authorization` and sends no `Referer`; exceeding the limit resolves `statusCode: 0` with "Exceeded maxRedirects" | Keeps the `request` library's redirect contract while not leaking the original URL to another host (P12) | `src/request/transport.ts` | `test/unit/spec/characterization/request/node-transport.ts` | Browsers follow redirects natively | Present |
| `MOD-030` | A timeout resolves `statusCode: 0` whose error has code `ESOCKETTIMEDOUT` in Node or `ETIMEDOUT` in browsers and message `timeout of <n>ms exceeded` | Network telemetry recognizes both codes and the word "timeout" (P11) | `src/request/transport.ts`, `src/request/platform.ts`, `src/request/platform.browser.ts` | `test/unit/spec/characterization/request/node-transport.ts`, `test/unit/spec/characterization/request/browser-transport.ts` | none | Present |
| `MOD-031` | In Node, a `jar` combined with a caller `agent`, or with an explicit `proxy` for an https URL, rejects with a `TypeError` before sending | Axios replaces the cookie agent in both cases, so the jar would be silently ignored (owner decision W06-6) | `src/request/platform.ts` | `test/unit/spec/characterization/request/node-transport.ts` | A proxy taken from `HTTP_PROXY`/`HTTPS_PROXY` cannot be detected; cookies are then not applied | Present |
| `MOD-032` | All requests go through one private Axios instance that never rejects on a status, decodes nothing itself, adds none of its default headers, registers no interceptors, changes no global Axios configuration, and lets Axios choose its adapter | Callers keep the SDK contract regardless of Axios defaults, and other Axios users in the same app are unaffected (D05) | `src/request/transport.ts` | `test/unit/spec/characterization/request/node-transport.ts`, `test/unit/spec/characterization/request/browser-transport.ts` | none | Present |
| `MOD-033` | In Node, `proxy` (URL, `false`, or the environment), `agent`, `ca`/`cert`/`key`, `rejectUnauthorized`/`strictSSL`, and `gzip` map onto Axios options and agents; no `User-Agent` or `Accept-Encoding` is sent unless the caller sets it or `gzip` is true | Keeps the connection options callers used with the `request` library | `src/request/platform.ts` | `test/unit/spec/characterization/request/node-transport.ts` | A caller `agent` ignores the TLS options | Present |
| `MOD-034` | In browsers, the transport completes a JSON GET and a Blob upload with upload progress when XHR instances, XHR prototypes, or the intrinsics are frozen after the bundle loads, and inside a near-membrane sandbox; in the sandbox a 404 also reaches the caller as `NotFound` and an unreachable host as `NetworkOrCORSError` | Keeps the frozen and sandboxed hosts the vendored XHR fork existed for (D03, ADR-0002) | `src/request/platform.browser.ts`, `src/request/transport.ts` | `test/integration/browser/frozen-environment.ts`, `test/integration/browser/membrane-environment.ts` | Not exercised in a Salesforce org (Aura Locker, Lightning Web Security distortions) | Present |

## Design overview

The pipeline is deliberately thin. `src/request/index.ts` normalizes two option aliases, attaches
the emitters, and runs the interceptor chain on each side of a single dispatch call. Everything
genuinely difficult lives either in `utils.ts` or in the transport.

**The fold is the whole interceptor mechanism.** `intercept()` in `src/request/utils.ts` reduces the
interceptor array into a promise chain, attaching both a success and a failure handler at each step.
That single structure produces the behavior callers rely on: handlers run in sequence, each one sees
the previous one's output, and a rejection anywhere skips forward to the next `on<Key>Error` handler
rather than abandoning the chain. Reverse order for the response phase is achieved not in the fold
but at the call site, with `interceptors.slice().reverse()` — the copy matters, because reversing in
place would corrupt the caller's array for the next request.

**One façade, two small platform modules.** `src/request/transport.ts` translates the SDK option
vocabulary — the one callers learned from the `request` library — onto a private Axios instance,
and turns whatever Axios returns into the SDK response shape. Everything that genuinely differs
between Node and browsers sits behind the `Platform` interface: cookie agents, TLS, proxies, and
Buffers in `platform.ts`; `FormData`, the credentials flag, native progress events, and `rawRequest`
in `platform.browser.ts`. Before W06 the same contract was implemented twice, over `request` in
Node and over a vendored XHR fork in browsers, and the two drifted; the façade removes most of that
surface.

**The façade decides everything Axios would otherwise default.** Axios rejects on error statuses,
adds `Accept`, `User-Agent`, and `Accept-Encoding` headers, sets a urlencoded content type on POST
bodies, serializes arrays in its own query format, and wraps failures in an `AxiosError` whose
`config` holds the request headers. The private instance turns those off, the façade sets every
header and decodes every body itself, and no Axios object reaches a caller.

**`prepareFetchOptions` is a third, partial path.** It shares the request-interceptor phase and the
emitter setup with the main pipeline, then stops short of sending. It exists for metrics submission,
where options are built at one moment and dispatched at another. It notably does not share the
response phase, so nothing on that path converts a status into an error.

## Data flow and sequence coverage

The transport is HTTP. Three operation groups differ in actors, ordering, and outcome, so each is
diagrammed separately: the standard dispatch, a failure dispatch, and the prepare-only path.

| Operation group        | Entry and outcome                                                                | Diagram or evidence                         | Failure and recovery coverage                                                    |
| ---------------------- | ------------------------------------------------------------------------------------ | ------------------------------------------- | ---------------------------------------------------------------------------------- |
| Standard dispatch      | `request(options)` → resolved response after both interceptor phases                 | Diagram below                               | Interceptor rejection routed to `onRequestError`/`onResponseError`                 |
| Failure dispatch       | Transport error → resolved `statusCode: 0` response, not a rejection                 | Diagram below                               | Covers network, DNS, TLS, CORS, timeouts, and too many redirects on both platforms |
| Prepared fetch options | `prepareFetchOptions(options)` → mutated options, nothing sent                       | `src/request/utils.ts`, `test/unit/spec/characterization/request/pipeline.ts` | Request-phase rejection propagates; no response phase exists on this path |

**Standard dispatch**

```mermaid
sequenceDiagram
  participant P as Parent module
  participant X as src/request/index.ts
  participant U as src/request/utils.ts
  participant T as src/request/transport.ts
  participant A as Axios
  P->>X: _request(options)
  X->>X: url to uri, default headers, create emitters
  X->>U: intercept(options, interceptors, "Request")
  loop each interceptor, forward order
    U->>U: logOptions then onRequest
  end
  U-->>X: options
  alt options.request supplied
    X->>P: options.request(options)
  else built-in transport
    X->>T: transport(options)
    T->>T: validate options, translate, detect binary MIME type
    T->>A: request(config)
    A-->>T: status, headers, raw data
    T-->>X: SDK response
  end
  X->>U: intercept(options, reversed, "Response", response)
  loop each interceptor, reverse order
    U->>U: logOptions then onResponse
  end
  U-->>P: response
```

**Failure dispatch**

```mermaid
sequenceDiagram
  participant X as src/request/index.ts
  participant T as src/request/transport.ts
  participant A as Axios
  participant U as src/request/utils.ts
  X->>T: transport(options)
  alt unsupported jar option (Node)
    T-->>X: reject TypeError
  else sent
    T->>A: request(config)
    alt network, DNS, TLS, CORS, redirect limit, or timeout
      A-->>T: AxiosError
      T->>T: plain Error (message, code), log warn
      T-->>X: resolve {statusCode: 0, body: error}
    else HTTP response, any status
      A-->>T: response
      T-->>X: resolve response
    end
  end
  X->>U: response interceptor phase (runs for every resolved result)
  U-->>X: parent converts statusCode 0 to NetworkOrCORSError
```

The second diagram is the one that explains the module's most surprising behavior: the response
interceptor phase runs identically whether the request succeeded or the network was unreachable.

## Class and component relationships

```mermaid
classDiagram
  class Pipeline["src/request/index.ts"] {
    +default(options) Promise
  }
  class Utils["src/request/utils.ts"] {
    +intercept(options, interceptors, key, res) Promise
    +prepareFetchOptions(options) Promise
  }
  class Transport["src/request/transport.ts"] {
    -client: AxiosInstance
    -translateBody(options)
    -toAxiosConfig(options)
    -toResponse(res, options, url)
    -toNetworkError(error, timeout, url)
    +default(options) Promise
  }
  class Platform {
    <<interface>>
    +prepare(options)
    +encodeBasicAuth(user, pass)
    +buildFormData(fields)
    +connection(options)
    +progress(event)
    +decodeBody(data, options, decodeText)
  }
  class NodePlatform["src/request/platform.ts"]
  class BrowserPlatform["src/request/platform.browser.ts"]
  class Interceptor
  class ProgressEvent
  Pipeline --> Utils : folds interceptor phases
  Pipeline --> Transport : dispatch
  Transport --> Platform : platform-specific parts
  NodePlatform ..|> Platform
  BrowserPlatform ..|> Platform
  Utils ..> Interceptor : invokes hooks
  NodePlatform --> ProgressEvent : emits progress
```

`NodePlatform` and `BrowserPlatform` are never both present in one bundle — the `browser` field in
`package.json` substitutes one for the other at build time.

## Use cases and flows

| Use case | Actor or caller       | Primary steps and outcome                                                                                   | Failure or boundary behavior                                                        | Evidence                                                              |
| -------- | --------------------- | --------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------- | --------------------------------------------------------------------- |
| `UC-001` | Parent module         | Dispatch a JSON `GET`; both interceptor phases run and a parsed response is returned                             | A `>= 400` status still returns here; the parent converts it                             | `src/request/index.ts`, `test/integration/node/request.ts`            |
| `UC-002` | Caller uploading      | `POST` a file via `formData`; parts are built per platform and upload progress is emitted                         | Browsers track upload progress only for `PATCH`, `POST`, `PUT`                           | `src/request/platform.browser.ts`, `test/integration/browser/request.ts` |
| `UC-003` | Caller downloading    | `GET` with `responseType: 'buffer'`; the body arrives as a Buffer (Node, tagged with its MIME type) or an `ArrayBuffer` (browser) and download progress is emitted | Progress is unmeasurable when `content-length` is absent — `lengthComputable` is `false` | `src/request/platform.ts`, `test/unit/spec/characterization/request/node-transport.ts` |
| `UC-004` | Any caller            | The host is unreachable; a `statusCode: 0` response is resolved and the parent rejects with `NetworkOrCORSError`  | No rejection originates in this module except for unsupported options                    | `src/request/transport.ts`, `test/integration/node/request.ts`        |
| `UC-005` | Caller with own transport | Supply `options.request`; interceptors run and the custom function performs the exchange                      | The built-in transport is still imported and loaded by `src/request/index.ts`; it is simply never invoked | `src/request/index.ts`, `test/unit/spec/request/index.ts`             |
| `UC-006` | Metrics submission    | Call `prepareFetchOptions` to build options now, send them later                                                  | No response phase, so a `4xx` is never converted to an error on this path                | `src/request/utils.ts`, `test/unit/spec/request/utils.ts`             |
| `UC-007` | Authenticated caller  | Pass `options.auth.bearer`; the façade builds the `Authorization` header                                          | With user and pass instead, a base64 `Basic` header is built                             | `src/request/transport.ts`, `test/unit/spec/characterization/request/browser-transport.ts` |

### Cross-boundary use-case flow

| Boundary                           | Transport                              | Ordering                                                        | Compatibility                                                               | Timeout and retry                                                                 | Recovery                                                            |
| ---------------------------------- | -------------------------------------- | ----------------------------------------------------------------- | ------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------- | ---------------------------------------------------------------------- |
| Node process → HTTP service        | Axios HTTP adapter over Node HTTP; cookies through `http-cookie-agent` agents | One dispatch per call; progress events interleave with the response | The façade translates the SDK option vocabulary; Axios defaults are suppressed | `options.timeout` covers connection and inactivity; no retry                         | Errors become a `statusCode: 0` response after a `warn` log            |
| Browser → HTTP service             | Axios XHR adapter                      | Same, plus an upload-progress stream for body-carrying methods      | The same translation as Node, through the browser platform module             | `options.timeout` is the native XHR timeout; default `0` (none)                     | Errors and timeouts both become a `statusCode: 0` response             |
| Either → caller-supplied transport | Whatever `options.request` implements  | Interceptor phases still bracket the call                           | The caller owns the contract; this module makes no guarantees about its result | Entirely caller-owned                                                                | Entirely caller-owned                                                   |

Cookie handling is the sharpest compatibility edge: `options.jar` means a cookie jar in Node and
`withCredentials` in the browser. They are not equivalent — the browser flag is subject to CORS
rules the Node jar is not — and in Node the jar travels on the connection agent, so it cannot apply
where Axios supplies its own agent (`MOD-031`).

## Concurrency and reactive flow

- **Execution model:** promise-based, on the host event loop. The façade awaits option translation
  (including MIME detection) and then Axios's promise. Progress arrives as `EventEmitter` events,
  independent of the response promise.
- **Ordering guarantees:** interceptors are strictly sequential within a phase — forward for the
  request, reverse for the response. Progress events carry no ordering guarantee relative to the
  response promise; Axios throttles them and flushes the last one as the request settles. Across
  requests there is no ordering.
- **Idempotency and retry:** neither is implemented. Every call performs exactly one dispatch.
- **Shared-state protection:** each request owns its options and emitters. Shared state is limited
  to the private Axios instance, which is never reconfigured after load, and in Node the shared
  cookie jar and its cached agents, which every `jar: true` request in the process shares by design,
  as with the `request` library's global jar. The
  interceptor array belongs to the caller — hence the defensive `.slice()` before reversing in
  `src/request/index.ts`.
- **Blocking restrictions:** interceptor hooks are awaited in sequence, so a slow hook delays the
  request. MIME detection of a binary body is awaited before dispatch. Browser requests are always
  asynchronous.

## Caller-visible failure modes

| Condition                                  | Signal or result                                                    | Caller behavior                                                | Retry or recovery              | Evidence                                                      |
| ------------------------------------------ | ------------------------------------------------------------------- | -------------------------------------------------------------- | ------------------------------ | ------------------------------------------------------------- |
| Network unreachable, DNS, TLS, or CORS failure | Resolved `{statusCode: 0, body: Error}` with the error's `code`; parent rejects `NetworkOrCORSError` | Treat as unreachable, not as a server answer | Caller-owned | `src/request/transport.ts`, `test/unit/spec/characterization/request/node-transport.ts` |
| Timeout elapsed                            | `statusCode: 0`; code `ESOCKETTIMEDOUT` (Node) or `ETIMEDOUT` (browser) | Same handling as any transport failure                       | Caller-owned                   | `src/request/transport.ts`, `test/unit/spec/characterization/request/browser-transport.ts` |
| Redirect limit exceeded (Node)             | `statusCode: 0` with "Exceeded maxRedirects"                         | Same handling as any transport failure                          | Caller-owned                   | `test/unit/spec/characterization/request/node-transport.ts`   |
| Unsupported `jar` value or combination (Node) | The transport promise **rejects** with a `TypeError`; nothing is sent | Fix the options                                               | None                           | `src/request/platform.ts`                                     |
| `qs` that cannot be serialized (a cycle)   | The transport promise **rejects** with a `RangeError`; nothing is sent | Fix the options                                               | None                           | `src/request/transport.ts`, `src/request/query-string.ts`     |
| Options without `interceptors`             | The pipeline throws a `TypeError` synchronously                      | The parent always supplies `interceptors`; a custom client must too | None                      | `src/request/index.ts`, `test/unit/spec/characterization/src/client.ts` |
| Request interceptor rejects                | Rejection routed to the next `onRequestError`; unhandled ones propagate | Handle in a later interceptor or at the call site            | Interceptor-owned              | `src/request/utils.ts`                                        |
| Response interceptor rejects               | Rejection routed to the next `onResponseError` in reverse order      | Same                                                            | Interceptor-owned              | `src/request/utils.ts`                                        |
| Custom `options.request` throws or rejects | Propagates; the response phase does not run                          | Caller owns the contract entirely                               | Caller-owned                   | `src/request/index.ts`                                        |
| Response body is not valid JSON under `json` | The parse failure is swallowed and the raw text is kept           | Inspect the body type before assuming an object                 | None needed                    | `src/request/transport.ts`                                    |
| `content-length` absent on a download      | Progress still emits, with `lengthComputable: false`                 | Show indeterminate progress rather than a percentage            | None needed                    | `src/request/platform.ts`, `src/progress-event.ts`            |

## Pitfalls and constraints

- **Put shared behavior in the façade.** The `browser` field swaps the platform modules at build
  time, so a change made in only one of them is invisible on the other platform until a user hits
  it. Behavior that should be the same on both platforms belongs in `src/request/transport.ts`.
- **The transport resolves for network failures.** Resolving a `statusCode: 0` response is
  load-bearing: the parent's status interceptor is the only place failure rejections originate. The
  only rejections are for unsupported options and a `qs` value that cannot be serialized, before
  anything is sent.
- **No Axios object may reach a caller.** An `AxiosError`'s `config` carries the request headers,
  including `Authorization`; callers and telemetry log error bodies.
- **Node code must load as CommonJS under Jest.** Every workspace package's Jest suite loads this
  module through webex-core, and Jest cannot `require()` an ES-module-only package. That is why the
  cookie helpers are pinned to CommonJS releases and why multipart forms are built through
  `axios.toFormData` rather than an import of `form-data`.
- **`options.interceptors` belongs to the caller.** `src/request/index.ts` copies before reversing.
  Removing the `.slice()` would permanently reverse the caller's array.
- **The options object is mutated throughout.** `url` is nulled, `headers` filled, emitters attached,
  a detected content type recorded, and in Node `jar` and `encoding` set. Reusing one options object
  across requests carries state between them.
- **`jar` is not the same thing on both platforms.** A cookie jar in Node, `withCredentials` in the
  browser — and the browser form is constrained by CORS in ways the jar is not. In Node the jar rides
  on the agent and is lost wherever Axios installs its own (`MOD-031`).
- **Axios removes its XHR progress listeners when a request settles.** Code inspecting the XHR
  after completion will not find them.
- **The browser bundle cannot load where `Object.prototype` is frozen before it.** Axios 1.21.1
  assigns `constructor` and `toString` onto plain objects while it loads (the override mistake).
  `test/integration/browser/membrane-environment.ts` pins the failure; if Axios fixes it, the pin
  fails and this note goes. The shipped full-SDK bundles fail in that host too.

## Module-specific rules

- **Do:** implement behavior shared by both platforms in `src/request/transport.ts`, and keep the
  platform modules to what genuinely differs. Add or extend tests on both sides
  (`node-transport.ts` and `browser-transport.ts`, plus the real-browser harness).
- **Do:** keep the SDK option vocabulary stable. New options follow the existing names, and no Axios
  option name or type becomes part of the public surface.
- **Do:** resolve a `statusCode: 0` response with a plain `Error` for any transport-level failure,
  including new ones.
- **Do:** copy `options.interceptors` before reordering it.
- **Do not:** reject from the transport for a network failure, or convert a status into an error
  here. That belongs to the parent's `HttpStatusInterceptor`.
- **Do not:** configure global Axios defaults, register Axios interceptors, or choose an adapter.
- **Do not:** add retry, backoff, or circuit-breaking to this module. It performs exactly one
  dispatch per call by design.
- **Do not:** add an ES-module-only runtime dependency to the Node path.
- **Do not:** import from the parent's entry point (`src/index.ts`). This module uses only the
  parent's leaf modules (`lib/detect`, `lib/interceptor`, `progress-event`, `types`), so no file-level
  cycle exists.

## Key design trade-off

| Chosen trade-off                                                                    | Preserved invariant or benefit                                                                                     | Cost or limitation                                                                                                              | Decision evidence                                       |
| ----------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------- |
| The transport resolves a synthetic failure response instead of rejecting            | Rejection originates in exactly one place, so every failure reaches `onResponseError` handlers uniformly             | A resolved promise may carry a failure, so no code may treat "resolved" as "succeeded"                                          | `src/request/transport.ts`                              |
| Select the platform module at build time via the `browser` field rather than at runtime | Browser bundles exclude Node-only code — the cookie helpers and Axios's Node adapter — keeping the shipped bundle smaller | The two platform modules can diverge without any test failing on the platform being developed on                                | `package.json`, `test/integration/browser/bundle-resolution.ts` |
| Keep the `request` option vocabulary behind a façade over Axios                    | One public API across platforms with no caller changes; a maintained HTTP client underneath                         | The façade must suppress or override many Axios defaults, and `request` options outside the kept set no longer apply             | `src/request/transport.ts`, `docs/adr/0003-axios-facade-replaces-request.md` |
| Expose `options.request` as a transport escape hatch                                | A consumer can route over a channel this package does not know about, such as `postMessage` to a parent frame        | The result is unvalidated — it bypasses the transport while still flowing through the response interceptor phase               | `src/request/index.ts`                                  |
| Reverse the response phase with a copy of the interceptor array                     | Proper nesting: the outermost interceptor sees the request first and the response last                               | An array copy per request, and a subtle bug waiting for anyone who removes the `.slice()`                                       | `src/request/index.ts`                                  |
| Share the request phase but not the response phase with `prepareFetchOptions`        | Metrics can build a request now and send it later while still getting interceptor-applied headers                    | Two paths with different failure semantics; the prepared path never produces an `HttpError`                                     | `src/request/utils.ts`                                  |

## Verification

| Requirement or invariant | Test level          | Positive evidence                                                       | Negative or boundary evidence                                    | Gap                                                                             |
| ------------------------ | ------------------- | ------------------------------------------------------------------------- | ------------------------------------------------------------------- | --------------------------------------------------------------------------------- |
| `MOD-001`                | Unit + Integration  | `test/unit/spec/characterization/request/pipeline.ts`                     | `test/integration/node/request.ts` (url normalized)               | none                                                                              |
| `MOD-002`                | Unit                | `test/unit/spec/characterization/request/pipeline.ts`                     | none found                                                          | Pre-supplied headers are not asserted to survive                                   |
| `MOD-003`                | Unit                | `test/unit/spec/characterization/request/pipeline.ts`                     | `test/unit/spec/characterization/request/pipeline.ts` (caller emitters replaced) | none                                                                |
| `MOD-004`                | Unit                | `test/unit/spec/characterization/request/pipeline.ts`                     | none found                                                          | none                                                                              |
| `MOD-005`                | Unit + Integration + Browser | `test/unit/spec/request/index.ts`, `test/integration/node/custom-transport.ts`, `test/integration/browser/request.ts` (custom transport) | `test/unit/spec/request/index.ts` (built-in transport not called)   | none                                                                              |
| `MOD-006`                | Unit                | `test/unit/spec/characterization/request/pipeline.ts`                     | `test/unit/spec/characterization/request/pipeline.ts` (recovery in onResponseError) | none                                                           |
| `MOD-007`                | Unit + Integration  | `test/unit/spec/characterization/request/pipeline.ts`                     | `test/integration/node/interceptor.ts`                              | none                                                                              |
| `MOD-008`                | Unit                | `test/unit/spec/request/utils.ts`                                         | `test/unit/spec/request/utils.ts` (caller headers preserved)        | none                                                                              |
| `MOD-009`                | Unit                | `test/unit/spec/characterization/request/pipeline.ts` (GET, HEAD)     | none found                                                          | none                                                                              |
| `MOD-010`                | Unit                | `test/unit/spec/request/utils.ts`                                         | none found                                                          | none                                                                              |
| `MOD-011`                | Unit                | `test/unit/spec/characterization/request/node-transport.ts`               | none found                                                          | none                                                                              |
| `MOD-012`                | Unit + Integration  | `test/unit/spec/characterization/request/node-transport.ts`, `test/integration/node/request.ts` | `test/unit/spec/characterization/request/node-transport.ts` (rejected jar objects) | none                                      |
| `MOD-013`                | Unit + Browser      | `test/unit/spec/characterization/request/node-transport.ts`, `test/unit/spec/characterization/request/browser-transport.ts` | `test/integration/browser/request.ts` (ArrayBuffer falls back to application/octet-stream) | none                 |
| `MOD-014`                | Unit + Browser      | `test/unit/spec/characterization/request/node-transport.ts`, `test/unit/spec/characterization/request/browser-transport.ts` | `test/integration/browser/request.ts` (CORS-blocked and refused requests) | none                                          |
| `MOD-015`                | Unit + Browser      | `test/unit/spec/characterization/request/node-transport.ts` (chunked, NaN total) | `test/integration/browser/request.ts`                     | none                                                                              |
| `MOD-016`, `MOD-017`, `MOD-019`, `MOD-021`, `MOD-024` | — | Superseded                                              | —                                                                   | See the replacing requirements                                                     |
| `MOD-018`                | Unit + Browser      | `test/unit/spec/characterization/request/browser-transport.ts`, `test/unit/spec/request/platform.browser.ts` | `test/integration/browser/request.ts` (ArrayBuffer, Blob bodies) | none                                                        |
| `MOD-020`                | Unit                | `test/unit/spec/characterization/request/browser-transport.ts` (bound and unbound methods), `test/unit/spec/characterization/request/node-transport.ts` | `test/integration/browser/frozen-environment.ts` (frozen hosts) | none           |
| `MOD-022`                | Unit                | `test/unit/spec/characterization/request/node-transport.ts`, `test/unit/spec/characterization/request/browser-transport.ts` | `test/unit/spec/characterization/request/node-transport.ts` (logger without debug) | none                     |
| `MOD-023`                | Browser             | `test/integration/browser/bundle-resolution.ts`                           | `test/integration/browser/bundle-resolution.ts` (Node-only packages excluded) | none                                                                  |
| `MOD-025`                | Unit + Browser      | `test/unit/spec/characterization/request/node-transport.ts`, `test/unit/spec/characterization/request/browser-transport.ts` | `test/unit/spec/request/platform.browser.ts` (non-Latin-1 failure) | none                                         |
| `MOD-026`                | Unit + Browser      | `test/unit/spec/characterization/request/browser-transport.ts`            | `test/integration/browser/request.ts` (cross-origin cookies)        | none                                                                              |
| `MOD-027`                | Unit + Integration  | `test/unit/spec/characterization/request/node-transport.ts`, `test/unit/spec/characterization/request/browser-transport.ts`, `test/unit/spec/request/query-string.ts` | `test/integration/node/request.ts`, `test/integration/browser/request.ts` | Combined `form`/`formData`/`body` precedence is not asserted |
| `MOD-028`                | Unit                | `test/unit/spec/characterization/request/node-transport.ts`, `test/unit/spec/characterization/request/browser-transport.ts` | Invalid and empty bodies in both suites                  | none                                                                              |
| `MOD-029`                | Unit                | `test/unit/spec/characterization/request/node-transport.ts`               | Loop and limit cases in the same suite                              | none                                                                              |
| `MOD-030`                | Unit                | `test/unit/spec/characterization/request/node-transport.ts`, `test/unit/spec/characterization/request/browser-transport.ts` | none found                                         | none                                                                              |
| `MOD-031`                | Unit                | `test/unit/spec/characterization/request/node-transport.ts`               | `test/unit/spec/characterization/request/node-transport.ts` (jar through an http proxy still works) | Environment proxies are not detectable                |
| `MOD-032`                | Unit                | `test/unit/spec/characterization/request/node-transport.ts` (no default headers, 5xx resolves) | `test/unit/spec/characterization/request/browser-transport.ts` | Untouched global Axios configuration and interceptors are not asserted |
| `MOD-033`                | Unit                | `test/unit/spec/characterization/request/node-transport.ts` (proxy, agent, TLS, gzip) | none found                                              | `User-Agent` absence is not asserted; `Accept-Encoding` is |
| `MOD-034`                | Browser             | `test/integration/browser/frozen-environment.ts`, `test/integration/browser/membrane-environment.ts` | `test/integration/browser/membrane-environment.ts` (frozen-before-load pin) | Salesforce org not exercised |

**Coverage.** Since W06 both platforms are exercised by Jest: the Node characterization suite
against local HTTP, HTTPS, and proxy servers; the browser characterization suite running Axios's
browser build over a recording XHR; and the real-browser harness in Chrome, Edge, Firefox, WebKit,
and Safari for both shipped bundles, three levels of frozen objects, and a near-membrane sandbox.
The gaps the September assessment found for `MOD-009`, `MOD-017`, and `MOD-020` to `MOD-024` are
now covered or superseded. Remaining gaps: combined payload precedence (`MOD-027`), environment
proxies with a jar (`MOD-031`), a Salesforce org (`MOD-034`), and the previous browser majors
(G3, a known gap recorded in [ADR-0003](../../../docs/adr/0003-axios-facade-replaces-request.md)).

Independent semantic validation has not run on this revision; the `codex` pass of 2026-09-23
applied to the transports this revision replaces.
