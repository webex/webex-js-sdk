/*!
 * Copyright (c) 2015-2026 Cisco Systems, Inc. See LICENSE file.
 */

/**
 * Sandboxed-host coverage (W07, D03). Each http-core bundle is evaluated inside a near-membrane
 * sandbox (`@locker/near-membrane-dom`, the open-source core of Salesforce Lightning Web Security),
 * so its window, XMLHttpRequest, fetch, and Blob reach the page only through membrane proxies.
 *
 * This emulates LWS-style membranes without LWS's own distortions; it is not evidence from a real
 * Salesforce org, and it does not model legacy Aura Locker (G4, ADR-0002).
 */

import {beforeAll, describe, expect, it} from '@jest/globals';

import {openSession, targets} from './lib/browsers';
import membranePage from './page/membrane.page';

const SESSION_TIMEOUT_MS = 60000;

describe.each(targets())(
  'near-membrane sandbox in %s with the %s bundle',
  (browserName, bundle) => {
    let result: Awaited<ReturnType<typeof membranePage.membraneRequests>>;

    beforeAll(async () => {
      const session = await openSession(browserName, bundle, {host: 'membrane'});

      try {
        result = await session.evaluate(membranePage.membraneRequests, {
          bundle,
          jsonUri: '/fixtures/json/get',
          fileUri: '/fixtures/sample-image-small-one.png',
          uploadUri: '/fixtures/files/reflect',
          missingUri: '/fixtures/not-a-route',
        });
      } finally {
        await session.close();
      }
    }, SESSION_TIMEOUT_MS);

    it('loads inside the sandbox without touching the page global', () => {
      expect(result.loadError).toBeUndefined();
      expect(result.pageHasHttpCore).toBe(false);
    });

    it('completes a JSON GET', () => {
      expect(result.getError).toBeUndefined();
      expect(result.getStatus).toBe(200);
      expect(result.getBody).toEqual({isObject: true});
    });

    it('uploads a file and emits upload progress', () => {
      expect(result.postError).toBeUndefined();
      expect(result.postStatus).toBe(200);
      expect(result.uploads).toBeGreaterThan(0);
    });

    it('rejects a 404 with HttpError.NotFound', () => {
      expect(result.missing).toEqual({name: 'NotFound', statusCode: 404, isNotFound: true});
    });

    it('rejects an unreachable host with NetworkOrCORSError', () => {
      expect(result.network).toEqual({statusCode: 0, isNetworkOrCORSError: true});
    });
  }
);

// Known limitation (W07): Axios assigns `constructor` and `toString` onto plain objects while it
// loads, which throws once Object.prototype is frozen (the JavaScript "override mistake"). So the
// bundle cannot load if a host freezes the intrinsics before it. The pre-Axios http-core 3.13.1
// loaded there, but the shipped full-SDK UMD bundles (webex, meetings, calling) already fail there
// for their own code, so it is not a host the SDK supports. Freezing after load is covered by
// frozen-environment.ts. If this pin starts failing, Axios has fixed it: record that and drop it.
describe.each(targets())(
  'intrinsics frozen before the bundle loads in %s with the %s bundle',
  (browserName, bundle) => {
    it(
      'fails to load, because Axios hits the override mistake',
      async () => {
        const session = await openSession(browserName, bundle, {host: 'membrane'});

        try {
          const result = await session.evaluate(membranePage.frozenBeforeLoad, {bundle});

          expect(result.loaded).toBe(false);
          expect(result.error).toMatch(/read.?only|cannot assign|cannot redefine/i);
        } finally {
          await session.close();
        }
      },
      SESSION_TIMEOUT_MS
    );
  }
);
