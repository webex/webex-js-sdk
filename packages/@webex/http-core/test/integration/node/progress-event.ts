/*!
 * Copyright (c) 2015-2026 Cisco Systems, Inc. See LICENSE file.
 */

/**
 * Jest port (W03) of the retired Mocha suite's progress-event spec (deleted in W12).
 */

import {beforeEach, describe, expect, it} from '@jest/globals';
import {ProgressEvent} from '@webex/http-core';

describe('http-core', () => {
  describe('ProgressEvent', () => {
    let event: InstanceType<typeof ProgressEvent>;

    const loaded = 100;
    const total = 500;

    beforeEach(() => {
      event = new ProgressEvent(loaded, total);
    });

    describe('#loaded', () => {
      it('exists', () => {
        expect(event).toHaveProperty('loaded');
      });

      it('matches the value passed to the constructor', () => {
        expect(event.loaded).toBe(loaded);
      });
    });

    describe('#total', () => {
      it('exists', () => {
        expect(event).toHaveProperty('total');
      });

      it('matches the value passed to the constructor', () => {
        expect(event.total).toBe(total);
      });
    });

    describe('#lengthComputable', () => {
      it('exists', () => {
        expect(event).toHaveProperty('lengthComputable');
      });

      describe('indicates that request progress can be computed', () => {
        it('is true for the constructed event', () => {
          expect(event.lengthComputable).toBe(true);
        });

        it.each([
          [undefined, undefined, false],
          [10, undefined, false],
          [undefined, 10, false],
          [10, 10, true],
          [10, 0, false],
          [0, 0, false],
        ])('new ProgressEvent(%p, %p).lengthComputable is %s', (itemLoaded, itemTotal, result) => {
          // @ts-expect-error: rows pass undefined for loaded or total, which the constructor's types forbid
          expect(new ProgressEvent(itemLoaded, itemTotal).lengthComputable).toBe(result);
        });
      });
    });
  });
});
