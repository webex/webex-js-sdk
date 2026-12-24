/*!
 * Copyright (c) 2015-2026 Cisco Systems, Inc. See LICENSE file.
 */

/**
 * Global setup for the Jest `browser` project (W04): starts the fixture server, builds the browser
 * bundles into a temporary directory, and starts the harness origins. Test workers read the
 * locations from the HTTP_CORE_HARNESS_* environment variables set here.
 * @returns {Promise<void>}
 */

import fs from 'fs';
import os from 'os';
import path from 'path';

import '@webex/env-config-legacy';

import * as fixtureServer from './fixture-server';
import {buildBrowserBundles} from './browser-bundles';
import {startHarness} from './harness-server';

export default async function browserGlobalSetup(): Promise<void> {
  const bundleDirectory = fs.mkdtempSync(path.join(os.tmpdir(), 'http-core-browser-'));

  global.httpCoreFixtureServer = await fixtureServer.start();
  global.httpCoreBundleDirectory = bundleDirectory;

  await buildBrowserBundles(bundleDirectory);

  const harness = await startHarness({
    bundleDirectory,
    fixturePort: parseInt(process.env.FIXTURE_PORT as string, 10),
  });

  global.httpCoreHarness = harness;
  process.env.HTTP_CORE_HARNESS_ORIGIN = harness.origin;
  process.env.HTTP_CORE_HARNESS_NO_CORS_ORIGIN = harness.noCorsOrigin;
  process.env.HTTP_CORE_HARNESS_BUNDLES = path.join(bundleDirectory, 'bundles.json');
}
