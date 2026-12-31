/*!
 * Copyright (c) 2015-2026 Cisco Systems, Inc. See LICENSE file.
 */

/**
 * Synthetic frozen-environment coverage (W04, D03). The vendored XHR fork exists so browser requests
 * keep working where objects are fully frozen (Salesforce Aura/Locker, ADR-0001). These cases freeze
 * progressively more of the page and run requests through the bundled browser transport.
 *
 * They do not replace evidence from a real Salesforce host, which was never obtained (G4 in
 * docs/adr/0003-axios-facade-replaces-request.md; see ADR-0002). Each level gets a fresh browser because freezing cannot be undone.
 */

import {beforeAll, describe, expect, it} from '@jest/globals';

import {openSession, targets} from './lib/browsers';
import frozenPage from './page/frozen.page';

const LEVELS = ['xhr-instances', 'xhr-prototypes', 'intrinsics'];

describe.each(targets())('frozen environments in %s with the %s bundle', (browserName, bundle) => {
  describe.each(LEVELS)('with frozen %s', (level) => {
    let result: Awaited<ReturnType<typeof frozenPage.frozenRequests>>;

    beforeAll(async () => {
      const session = await openSession(browserName, bundle);

      try {
        result = await session.evaluate(frozenPage.frozenRequests, {
          level,
          jsonUri: '/fixtures/json/get',
          uploadUri: '/fixtures/files/reflect',
          fileUri: '/fixtures/sample-image-small-one.png',
        });
      } finally {
        await session.close();
      }
    }, 60000);

    it('really freezes instances (a new property does not stick)', () => {
      expect(result.newPropertiesBlocked).toBe(true);
    });

    it('completes a JSON GET', () => {
      expect(result.error).toBeUndefined();
      expect(result.getStatus).toBe(200);
      expect(result.getBody).toEqual({isObject: true});
    });

    it('completes a file POST and emits upload progress', () => {
      expect(result.postStatus).toBe(200);
      expect(result.uploads).toBeGreaterThan(0);
    });
  });
});
