/*!
 * Copyright (c) 2015-2026 Cisco Systems, Inc. See LICENSE file.
 */

/**
 * Global setup for the Jest `integration` project: loads the workspace environment and starts the
 * shared fixture server.
 * @returns {Promise<void>}
 */

import '@webex/env-config-legacy';

import * as fixtureServer from './fixture-server';

export default async function globalSetup(): Promise<void> {
  // Jest shares `global` between globalSetup and globalTeardown.
  global.httpCoreFixtureServer = await fixtureServer.start();
}
