/*!
 * Copyright (c) 2015-2026 Cisco Systems, Inc. See LICENSE file.
 */

import type {ChildProcess} from 'child_process';

import type createIframeVirtualEnvironment from '@locker/near-membrane-dom';
import type * as HttpCoreModule from '@webex/http-core';

import type {Harness} from '../jest/harness-server';

declare global {
  // Jest shares `global` between a project's globalSetup and globalTeardown (test/jest/).
  /* eslint-disable no-var, vars-on-top */
  var httpCoreFixtureServer: ChildProcess | undefined;
  var httpCoreBundleDirectory: string | undefined;
  var httpCoreHarness: Harness | undefined;
  /* eslint-enable no-var, vars-on-top */

  interface Window {
    /**
     * Set by the bundle entry test/integration/browser/fixtures/entry.ts. Page functions other than
     * harness.page.ts run only after `waitForHttpCore` has seen it.
     */
    HttpCore: typeof HttpCoreModule;
    /**
     * Set by the membrane host entry test/integration/browser/fixtures/membrane-host.ts, on
     * membrane-hosted pages only.
     */
    createVirtualEnvironment?: typeof createIframeVirtualEnvironment;
  }
}

export {};
