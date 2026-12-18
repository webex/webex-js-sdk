/*!
 * Copyright (c) 2015-2026 Cisco Systems, Inc. See LICENSE file.
 */

import * as fixtureServer from './fixture-server';

/**
 * Global teardown for the Jest `integration` project: stops the fixture server and waits for it to
 * exit, so a run never leaves the fixture ports bound.
 * @returns {Promise<void>}
 */
export default async function globalTeardown(): Promise<void> {
  await fixtureServer.stop(global.httpCoreFixtureServer);
}
