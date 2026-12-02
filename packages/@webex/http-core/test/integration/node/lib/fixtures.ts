/*!
 * Copyright (c) 2015-2026 Cisco Systems, Inc. See LICENSE file.
 */

/**
 * Node-side access to the shared fixture files served by @webex/test-helper-server.
 *
 * Replaces the legacy `@webex/test-helper-file` import, whose default export is undefined and whose
 * Node `fetch()` spread a Buffer into a plain object, so the legacy upload tests never ran (found
 * in W02).
 */

import fs from 'fs';
import path from 'path';

import {it} from '@jest/globals';

const STATIC_DIRECTORY = path.join(
  path.dirname(require.resolve('@webex/test-helper-server/package.json')),
  'static'
);

/**
 * @param {string} filename
 * @returns {string}
 */
export const fixturePath = (filename: string): string => path.join(STATIC_DIRECTORY, filename);

/**
 * @param {string} filename
 * @returns {Buffer}
 */
export const readFixture = (filename: string): Buffer => fs.readFileSync(fixturePath(filename));

/**
 * Mirrors the legacy `flaky(it, process.env.SKIP_FLAKY_TESTS)` from @webex/test-helper-mocha: the
 * test is skipped when SKIP_FLAKY_TESTS is set to anything other than "false".
 * @returns {Function} `it` or `it.skip`
 */
export const flakyIt = (): typeof it | typeof it.skip => {
  const flag = process.env.SKIP_FLAKY_TESTS;

  return flag && flag !== 'false' ? it.skip : it;
};
