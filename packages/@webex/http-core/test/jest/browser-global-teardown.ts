/*!
 * Copyright (c) 2015-2026 Cisco Systems, Inc. See LICENSE file.
 */

import fs from 'fs';

import * as fixtureServer from './fixture-server';

/**
 * Global teardown for the Jest `browser` project: stops the harness origins and the fixture server
 * and removes the temporary bundle directory.
 * @returns {Promise<void>}
 */
export default async function browserGlobalTeardown(): Promise<void> {
  if (global.httpCoreHarness) {
    await global.httpCoreHarness.close();
  }
  await fixtureServer.stop(global.httpCoreFixtureServer);
  if (global.httpCoreBundleDirectory) {
    fs.rmSync(global.httpCoreBundleDirectory, {recursive: true, force: true});
  }
}
