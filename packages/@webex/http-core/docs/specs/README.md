---
type: Reference
title: Specification registry
description: Canonical specification registry and change-routing guide.
tags: [specifications, registry]
---
<!-- sdd-generated-metadata
doc_kind: standing-doc
generated_from: spec-index@0.3.0
generated_by: claude-code
approved_by: rarajes2@cisco.com
updated_at: 2026-12-02T09:52:42Z
validation_status: pass
-->

# Specification registry

Use this page to find the canonical repository architecture and every
instantiated module specification plus native contract. Keep technical facts
in one owning document and use this page only for navigation, ownership,
status, and change/test routing.

Start with the [repository architecture](../architecture.md). No service specification exists: this
package is a published library, not a deployable service.

## Document roles

| Document                                       | Canonical ownership                                                                                          |
| ---------------------------------------------- | ------------------------------------------------------------------------------------------------------------ |
| [Repository architecture](../architecture.md)  | Repository boundaries, resource inventory, interactions, dependency topology, and cross-cutting architecture |
| Module specifications                          | Stable behavior and design at each manifest-routed `<module-path>/docs/README.md`                              |
| [ADR](../adr/)                                 | A durable decision, its deciders, rationale, consequences, and supersession lineage                          |

## Instantiated specification registry

| Resource      | Role         | Canonical path               | Owner                      | Status | Last verified |
| ------------- | ------------ | ---------------------------- | -------------------------- | ------ | ------------- |
| Repository    | Architecture | `docs/architecture.md`       | Cisco Webex for Developers | Draft  | 2026-12-02    |
| `src`         | Module       | `src/docs/README.md`         | Cisco Webex for Developers | Draft  | 2026-12-02    |
| `src/request` | Module       | `src/request/docs/README.md` | Cisco Webex for Developers | Draft  | 2026-12-02    |
| `http-core-sdk` | Contract   | `package.json`               | Cisco Webex for Developers | Active | 2026-12-02    |

### Module registry

One row per module in `.sdd/manifest.json`, which stays authoritative; this table is its
human-readable mirror and the reconciliation surface for `scripts/check_spec_index.py`.

| Module | Responsibility | Manifest coverage state | Start here |
| --- | --- | --- | --- |
| `src/` | Package surface: client construction, interceptor extension contract, HTTP error taxonomy, progress payload, and MIME detection | Partial | `src/docs/README.md` |
| ↳ `src/request/` | Request execution: applies interceptors around the Axios transport façade and its Node and browser platform modules, and emits progress | Partial | `src/request/docs/README.md` |

Generator-side field measurement is complete for both modules and recorded in each module's
`Coverage score` row: both at 100% (15/15, every critical field present), assessed 2026-12-02 after
the migration to Axios and TypeScript and its owner-reviewed spec delta. Both modules have a
characterization baseline. Independent validation passed on 2026-12-02; revalidation confirmed that
the earlier provenance approval (A5-001) and monorepo template routing (A9-001) findings were fixed.
Both modules remain `Partial` pending the separate coverage-state promotion review.

## Change and verification routing

| Change affects                                          | Load and update                                                                   | Verification route                               |
| ------------------------------------------------------- | --------------------------------------------------------------------------------- | ------------------------------------------------ |
| Repository boundaries or cross-cutting architecture     | `docs/architecture.md` and applicable ADRs                                        | Repository test routing and affected owner specs |
| A stable code, package, or component boundary           | Its module spec                                                                   | Module tests plus affected contracts             |
| A public API, event, command, package, or file contract | The owning architecture/module section plus the native definition in `package.json` | Compatibility and contract tests               |
| The façade or a platform module in `src/request/`       | `src/request/docs/README.md` and [ADR-0003](../adr/0003-axios-facade-replaces-request.md); change `platform.ts` and `platform.browser.ts` together | `test:unit`, `test:types`, `test:integration`, and `test:browser` |
| An `HttpError` subtype name or parent                   | `src/docs/README.md` export stability section                                     | `test/unit/spec/characterization/src/errors-and-helpers.ts`, `test/integration/node/http-error.ts`, `test/integration/browser/http-error.ts` |
| Exported SDK types or the published declarations        | `src/docs/README.md` (`MOD-023`)                                                  | `test:types`; `build:src`, then `test:declarations` |

## Module and contract registration

Each module specification is generated directly at the exact `modules[].canonical_spec` path recorded
in `.sdd/manifest.json`. Every module and submodule is registered in the Module registry above in
manifest tree order.

This package publishes an SDK surface, not an HTTP surface, so it retains its ecosystem-native API
artifact — `package.json` and the exports it declares — and requires no OpenAPI document. The
contract identifiers, their `published` or `internal` state, and their canonical sources are recorded
in `contract_catalog.definitions` in `.sdd/manifest.json` and indexed for humans in
[Public and consumer surfaces](../architecture.md#public-and-consumer-surfaces).
