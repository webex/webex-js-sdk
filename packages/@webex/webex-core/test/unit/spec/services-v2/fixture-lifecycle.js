/*!
 * Copyright (c) 2026 Cisco Systems, Inc. See LICENSE file.
 */
import {spawnSync} from 'child_process';
import path from 'path';
import {assert} from '@webex/test-helper-chai';
import {nodeOnly} from '@webex/test-helper-mocha';

describe('Unstubbed metrics delivery failure lifecycle', () => {
  ['active-map', 'clean-catalog', 'replace-postauth', 'downscope-failure'].forEach((scenario) => {
    nodeOnly(it)(
      `exits naturally after shutting down metrics for ${scenario}`,
      () => {
        const result = spawnSync(
          process.execPath,
          [path.resolve(__dirname, '../../fixtures/services-metrics-exit.cjs'), scenario],
          {cwd: path.resolve(__dirname, '../../../..'), encoding: 'utf8', timeout: 5000}
        );
        assert.isUndefined(result.error, result.stdout + result.stderr);
        assert.strictEqual(result.status, 0, result.stdout + result.stderr);
        assert.include(result.stdout, `fixture complete: ${scenario}`);
      },
      10000
    );
  });
});
