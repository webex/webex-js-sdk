/*!
 * Copyright (c) 2015-2026 Cisco Systems, Inc. See LICENSE file.
 */

/**
 * Jest-driven real-browser port (W04) of the retired Karma suite's progress-event spec (deleted in
 * W12), evaluated against the bundled `ProgressEvent` inside each browser.
 */

import {beforeAll, describe, expect, it} from '@jest/globals';

import {openSession, targets} from './lib/browsers';
import errorsPage from './page/errors.page';

// null stands for undefined; errorsPage.progressEventFacts maps it back inside the page.
const CASES: Array<[number | null, number | null, boolean]> = [
  [null, null, false],
  [10, null, false],
  [null, 10, false],
  [10, 10, true],
  [10, 0, false],
  [0, 0, false],
];

describe.each(targets())(
  'http-core ProgressEvent in %s with the %s bundle',
  (browserName, bundle) => {
    let facts: ReturnType<typeof errorsPage.progressEventFacts>;

    beforeAll(async () => {
      const session = await openSession(browserName, bundle);

      try {
        facts = await session.evaluate(errorsPage.progressEventFacts, {
          pairs: CASES.map(([loaded, total]): [number | null, number | null] => [loaded, total]),
        });
      } finally {
        await session.close();
      }
    }, 60000);

    it('exposes loaded, total, and lengthComputable', () => {
      expect(facts.hasLoaded).toBe(true);
      expect(facts.hasTotal).toBe(true);
      expect(facts.hasLengthComputable).toBe(true);
    });

    it('matches the values passed to the constructor', () => {
      expect(facts.loaded).toBe(100);
      expect(facts.total).toBe(500);
    });

    it('indicates that request progress can be computed', () => {
      expect(facts.lengthComputable).toBe(true);
    });

    it.each(
      CASES.map((item, index): [number | null, number | null, boolean, number] => [...item, index])
    )('new ProgressEvent(%p, %p).lengthComputable is %s', (loaded, total, result, index) => {
      expect(facts.cases[index]).toBe(result);
    });
  }
);
