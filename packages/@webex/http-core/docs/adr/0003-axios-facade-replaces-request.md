---
type: ADR
title: ADR-0003 - Replace the request library with a thin Axios façade
description: Node and browser requests run through one SDK façade over a private Axios instance, with Node cookie jars from tough-cookie and http-cookie-agent; the SDK option vocabulary, response shape, and error classes stay at the package boundary.
tags: [adr]
timestamp: 2026-12-01T00:00:00Z
status: accepted
---
<!-- sdd-generated-metadata
doc_kind: standing-doc
generated_from: adr@0.3.0
generated_by: claude-code
approved_by: rarajes2@cisco.com
updated_at: 2026-12-02T09:52:42Z
validation_status: pass
-->

# ADR-0003 - Replace the `request` library with a thin Axios façade

| Field         | Value                                                                                                  |
| ------------- | ------------------------------------------------------------------------------------------------------ |
| Status        | Accepted                                                                                               |
| Decision date | 2026-12-01                                                                                             |
| Deciders      | Rajesh Kumar, repository owner and implementation owner (SPARK-875891); Node floor confirmed by Kesava |
| Supersedes    | N/A                                                                                                    |
| Superseded by | N/A                                                                                                    |

## Context

Until this decision, http-core sent Node requests through the `request` library (2.88, deprecated,
with open advisories) and browser requests through a request-compatible shim over a vendored
`xhr` fork. The two transports had drifted apart, and SPARK-875891 asked for `request` to be removed.

About sixty workspace packages reach http-core, mostly through `@webex/webex-core`'s interceptor
chain. They depend on the `request` option vocabulary (`uri`, `json`, `qs`, `form`, `formData`,
`jar`, `auth`, `proxy`, TLS options), on the response shape (`statusCode`, `body`, lowercase
`headers`, `options`, `url`, `method`), on failures resolving as `statusCode: 0`, and on the
`HttpError` subtypes. The migration had to keep that boundary, support Node `>=22`, keep the latest
two majors of Chrome, Edge, Firefox, and Safari, and keep the frozen hosts that
[ADR-0001](0001-fork-xhr-for-frozen-object-environments.md) and
[ADR-0002](0002-axios-xhr-adapter-replaces-xhr-fork.md) cover.

The migration ran as work items W01 to W13. The identifiers its decisions use, and that code
comments, tests, and the module specs cite, are listed in the [appendix](#appendix-migration-identifiers).

## Decision

- **One façade.** `src/request/transport.ts` translates SDK options into the configuration of one
  private Axios 1.21.1 instance and normalizes the result into the SDK response. It registers no
  Axios interceptors, changes no global Axios configuration, and lets Axios choose its adapter:
  Node's HTTP adapter, and the XHR adapter in browsers (D05). No adapter override.
- **Platform modules.** Everything that differs between Node and browsers sits behind
  `src/request/platform-types.ts`: `src/request/platform.ts` (cookie agents, TLS, proxies, Buffers,
  multipart through `axios.toFormData`) and `src/request/platform.browser.ts` (`FormData`,
  credentials, native progress events, `rawRequest`). The package `browser` field swaps them, so
  Node-only modules never reach a browser bundle.
- **Node cookies.** `jar: true` and `withCredentials: true` share one process-wide `tough-cookie`
  jar; a caller may pass its own `CookieJar`. Cookies travel on `http-cookie-agent` agents: one
  cached keep-alive pair per jar, or a fresh pair per request when TLS options are given.
  `tough-cookie` 5.1.2 and `http-cookie-agent` 6.0.8 are used because both
  are CommonJS (D06, W06-1). A `request.jar()` object is rejected (CB-08), as is a jar combined
  with a caller `agent` or with an explicit proxy for an https URL (W06-6).
- **Proxies and TLS** use Axios's own proxy handling (the `proxy` option, or `HTTP_PROXY`,
  `HTTPS_PROXY`, and `NO_PROXY`) and agent options; http-core implements no proxy or cookie
  protocol.
- **Serialization.** `qs` and `form` are encoded by `src/request/query-string.ts`, which produces
  the `qs` library's default format without depending on it (W10).
- **Boundary.** Responses are plain SDK objects (W05 §7.2); an `AxiosError` never leaves the façade;
  every transport failure still resolves `statusCode: 0` for the interceptor chain. The behavior
  that changed on purpose is listed per identifier in the appendix (CB-01 to CB-10, P1 to P12,
  W06-6 to W06-8, D09).

The production modules are TypeScript with published declarations (D14); that conversion is
recorded in the module specs and `docs/getting-started.md`, not here.

## Why

Axios covered the most of what callers use without extra code: browser upload and download
progress, multipart and binary bodies, timeouts, authentication, and Node proxies. It ships CommonJS
and browser builds that fit the workspace's packaging and Jest setup, is MIT licensed, and selects
its transport per platform. A thin façade keeps the request vocabulary at the boundary, so no
consumer had to change (W08).

## Alternatives considered

| Alternative | Why it was not selected |
| ----------- | ----------------------- |
| Keep `request` | Deprecated, with open advisories; removing it was the goal |
| Native `fetch` in both runtimes | No upload progress in browsers, and no Node cookie jar or `request`-style proxy and TLS options without adding agents and translation of its own |
| Got or Ky | ES-module-only clients, which the workspace's CommonJS packaging and Jest suites cannot `require()`; each covers one runtime well rather than both |
| `axios-cookiejar-support` for Node cookies (D06's first candidate) | Version 7.0.0 is ES-module only and rejects custom `httpAgent`/`httpsAgent`, which the `agent` and TLS options need; it wraps `http-cookie-agent`, which the façade composes directly |
| `http-cookie-agent` 8 with `tough-cookie` 6 | `agent-base` 9 beneath them is ES-module only, so the workspace's Jest suites could not load http-core (W06-1) |
| A custom adapter or keeping the `xhr` fork in browsers | D05 allows an adapter override only for a reproduced gap; see ADR-0002 |

## Consequences

**Positive:**

- `request` and the 34 packages only it pulled in are gone; Node bundles of the SDK entries are about
  0.3 MB smaller (W11).
- One translation for both platforms, so behavior that used to differ (P1 to P12) is now decided
  once and pinned by the characterization tests.
- Large binary downloads in Node are much faster and use less memory (W11).

**Negative / tradeoffs:**

- Each shipped UMD bundle is about 60 KB larger minified, about 21 KiB gzip, mostly Axios's browser
  build, including its unused Fetch adapter (W11 R1).
- Small requests cost slightly more CPU and memory than with `request` (W11 R3).
- In Node a `formData` upload keeps its connection and payload until the server closes the idle
  connection, because of an Axios defect with `form-data` streams and upload progress (W11 R5,
  accepted).
- The last response stays reachable until the next request (W11 R7).
- Axios cannot load in a host that freezes intrinsics before it (ADR-0002, G2).
- Node `>=22.0.0` (D01), and http-core follows Axios's release cadence and advisories.

## Constraint on future changes

- Every request goes through `src/request/transport.ts`; Axios stays private: no Axios type
  reachable from `dist/types/index.d.ts`, and no `AxiosError`, Axios config, or `AxiosHeaders` in a
  result.
- Change `src/request/platform.ts` and `src/request/platform.browser.ts` together, and keep
  Node-only imports out of the browser module (`test/integration/browser/bundle-resolution.ts`).
- Cookie helpers must stay loadable through `require()` while the workspace's Jest suites load
  http-core that way.
- Add an Axios adapter override only for a reproduced gap, with a test and a new ADR (D05).
- Behavior pinned by `test/unit/spec/characterization/` changes only with a recorded decision.

## Follow-up

- [x] Independent spec validation passed on 2026-12-02 after fixing A5-001 and A9-001
- [ ] Cisco OSS approval and notices for the new dependencies (D11, W13)
- [ ] Report the Axios `form-data` upload defect upstream and revisit R5 when a fix ships
- [x] The frozen-before-load limitation is accepted and listed in the release notes (G2, W13)
- [ ] Qualify the previous browser majors and run more than Chrome in CI (G3, G5); recorded as known
  gaps in W13, with no work item assigned

## Revisit when

- An Axios release fixes the `form-data` upload defect (R5), or Axios changes major version.
- The workspace's Jest suites can load ES modules, which reopens the cookie-helper and `file-type`
  (CB-09) upgrades.
- A supported host is found where Axios's adapters fail (ADR-0002).

## References

- `src/request/transport.ts`, `src/request/platform.ts`, `src/request/platform.browser.ts`,
  `src/request/platform-types.ts`, `src/request/query-string.ts`
- `src/request/docs/README.md` and `src/docs/README.md` — the module specs
- `test/unit/spec/characterization/` — the pinned behavior; `test/integration/` — Node, browser,
  frozen-host, and bundle-resolution suites
- [ADR-0002](0002-axios-xhr-adapter-replaces-xhr-fork.md) — the browser transport and frozen hosts
- SPARK-875891 — the migration's planning and evidence records

## Appendix: migration identifiers

Code comments, tests, and the module specs cite these identifiers. Each row gives the outcome that
applies to the code as it stands.

### Work items

| ID | Work item |
| --- | --- |
| W01 | Inventory of options, response fields, consumers, and supported platforms |
| W02 | Characterization of the `request` transports before any change (`test/unit/spec/characterization/`) |
| W03 | Unit and Node integration tests moved to Jest |
| W04 | Jest-driven real-browser suites (`test/integration/browser/`) replace Karma |
| W05 | Façade, TypeScript, and dependency design, approved 2026-12-01 |
| W06 | TypeScript conversion and the Axios façade |
| W07 | Node, browser, and frozen-host qualification; the `xhr` fork deleted (ADR-0002) |
| W08 | Downstream consumers checked; no caller changes |
| W09 | Engines, dependencies, and published declarations |
| W10 | Security, licenses, and notices; `qs` replaced by `src/request/query-string.ts` |
| W11 | Memory and bundle-size comparison with `request`; dispositions R1 to R7 |
| W12 | Canonical documentation; the retired Mocha and Karma specs deleted |
| W13 | Release and rollback |

### Intake decisions

| ID | Decision |
| --- | --- |
| D01 | Node `>=22.x`, confirmed by Kesava; `engines.node` is `>=22.0.0` |
| D02 | Desktop browsers: the latest two stable majors of Chrome, Edge, Firefox, and Safari |
| D03 | Keep fully frozen hosts such as Salesforce Aura and Locker; the evidence is emulated (ADR-0002) |
| D05 | Let Axios select its transport; built-in browser cookies and Node proxies; no adapter override without a reproduced gap |
| D06 | Node cookie jars from a maintained library: `tough-cookie` with `http-cookie-agent` |
| D07 | All http-core tests on Jest; no Sinon, Chai, Mocha, or Karma in this package |
| D09 | Fix the browser MIME race: content-type detection finishes before dispatch on both platforms, a caller `content-type` wins, and a failed detection falls back to `application/octet-stream` |
| D10 | Preserve behavior; review each exception individually (CB, P, and W06 rows below) |
| D11 | Use the Cisco OSS approval and notice process |
| D13 | Performance: compare with `request` and record a disposition for every regression; no numeric budget |
| D14 | Convert http-core to TypeScript with published declarations |

### Behavior decisions on the `request` baseline

| ID | Before | Now |
| --- | --- | --- |
| CB-01 | Node replaced a caller `content-type` with the detected type for Buffer bodies | A caller `content-type` wins; detection only fills a missing one |
| CB-02 | Node network failures reported `url` as `undefined` or `null` | The request URI on both platforms |
| CB-03 | `HttpError.select({statusCode: 0})` returned the base class | `NetworkOrCORSError` |
| CB-04 | Browsers ignored an object-valued `json` | Serialized as JSON, as in Node |
| CB-05 | Browsers appended `qs` with a second `?` | Merged with `&` |
| CB-06 | Browser Basic auth could send a caller `authorization` header too | `auth` wins on both platforms |
| CB-07 | Multipart parts from an `ArrayBuffer` were named `blob` | Named `untitled` |
| CB-08 | Node accepted `request.jar()` objects | Rejected; use `jar: true` or a `tough-cookie` `CookieJar` |
| CB-09 | `detect()` throws for `ArrayBuffer`/`Uint8Array` in browsers (`file-type` 16 needs a global `Buffer`) | Unchanged and pinned: the fixing `file-type` releases are ES-module only (W06-2); detection failure falls back as in D09 |
| CB-10 | Minified bundles renamed `HttpError` subtypes | Each subtype defines its `name`, so it survives minification |

### Platform divergences resolved by the façade

| ID | Before | Now |
| --- | --- | --- |
| P1 | Progress payloads differed | Node emits SDK `ProgressEvent`s; browsers keep forwarding the native event |
| P2 | Node never emitted upload progress | Node emits it |
| P3 | Browsers sent no `Accept` for a bodiless `json: true` request | `Accept: application/json` on both |
| P4 | Browsers wrote `Accept` and `Content-Type` into `options.headers` | Headers go to the request only; a detected Buffer type is still recorded |
| P5 | Empty bodies were `null` in browsers | Node semantics on both (`undefined` with `json`, `''` without) |
| P6 | Browsers parsed JSON text whatever `json` was | JSON is parsed only when `json` is truthy |
| P7 | Node responses had `url: ''` and `method: null` | The request URI and method on both |
| P8 | `rawRequest` existed in browsers only | Kept, browsers only |
| P9 | Browser network failures had `body: undefined` and empty headers | Node's shape on both: a plain `Error` body and the request headers |
| P10 | Node logged only transport errors | Start and success at `debug`, `>= 400` and failures at `warn`, on both platforms |
| P11 | Browser timeouts had no code | `ESOCKETTIMEDOUT` in Node, `ETIMEDOUT` in browsers, messages naming the timeout |
| P12 | Node added a `Referer` on cross-host redirects | No `Referer` |

### Other identifiers

| ID | Meaning |
| --- | --- |
| W01 §6.1 | Inventory of the response fields consumers read; `httpVersion`, `rawHeaders`, `trailers`, `rawTrailers`, and `statusMessage` had no reader |
| W05 §7.1 | Request translation rules; without a `json` key a body is sent as given, with no JSON headers |
| W05 §7.2 | Response and failure shape: plain response objects with lowercase headers, `statusMessage` on both platforms, and a failure body that is a plain `Error` carrying only `message` and `code` |
| W05 §8 | The P1 to P12 table above |
| W06-6 | A jar with a caller `agent`, or with an explicit proxy for an https URL, rejects with a `TypeError`, because Axios would drop the cookie agent |
| W06-7 | Binary bodies are sent raw whatever `json` is (`request` JSON-encoded a Buffer under `json: true`) |
| W06-8 | Without a `json` key, Node semantics on both platforms (W05 §7.1) |
| X1 | Browsers moved to Axios's XHR adapter in W06; the `xhr` fork was deleted in W07 (ADR-0002) |
| DT1, DT2, DT4 | Published-declaration defects fixed in W09: string-URI overloads typed by SDK interfaces rather than lodash's curried types (DT1), no lodash types in the declarations (DT2), no Node or DOM library types (DT4) |
| G2 | Axios cannot load in a host that freezes intrinsics before it; pinned in `test/integration/browser/membrane-environment.ts`; accepted as a known limitation and listed in the release notes (W13) |
| G3 | The previous majors of Chrome, Edge, and Safari, and branded Firefox, were not run; the qualified versions are the current majors only (W07). A known gap recorded in W13 |
| G4 | No real Salesforce org was exercised (ADR-0002) |
| G5 | CI's browser job runs Chrome only; recorded with G3 as a known gap in W13, with no CI change |
| R1–R7 | W11 regression dispositions: R1–R4 and R7 accepted, R5 accepted as an exception, R6 repaired (cached per-jar cookie agents use Node's global-agent keep-alive settings) |
