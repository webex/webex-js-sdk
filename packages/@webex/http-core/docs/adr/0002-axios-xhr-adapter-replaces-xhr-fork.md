---
type: ADR
title: ADR-0002 - Run browser requests on Axios's XHR adapter and remove the vendored xhr fork
description: Browser requests use Axios's own XHR adapter, so the vendored naugtur/xhr fork and its four dependencies are deleted; the frozen-host evidence is emulated, which deviates from intake decision D03.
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

# ADR-0002 - Run browser requests on Axios's XHR adapter and remove the vendored `xhr` fork

| Field         | Value                                                                                   |
| ------------- | --------------------------------------------------------------------------------------- |
| Status        | Accepted                                                                                |
| Decision date | 2026-12-01                                                                              |
| Deciders      | Rajesh Kumar, repository owner, on the W07 evidence                                     |
| Supersedes    | [ADR-0001](0001-fork-xhr-for-frozen-object-environments.md)                             |
| Superseded by | N/A                                                                                     |

## Context

[ADR-0001](0001-fork-xhr-for-frozen-object-environments.md) vendored `naugtur/xhr` because the
published package did not run where the object graph is frozen, naming Salesforce Aura and Locker.

The migration from `request` to Axios ([ADR-0003](0003-axios-facade-replaces-request.md),
SPARK-875891) moved the browser transport onto Axios 1.21.1's XHR adapter in W06:
`src/request/transport.ts` with `src/request/platform.browser.ts`. From then on no code imported the
fork. The intake's decision D03 keeps Salesforce Aura/Locker and other supported fully frozen
environments, and requires host evidence before the fork is removed.

W07 gathered that evidence in Chrome, Edge, Firefox, WebKit, and Safari:

- With intrinsics frozen after the bundle loads, the Axios transport passes, as the fork did.
- Inside a `@locker/near-membrane-dom` sandbox, the open-source core of Lightning Web Security, it
  passes, as the fork did.
- With intrinsics frozen before the bundle loads, Axios fails to load, because it assigns
  `constructor` and `toString` onto plain objects (the JavaScript "override mistake"). The published
  3.13.1 package loaded there, but the shipped full-SDK UMD bundles already fail in that host.

## Decision

Delete `src/lib/xhr.js`, and remove `global`, `is-function`, `parse-headers`, and `xtend` from
`package.json`. Browser requests use the XHR adapter Axios selects automatically, with no adapter
override (intake decision D05).

**Deviation from D03.** The decision rests on emulation. No Salesforce org was exercised, so legacy
Aura Locker, and Lightning Web Security with its distortions, are not verified. The repository owner
chose to remove the fork on that evidence on 1 December 2026.

## Why

The fork stopped protecting any host when W06 stopped calling it: an application loading http-core
reaches Axios, whether or not the file is in the tree. Keeping it would only keep dead third-party
code and four dependencies in the package. If a host turns up where Axios's adapter fails, the fork
is still in git history, and could be brought back as a custom Axios adapter against a reproduced
gap.

## Alternatives considered

| Alternative | Why it was not selected |
| ----------- | ----------------------- |
| Keep the fork unused until a Salesforce org is exercised | It keeps dead code and four dependencies without protecting any host, since no code path reaches it |
| Wire the fork back in as a custom Axios adapter | No supported host was found where Axios's adapter fails, and D05 allows an adapter override only for a reproduced gap |
| Patch Axios so it loads with intrinsics frozen first | The SDK's shipped bundles already fail in that host, and W01 found no consumer that loads http-core alone there |

## Consequences

**Positive:**

- The package no longer carries vendored third-party code, and lint covers all of `src`.
- Four runtime dependencies fewer for http-core.

**Negative / tradeoffs:**

- There is no ready fallback if a supported host rejects Axios's XHR adapter.
- Aura Locker, and Lightning Web Security's distortions, are unverified.
- http-core cannot load in a host that freezes intrinsics before it; a test pins that limitation.

## Constraint on future changes

Browser requests go through `src/request/platform.browser.ts` and Axios's own XHR adapter. Keep
`test/integration/browser/frozen-environment.ts` and `test/integration/browser/membrane-environment.ts`
passing in every selected browser and bundle. Add a custom adapter only for a reproduced host gap
(D05), with a new ADR.

## Follow-up

- [ ] Exercise a real Salesforce org, Aura Locker and Lightning Web Security (W07 gate G4)
- [x] The frozen-before-load limitation is accepted as a known limitation and listed in the release
  notes (W07 gate G2, decided by the repository owner in W13)

## Revisit when

- A supported host is found where Axios's XHR adapter fails.
- Axios stops assigning onto plain objects at load, which makes the frozen-before-load pin in
  `test/integration/browser/membrane-environment.ts` fail.
- The browser transport moves off `XMLHttpRequest`, for example to Axios's fetch adapter.

## References

- [ADR-0003](0003-axios-facade-replaces-request.md) — the migration this decision belongs to, and
  the identifiers used here (W06, W07, D03, D05, G2, G4)
- `src/request/platform.browser.ts` — the browser platform module
- `test/integration/browser/frozen-environment.ts`, `test/integration/browser/membrane-environment.ts`
  — the frozen and sandboxed host suites
- [ADR-0001](0001-fork-xhr-for-frozen-object-environments.md) — the superseded decision
