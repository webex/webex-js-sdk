---
type: Architecture
title: '@webex/http-core architecture'
description: Repository-wide boundaries, resources, interactions, dependencies, and cross-cutting architecture.
tags: [architecture]
---
<!-- sdd-generated-metadata
doc_kind: standing-doc
generated_from: architecture@0.3.0
generated_by: claude-code
approved_by: rarajes2@cisco.com
updated_at: 2026-12-02T09:52:42Z
validation_status: pass
-->

# @webex/http-core architecture

Canonical repository-wide architecture for the core HTTP client of the Webex JS SDK. This document
owns facts that span the package's modules. Link to the owning module, ADR, or native contract
instead of duplicating owner-local detail.

Related context: [specification registry](specs/README.md) ·
[repository agent instructions](../AGENTS.md)

## Applicability

Sections preceded by an `Include if` comment are conditional. Retain a
conditional section only when repository evidence satisfies its condition.

| Condition ID                         | Status     | Evidence or reason                                                                 | Owned section                       |
| ------------------------------------ | ---------- | ---------------------------------------------------------------------------------- | ----------------------------------- |
| `repo.owns_datastore`                | N/A        | No datastore, ORM, migration directory, or connection configuration; `package.json` declares no database dependency | Repository data and schema          |
| `repo.holds_client_state`            | N/A        | No state-store library. Per-request emitters are created in `src/request/index.ts` and discarded with the request; the Node cookie jar and its agents in `src/request/platform.ts` are transport state, not application state | Client state model                  |
| `repo.components_interact`           | Applicable | `src/index.ts` composes the interceptor chain executed in `src/request/utils.ts` around the façade in `src/request/transport.ts`, which emits progress on caller-held emitters | Dependency and interaction topology |
| `repo.domain_data_across_components` | N/A        | The package owns no domain entities; it transports caller-supplied payloads        | Object and data ownership           |
| `repo.caches_data`                   | N/A        | No cache layer, TTL, or memoization exists in `src/`; the per-jar agent map in `src/request/platform.ts` reuses connections, not data | Caching catalog                     |
| `repo.observability_convention`      | Applicable | Injectable logger plus the `ENABLE_VERBOSE_NETWORK_LOGGING` gate in `src/lib/interceptor.ts`, and the level-differentiated logging in `src/request/transport.ts` | Observability patterns              |
| `repo.deploys_to_infra`              | N/A        | Published library with no deployment descriptor, container, or runtime entry point; `package.json` exposes only build, test, and publish scripts | Runtime and infrastructure          |
| `repo.shared_base_libs`              | Applicable | ESLint, Babel, and TypeScript configuration are inherited from the workspace through `.eslintrc.js`, `babel.config.js`, and `tsconfig.json` | Shared and base libraries           |
| `repo.is_monorepo`                   | N/A        | The onboarding scope is this single package with one build root; the surrounding workspace is external context | Package map and dependencies        |
| `repo.multi_platform`                | Applicable | `package.json` swaps `src/request/platform.ts` for `src/request/platform.browser.ts` in browser builds | Platform matrix                     |
| `repo.published_package`             | Applicable | `package.json` declares `main`, `types`, `browser`, and a `deploy:npm` script        | Release and versioning              |
| `repo.embedded_in_host`              | N/A        | Consumed as a dependency, not mounted into a host application                       | Host integration and theming        |
| `repo.exposes_commands_or_artifacts` | Applicable | `package.json` declares no bin, but its scripts are the committed build, test, and publish entry points and `build:src` emits the published `dist` artifact | Commands and generated artifacts    |
| `repo.cross_repo_deps_material`      | N/A        | Every internal dependency resolves inside the same workspace; the rest are public npm packages per `package.json` | Cross-repository topology           |
| `repo.security_arch_warranted`       | Applicable | The package constructs `Authorization` headers in `src/request/transport.ts` and controls cookie credentials in `src/request/platform.ts` and `src/request/platform.browser.ts` | Security architecture               |

## Design overview

`@webex/http-core` is the single network boundary for the Webex JS SDK. Every other SDK plugin that
talks to a Webex service does so through the `request` client this package exports from
`src/index.ts`. Its architectural job is to take an options object, run it through an ordered chain
of caller-supplied interceptors, send it through one transport façade over Axios, and run the result
back through the same chain in reverse.

Four decisions shape everything else:

**The public API keeps the `request` library's vocabulary.** Option names such as `uri`, `qs`, `jar`,
`auth`, `form`, and `formData`, and the response shape (`statusCode`, `body`, lowercase `headers`),
predate this implementation and are what about sixty workspace packages use. The façade in
`src/request/transport.ts` translates them into the configuration of one private Axios instance and
normalizes the result back, so no Axios option, type, or error crosses the package boundary
([ADR-0003](adr/0003-axios-facade-replaces-request.md)).

**One façade, two platform modules.** Everything that differs between Node and browsers sits behind
`src/request/platform-types.ts`: `src/request/platform.ts` for Node (cookie agents, TLS, proxies,
Buffers, multipart) and `src/request/platform.browser.ts` for browsers (`FormData`, credentials,
native progress events, `rawRequest`). Axios picks its own adapter on each platform: its HTTP adapter
in Node and its XHR adapter in browsers ([ADR-0002](adr/0002-axios-xhr-adapter-replaces-xhr-fork.md)).

**Client configuration is built by currying, not by class construction.** `src/index.ts` curries
`protorequest` so that `defaults(options)` returns a new client with those options baked in, and the
package's own `request` export is `protorequest` pre-applied with `json: true` and a default
`HttpStatusInterceptor`. A consumer layering its own defaults gets a plain function, not an object to
configure.

**Failures are normalized into responses before they are turned into errors.** The façade never
rejects on a network failure; it resolves a synthetic response carrying `statusCode: 0` on both
platforms. Rejection happens in one place, `src/interceptors/http-status.ts`, which selects a typed
error class from the status code. Every failure — transport-level, CORS, or HTTP status — therefore
flows through the same interceptor path, so an interceptor's `onResponseError` handler sees all of
them. Only invalid input rejects directly — an unsupported `jar`, or a `qs` value that cannot be
serialized (a cycle) — and a client created without `interceptors` throws synchronously.

## Resource inventory and responsibilities

| Resource      | Kind    | Responsibility                                                                                     | Owner                        | Source                 | Detailed specification       |
| ------------- | ------- | -------------------------------------------------------------------------------------------------- | ---------------------------- | ---------------------- | ---------------------------- |
| `src`         | Module  | The package surface: client construction, SDK types, the interceptor extension contract, the HTTP error taxonomy, progress payloads, and MIME detection | Cisco Webex for Developers   | `src/index.ts`         | `src/docs/README.md`         |
| `src/request` | Module  | Request execution: applies interceptors around the Axios façade and its platform modules, and emits progress | Cisco Webex for Developers   | `src/request/index.ts` | `src/request/docs/README.md` |

Ownership is recorded from `README.md`, which names Cisco Webex for Developers as the maintainer.

## Interaction and execution flows

```mermaid
flowchart LR
  Caller[SDK plugin] -->|options| Entry["src/index.ts<br/>protorequest"]
  Entry -->|defaults applied| Pipeline["src/request/index.ts"]
  Pipeline -->|onRequest chain| Utils["src/request/utils.ts<br/>intercept"]
  Utils --> Facade["src/request/transport.ts<br/>façade"]
  Facade --> Platform{platform module}
  Platform -->|node| Node["platform.ts<br/>Axios HTTP adapter"]
  Platform -->|browser| Browser["platform.browser.ts<br/>Axios XHR adapter"]
  Node --> Response[SDK response object]
  Browser --> Response
  Response -->|onResponse chain, reversed| Status["src/interceptors/http-status.ts"]
  Status -->|status < 400| Caller
  Status -->|status >= 400 or 0| Error["typed HttpError subtype"]
  Error --> Caller
```

| From                              | To                                    | Interaction or transport  | Purpose                                                        | Failure or compatibility behavior                                              |
| --------------------------------- | ------------------------------------- | ------------------------- | -------------------------------------------------------------- | ------------------------------------------------------------------------------ |
| SDK plugin                        | `src/index.ts`                        | Function call             | Obtain a configured client or issue a request                   | Caller-supplied `options.logger` falls back to `this.logger`, then `console`    |
| `src/index.ts`                    | `src/request/index.ts`                | Import                    | Execute the request after defaults are merged                   | Propagates the returned promise unchanged                                       |
| `src/request/index.ts`            | `src/request/utils.ts`                | Function call             | Fold the interceptor chain over the options and the response    | An interceptor rejection short-circuits to the next `onRequestError` handler    |
| `src/request/index.ts`            | `src/request/transport.ts`            | Function call             | Perform the network I/O through the façade                      | Network failure resolves `statusCode: 0` rather than rejecting                  |
| `src/request/transport.ts`        | `src/request/platform.ts` or `platform.browser.ts` | Import (build-time swap) | Platform-specific options, bodies, progress, and response extras | Node-only modules never reach a browser bundle                          |
| `src/request/transport.ts`        | Axios (private instance)              | Function call             | Send the request on Axios's selected adapter                    | No Axios object leaves the façade; an `AxiosError` becomes a plain `Error` body |
| `src/request/index.ts`            | `options.request`                     | Caller-supplied function  | Let a consumer substitute its own transport entirely            | Bypasses the façade; the interceptor chain still runs                           |
| Façade                            | `options.download` / `options.upload` | EventEmitter `progress`   | Report byte progress to the caller                              | Emitters are created per request and discarded with it                          |
| `src/interceptors/http-status.ts` | Caller                                | Promise rejection         | Convert a failing status into a typed error                     | Two 404 redirect bodies resolve as successes instead                            |

## Dependency topology

| Dependency          | Type     | Used by              | Purpose                                                    | Version, failure, or fallback policy                                          |
| ------------------- | -------- | -------------------- | ---------------------------------------------------------- | ------------------------------------------------------------------------------ |
| `@webex/common`     | Internal | `src`, `src/request` | `Exception` base class for `HttpError`; `isBuffer` predicate | `workspace:*` in `package.json`; typed through `src/lib/exception.ts` and `typings/` because it ships no declarations |
| `axios`             | External | `src/request`        | The HTTP client behind the façade, on both platforms       | `1.21.1`, pinned exactly in `package.json`; private instance, no adapter override (ADR-0003) |
| `tough-cookie`      | External | `src/request` (Node); `src` (type only) | Cookie jars for `jar` and `withCredentials` in Node; its `CookieJar` type is part of the published `jar` option type on every platform | `5.1.2`, pinned; CommonJS, so Jest suites can `require()` http-core           |
| `http-cookie-agent` | External | `src/request` (Node) | HTTP(S) agents that apply a jar to every request           | `6.0.8`, pinned; one cached keep-alive agent pair per jar; a jar combined with TLS options gets uncached agents per request |
| `file-type`         | External | `src`                | MIME detection from a buffer in `src/lib/detect.ts`         | `^16.0.1`; newer releases are ES-module only; browsers fall back when detection fails (CB-09) |
| `lodash`            | External | `src`, `src/request` | Option merging, currying, and picking                       | `^4.17.21` in `package.json`                                                    |

Query strings and urlencoded forms are serialized by `src/request/query-string.ts` in the `qs`
library's default format, so http-core no longer depends on `qs`. `src` enters `src/request` through
`src/request/index.ts`; `src/request` uses only `src`'s leaf modules (`lib/detect`, `progress-event`,
`types`, `lib/interceptor`) and never the package entry `src/index.ts`, so there is no file-level
cycle. One ordering constraint is worth recording — `src/index.ts` constructs a default
`HttpStatusInterceptor` at module load, so importing the package instantiates that interceptor.

## Public and consumer surfaces

| Surface                          | Type  | Owner         | Consumers                                                             | Compatibility policy                                                                  | Source                  |
| -------------------------------- | ----- | ------------- | --------------------------------------------------------------------- | -------------------------------------------------------------------------------------- | ----------------------- |
| `http-core-sdk`                  | SDK   | `src`         | `@webex/webex-core`, `@webex/internal-plugin-device`, `@webex/internal-plugin-encryption`, `@webex/internal-plugin-scheduler`, `@webex/test-users`, `@webex/helper-image` | Published npm surface, including the TypeScript declarations in `dist/types`; export removal, error-subtype renaming, or an incompatible SDK type change is breaking | `package.json`          |
| `http-core-progress-events`      | Event | `src`         | Any caller that subscribes to `options.download` / `options.upload`    | Payload shape (`loaded`, `total`, `lengthComputable`, typed `ProgressInfo`) is a published contract: http-core's `ProgressEvent` in Node, the native XHR progress event in browsers | `src/progress-event.ts` |
| `http-core-request-transport`    | SDK   | `src/request` | `src` only                                                             | Internal; not exported from the package entry point                                      | `src/request/index.ts`  |

Exact export names and signatures stay in the native source declared by `package.json` and the
declarations it points `types` at; the owning module specification at `src/docs/README.md`
summarizes them per export. The `options.request` hook that replaces the built-in transport is part
of `http-core-sdk` (its `CustomTransport` type is exported), even though the pipeline that calls it is
the internal `http-core-request-transport`. The external contracts the package consumes (`axios-http-client`,
`node-cookie-jar`, `webex-common-sdk`) are registered in `.sdd/manifest.json`.

## Cross-cutting architecture

### Security

- Trust boundaries and identity flow: the package is the point where caller credentials become wire
  headers and cookie credentials; it makes no authorization decision. The controls at each boundary
  are listed in [Security architecture](#security-architecture).
- Sensitive surfaces and data classes: bearer tokens and Basic credentials (`options.auth`), cookies
  (`options.jar`, `options.withCredentials`), and request headers and bodies, which verbose logging
  prints.
- Encryption and secret boundaries: transport security is delegated to the platform (Node TLS, with
  the caller's `ca`/`cert`/`key`/`rejectUnauthorized` as agent options, or the browser). The package
  stores no secrets and has no key material of its own.

### Observability and operations

- Logging and correlation: every request carries an injected `options.logger`, defaulted in
  `src/index.ts` to `this.logger` and then to `console`. Correlation identifiers such as tracking ids
  are contributed by interceptors owned by consuming packages, not by this package.
- Metrics, traces, and audit signals: none are emitted by this package. Upload and download progress
  is surfaced as caller-facing events rather than as metrics.
- Ownership and operational entry points: `README.md` names Cisco Webex for Developers as maintainer.
  There is no dashboard, alert, or runbook owned inside this package.

### Quality attributes

This is a published SDK dependency, so its quality boundary is compatibility and footprint rather
than availability:

- **Cross-platform behavioral parity.** The same options produce the same observable result in Node
  and browsers. One façade carries the shared behavior; the remaining platform differences are
  listed in the platform matrix below, and the characterization suites pin both platforms.
- **Error-type stability.** Consumers branch on subtype identity from `src/http-error-subtypes.ts`.
  The taxonomy is a compatibility surface, not an implementation detail; subtype names survive
  minification (CB-10).
- **Runtime support.** `package.json` declares `engines.node >=22.0.0`; browsers are the latest two
  stable majors of Chrome, Edge, Firefox, and Safari (D02).
- **Footprint.** No numeric budget; size and memory changes are compared with the previous release
  and dispositioned (D13). Axios added about 21 KiB gzip to each shipped UMD bundle.
- No coverage or performance threshold is enforced for this package; the repository owner confirmed
  no coverage gate applies.

<!-- Include if: repository resources call, import, or exchange events with one another. [condition-id: repo.components_interact] -->

## Dependency and interaction topology

The interceptor chain is the interaction that cannot be understood from the request flow alone,
because it runs twice per request in opposite directions.

```mermaid
flowchart LR
  Options[options.interceptors] -->|forward order| OnRequest["onRequest / onRequestError"]
  OnRequest --> Facade[transport façade]
  Facade --> Reversed["interceptors.slice().reverse()"]
  Reversed -->|reverse order| OnResponse["onResponse / onResponseError"]
  OnResponse --> Caller[caller]
```

| From                       | To                                    | Kind   | Purpose                                                    | Ordering or failure boundary                                                                   |
| -------------------------- | ------------------------------------- | ------ | ---------------------------------------------------------- | ----------------------------------------------------------------------------------------------- |
| `src/request/index.ts`     | `src/request/utils.ts`                | Call   | Apply `onRequest` handlers before dispatch                  | Forward array order; a rejection routes to the next interceptor's `onRequestError`              |
| `src/request/index.ts`     | `src/request/utils.ts`                | Call   | Apply `onResponse` handlers after dispatch                  | Reverse array order, so the outermost interceptor sees the response last                         |
| `src/request/transport.ts` | `options.download` / `options.upload` | Event  | Report progress                                             | Emitted during the request; no ordering guarantee relative to the response promise               |
| `src`                      | `src/request`                         | Import | Execute requests                                            | `src/request` never imports the package entry point; it uses `src`'s leaf modules only            |

<!-- Include if: the repository has logging, metrics, tracing, or audit conventions worth standardizing. [condition-id: repo.observability_convention] -->

## Observability patterns

| Signal  | Convention or required fields                                                                                | Propagation or naming rule                                                        | Primary evidence                 |
| ------- | ------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------- | -------------------------------- |
| Logs    | Every request carries `options.logger`, defaulted when the caller passes none                                 | `options.logger`, falling back to `this.logger` then `console`                 | `src/index.ts`                   |
| Logs    | Interceptor option dumps, gated behind `ENABLE_VERBOSE_NETWORK_LOGGING`                                       | Written to the interceptor's `webex.logger`, falling back to `console`; `options.logger` is not used | `src/lib/interceptor.ts`         |
| Logs    | The façade logs request start and a successful result at `debug`, and a `>= 400` result or a transport failure at `warn`, on both platforms (P10) | Message text embeds method and URI; a logger without `debug` is skipped        | `src/request/transport.ts`       |
| Metrics | None emitted by this package                                                                                  | N/A                                                                                | `src/`                            |
| Traces  | None emitted by this package; correlation headers are added by consumer-owned interceptors                     | N/A                                                                                | `src/request/utils.ts`           |
| Audit   | None owned by this package                                                                                    | N/A                                                                                | `src/`                            |

Verbose logging prints the options object, request bodies and headers included, so the flag must
stay off outside debugging; what it leaves out is listed under
[Security architecture](#security-architecture). Without a caller logger, the `console` fallback
receives the per-request `debug` lines in Node too.

<!-- Include if: modules inherit a shared or base library stack. [condition-id: repo.shared_base_libs] -->

## Shared and base libraries

| Library                        | Inherited responsibility                                          | Consumers      | Version floor      | Compatibility rule                                                     |
| ------------------------------ | ------------------------------------------------------------------ | -------------- | ------------------ | ------------------------------------------------------------------------ |
| `@webex/eslint-config-legacy`  | Lint rules; extended by `.eslintrc.js` with `root: true`            | Both modules   | `workspace:*`      | Rule changes land workspace-wide; local `eslint-disable` marks intentional exceptions |
| `@webex/babel-config-legacy`   | Transpilation config, including TypeScript, re-exported by `babel.config.js` | Both modules | `workspace:*` | Determines the syntax the package may use, including class fields in `src/http-error.ts` |
| Workspace `tsconfig.json`      | Compiler options that `tsconfig.json` extends (`strict` on here)    | Both modules   | TypeScript 4.9.5 at the workspace root | `test:types` type-checks `src`, then the tests through `test/tsconfig.json`, which extends it; `build:src` emits the declarations with the same compiler |
| `@webex/legacy-tools`          | The `webex-legacy-tools` build behind `build:src`                     | Both modules   | `workspace:*`      | Owns the `dist/` JavaScript output layout                                |
| `@webex/common`                | `Exception` base class and the `isBuffer` predicate                 | Both modules   | `workspace:*`      | `HttpError` inherits its serialization behavior from `Exception`         |

The lint and Babel configuration packages are consumed by reference, not by copying: `.eslintrc.js`
extends the shared lint config, and `babel.config.js` re-exports the shared Babel config. Change them
upstream, not here. Tests do not inherit a shared
preset: `jest.config.js` is package-local and pins Jest 30 (`package.json`).

<!-- Include if: the repository targets multiple runtime or host platforms. [condition-id: repo.multi_platform] -->

## Platform matrix

| Platform | Shared versus platform-specific boundary                                                                                          | Entry or build                                              | Support and compatibility constraints                                                                       |
| -------- | ----------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------- |
| Node     | The pipeline and façade are shared. `src/request/platform.ts` supplies cookie agents, TLS and proxy options, Buffer bodies, and multipart through `axios.toFormData`; Axios uses its HTTP adapter | `main` in `package.json` (`dist/index.js`) | `engines.node >=22.0.0`. `jar`/`withCredentials` use a `tough-cookie` jar on cookie agents, cached with keep-alive per jar unless TLS options are given; `withCredentials` selects the shared jar even when a caller jar is passed; a jar with a caller `agent` or an explicit proxy for an https URL rejects (W06-6). Upload progress for any body |
| Browser  | Same pipeline and façade; `src/request/platform.browser.ts` supplies `FormData`, credentials, native progress events, and `rawRequest`; Axios uses its XHR adapter | `platform.browser.ts`, selected by the `browser` field in `package.json` | `jar`/`withCredentials` set XHR `withCredentials`; upload progress is registered only for PATCH, POST, and PUT, because an upload listener forces a CORS preflight. Hosts that freeze intrinsics before loading are unsupported (ADR-0002) |

The swap is declared in packaging, not chosen at runtime: `package.json` maps both
`./dist/request/platform.js` and `./src/request/platform.ts` to their `.browser` counterparts. A
bundler honoring the `browser` field therefore never includes the Node platform module or Axios's
Node build; `test/integration/browser/bundle-resolution.ts` checks both shipped bundle routes.
`process` at the package root exports `{browser: true}` for bundlers that inline it.

Because the boundary is a file swap rather than a runtime branch, a change to one platform module
that is not mirrored in the other diverges by platform without failing the tests of the platform
you happen to run.

<!-- Include if: the repository publishes a package or consumer artifact. [condition-id: repo.published_package] -->

## Release and versioning

| Artifact           | Publish target | Versioning rule                                       | Deprecation window | Changelog or migration obligation                                     |
| ------------------ | -------------- | ------------------------------------------------------- | ------------------ | ----------------------------------------------------------------------- |
| `@webex/http-core` | npm, via `yarn workspace @webex/http-core deploy:npm` (`package.json`) | Versioned with the surrounding SDK workspace release process | Not defined within this package | Changelog is owned at the workspace root, not per package |

The published entry point is `dist/index.js` (`main`), with declarations at `dist/types/index.d.ts`
(`types`), both built by `build:src`. `devMain` points at `src/index.ts` for in-workspace
development and the UMD build. Removing an export, renaming an `HttpError` subtype, changing the
`ProgressEvent` payload shape, or narrowing an exported SDK type are the breaking changes consumers
would notice first.

<!-- Include if: the repository exposes commands, generators, or stable file outputs. [condition-id: repo.exposes_commands_or_artifacts] -->

## Commands and generated artifacts

The package declares no `bin`, so it contributes no CLI. What it does expose is a script set in
`package.json`, addressed through the yarn workspace form naming `@webex/http-core`, and one
generated file tree.

| Command or artifact  | Owner          | Inputs                     | Output or side effect                                                              | Compatibility boundary                                                                     |
| -------------------- | -------------- | -------------------------- | ------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------- |
| `build:src`          | `package.json` | `src`                      | Runs `webex-legacy-tools build` (JavaScript and source maps) and then `tsc`, which writes the declarations to `dist/types` | The only producer of the published artifact. `build` is a thin alias for it and runs no tests  |
| `test:unit`          | `package.json` | `test/unit/spec`           | Jest 30 `unit` project                                                              | Self-contained; the characterization suites start in-process servers and a fake `XMLHttpRequest` |
| `test:integration`   | `package.json` | `test/integration/node`    | Jest 30 `integration` project against the built `dist`                              | Global setup starts the fixture server; needs provisioned Webex test users                     |
| `test:browser`       | `package.json` | `test/integration/browser` | Jest 30 `browser` project driving real browsers through `playwright-core` and `safaridriver` | Builds the UMD-pipeline and npm-consumer bundles and a near-membrane sandbox host in global setup |
| `test:types`         | `package.json` | `src`, `typings`, `test`   | `tsc --noEmit` with the package `tsconfig.json`, then `tsc` with `test/tsconfig.json` | Strict type checks of the production source and of the tests; the second resolves `@webex/http-core` to `src`, so it needs no build |
| `test:declarations`  | `package.json` | `dist/types`               | Compiles `test/declarations/consumer.ts` as a browser and as a Node project          | The entry declarations must compile with only the DOM library or only `@types/node`, and name no Axios, lodash, or `@webex/common` type; run after `build:src` |
| `test:style`         | `package.json` | `src`                      | eslint run                                                                          | Covers every source file                                                                        |
| `test`               | `package.json` | the four test tiers        | Chains style, unit, integration, and browser                                        | Builds nothing first; the integration tier imports the built `dist`, so run `build:src` before it |
| `deploy:npm`         | `package.json` | `dist`, `package.json`     | `yarn npm publish`, to the registry in the workspace root's `publishConfig` (the package declares none) | Publishes `dist/index.js` as `main`; see [Release and versioning](#release-and-versioning)     |
| `dist`               | `build:src`    | `src`                      | Build output referenced by `main`, `types`, and the `browser` field                 | Generated and not committed; never edit by hand. The build does not clear it                   |

No committed command runs the build and its tests together: `build` delegates to `build:src`, and
`test` chains the four tiers without building.

<!-- Include if: trust boundaries or identity flows warrant a dedicated architectural view. [condition-id: repo.security_arch_warranted] -->

## Security architecture

This package is the last place a caller's credentials exist as SDK data and the first place they
exist as wire format. It makes no authorization decisions of its own: it serializes whatever the
caller supplies.

```mermaid
flowchart LR
  Caller[SDK plugin] -->|options.auth, options.jar| Entry["src/index.ts"]
  Entry --> Interceptors["consumer interceptors<br/>src/request/utils.ts"]
  Interceptors -->|may add auth headers| Facade["src/request/transport.ts"]
  Facade -->|Authorization header| Service[Webex service]
  Facade -->|cookie agents / withCredentials| Service
```

| Boundary                     | Control                                                                                                      | Evidence                        |
| ---------------------------- | -------------------------------------------------------------------------------------------------------------- | ------------------------------- |
| Credential to header         | `options.auth.bearer` becomes a `Bearer` header; user/pass becomes a `Basic` header, base64-encoded by the platform module; `auth` replaces a caller `Authorization` header (CB-06) | `src/request/transport.ts`      |
| Cookie transmission (Node)   | `jar: true` and `withCredentials: true` share one process-wide `tough-cookie` jar; a caller `CookieJar` keeps its cookies apart unless `withCredentials` is also set, which selects the shared jar; combinations where Axios would drop the cookie agent reject | `src/request/platform.ts`       |
| Cookie transmission (browser) | `jar` or `withCredentials` set XHR `withCredentials`, which otherwise stays `false`                          | `src/request/platform.browser.ts` |
| Credential leakage           | `logger`, `interceptors`, `download`, and `upload` are made non-enumerable before logging; no Axios error, config, or headers object leaves the façade | `src/index.ts`, `src/request/transport.ts` |
| Verbose logging              | Full option dumps are gated behind `ENABLE_VERBOSE_NETWORK_LOGGING` and off by default                        | `src/lib/interceptor.ts`        |
| Token acquisition            | Out of scope — owned by the consuming authorization plugins, which inject headers through interceptors        | `src/request/utils.ts`          |

No security policy document is owned by this package; see the workspace root for repository-wide
governance.

## Domain language

| Term                | Repository-specific meaning                                                                                                          | Authoritative source              |
| ------------------- | -------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------- |
| Interceptor         | An object with any of `onRequest`, `onRequestError`, `onResponse`, `onResponseError`, folded over each request in both directions      | `src/lib/interceptor.ts`          |
| Façade              | `src/request/transport.ts`: the one translation between SDK options and responses and a private Axios instance                        | `src/request/transport.ts`        |
| Platform module     | The Node or browser half of the façade, selected by the `browser` field: `platform.ts` or `platform.browser.ts`                        | `src/request/platform-types.ts`   |
| `options`           | The single mutable object carrying request configuration, injected services, and per-request emitters through the whole pipeline       | `src/request/index.ts`            |
| `statusCode: 0`     | Not an HTTP status — the package's normalized representation of a transport, network, or CORS failure                                 | `src/http-error-subtypes.ts`      |
| Subtype             | An `HttpError` descendant selected by status code; `select()` falls back to the category default such as `400` for an unmapped `4xx`  | `src/http-error-subtypes.ts`      |
| `defaults()`        | A curried client factory, not an options object — calling it returns a new request function                                           | `src/index.ts`                    |
| Prepared options    | Options run through the request-interceptor chain and shaped for `fetch`, without being sent                                          | `src/request/utils.ts`            |
| CB-xx, P1–P12, W06-n | Identifiers of the migration's behavior decisions, cited in code, tests, and specs                                                   | [ADR-0003](adr/0003-axios-facade-replaces-request.md) appendix |

## References and maintenance

- Decisions: [adr/](adr/)
- Instantiated specifications and routing: [specs/README.md](specs/README.md)
- Repository rules and patterns: [AGENTS.md](../AGENTS.md)
- Update this document in the same change that alters repository boundaries,
  resource ownership, cross-resource interaction, or cross-cutting
  architecture.
