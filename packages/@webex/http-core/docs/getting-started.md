---
type: Getting Started
title: Getting started
description: Local setup, build, run, and test routing for @webex/http-core.
tags: [onboarding]
---
<!-- sdd-generated-metadata
doc_kind: standing-doc
generated_from: getting-started@0.3.0
generated_by: claude-code
approved_by: rarajes2@cisco.com
updated_at: 2026-12-02T09:52:42Z
validation_status: pass
-->

# Getting started

Onboarding for **@webex/http-core**. This package is one workspace member of the `webex-js-sdk`
monorepo, so dependencies are installed once at the workspace root and every package command is
addressed through `yarn workspace`.

## Prerequisites

| Tool or access   | Version or requirement                                                    |
| ---------------- | ------------------------------------------------------------------------- |
| Node.js          | `>=22.0.0` (`package.json` engines); develop on 22.14                      |
| Yarn             | Yarn Berry workspaces; this package is resolved via `workspace:*` dependencies in `package.json` |
| Webex test users | Required for the integration tier only: `WEBEX_CLIENT_ID` and `WEBEX_CLIENT_SECRET` in the workspace `.env`; the Jest suite provisions and removes them with `@webex/test-users` (`package.json`) |

## Install

```bash
yarn
```

Run it from the workspace root, not from this package directory — the lockfile and the
`workspace:*` dependencies this package declares in `package.json` are resolved there.

## Build

```bash
yarn workspace @webex/http-core build:src
```

This transpiles `src/` into `dist/` with sourcemaps, via `webex-legacy-tools build` as declared in
`package.json`, then emits the TypeScript declarations into `dist/types` with `tsc`. The `build`
script is an alias that simply calls `build:src`. The build does not clear `dist`; remove a stale
output by hand after deleting a source file.

## Run

Not applicable. This package is a library consumed by other SDK packages; it has no runnable entry
point of its own. `package.json` points `main` at `dist/index.js`, `devMain` at `src/index.ts`, and
`types` at `dist/types/index.d.ts`. The source is TypeScript (`src/**/*.ts`), compiled by Babel.

## Tests

```bash
yarn workspace @webex/http-core test:unit
```

| Tier              | Command                                              | Test location      | Framework | External dependencies                                             |
| ----------------- | ---------------------------------------------------- | ------------------ | --------- | ----------------------------------------------------------------- |
| Unit              | `yarn workspace @webex/http-core test:unit`          | `test/unit`        | Jest 30 (package-local) | None; the characterization suites start their own in-process servers |
| Integration       | `yarn workspace @webex/http-core test:integration`   | `test/integration/node` | Jest 30 (package-local) | The fixture server (`@webex/test-helper-server`), which Jest's global setup starts and stops, and provisioned Webex test users (`@webex/test-users`) |
| Browser           | `yarn workspace @webex/http-core test:browser`       | `test/integration/browser` | Jest 30 + Playwright library | The fixture server, two webpack bundles plus a near-membrane sandbox host built in global setup, and installed browsers: `HTTP_CORE_TEST_BROWSERS` picks `chrome` (default), `msedge`, `firefox`, `webkit`, or `safari` |

`yarn workspace @webex/http-core test` chains style, unit, integration, and browser in that order.

Two type checks sit beside the test tiers:

```bash
yarn workspace @webex/http-core test:types
yarn workspace @webex/http-core test:declarations
```

`test:types` type-checks `src/` with the package `tsconfig.json` (TypeScript 4.9.5 from the
workspace root), then the TypeScript tests with `test/tsconfig.json`, which adds only Node's types
and resolves `@webex/http-core` to `src/`. `test:declarations` compiles `test/declarations/consumer.ts` against the built
`dist/types` as a browser project and as a Node project, so run `build:src` first.

To run a single spec or a subset, append a path regex with `--testPathPatterns` to a test command,
for example `--testPathPatterns request/utils` after `test:unit`. The legacy `--targets` option does
not apply to the Jest scripts.

- Coverage or quality gate: N/A — this package enforces no coverage threshold. Its Jest
  configuration does not collect coverage or declare a `coverageThreshold`, and the repository
  owner confirmed no external gate applies to this package.
- Enforcement source: `jest.config.js` (package-local Jest 30 projects `unit`, `integration`, and
  `browser`)
- Test environment or QA dependencies: the integration and browser tiers need network access and
  provisioned test users; the unit tier is self-contained.

## Configuration and secrets

- Required configuration: none for the unit tier.
- Optional runtime flag: `ENABLE_VERBOSE_NETWORK_LOGGING` turns on per-interceptor request logging
  in `src/lib/interceptor.ts`. Leave it unset unless you are debugging; it logs full request options.
- Secret source: integration test users are provisioned with `@webex/test-users` from the
  workspace `.env` credentials; no credentials belong in this package.
- Package or artifact access: publishing uses `yarn workspace @webex/http-core deploy:npm`.
- Required neighboring repositories or workspace layout: this package must be built inside the
  `webex-js-sdk` workspace; it depends on `@webex/common` via `workspace:*` in `package.json`.
- Platform, simulator, device, or SDK setup: the browser tier uses installed Chrome by default.
  Firefox and WebKit need `yarn workspace @webex/http-core playwright-core install firefox webkit`;
  Safari needs a one-time `safaridriver --enable` and Safari > Settings > Developer > "Allow remote
  automation".
- Never commit credentials or copy production secrets into a local config.

## First-run verification

1. Run `yarn workspace @webex/http-core build:src`.
2. Check that `dist/index.js` and `dist/types/index.d.ts` exist and that no errors were reported.
3. Run `yarn workspace @webex/http-core test:unit`.

Expected result: the build writes `dist/` and `dist/types/`, and the unit suite passes: the module
tests under `test/unit/spec/` (`index.js`, `interceptors/`, `request/`) and the characterization
baseline under `test/unit/spec/characterization/`.

## Next steps

- [Repository architecture](architecture.md)
- [Specification registry](specs/README.md)
- [Documentation index](index.md)
