---
type: Module Spec
title: 'http-core package surface specification'
description: Responsibilities, boundaries, design, invariants, and verification for the @webex/http-core package surface.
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

# http-core package surface

This source-local document at `src/docs/README.md` owns the stable specification for the
**`@webex/http-core` package surface**: client construction, the interceptor extension contract, the
HTTP error taxonomy, the progress payload, MIME detection, and the published SDK types.

Request execution itself belongs to the `src/request` sub-module and is specified there; this
document references it by contract rather than restating it.

Related context: [repository architecture](../../docs/architecture.md) ·
[documentation index](../../docs/index.md) · [agent instructions](../../AGENTS.md) ·
[specification registry](../../docs/specs/README.md)

## Metadata

| Field             | Value                                                                    |
| ----------------- | ------------------------------------------------------------------------- |
| Owner             | Cisco Webex for Developers                                                |
| Source path       | `src`                                                                     |
| Resource kind     | Package surface module                                                    |
| Status            | Active                                                                    |
| Last verified     | 2026-12-01                                                                |
| Module id         | `src`                                                                     |
| Parent spec       | —                                                                         |
| Doc kind          | Module spec                                                               |
| Coverage score    | 100% (15/15; critical 8/8) assessed 2026-12-02 with the W12 delta applied; characterization baseline `test/unit/spec/characterization/src`. Promotion to `Specced` waits for independent validation (W13 gate) |
| Validation status | not-run; reconciled through the owner-reviewed W06, W07, W09, and W12 deltas. The `codex` pass of 2026-09-23 (pass-with-warnings) applied to the JavaScript sources this revision replaces; the next independent validation is a W13 release gate. Identifiers such as CB-03 or W06-7 are defined in [ADR-0003](../../docs/adr/0003-axios-facade-replaces-request.md) |

## Applicability

| Condition ID                         | Status     | Evidence or reason                                                                                     | Owned section                 |
| ------------------------------------ | ---------- | -------------------------------------------------------------------------------------------------------- | ----------------------------- |
| `module.has_tiers`                   | N/A        | The repository assigns no operational or review tiers                                                   | Tier                          |
| `module.has_ui`                      | N/A        | No components or rendering; the module is a transport library                                           | UI use-case flow              |
| `module.crosses_service_boundaries`  | Applicable | The exported clients issue network requests through `src/request/index.ts`                              | Cross-boundary use-case flow  |
| `module.holds_client_state`          | N/A        | No state store; `src/index.ts` builds clients by currying, holding no mutable state between calls        | Client state model            |
| `module.enforces_domain_rules`       | N/A        | No domain entities or invariants; payloads are opaque to this module                                    | Business rules and invariants |
| `module.is_concurrent_async` | Applicable | The request, protoprepareFetchOptions, setTimingsAndFetch, and detect exports are promise-returning; `src/request/utils.ts` and `src/lib/detect.ts` are async and `src/index.ts` wraps fetch | Concurrency and reactive flow |
| `module.owns_persistence`            | N/A        | No store, schema, or migration                                                                          | Data, schema, and migration   |
| `module.stateful_transitions`        | N/A        | Stateless per call; no lifecycle to transition through                                                  | State machine                 |
| `module.exposes_wire_protocol`       | N/A        | Speaks standard HTTP; defines no protocol or binary format of its own                                   | Protocol and wire format      |
| `module.ui_multi_screen` | N/A | Gated by module.has_ui, which is N/A | UI flow |
| `module.large_data_model` | N/A | Gated by module.owns_persistence, which is N/A | Data model |
| `module.returns_caller_errors`       | Applicable | `src/interceptors/http-status.ts` rejects with subtypes from `src/http-error-subtypes.ts`               | Caller-visible failure modes  |
| `module.module_specific_conventions` | Applicable | Subtypes are added through the factory in `src/http-error-subtypes.ts`; injected options are hidden in `src/index.ts` | Module-specific rules |
| `module.published_package` | Applicable | `package.json` declares main, types, browser, and deploy:npm | Export stability |
| `module.embedded_in_host`            | N/A        | Consumed as a dependency, not mounted into a host                                                        | Host integration and theming  |
| `module.has_design_tradeoff`         | Applicable | Curried client construction and failure-as-response normalization are both non-obvious                   | Key design trade-off          |
| `module.has_submodules` | Applicable | `src/request/index.ts` roots a child module that owns its own specification | Sub-modules |

## Evidence register

| Evidence                                     | What it establishes                                                                            |
| -------------------------------------------- | ------------------------------------------------------------------------------------------------ |
| `src/index.ts`                               | The export surface, curried client construction, default options, and the `fetch` helpers      |
| `src/types.ts`                               | The SDK option and response types the package publishes                                         |
| `src/http-error.ts`                          | `HttpError` body parsing, message extraction, non-enumerable response metadata, and the explicit base name |
| `src/http-error-subtypes.ts`                 | The subtype tree, the status-to-class map, explicit subtype names, and `select()` category fallback |
| `src/interceptors/http-status.ts`            | Where a failing status becomes a rejection, and the two 404 bodies that do not                 |
| `src/lib/interceptor.ts`                     | The interceptor extension contract and the verbose-logging gate                                |
| `src/lib/detect.ts`                          | Accepted buffer types, the Blob shortcut, and the octet-stream fallback                        |
| `src/lib/exception.ts`                       | The typed re-export of `@webex/common`'s `Exception`, which keeps that untyped package out of the declarations |
| `src/progress-event.ts`                      | The readonly progress payload and the `lengthComputable` rule                                  |
| `package.json`                               | Published entry points and declarations, the browser swap, dependencies, and every command      |
| `test/unit/spec/characterization/src/client.ts` | Calling conventions, hidden keys, `json` normalization, logger resolution, defaults merging, the end-to-end status contract, and `HttpError` metadata |
| `test/unit/spec/characterization/src/errors-and-helpers.ts` | The subtype tree, `select()`, message parsing, `HttpStatusInterceptor`, the `Interceptor` base, `ProgressEvent`, and `detect()` |
| `test/integration/node/http-error.ts`, `test/integration/browser/http-error.ts` | Subtype existence, status mapping, `select()`, message parsing, and subtype names in minified bundles |
| `test/integration/node/progress-event.ts`, `test/integration/browser/progress-event.ts` | Progress payload fields and computability                                    |
| `test/integration/node/interceptor.ts`       | `logOptions` delegating to the resolved logger                                                 |
| `test/integration/node/request.ts`, `test/integration/browser/request.ts` | End-to-end behavior including the network-error-to-`NetworkOrCORSError` path   |
| `test/unit/spec/index.ts`                    | `protoprepareFetchOptions` output shape and `setTimingsAndFetch` timing writes                 |
| `test/unit/spec/interceptors/http-status.ts` | Both redirect passthroughs and both matching rejections                                        |
| `test/declarations/consumer.ts`              | A strict consumer of the published declarations, compiled as a browser and as a Node project   |

## Purpose and boundary

- **Responsibility:** present one HTTP client API to the rest of the SDK, and own everything about
  that API except the act of sending a request — client construction and defaults, the extension
  point consumers plug into, the error types they catch, the payload shapes they observe, and the
  TypeScript declarations that describe them.
- **In scope:** the exported surface of `src/index.ts`; the SDK types in `src/types.ts`; the
  `HttpError` taxonomy and its parsing; the `Interceptor` base class; status-to-error conversion;
  `ProgressEvent`; and MIME detection.
- **Out of scope:** request execution, interceptor chain folding, and the transport façade over
  Axios. Those belong to [`src/request`](../request/docs/README.md) and are referenced here as the
  `http-core-request-transport` contract. Authentication token acquisition, retry policy, and
  correlation headers are all owned by consuming packages through interceptors.
- **Consumers:** `@webex/webex-core`, `@webex/internal-plugin-device`,
  `@webex/internal-plugin-encryption`, `@webex/internal-plugin-scheduler`, `@webex/test-users`, and
  `@webex/helper-image`, each declaring the dependency in its own `package.json`.

## Structure and key files

| Path                              | Responsibility                                                                                                     |
| --------------------------------- | -------------------------------------------------------------------------------------------------------------------- |
| `src/index.ts`                    | Package entry point. Curries `protorequest` into `defaults` and `request`, hides noisy option keys from logs, resolves the logger, and exports the public surface and SDK types |
| `src/types.ts`                    | SDK types: `HttpRequestOptions`, `HttpResponse`, headers, auth, form-data values, logger, and `CustomTransport`. No Axios type appears in them |
| `src/http-error.ts`               | `HttpError` base: parses a response body into a message and attaches response metadata non-enumerably                |
| `src/http-error-subtypes.ts`      | Builds the subtype tree onto the base class, names each subtype explicitly, and installs the `select()` status resolver. Authoritative for error identity |
| `src/interceptors/http-status.ts` | The one place a response becomes a rejection. Also encodes the two 404 bodies treated as successes                  |
| `src/lib/interceptor.ts`          | The `Interceptor` base class: four pass-through lifecycle hooks, the `logOptions` helper, and an abstract `create()` |
| `src/lib/detect.ts`               | MIME detection for `Blob`, `ArrayBuffer`, and `Uint8Array` inputs                                                    |
| `src/lib/exception.ts`            | Re-exports `Exception` from `@webex/common` with a local constructor type; `HttpError` extends it                    |
| `src/progress-event.ts`           | Constructs the readonly progress payload emitted during upload and download                                          |
| `src/request/index.ts` | Entry point of the `src/request` child module — see [Sub-modules](#sub-modules) |

Every source is TypeScript, type-checked under `strict` by `test:types` (with `typings/` supplying
types for the JavaScript-only `@webex/common`) and compiled by Babel.

## Sub-modules

| Sub-module    | Responsibility                                                                             | Specification                |
| ------------- | -------------------------------------------------------------------------------------------- | ---------------------------- |
| `src/request` | Applies the interceptor chain around the Axios transport façade and emits progress events     | `src/request/docs/README.md` |

`src/request` provides the `http-core-request-transport` contract, which this module requires. Its
transport, option translation, and failure normalization are specified in
[its own document](../request/docs/README.md) and are not restated here.

## Public surface

| Surface | Contract | Consumer | Compatibility commitment | Source |
| --- | --- | --- | --- | --- |
| `request` | `http-core-sdk` | All SDK plugins | Primary client. Pre-applied with `json: true` and a default `HttpStatusInterceptor` | `src/index.ts` |
| `defaults` | `http-core-sdk` | Plugins building own clients | Curried factory; `defaults(options)` returns a new request function | `src/index.ts` |
| `protoprepareFetchOptions` | `http-core-sdk` | Metrics submission paths | Curried; runs request interceptors and returns fetch-ready options without sending | `src/index.ts` |
| `setTimingsAndFetch` | `http-core-sdk` | Metrics submission paths | Stamps `$timings.requestStart`/`networkStart` with the current time, then calls `fetch` | `src/index.ts` |
| `Interceptor` | `http-core-sdk` | Plugins adding interceptors | Extension base class; the four hook names are a stable contract | `src/lib/interceptor.ts` |
| `HttpStatusInterceptor` | `http-core-sdk` | Plugins overriding defaults | Accepts a custom error constructor via `options.error` or `options.ErrorConstructor` | `src/interceptors/http-status.ts` |
| `HttpError` | `http-core-sdk` | Every caller handling errors | Base class plus the full subtype tree and `select()`, attached as static members | `src/http-error.ts` |
| `ProgressEvent` | `http-core-progress-events` | Progress subscribers | Readonly `loaded`, `total`, `lengthComputable` | `src/progress-event.ts` |
| `detect` | `http-core-sdk` | Callers detecting MIME types | `async`; accepts `Blob`, `ArrayBuffer`, or `Uint8Array` | `src/lib/detect.ts` |
| SDK types (`HttpRequestOptions`, `HttpResponse`, and related) | `http-core-sdk` | TypeScript consumers | Type-only exports; no Axios type is part of them | `src/types.ts` |

Every row routes to a stable contract id in `contract_catalog.definitions`. This module provides
`http-core-sdk` and `http-core-progress-events`; it requires
`http-core-request-transport`, `webex-common-sdk`, and `node-cookie-jar` (type only), all recorded in
the Dependencies table below.
The repository-wide index of the same ids is
[Public and consumer surfaces](../../docs/architecture.md#public-and-consumer-surfaces).

Exact signatures stay in the native source declared by `package.json`. Since W06 the package
publishes TypeScript declarations (`types`: `dist/types/index.d.ts`, emitted by `build:src`), so
consumers can read the surface from a `.d.ts` as well as from the source. They name no Axios,
lodash, or `@webex/common` type; their only host types are `Blob` and `Response`, which both the DOM
library and `@types/node` declare, and the `jar` option names `tough-cookie`'s `CookieJar`. A project
with only `@types/node` or only the DOM library therefore compiles them without `skipLibCheck`;
`test:declarations` checks that. The `request/*.d.ts` files are emitted too, but nothing reachable
from `index.d.ts` imports them.

## Dependencies

| Dependency                              | Why it is required                                                             | Failure behavior                                                        |
| --------------------------------------- | -------------------------------------------------------------------------------- | -------------------------------------------------------------------------- |
| `src/request` (`http-core-request-transport`) | Executes the request the curried client builds, through Axios               | Its promise is returned unchanged; failures surface as a `statusCode: 0` response |
| `@webex/common` (`Exception`, `webex-common-sdk`) | Base class `HttpError` extends, through `src/lib/exception.ts`, providing SDK-wide error serialization | A load-time dependency; failure would prevent the module from importing      |
| `file-type`                             | Buffer MIME detection in `src/lib/detect.ts`                                     | An unrecognized buffer yields `application/octet-stream` rather than an error |
| `lodash`                                | `curry`, `defaults`, `assign`, `get`, `isString`, `pick`, `isNumber`, `isNil`, `isObject` across the module | Load-time dependency                                   |
| `tough-cookie` (`node-cookie-jar`, type only) | `CookieJar`, the type of a caller-owned `jar` in `HttpRequestOptions`          | Type-only import; nothing is loaded at run time by this module           |

## Requirements

| ID        | WHAT                                                                                                                    | WHY                                                                                                     | Source evidence                   | Test or example evidence                          | Assumptions or gaps                                            | Confidence |
| --------- | ------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------- | --------------------------------- | ------------------------------------------------- | -------------------------------------------------------------- | ---------- |
| `MOD-001` | `request` is `protorequest` pre-applied with `json: true` and one `HttpStatusInterceptor`                                | Gives every SDK caller JSON handling and typed errors without configuring anything                       | `src/index.ts`                    | `test/integration/node/request.ts`, `test/unit/spec/characterization/src/client.ts` | none                         | Present    |
| `MOD-002` | `defaults(options)` returns a new client function with those options merged underneath per-call options                   | Lets a plugin layer its own defaults without re-implementing the pipeline                                | `src/index.ts`                    | `test/unit/spec/characterization/src/client.ts`   | none                                                           | Present    |
| `MOD-003` | A string first argument of a client is treated as the URI and the next argument as the options (`request(uri, options)`; `protorequest` reads them as its second and third arguments)                                  | Matches the `request` library's calling convention so callers can migrate unchanged                      | `src/index.ts`                    | `test/unit/spec/characterization/src/client.ts`, `test/integration/node/request.ts` | none                         | Present    |
| `MOD-004` | `download`, `interceptors`, `logger`, and `upload` are redefined non-enumerable before defaults are merged                | Keeps injected services and emitters out of serialized logs of the options object                       | `src/index.ts`                    | `test/unit/spec/characterization/src/client.ts`   | none                                                           | Present    |
| `MOD-005` | `options.json` is deleted when it is neither truthy nor explicitly `false`                                                 | Distinguishes "no opinion" from an explicit opt-out so the transport's own default applies               | `src/index.ts`                    | `test/unit/spec/characterization/src/client.ts`   | none                                                           | Present    |
| `MOD-006` | The logger resolves as `options.logger`, then `this.logger`, then `console`                                                | Guarantees every request has a logger without forcing callers to supply one                              | `src/index.ts`                    | `test/unit/spec/characterization/src/client.ts` | none                     | Present    |
| `MOD-007` | An `HttpError` subtype exists for each standard status code, plus `429` and `0`                                            | Consumers branch on error class rather than parsing status codes                                         | `src/http-error-subtypes.ts`      | `test/integration/node/http-error.ts`, `test/unit/spec/characterization/src/errors-and-helpers.ts` | none          | Present    |
| `MOD-008` | `select(statusCode)` returns the exact subtype, else the category default (`400`/`500`), else the base class; for an object argument it reads `statusCode` with `??`, so `{statusCode: 0}` selects `NetworkOrCORSError` | An unmapped status still produces a meaningful class instead of a bare `Error`. Amended in W06 (CB-03): `{statusCode: 0}` previously fell through to the base class | `src/http-error-subtypes.ts` | `test/integration/node/http-error.ts`, `test/unit/spec/characterization/src/errors-and-helpers.ts` | none | Present |
| `MOD-009` | `4xx` subtypes descend from `BadRequest`, `5xx` from `InternalServerError`, and `NetworkOrCORSError` from the base         | Lets a caller catch a whole class of failures with one `instanceof`                                      | `src/http-error-subtypes.ts`      | `test/unit/spec/characterization/src/errors-and-helpers.ts` | none                                                   | Present    |
| `MOD-010` | `parse()` extracts a message from the body by scanning `errorKeys`, recursing into nested objects, and stringifying otherwise | Webex services report errors under several different key names                                       | `src/http-error.ts`               | `test/integration/node/http-error.ts`, `test/unit/spec/characterization/src/errors-and-helpers.ts` | none          | Present    |
| `MOD-011` | When no message can be extracted, `defaultMessage` is used                                                                 | An error is never constructed with an empty message                                                      | `src/http-error.ts`               | `test/integration/node/http-error.ts`             | none                                                           | Present    |
| `MOD-012` | Response metadata is attached to the error as non-enumerable properties; `url` and `method` come from the response on both platforms, while `httpVersion`, `rawHeaders`, `trailers`, `rawTrailers`, and `socket` keep their defaults because responses are plain objects | Keeps full diagnostics reachable without making errors serialize enormous payloads. Amended in W06 (P7, W05 §7.2): Node responses were `IncomingMessage`s with an empty `url` and null `method`, and no consumer reads the dropped fields | `src/http-error.ts` | `test/unit/spec/characterization/src/client.ts` | none | Present |
| `MOD-013` | `HttpStatusInterceptor.onResponse` resolves below `400` and rejects at or above it with the selected subtype               | Centralizes status-to-error conversion in exactly one place                                              | `src/interceptors/http-status.ts` | `test/unit/spec/interceptors/http-status.ts`, `test/unit/spec/characterization/src/client.ts` | none                 | Present    |
| `MOD-014` | A `404` carrying `body.errorCode === 2000002` or `body.code === 404100` resolves as a success                              | Those bodies are redirect instructions the caller must act on, not failures                              | `src/interceptors/http-status.ts` | `test/unit/spec/interceptors/http-status.ts`      | none                                                           | Present    |
| `MOD-015` | `HttpStatusInterceptor` uses a constructor supplied via `options.error` or `options.ErrorConstructor`, defaulting to `HttpError` | Lets a plugin substitute a richer error type while reusing the status logic                         | `src/interceptors/http-status.ts` | `test/unit/spec/characterization/src/errors-and-helpers.ts` | none                                                 | Present    |
| `MOD-016` | `Interceptor`'s four hooks default to pass-through, and `create()` throws unless overridden                                | A subclass implements only the hooks it needs, but cannot be instantiated without a factory              | `src/lib/interceptor.ts`          | `test/unit/spec/characterization/src/errors-and-helpers.ts` | none                                                 | Present    |
| `MOD-017` | `logOptions` logs only when `ENABLE_VERBOSE_NETWORK_LOGGING` is set and a logger resolves                                  | Full option dumps include headers and bodies, so they must stay off by default                           | `src/lib/interceptor.ts`          | `test/integration/node/interceptor.ts`, `test/unit/spec/characterization/src/errors-and-helpers.ts` | none         | Present    |
| `MOD-018` | `ProgressEvent` exposes readonly `loaded`, `total`, and `lengthComputable`, the last true only when both are numbers, neither is `NaN`, and `total > 0` | Mirrors the browser `ProgressEvent` so callers write one handler for both platforms | `src/progress-event.ts`           | `test/integration/node/progress-event.ts`, `test/unit/spec/characterization/src/errors-and-helpers.ts` | none   | Present    |
| `MOD-019` | `detect()` rejects anything that is not a `Blob`, `ArrayBuffer`, or `Uint8Array`; returns `blob.type` for a `Blob`; falls back to `application/octet-stream` | Content-type inference must never guess wrongly or throw on an unknown format            | `src/lib/detect.ts`               | `test/unit/spec/characterization/src/errors-and-helpers.ts`, `test/integration/browser/request.ts` | Gap (CB-09, open): in browsers `detect()` throws for `ArrayBuffer` and `Uint8Array` because `file-type` 16 needs a global `Buffer`; the transport then sends `application/octet-stream` | Present |
| `MOD-020` | `protoprepareFetchOptions` runs the request-interceptor chain and returns fetch-ready options without sending              | Metrics paths need to build a request now and send it later                                              | `src/index.ts`                    | `test/unit/spec/index.ts`, `test/unit/spec/characterization/src/client.ts` | none                                      | Present    |
| `MOD-021` | `setTimingsAndFetch` overwrites `$timings.requestStart` and `networkStart` with the current time, then calls `fetch`       | Timings captured when options were built would misreport latency at send time                            | `src/index.ts`                    | `test/unit/spec/index.ts`, `test/unit/spec/characterization/src/client.ts` | none                                      | Present    |
| `MOD-022` | `HttpError` and every subtype built by `makeSubTypes` define `name` explicitly, so `error.name` is the source class name even in minified bundles | Consumers and logs read `error.name`; minifiers rename classes (CB-10) | `src/http-error.ts`, `src/http-error-subtypes.ts` | `test/integration/browser/http-error.ts`, `test/unit/spec/characterization/src/errors-and-helpers.ts` | A custom base class passed to `makeSubTypes` names only its subtypes, not itself | Present |
| `MOD-023` | The package publishes TypeScript declarations (`types`: `dist/types/index.d.ts`, emitted by `build:src`) for its exports and SDK types. They name no Axios, lodash, or `@webex/common` type and no host type beyond `Blob` and `Response`, which the DOM library and `@types/node` both declare. They type `request` and `defaults` clients by SDK interfaces that accept `(options)` and `(uri, options)`, with a response body generic defaulting to `unknown`, and `protoprepareFetchOptions` by one that accepts options only | TypeScript consumers get a checked surface, the transport library stays replaceable (D14), and browser-only and Node-only TypeScript projects compile the declarations without `skipLibCheck` (W08) | `package.json`, `src/types.ts`, `src/index.ts`, `src/lib/exception.ts` | `tsconfig.json`, `test/declarations/consumer.ts`, `test/declarations/tsconfig.json`, `test/declarations/tsconfig.node.json` | Checked with TypeScript 4.9.5 only | Present |

## Design overview

The module is organized around a single idea: **the options object is the program.** There is no
client class and no connection state. `src/index.ts` curries `protorequest`, so a "client" is a
function with an options object already bound to it. `request` is that same function with the
package's own defaults applied; `defaults()` is the public way to make another one.

Three consequences follow. Configuration is merged with `lodash.defaults`, which fills absent keys
only — a per-call option always wins over a client default. There is nothing to construct or tear
down. And because the same object is threaded through interceptors and the transport and is mutated
along the way, `src/index.ts` takes explicit care to mark `download`, `interceptors`, `logger`, and
`upload` non-enumerable before anything can serialize it.

**Error identity is built, not declared.** `src/http-error-subtypes.ts` exports a function that
constructs the subtype classes, names them explicitly, and assigns them onto whatever base it is
given, keyed by both status code and class name. `src/http-error.ts` calls it on `HttpError` at
module load and re-exposes it as `HttpError.makeSubTypes`, so a consumer can build a parallel tree on
its own base class and hand it to `HttpStatusInterceptor` through `options.error`. That is the
mechanism behind `MOD-015`, and it is why the taxonomy lives in a factory rather than in static class
declarations; the TypeScript statics on `HttpError` only describe what the factory installs.

**Message extraction is deliberately forgiving.** `parse()` in `src/http-error.ts` accepts a string
body, a parsed object, or a string containing JSON, and searches a fixed list of candidate keys —
`error`, `errorString`, `response`, `errorResponse`, `message`, `msg` — recursing when the winning
candidate is itself an object. Webex services do not agree on one error-body shape, so the module
absorbs that variance rather than pushing it onto every caller.

Browser requests go through Axios's own XHR adapter. The vendored `naugtur/xhr` fork that
[ADR-0001](../../docs/adr/0001-fork-xhr-for-frozen-object-environments.md) introduced was removed in W07;
[ADR-0002](../../docs/adr/0002-axios-xhr-adapter-replaces-xhr-fork.md) records why, and that the frozen-host
evidence was emulated rather than taken from a Salesforce org.

## Data flow and sequence coverage

The transport is HTTP, reached through a promise-returning function call. This module has three
distinct operation groups, which differ in actors and outcome and so are diagrammed separately:
client construction, error conversion, and the prepared-options path used for metrics.

| Operation group        | Entry and outcome                                                                     | Diagram or evidence               | Failure and recovery coverage                                          |
| ---------------------- | ----------------------------------------------------------------------------------------- | --------------------------------- | ------------------------------------------------------------------------ |
| Client construction    | `defaults(opts)` or `request(opts)` → a promise for a response                            | Diagram below                     | Defaults merging cannot fail; downstream failures surface as responses    |
| Error conversion       | A response reaches `HttpStatusInterceptor` → resolve, or reject with a typed subtype       | Diagram below                     | Covers `< 400`, the two 404 redirect bodies, `>= 400`, and `statusCode: 0` |
| Prepared fetch options | `protoprepareFetchOptions(opts)` → fetch-ready options; later `setTimingsAndFetch` sends   | Diagram below                     | Request-interceptor rejection propagates; no send is attempted            |

**Client construction and dispatch**

```mermaid
sequenceDiagram
  participant C as Caller
  participant I as src/index.ts
  participant R as src/request (child module)
  C->>I: request(options) or defaults(base)(options)
  I->>I: normalize string URI form
  I->>I: hide download/interceptors/logger/upload from enumeration
  I->>I: merge defaults, drop ambiguous json, resolve logger
  I->>R: _request(options)
  R-->>I: Promise<response>
  I-->>C: Promise<response>
```

**Error conversion**

```mermaid
sequenceDiagram
  participant R as response
  participant H as HttpStatusInterceptor
  participant S as HttpError.select
  participant C as Caller
  R->>H: onResponse(options, response)
  alt statusCode < 400
    H-->>C: resolve(response)
  else 404 with errorCode 2000002 or code 404100
    H-->>C: resolve(response)
  else statusCode >= 400
    H->>S: select(statusCode)
    S-->>H: exact subtype, else category default, else base
    H-->>C: reject(new Subtype(response))
  else statusCode 0 (network or CORS failure)
    H->>S: select(0)
    S-->>H: NetworkOrCORSError
    H-->>C: reject(new NetworkOrCORSError(response))
  end
```

**Prepared fetch options**

```mermaid
sequenceDiagram
  participant C as Caller
  participant I as src/index.ts
  participant U as src/request/utils.ts
  participant F as fetch
  C->>I: protoprepareFetchOptions(base)(options)
  I->>U: prepareFetchOptions(options)
  U-->>I: options with headers, emitters, keepalive
  I-->>C: prepared options (nothing sent)
  C->>I: setTimingsAndFetch(options)
  I->>I: stamp $timings.requestStart and networkStart
  I->>F: fetch(options.uri, options)
  F-->>C: Promise<Response>
```

## Class and component relationships

```mermaid
classDiagram
  class Exception
  class HttpError {
    +errorKeys: Array$
    +defaultMessage: string$
    +parse(res)
    +parseObject(body)
    +select(statusCode)$
    +makeSubTypes(Base)$
  }
  class BadRequest
  class InternalServerError
  class NetworkOrCORSError
  class Interceptor {
    +onRequest(options)
    +onRequestError(options, reason)
    +onResponse(options, response)
    +onResponseError(options, reason)
    +logOptions(options)
    +create()$
  }
  class HttpStatusInterceptor {
    +ErrorConstructor
    +onResponse(options, response)
  }
  class ProgressEvent {
    +loaded
    +total
    +lengthComputable
  }
  Exception <|-- HttpError
  HttpError <|-- BadRequest
  HttpError <|-- InternalServerError
  HttpError <|-- NetworkOrCORSError
  BadRequest <|-- Unauthorized
  BadRequest <|-- NotFound
  BadRequest <|-- TooManyRequests
  InternalServerError <|-- ServiceUnavailable
  InternalServerError <|-- GatewayTimeout
  Interceptor <|-- HttpStatusInterceptor
  HttpStatusInterceptor ..> HttpError : selects subtype
```

Subtypes are abbreviated; `src/http-error-subtypes.ts` is authoritative for the full tree.

## Use cases and flows

| Use case | Actor or caller              | Primary steps and outcome                                                                                              | Failure or boundary behavior                                                        | Evidence                                                              |
| -------- | ---------------------------- | ------------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------- | --------------------------------------------------------------------- |
| `UC-001` | SDK plugin                   | Call `request({uri, method})`; receive a response whose JSON body is already parsed                                      | A failing status rejects with a typed subtype instead of resolving                       | `src/index.ts`, `test/integration/node/request.ts`                    |
| `UC-002` | Plugin with its own defaults | Call `defaults({...})` once, keep the returned function, and call it per request                                          | Per-call options override client defaults; client defaults override nothing set per call | `src/index.ts`, `test/unit/spec/characterization/src/client.ts`       |
| `UC-003` | Plugin adding behavior       | Subclass `Interceptor`, implement `create()` and the needed hooks, pass it in `options.interceptors`                     | Omitting `create()` throws; unimplemented hooks pass through untouched                   | `src/lib/interceptor.ts`                                              |
| `UC-004` | Caller handling failures     | `catch` a rejection and branch with `instanceof HttpError.NotFound` or a parent such as `BadRequest`                      | An unmapped status still yields the category default, so the branch never misses         | `src/http-error-subtypes.ts`, `test/integration/node/http-error.ts`   |
| `UC-005` | Metrics submission           | Build options with `protoprepareFetchOptions`, hold them, then send later with `setTimingsAndFetch`                       | Timings are re-stamped at send so latency is measured from dispatch, not from build      | `src/index.ts`, `test/unit/spec/index.ts`                             |
| `UC-006` | Caller uploading a buffer    | Pass a binary body without a `content-type`; `detect()` resolves its MIME type and the transport sends it, on both platforms, before dispatch | An unrecognized buffer becomes `application/octet-stream`; a caller `content-type` wins. In browsers `ArrayBuffer` detection fails (`MOD-019`), so the fallback type is sent | `src/lib/detect.ts`, `src/request/transport.ts`, `test/integration/browser/request.ts` |

### Cross-boundary use-case flow

| Boundary                          | Transport           | Ordering                                                                 | Compatibility                                                               | Timeout and retry                                                                  | Recovery                                                                     |
| --------------------------------- | ------------------- | ------------------------------------------------------------------------- | ------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------ |
| SDK plugin → Webex service        | HTTP, via `src/request` (Axios) | Request interceptors run in array order; response interceptors in reverse | Option vocabulary follows the `request` library, translated onto Axios by `src/request`, so it is stable across platforms | This module sets no timeout and performs no retry; `options.timeout` is honored by the transport, and retry belongs to callers | Failures arrive as rejections carrying the full response on the error object |
| Caller → `fetch` (metrics path)   | HTTP, via `setTimingsAndFetch` | Request interceptors run at prepare time, not at send time         | Returns the raw `fetch` promise, not a normalized response                       | No timeout, no retry, and no status-to-error conversion on this path                  | The caller handles the `fetch` rejection itself                              |

The metrics path is the important asymmetry: it bypasses `HttpStatusInterceptor` entirely, so a
`4xx` there resolves rather than rejects.

## Concurrency and reactive flow

- **Execution model:** promise-based on the host event loop. There are no threads, workers, or
  background jobs. Four exports are asynchronous: `request()` and `protoprepareFetchOptions()` return
  promises created by the layer beneath them (a client without `interceptors` throws instead),
  `setTimingsAndFetch()` returns the `fetch` promise, and
  `detect()` is `async`. The rest of the public surface is synchronous — `defaults()` returns a
  function, `Interceptor.create()` and `HttpStatusInterceptor.create()` return (or throw) at once,
  `HttpError.select()` returns a class, and `ProgressEvent` and `HttpError` are constructors.
- **Ordering guarantees:** within one request, request interceptors run in array order and response
  interceptors in reverse, as folded by `src/request/utils.ts`. Across concurrent requests there is
  no ordering guarantee and none is needed — no state is shared between them.
- **Idempotency and retry:** neither is implemented here. The module retries nothing and deduplicates
  nothing; a caller that needs either owns it. This matters because `MOD-013` converts a `429` into
  a `TooManyRequests` rejection but does not act on it.
- **Shared-state protection:** none is required. Each call owns its options object and its two
  emitters. The only module-level mutable state is the subtype map installed onto `HttpError` at
  load time, which is written once and read thereafter.
- **Blocking restrictions:** interceptor hooks are awaited in sequence, so a slow hook delays every
  request that uses that interceptor. Hooks must not block the event loop.

## Caller-visible failure modes

| Condition                                     | Signal or result                                    | Caller behavior                                              | Retry or recovery                                        | Evidence                                                              |
| --------------------------------------------- | --------------------------------------------------- | ------------------------------------------------------------ | -------------------------------------------------------- | --------------------------------------------------------------------- |
| Status `>= 400` with a mapped subtype         | Rejection with that subtype, e.g. `NotFound`         | Branch on the class; read `statusCode`, `headers`, `body`     | Caller-owned; nothing is retried here                      | `src/interceptors/http-status.ts`, `test/unit/spec/characterization/src/client.ts` |
| Status `>= 400` with no exact subtype         | Rejection with the category default (`400`/`500`)    | The broader `instanceof` still matches                        | Caller-owned                                               | `src/http-error-subtypes.ts`, `test/integration/node/http-error.ts`   |
| Network, DNS, or CORS failure                 | Rejection with `NetworkOrCORSError` (`statusCode: 0`) | Treat as unreachable, not as a server response                | Caller-owned                                               | `test/integration/node/request.ts`, `test/integration/browser/request.ts` |
| `404` with a Locus or App API redirect body   | **Resolves** as a success                            | Must inspect the body and follow the redirect                 | Not a failure                                              | `test/unit/spec/interceptors/http-status.ts`                          |
| Error body in an unrecognized shape           | Message is the stringified body                      | Message remains useful, though not concise                    | None needed                                                | `src/http-error.ts`, `test/integration/node/http-error.ts`            |
| No extractable message                        | `defaultMessage` is used                             | Error is never empty                                          | None needed                                                | `src/http-error.ts`                                                   |
| `detect()` given an unsupported type          | Rejects with a plain `Error`                         | Not an `HttpError`; do not catch it with a subtype branch     | Pass a supported buffer type                               | `src/lib/detect.ts`                                                   |
| `Interceptor.create()` not overridden         | Throws at call time                                  | Fix the subclass                                              | None                                                       | `src/lib/interceptor.ts`                                              |
| A client created without `interceptors`       | Throws a `TypeError` synchronously; no promise is returned | Create clients with `interceptors`, as `request` has          | Fix the client                                             | `src/request/index.ts`, `test/unit/spec/characterization/src/client.ts` |

## Pitfalls and constraints

- **A `404` is not always a failure.** Two body shapes resolve as successes. Code that assumes every
  `404` rejects will silently mis-handle Locus and App API redirects.
- **`statusCode: 0` is not an HTTP status.** It is this module's encoding of a transport-level
  failure. Do not compare it numerically against real statuses or treat it as a server response.
- **Error subtype names are a published contract.** Consumers branch on `NotFound`,
  `TooManyRequests`, and the rest. Renaming one, removing it, or changing its parent is breaking.
- **Response metadata on an error is non-enumerable.** `Object.keys(err)` and `JSON.stringify(err)`
  will not show `statusCode`, `headers`, or `body`. Access them directly.
- **The options object is mutated in place.** `src/index.ts` rewrites the caller's object rather
  than copying it. Reusing one options object across two requests will carry state between them.
- **`ENABLE_VERBOSE_NETWORK_LOGGING` logs request bodies and headers.** The non-enumerable trick
  hides injected services, not payloads. Keep it off outside debugging.
- **The metrics path skips status-to-error conversion.** `setTimingsAndFetch` calls `fetch`
  directly, so no `HttpError` is ever produced on that path.
- **No timeout is applied by default.** The transport applies none unless the caller passes
  `options.timeout`.
- **The published declarations are a contract too.** Changing an exported type in `src/types.ts`
  or `src/index.ts` can break TypeScript consumers even when the JavaScript behavior is unchanged.

## Module-specific rules

- **Do:** add new error subtypes through the factory in `src/http-error-subtypes.ts`, registering
  them under both the numeric status and the class name, so `select()`, the named static, and the
  explicit `name` all work, and declare the new static on `HttpError` for TypeScript consumers.
- **Do:** mark any new injected-service or emitter option non-enumerable in `src/index.ts` alongside
  the existing four, or it will leak into logged option dumps.
- **Do not:** add retry, backoff, or timeout policy to this module. It converts failures into typed
  errors; reacting to them belongs to callers.
- **Do not:** reject from the transport for a network failure. Resolve a `statusCode: 0` response so
  `HttpStatusInterceptor` remains the only place rejections originate.
- **Do not:** expose an Axios type or object through the public surface or its declarations.

## Export stability

| Export or entry point      | Consumer                     | Stability | Versioning and deprecation rule                                                       | Declaration or API report |
| -------------------------- | ---------------------------- | --------- | ---------------------------------------------------------------------------------------- | ------------------------- |
| `request`                  | All consuming SDK packages   | Stable    | Signature follows the `request` library convention; removing an option shape is breaking | `package.json`            |
| `defaults`                 | Plugins building own clients | Stable    | Must keep returning a callable client, not a configuration object                        | `package.json`            |
| `HttpError` and subtypes   | Every error-handling caller  | Stable    | Class names and parents are contract; add subtypes freely, never rename or reparent      | `package.json`            |
| `Interceptor`              | Plugins adding interceptors  | Stable    | The four hook names and `create()` are contract; adding an optional hook is compatible   | `package.json`            |
| `HttpStatusInterceptor`    | Plugins overriding defaults  | Stable    | Both `options.error` and `options.ErrorConstructor` are accepted and must stay accepted  | `package.json`            |
| `ProgressEvent`            | Progress subscribers         | Stable    | Field names mirror the browser API; changing them breaks shared handlers                 | `package.json`            |
| `detect`                   | Callers detecting MIME types | Stable    | Must stay `async` and keep the octet-stream fallback rather than throwing                | `package.json`            |
| `protoprepareFetchOptions`, `setTimingsAndFetch` | Metrics paths | Stable  | Narrow-purpose exports; `$timings` key names are relied on by metrics consumers          | `package.json`            |
| SDK types                  | TypeScript consumers         | Stable    | Adding optional fields is compatible; removing or narrowing a field is breaking          | `package.json` (types)  |
| `dist/index.js`            | npm consumers                | Stable    | The published entry point declared by `main`; `browser` swaps the platform module        | `package.json`            |

Since W06 the package publishes TypeScript declarations at `dist/types/index.d.ts`, generated by
`build:src` from the sources and checked by `test:declarations`. No API report is generated, so
review of `src/index.ts` and `src/types.ts` remains the gate for export changes.

## Key design trade-off

| Chosen trade-off                                                              | Preserved invariant or benefit                                                                                     | Cost or limitation                                                                                                              | Decision evidence                 |
| ----------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------- | --------------------------------- |
| Normalize transport failures into a `statusCode: 0` response instead of rejecting | Exactly one place creates rejections, so every failure flows through the interceptor chain and reaches `onResponseError` | `0` is not a real status; callers who compare numerically, or who log status codes, see a value HTTP never produces              | `src/interceptors/http-status.ts` |
| Build clients by currying rather than constructing a class                     | A client is a plain function — nothing to instantiate, configure, or dispose, and defaults compose by merging         | There is no object to introspect, so a client's effective configuration cannot be read back after it is built                    | `src/index.ts`                    |
| Build the error taxonomy with a factory assigned onto a base class             | A consumer can generate a parallel tree on its own base and inject it via `options.error`                             | The subtypes exist only after `makeSubTypes` runs, so their TypeScript statics are declarations that must be kept in step by hand | `src/http-error-subtypes.ts`      |
| Mirror the `request` library's option vocabulary on the public API             | One API works on both platforms, and callers migrating from that library need no changes                              | The vocabulary of a retired library is a published contract, which `src/request` must translate onto Axios                       | `package.json`, `src/types.ts`    |
| Treat two `404` bodies as successes                                            | Locus and App API redirects reach the caller intact instead of being destroyed by status handling                     | A general-purpose HTTP client carries two service-specific magic numbers, and callers must know a `404` may resolve              | `src/interceptors/http-status.ts` |

## Verification

| Requirement or invariant | Test level  | Positive evidence                                                       | Negative or boundary evidence                                     | Gap                                                                    |
| ------------------------ | ----------- | ------------------------------------------------------------------------- | -------------------------------------------------------------------- | ------------------------------------------------------------------------ |
| `MOD-001`                | Unit + Integration | `test/unit/spec/characterization/src/client.ts`, `test/integration/node/request.ts` | `test/integration/node/request.ts` (subtyped error on failure) | none                                                                    |
| `MOD-002`                | Unit        | `test/unit/spec/characterization/src/client.ts`                           | `test/unit/spec/characterization/src/client.ts` (caller options win) | none                                                                   |
| `MOD-003`                | Unit + Integration | `test/unit/spec/characterization/src/client.ts`                    | `test/integration/node/request.ts` (options.url normalized to uri) | none                                                                 |
| `MOD-004`                | Unit        | `test/unit/spec/characterization/src/client.ts`                           | none found                                                           | none                                                                     |
| `MOD-005`                | Unit        | `test/unit/spec/characterization/src/client.ts`                           | `test/unit/spec/characterization/src/client.ts` (explicit false kept) | none                                                                  |
| `MOD-006`                | Unit + Integration | `test/unit/spec/characterization/src/client.ts`                    | `test/unit/spec/characterization/src/client.ts` (console fallback) | none                                                                     |
| `MOD-007`                | Unit + Integration | `test/integration/node/http-error.ts`, `test/unit/spec/characterization/src/errors-and-helpers.ts` | `test/integration/node/http-error.ts` (network/CORS subtype) | none                                                    |
| `MOD-008`                | Unit + Integration | `test/integration/node/http-error.ts`                              | `test/unit/spec/characterization/src/errors-and-helpers.ts` ({statusCode: 0}, fallbacks) | none                                               |
| `MOD-009`                | Unit        | `test/unit/spec/characterization/src/errors-and-helpers.ts`               | none found                                                           | none                                                                     |
| `MOD-010`                | Unit + Integration | `test/integration/node/http-error.ts` (string, JSON, stringified JSON) | `test/integration/node/http-error.ts` (recursive candidates)   | none                                                                     |
| `MOD-011`                | Integration | `test/integration/node/http-error.ts`                                     | `test/integration/node/http-error.ts`                                | none                                                                     |
| `MOD-012`                | Unit        | `test/unit/spec/characterization/src/client.ts`                           | `test/unit/spec/characterization/src/errors-and-helpers.ts` (defaulted metadata) | none                                                         |
| `MOD-013`                | Unit + Integration | `test/unit/spec/interceptors/http-status.ts`                       | `test/unit/spec/characterization/src/client.ts`                      | none                                                                     |
| `MOD-014`                | Unit        | `test/unit/spec/interceptors/http-status.ts` (both redirect codes)        | `test/unit/spec/interceptors/http-status.ts` (both near-miss codes)  | none                                                                     |
| `MOD-015`                | Unit        | `test/unit/spec/characterization/src/errors-and-helpers.ts`               | none found                                                           | none                                                                     |
| `MOD-016`                | Unit        | `test/unit/spec/characterization/src/errors-and-helpers.ts` (pass-through hooks) | `test/unit/spec/characterization/src/errors-and-helpers.ts` (create() throws) | none                                                      |
| `MOD-017`                | Unit + Integration | `test/integration/node/interceptor.ts`                             | `test/unit/spec/characterization/src/errors-and-helpers.ts` (flag off) | none                                                                   |
| `MOD-018`                | Unit + Integration | `test/integration/node/progress-event.ts`                          | `test/integration/node/progress-event.ts` (computability)            | none                                                                     |
| `MOD-019`                | Unit + Browser | `test/unit/spec/characterization/src/errors-and-helpers.ts`            | `test/unit/spec/characterization/src/errors-and-helpers.ts` (unsupported input), `test/integration/browser/request.ts` (browser failure, CB-09) | Browser `ArrayBuffer`/`Uint8Array` detection fails (CB-09) |
| `MOD-020`                | Unit        | `test/unit/spec/index.ts`                                                 | none found                                                           | none                                                                     |
| `MOD-021`                | Unit        | `test/unit/spec/index.ts`                                                 | none found                                                           | none                                                                     |
| `MOD-022`                | Unit + Browser | `test/integration/browser/http-error.ts` (minified bundles)            | `test/unit/spec/characterization/src/errors-and-helpers.ts`          | none                                                                     |
| `MOD-023`                | Type check + declaration check | `tsconfig.json`, `test/declarations/consumer.ts`                | `test/declarations/consumer.ts` (its expected-error cases)            | TypeScript 4.9.5 only                                                     |

**Coverage.** The September assessment found seven requirements without tests; the
characterization suites recorded in W02 now cover all of them, and the Node and real-browser Jest
suites replaced the retired Mocha and Karma specs. The open gap is CB-09 (`MOD-019`), deliberately
deferred. W08 checked the downstream consumers, and `test:declarations` checks the published
declarations (`MOD-023`).

Independent semantic validation has not run on this revision; the `codex` pass of 2026-09-23
applied to the JavaScript sources this revision replaces.
