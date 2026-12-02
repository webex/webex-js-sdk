<!-- sdd-generated-metadata
doc_kind: agent-entry
generated_from: agents@0.3.0
generated_by: claude-code
approved_by: pending
updated_at: 2026-09-23T06:29:48Z
validation_status: pass-with-warnings
-->

# AI Agent Instructions

Instructions for AI coding assistants working in `@webex/http-core`, the core HTTP client of the
Webex JS SDK.

## Working Method

- Read the relevant repository files before editing. Do not edit blind.
- Understand the task and affected surfaces before writing code.
- Prefer focused edits over rewriting whole files.
- Do not invent commands, paths, exports, or behavior. Verify them from repository-local source.
- Test or validate before declaring done.
- Keep output concise. If something is uncertain, say so instead of guessing.
- Derive rationale from code and tests. This package's commit history begins at the 2022 workspace
  migration while the code predates it, so commit messages are not a reliable source for why current
  behavior exists.

## Canonical Repository Documentation

Before changing code or documentation, start with:

- `docs/index.md` for repository documentation navigation;
- `docs/architecture.md` for repository boundaries and interactions;
- `docs/specs/README.md` for the manifest-backed module and contract registry;
- the affected module's manifest-routed `<module-path>/docs/README.md`; and
- `docs/adr/index.md` plus applicable concrete ADRs for durable decisions.

Follow `.sdd/manifest.json` for each contract's publication state and canonical source. Published
repository-owned HTTP APIs use their linked OpenAPI document; internal HTTP surfaces may link route
code, and published SDKs use their ecosystem-native API artifact. The manifest remains authoritative
for canonical paths and artifact decisions.

This package publishes an SDK surface rather than serving HTTP routes, so its native contract source
is `package.json` and the export surface it declares. There is no OpenAPI document.

## 1. Commands (Run First)

Use only documented commands. Do not invent alternatives when a command is missing.

| Task                   | Command                                             |
| ---------------------- | --------------------------------------------------- |
| Install dependencies   | `yarn` (from the workspace root)                    |
| Start dev environment  | Not applicable — this package is a library          |
| Run tests              | `yarn workspace @webex/http-core test:unit`         |
| Run linters            | `yarn workspace @webex/http-core test:style`        |
| Type-check             | `yarn workspace @webex/http-core test:types`        |
| Check published declarations | `yarn workspace @webex/http-core test:declarations` (after `build:src`) |
| Build/release artifact | `yarn workspace @webex/http-core build:src`         |
| Format code            | No format script is defined; `prettier` is available as a devDependency in `package.json` |

Additional verified commands from `package.json`:

| Task                          | Command                                              |
| ----------------------------- | ---------------------------------------------------- |
| Integration tests (Jest, Node) | `yarn workspace @webex/http-core test:integration`  |
| Browser tests (Jest + Playwright) | `yarn workspace @webex/http-core test:browser`   |
| All tiers in sequence         | `yarn workspace @webex/http-core test`               |
| Publish                       | `yarn workspace @webex/http-core deploy:npm`         |

`test:unit`, `test:integration`, and `test:browser` run the package's own Jest 30 (`jest.config.js`
projects `unit`, `integration`, and `browser`), not the workspace root's Jest 29. To run one file or a subset, pass a path regex
with `--testPathPatterns`, for example
`yarn workspace @webex/http-core test:unit --testPathPatterns request/utils`. The legacy `--targets`
option does not apply to these scripts.

`test:browser` drives real browsers with the Playwright library from Jest. `HTTP_CORE_TEST_BROWSERS`
selects them (comma-separated: `chrome`, `msedge`, `firefox`, `webkit`, `safari`; default `chrome`).
`firefox` and `webkit` need `yarn workspace @webex/http-core playwright-core install firefox webkit`
once. `safari` drives branded Safari through `safaridriver`, which needs a one-time
`safaridriver --enable` and Safari > Settings > Developer > "Allow remote automation".
`HTTP_CORE_TEST_BUNDLES` limits the bundles (`umd-pipeline`, `npm-consumer`; default both).

No command builds the package and runs its tests together. `build` delegates to `build:src`, which
compiles with Babel and then emits the declarations to `dist/types` with `tsc`; `test` chains the
test tiers without building. If you need both, run them separately.

`test:types` runs two strict checks: `src` and `typings` with the package `tsconfig.json`, then the
tests with `test/tsconfig.json`, which resolves `@webex/http-core` to `src` and so needs no build.

`test:declarations` compiles `test/declarations/consumer.ts` against the built `dist/types` under
`strict` without `skipLibCheck`, once as a browser project (DOM, no `@types`) and once as a Node
project (`@types/node` 22, no DOM). The entry declarations must compile in both, and name no Axios,
lodash, or `@webex/common` type; their only host types are `Blob` and `Response`, which both the DOM
library and `@types/node` declare.

If a required command is unknown, stop and ask for the exact command.

## 2. Agent Persona and Scope

You are the engineering assistant for `@webex/http-core`, the HTTP transport layer every other Webex
SDK plugin makes network calls through.

Primary outcomes:

- Deliver production-safe changes with passing tests.
- Preserve existing behavior unless a change request explicitly requires a behavior change.
- Keep docs and configuration aligned with code changes.

Definition of done:

1. Requested change is implemented.
2. Relevant tests/lint/build checks pass locally.
3. Updated docs/config cover new behavior.
4. PR summary includes risks and rollback notes.

## 3. Repository Knowledge

### Tech Stack

| Area             | Tooling                                   | Version                        |
| ---------------- | ----------------------------------------- | ------------------------------ |
| Language runtime | Node.js                                   | `>=22.0.0` (`package.json` engines); develop on 22.14 |
| Language         | TypeScript (`strict`) for source and tests, compiled by Babel; type-checked by the root `typescript` 4.9.5 | `tsconfig.json`, `test/tsconfig.json`, `src/**/*.ts`, `test/**/*.ts` |
| HTTP client      | Axios behind an SDK façade; Node cookies via `tough-cookie` + `http-cookie-agent` | `axios` 1.21.1, `tough-cookie` 5.1.2, `http-cookie-agent` 6.0.8 (`package.json`) |
| Build tool       | `@webex/legacy-tools` (`webex-legacy-tools build`); `build:src` also emits declarations to `dist/types` with `tsc` | workspace |
| Test framework   | Jest 30.5.2 for every tier; the browser tier drives browsers with `playwright-core` 1.65.1 and `safaridriver` | `jest.config.js`, `package.json` |
| Lint/format      | ESLint via `@webex/eslint-config-legacy`; Prettier | `^8.24.0` / `^2.7.1` (`package.json`) |

### Project Map

- `src/index.ts`: package entry point; builds the curried `request`/`defaults` clients and re-exports the public surface and SDK types.
- `src/types.ts`: the SDK option and response types (`HttpRequestOptions`, `HttpResponse`, …). No Axios type is public.
- `src/request/`: the request pipeline (`index.ts`, `utils.ts`) and the Axios façade (`transport.ts`) with its platform modules `platform.ts` (Node) and `platform.browser.ts`. Has its own specification.
- `src/interceptors/http-status.ts`: turns 4xx/5xx responses into rejected typed errors.
- `src/lib/interceptor.ts`: the `Interceptor` base class downstream plugins subclass.
- `src/lib/detect.ts`: buffer/blob MIME detection used for request and response bodies.
- `src/http-error.ts`, `src/http-error-subtypes.ts`: the `HttpError` base and its status-code subtype tree.
- `src/progress-event.ts`: the `ProgressEvent` payload emitted for upload/download progress.
- `typings/`: types for the JavaScript-only `@webex/common` exports http-core uses. Not `types/`, which the root `.gitignore` excludes.
- `test/unit/`: Jest unit tests, including the characterization baseline in `test/unit/spec/characterization/`.
- `test/integration/node/`: Jest Node integration tests that need the local fixture server and provisioned test users.
- `test/integration/browser/`: Jest real-browser suites. `page/` holds functions that run inside the browser, which Jest compiles with a transform that only removes their types (`jest.config.js`); `lib/` opens Playwright and Safari sessions. `membrane-environment.ts` evaluates each bundle inside a `@locker/near-membrane-dom` sandbox (the open-source core of Salesforce Lightning Web Security); sessions opened with `{host: 'membrane'}` load only that sandbox factory.
- `test/jest/`: Jest setup: environment loading, the fixture server lifecycle, the browser bundles, and the harness origins.
- `test/tsconfig.json`, `test/typings/`: the strict type check of the tests, and types for the test globals and the JavaScript-only workspace helpers the tests import.

### Critical Constraints

- **One façade, two platform modules.** `src/request/transport.ts` holds the shared behavior;
  `package.json` swaps `src/request/platform.ts` for `src/request/platform.browser.ts` in browser
  builds ([ADR-0003](docs/adr/0003-axios-facade-replaces-request.md)). Put shared behavior in the
  façade; a change to one platform module that is not mirrored in the other silently diverges by
  platform. Identifiers such as CB-01, P10, or W06-6 in code and tests are listed in ADR-0003's
  appendix.
- **No Axios object leaves the façade.** Responses are plain SDK objects, and failures carry a plain
  `Error` with `message` and `code` only, because an `AxiosError`'s `config` holds request headers.
- **Node code must load as CommonJS under Jest.** Jest cannot `require()` ES-module-only packages,
  and every workspace package's Jest suite loads http-core through webex-core. Do not add an
  ESM-only runtime dependency to the Node path.
- **Browser requests run on Axios's own XHR adapter.** The vendored `xhr` fork was removed
  ([ADR-0002](docs/adr/0002-axios-xhr-adapter-replaces-xhr-fork.md)). Keep the frozen and
  membrane browser suites passing, and add a custom Axios adapter only for a reproduced host gap,
  with a new ADR.
- **Error subtype identity is a published contract.** Consumers branch on classes such as
  `NotFound` and `TooManyRequests` from `src/http-error-subtypes.ts`. Renaming, removing, or
  reparenting a subtype is a breaking change.
- **A network failure resolves as a response with `statusCode: 0`; it does not reject.** The façade
  does this on both platforms so the interceptor chain can map it to `NetworkOrCORSError`
  uniformly. Only invalid options (an unsupported `jar`) reject.
- **`HttpStatusInterceptor` deliberately lets two 404 bodies through as successes** — the Locus and
  App API redirect codes in `src/interceptors/http-status.ts`. Do not "fix" these into rejections.

## 4. Testing Workflow

Run checks in this order:

1. `yarn workspace @webex/http-core test:unit`
2. `yarn workspace @webex/http-core test:style` and `yarn workspace @webex/http-core test:types`;
   after `build:src`, `yarn workspace @webex/http-core test:declarations`
3. `yarn workspace @webex/http-core test:integration` (starts the local fixture server itself; needs
   `WEBEX_CLIENT_ID` and `WEBEX_CLIENT_SECRET` in the workspace `.env` for test users)
4. `yarn workspace @webex/http-core test:browser` (builds the browser bundles from `dist` and `src`,
   so run `build:src` first)

Testing rules:

- Write http-core tests with Jest's own APIs: `expect`, `jest.fn`, `jest.spyOn`, and
  `jest.useFakeTimers`. This package-specific rule supersedes the repository-wide Sinon and
  `@webex/test-helper-chai` guidance, as decided for the Axios migration (D07 in
  [ADR-0003](docs/adr/0003-axios-facade-replaces-request.md)). Check an exact
  single call with `toHaveBeenCalledTimes(1)` plus `toHaveBeenCalledWith(...)`, and use `it.each` for
  more than three similar cases.
- Write tests in TypeScript. `test:types` checks them strictly through `test/tsconfig.json`, where only
  Node's types are global: import Jest's API (`describe`, `it`, `expect`, `jest`, …) from
  `@jest/globals` in each file. That package comes with Jest 30 and is deliberately not listed in
  `package.json`. When a test passes a value its type forbids on purpose, mark the line with
  `// @ts-expect-error:` and the reason rather than casting it away.
- Do not import Mocha-bound helpers (`@webex/test-helper-mocha`, `@webex/test-helper-test-users`)
  into Jest suites; provision test users with `@webex/test-users` in `beforeAll`/`afterAll`.
- Do not change a characterization pin (`test/unit/spec/characterization/`) without the recorded
  decision it names.
- Functions passed to a browser session must live in `test/integration/browser/page/`, be
  self-contained, and be named function expressions; see that folder's `harness.page.ts`.
- Add or update tests for every behavior change.
- Cover failure paths and edge cases, not only happy paths.
- Do not remove tests to make CI pass.
- Mirror a transport change in both Node and browser tests where the behavior is shared.

This package defines no coverage threshold; the repository owner confirmed there is no coverage gate
for it. Do not infer one from a platform or CI default.

## 5. Code Style and Patterns

Coding expectations:

- Follow repository style rules and static analysis output.
- Prefer small, composable functions over large procedural blocks.
- Make error handling explicit at system boundaries.
- Keep public interfaces stable unless a breaking change is requested.
- Before adding a literal path, filename, command, workflow identifier, status,
  or other policy value, search the repository for exact and semantically
  equivalent uses. When repeated production values represent one shared
  contract, move them to the narrowest owning shared module or catalog as one
  canonical named constant, enum, or type and update consumers. Keep incidental
  similarities, one-off implementation details, and independent test fixtures
  local.
- Do not import a default, named, object, or namespace binding and immediately
  re-export it. Consumers should import from the owning module; package barrels
  should use direct named re-exports.
- Do not write inline runtime `typeof` checks outside descriptively named guard
  implementations. Import and reuse the owning guard instead; TypeScript
  type-position `typeof` queries remain allowed.

Pattern example:

```text
Preferred:
- Validate external input close to the boundary.
- Return typed/structured results.
- Include actionable error messages.

Avoid:
- Passing unvalidated payloads deep into the system.
- Swallowing exceptions or returning ambiguous null values.
```

## 6. Git Workflow

- Branch naming: `[feature|fix|chore]/[short-description]`
- Commit format: conventional commits (`feat:`, `fix:`, `docs:`, `refactor:`, `test:`, `chore:`)
- Keep commits focused and reversible.
- Rebase on the target branch before opening PR.

PR checklist:

- What changed and why.
- Tests run and results.
- Risk/impact areas.
- Rollback approach.

## 7. Boundaries and Escalation

### Always

- Prefer existing patterns over introducing new architecture.
- Keep changes minimal for the requested scope.
- Call out assumptions and unknowns explicitly.

### Ask First

- Adding new dependencies or external services.
- Large refactors or schema migrations.
- Security-sensitive changes (auth, encryption, secrets handling) — this package builds
  `Authorization` headers and controls cookie credentials.
- Any destructive data or infrastructure operation.
- Changing an `HttpError` subtype name or its position in the subtype tree.

### Never

- Commit secrets, keys, or credentials.
- Bypass required checks by disabling tests or linters.
- Rewrite history on shared branches.
- Change unrelated files "while here" without clear need.
