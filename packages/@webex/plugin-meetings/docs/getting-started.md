---
type: Getting Started
title: Getting started
description: Local setup, build, run, and test routing for @webex/plugin-meetings.
tags: [onboarding]
---
<!-- sdd-generated-metadata
doc_kind: standing-doc
generated_from: getting-started@0.3.0
generated_by: claude-code
approved_by: rarajes2@cisco.com
updated_at: 2026-11-17T03:14:21Z
validation_status: pass-with-warnings
-->

# Getting started

Onboarding for **@webex/plugin-meetings**, a package inside the `webex-js-sdk` Yarn workspace. Run every command from the workspace root: `yarn` to install, and `yarn workspace @webex/plugin-meetings <script>` for the package scripts, which `package.json` defines.

## Prerequisites

| Tool or access | Version or requirement |
| -------------- | ---------------------- |
| Node.js | Use Node.js 22.14 for this repository (Node 22.14), as the workspace root `AGENTS.md` requires; the workspace `.nvmrc` selects `lts/jod` (Node 22). This package's `engines` accepts `>=18`; the workspace root `package.json` `engines.node` reads `18.x` |
| Yarn | The repository Yarn version, `yarn@3.4.1` (`packageManager` in the workspace root `package.json`) |
| Webex test users | N/A for building, unit tests, and lint. The browser tier creates Webex test users through `@webex/test-helper-test-users`, which needs `WEBEX_CLIENT_ID`, `WEBEX_CLIENT_SECRET`, and related values in the workspace `.env` |

## Install

From the repository root:

```bash
yarn
```

`yarn` is the install command, and the workspace `deploy.yml` workflow installs with it. Install from
the repository root with `yarn`.

Fresh-checkout workspace setup (building `webex-legacy-tools` and sibling `dist/`) is owned by the workspace root; see
[Prebuilding](../../../../CONTRIBUTING.md#prebuilding).

The retained `internal-README.md` contains historical branch, npm, sample, and Sauce Labs
instructions. Current root configuration and package scripts take precedence where those
instructions differ.

## Build

```bash
yarn workspace @webex/plugin-meetings build:src
```

`build:src` transpiles `src/` (`.js` and `.ts`, with source maps) to `dist/` through
`webex-legacy-tools`, then runs `yarn workspace @webex/plugin-meetings build`, which emits TypeScript declarations to `dist/types` and
copies the plugin assets. Build output is `dist/`; do not hand-edit generated output.

```bash
yarn workspace @webex/plugin-meetings build
```

The `build` script alone emits only the declarations and assets; it does not transpile `src/`, so use
`build:src` for a working `dist/`.

## Run

N/A — the package is a library, not a standalone service; sample applications elsewhere in the
repository host it (the `../../../docs/samples/browser-plugin-meetings` sample, built by the
workspace `samples:build` script). Importing `@webex/plugin-meetings` registers `webex.meetings`.

## Tests

```bash
yarn workspace @webex/plugin-meetings build:src
yarn workspace @webex/plugin-meetings test:style
yarn workspace @webex/plugin-meetings test:unit
yarn workspace @webex/plugin-meetings test:unit --targets meeting/brbState.ts
yarn workspace @webex/plugin-meetings test:browser
```

| Tier | Command | Test location | Framework | External dependencies |
| ---- | ------- | ------------- | --------- | --------------------- |
| Unit | `yarn workspace @webex/plugin-meetings test:unit` | `test/unit/spec` | mocha (`webex-legacy-tools test --unit --runner mocha`), sinon, `@webex/test-helper-chai` | None; a current `dist/` from `build:src` |
| Integration (browser) | `yarn workspace @webex/plugin-meetings test:browser` | `test/integration/spec` | karma (`webex-legacy-tools test --integration --runner karma`) with mocha, in ChromeHeadless and FirefoxHeadless | Webex test users and the services they reach; browser WebRTC and media permissions |

What each command covers:

| Tier | Command | What it covers |
|---|---|---|
| unit | `yarn workspace @webex/plugin-meetings test:unit` | source-mirrored behavior with Mocha/Sinon/test helpers |
| browser/integration | `yarn workspace @webex/plugin-meetings test:browser` | browser/media/service integration through Karma |
| lint | `yarn workspace @webex/plugin-meetings test:style` | source style/static lint (`eslint ./src/**/*.*` through `@webex/eslint-config-legacy`) |
| build/type | `yarn workspace @webex/plugin-meetings build:src` | transpilation and TypeScript declarations |

Run all of them from the workspace root.

Run `build:src` before `test:unit`. Twelve unit spec files import the package by name
(`@webex/plugin-meetings`, whose `main` is `dist/index.js`), so a stale or missing `dist/` skews unit
results.

`--targets` is relative to `test/unit/spec/` for unit tests: `yarn workspace @webex/plugin-meetings test:unit --targets
locus-info/controlsUtils.js` runs `test/unit/spec/locus-info/controlsUtils.js`. Plugin unit tests are
slow. Use the smallest `--targets` value. Temporary Mocha `.only` is permitted for a focused run, but
every `.only` must be removed before completion.

Source is under `src/`; unit tests mirror it under `test/unit/spec/`. Source paths under `src/{area}/`
mirror unit tests under `test/unit/spec/{area}/`. Core areas with broad suites include `meeting`,
`meetings`, `locus-info`, `members`, `media`, `multistream`, `breakouts`, `reachability`, `roap`, and
interceptors. Feature areas have owning test directories when current behavior is covered;
`src/reactions/` has none. Shared fixtures live under `test/unit/spec/fixture/`.

Browser/integration tests live under `test/integration/spec/` and use the package test runner. On
2026-11-16 without test-user credentials, `test:browser` bundled the suites and ran them in both
browsers: the transcription cases passed, `space-meeting` failed because no test user was created,
and the command exited 1.

### HTTPS for browser tests

Meeting browser tests require HTTPS. From the repository root, run
`yarn setup:karma-https` once to prepare the machine, then add `KARMA_HTTPS=true` to
the root `.env` file. Alternatively, enable HTTPS for one run:

```sh
KARMA_HTTPS=true yarn workspace @webex/plugin-meetings test:browser --karma-browsers chrome --targets converged-space-meetings.js
```

The browser-test command checks this setting before bundling or creating users and prints
these setup instructions if it is missing or disabled. Unit tests do not require HTTPS.

### Meeting mute-control tests

```sh
KARMA_HTTPS=true yarn workspace @webex/plugin-meetings test:browser --targets mute-controls.js
```

These cases create two disposable scheduled meetings: one uses request-to-unmute, and one
uses moderated unmute. Each fixture re-reads the saved schedule before joining. The test users
need the normal meeting-site provisioning below.
Only this suite requests `meeting:schedules_read` and `meeting:schedules_write` after the
users receive their meeting-site licenses. The OAuth client must allow both scopes. They are not added
to shared `WEBEX_SCOPE` defaults. A failed or downscoped post-provisioning login fails setup
with the missing scopes, while preserving the original token for user cleanup. The host's selected site must support
`audioConnectionOptions.allowHostToUnmuteParticipants` in both states.
If scheduling returns HTTP 400 with `'allowHostToUnmuteParticipants' can not be 'true'`,
the host/site scheduling settings do not permit moderated unmute. Enable that option for
the test host/site; adding OAuth scopes does not change this policy.

Setup fails if the service ignores the requested mode, the join resolves to a CALL, host
capabilities are missing, or post-meeting data consent is unresolved. If the site puts the
attendee in the lobby, the host admits them before media setup. The fixture waits for the
attendee device to join. It does not silently skip a mode or use a different setting.
Each scheduled meeting is deleted during teardown,
also after setup/assertion failures. Teardown leaves the attendee first, uses the SDK host
to end any meeting still in progress, then deletes the schedule. If deletion reports
“Meeting is in progress”, it retries for up to 30 seconds while the scheduling service
catches up with Locus. Other API errors are reported directly. The existing test-user helper removes
the temporary users.

The CALL cases in `journey.js` test local mute/unmute. They do not expect a host-style remote
unmute in a CALL. The positive `meeting:self:unmutedByOthers` check is retained in the
moderated MEETING case, with a check that the microphone actually unmutes.

### Meeting-site test users

For CIG users, enable meeting-site provisioning by providing either
`WEBEX_TEST_USERS_ORG_ADMIN_AUTHORIZATION`
(including `Bearer`) or `WEBEX_TEST_USERS_ORG_ADMIN_USER` and
`WEBEX_TEST_USERS_ORG_ADMIN_PASSWORD`. `IDENTITY_BASE_URL` must address the same environment.
Keep actual credentials in local or managed test configuration.

Before creating each batch, the helper uses the org-admin authorization and `ATLAS_SERVICE_URL`
to discover the first active site with a WXSFREE meeting license in catalog order, along with
the organization's active FTM, FTC and FMS basic licenses. The catalog request includes
synthetic licenses. Set `WEBEX_SITE` to override the site and/or `WEBEX_TEST_USERS_LICENSE_IDS`
to override the licenses with a comma-separated list of IDs for the target org/site. When
only license IDs are supplied, discovery selects their matching site. Missing or ambiguous
license matches fail setup before user creation.

The helper requests `basicMeeting`, explicitly assigns the configured licenses, synchronizes
the site, sets the preferred site, and obtains a fresh user token before SDK registration.
The OAuth client must allow `meeting:preferences_read`. For site-provisioned meeting users,
the helper adds this scope to `config.scope` (or `WEBEX_SCOPE` when no override is supplied)
for both creation and the fresh login, without changing the shared environment or caller
configuration. An existing copy of the scope is not duplicated.

This addition belongs in the meetings helper because generic test users have no meeting-site
provisioning and can receive tokens without meeting scopes. Core token tests validate the
granted scopes against the shared defaults and downscope from that set; putting the meeting
scope in `.env.default` makes those tests expect a scope their users cannot obtain. Keep
`meeting:preferences_read` out of a shared local `WEBEX_SCOPE` override as well.

The scope authorizes reading meeting preferences and discovering the preferred site; license
assignment uses the org-admin authorization. CIG's initial user token predates site provisioning
and may omit meeting scopes, so the helper logs the user in again after provisioning.

Without org-admin credentials/authorization or an explicit site, and for Whistler users,
the helper retains the default creation flow. An explicit site requires org-admin authorization.
Provisioning errors fail setup. Space-meeting fixtures must provide `displayName`, because
App API requires a non-null `title` when the SDK creates an instant space meeting.

When adding tests, follow the existing file's style, use Sinon and `@webex/test-helper-chai`, prefer
`calledOnceWithExactly`, use fake timers for timer/retry behavior, and parameterize more than three
similar cases. Use Sinon for mocks/stubs and assertions from `@webex/test-helper-chai`.

- Coverage or quality gate: No package-specific numeric coverage or static-analysis threshold exists,
  by repository-owner confirmation. This does not waive tests: behavior changes need focused
  positive/negative/cleanup coverage, package build, and lint proportional to risk.
  `.sdd/manifest.json` coverage describes documentation trust, not code-test percentage.
- Enforcement source: the workspace `.github/workflows/pull-request.yml` runs `test:unit` and
  `test:style` for changed packages and their dependents, and `test:browser` for changed packages;
  it sets no coverage threshold for this package, which defines no `test:coverage` script.
- Test environment or QA dependencies: Unit tests mock Webex/core/media dependencies and should not
  require production credentials. Browser/integration tests may require browser WebRTC, media
  permissions, Webex test users, remote services, and managed environment values.

Do not run the `test:broken` script: it chains `test:integration`, which this package does not
define.

## Configuration and secrets

- Required configuration: none for build, unit tests, and lint. The plugin's runtime defaults are in
  `src/config.ts`.
- Secret source: environment files and CI/test credentials are local/managed inputs. Unit work is
  local/mocked. Browser or integration flows can require Webex test users, remote services, media
  permissions, and environment credentials; never commit these values. Never add credentials, Webex
  user secrets, Sauce Labs keys, or tokens to source control. Node 22.14 is the repository
  development runtime; do not commit `.env`, credentials, or test-user secrets.
- Package or artifact access: npm/workspace resolution is controlled by repository configuration and
  `package.json`; do not replace workspace dependencies with ad-hoc source paths. Public consumption
  is through `@webex/plugin-meetings`; local development normally uses the workspace build rather
  than publishing.
- Required neighboring repositories or workspace layout: this package lives at
  `packages/@webex/plugin-meetings/` inside the `webex-js-sdk` monorepo. Shared packages are resolved
  through Yarn workspaces. Run package scripts from the repository root as
  `yarn workspace @webex/plugin-meetings <script>`, and avoid modifying
  neighboring packages unless the approved task requires their contract.
- Platform, simulator, device, or SDK setup: none for build and unit tests; the browser tier launches
  headless Chrome and Firefox.
- Never commit credentials or copy production secrets into a local config.

## First-run verification

1. Confirm `node --version` reports the repository-required runtime, `v22.14.0`.
2. Build the package with `yarn workspace @webex/plugin-meetings build:src`.
3. Run the smallest mirrored unit-test target for the module you will change, for example
   `yarn workspace @webex/plugin-meetings test:unit --targets locus-info/controlsUtils.js`.
4. Run lint on the package with `yarn workspace @webex/plugin-meetings test:style`.
5. Before finishing, confirm no temporary Mocha `.only` remains.

Expected result: the build, the focused unit target, and lint exit zero. On 2026-11-16 the
`locus-info/controlsUtils.js` target reported 74 passing tests, and `test:style` reported 0
errors and 163 warnings, including "File ignored" notices for the Markdown files under `src/`.

## Next steps

- Orientation and rules: [`../AGENTS.md`](../AGENTS.md), including its testing workflow and review
  checklist
- Module routing and each module's test strategy and traceability:
  [Specification registry](specs/README.md)
- Architecture: [Package architecture](architecture.md)
- Public and event boundaries: the contract index in [Package architecture](architecture.md)
- Retained consumer examples: [`../README.md`](../README.md) and [`../UPGRADING.md`](../UPGRADING.md)
- [Documentation index](index.md)
