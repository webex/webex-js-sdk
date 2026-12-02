/*!
 * Copyright (c) 2015-2026 Cisco Systems, Inc. See LICENSE file.
 */

/**
 * Jest-driven real-browser port (W04) of the browser cases of the retired Karma suite's request
 * spec (deleted in W12), plus CORS, network-failure, and MIME-race (D09) coverage.
 *
 * Every browser × bundle pair from lib/browsers.ts runs the whole file in a fresh browser.
 * `/fixtures/...` URLs are same-origin and proxied to the fixture server by the harness, matching
 * what @webex/test-helper-make-local-url returned under Karma.
 */

import {afterAll, beforeAll, describe, expect, it} from '@jest/globals';

import {flakyIt} from '../node/lib/fixtures';

import type {BrowserSession} from './lib/browsers';
import {openSession, targets} from './lib/browsers';
import requestPage from './page/request.page';

const SESSION_TIMEOUT_MS = 60000;
const fixtures = (path: string) => `/fixtures${path}`;
const PNG = fixtures('/sample-image-small-one.png');

describe.each(targets())('http-core request() in %s with the %s bundle', (browserName, bundle) => {
  let session: BrowserSession;

  beforeAll(async () => {
    session = await openSession(browserName, bundle);
  }, SESSION_TIMEOUT_MS);

  afterAll(async () => {
    if (session) {
      await session.close();
    }
  });

  const summary = (arg: Parameters<typeof requestPage.requestSummary>[0]) =>
    session.evaluate(requestPage.requestSummary, arg);
  const rejection = (arg: Parameters<typeof requestPage.rejection>[0]) =>
    session.evaluate(requestPage.rejection, arg);

  describe('GET', () => {
    it('retrieves html', async () => {
      const res = await summary({options: {uri: fixtures('/')}});

      expect(res.statusCode).toBe(200);
      expect(res.bodyType).toBe('string');
    });

    it('attaches the request options object to every response', async () => {
      const res = await summary({uriOnly: fixtures('/')});

      expect(res.hasOptions).toBe(true);
      expect(res.optionsUri).toBe(fixtures('/'));
    });

    it('accepts `uri` as a separate parameter from `options`', async () => {
      const res = await summary({uriOnly: fixtures('/')});

      expect(res.statusCode).toBe(200);
      expect(res.bodyType).toBe('string');
    });

    it('normalizes `options.url` as `options.uri`', async () => {
      const res = await summary({options: {url: fixtures('/')}});

      expect(res.statusCode).toBe(200);
      expect(res.bodyType).toBe('string');
    });

    it('retrieves JSON', async () => {
      const res = await summary({options: {uri: fixtures('/json/get')}});

      expect(res.statusCode).toBe(200);
      expect(res.body).toEqual({isObject: true});
    });

    it('emits download progress events', async () => {
      const count = await session.evaluate(requestPage.downloadProgressCount, {uri: PNG});

      expect(count).toBeGreaterThan(0);
    });

    describe('with responseType="buffer"', () => {
      it('retrieves a file as a buffer', async () => {
        const res = await summary({options: {uri: PNG, responseType: 'buffer'}});

        expect(res.bodyType).toBe('ArrayBuffer');
      });
    });

    describe('with responseType="blob"', () => {
      it('retrieves a file as a file', async () => {
        const res = await summary({options: {uri: PNG, responseType: 'blob'}});

        expect(res.bodyType).toBe('Blob');
      });
    });

    // SPARK-413317: calls a live external host; skipped in the legacy suite as well.
    it.skip('makes CORS compatible calls', async () => {
      const res = await summary({options: {uri: 'https://ds.ciscospark.com/v1/region/'}});

      expect(res.statusCode).not.toBe(0);
    });

    it('fails with a subtyped error', async () => {
      const err = await rejection({options: {uri: fixtures('/not-a-route')}});

      expect(err.rejected).toBe(true);
      expect(err.isHttpError).toBe(true);
      expect(err.isBadRequest).toBe(true);
    });

    it('passes cookies', async () => {
      const statusCode = await session.evaluate(requestPage.cookieRoundTrip, {
        setUri: fixtures('/cookies/set'),
        expectUri: fixtures('/cookies/expect'),
        flag: 'jar',
      });

      expect(statusCode).toBe(200);
    });

    it.each([
      ['user/pass', {pass: 'basicpass', user: 'basicuser'}],
      ['username/password', {password: 'basicpass', username: 'basicuser'}],
    ])('makes Basic Auth authenticated requests with %s', async (title, auth) => {
      const res = await summary({options: {uri: fixtures('/requires-basic-auth'), auth}});

      expect(res.statusCode).toBe(200);
    });

    it('makes Bearer Auth authenticated requests', async () => {
      const res = await summary({
        options: {uri: fixtures('/requires-bearer-auth'), auth: {bearer: 'bearertoken'}},
      });

      expect(res.statusCode).toBe(200);
    });

    it('encodes querystring parameters', async () => {
      // treat all types as strings because that`s how querystrings get parsed on the server
      const qs = {
        string: 'this is a string',
        object: {
          string: 'this is a another string',
          boolean: 'true',
          integer: '5',
        },
      };

      const res = await summary({options: {uri: fixtures('/return-qs-as-object'), qs}});

      expect(res.body).toEqual(qs);
    });
  });

  flakyIt()('submits files as multipart form data', async () => {
    const name = 'sample-powerpoint-two-page.ppt';

    const originalname = await session.evaluate(requestPage.multipartUpload, {
      fileUri: fixtures(`/${name}`),
      uploadUri: fixtures('/files/metadata'),
      name,
    });

    // This asserts that the server received the file and was able to decode its filename.
    expect(originalname).toBe(name);
  });

  describe.each(['PUT', 'PATCH', 'POST'])('%s', (method) => {
    it('submits json', async () => {
      const payload = {
        string: 'this is a string',
        object: {
          string: 'this is a another string',
          boolean: 'true',
          integer: '5',
        },
      };

      const res = await summary({options: {method, uri: fixtures('/json/set'), body: payload}});

      expect(res.statusCode).toBe(200);
      expect(res.body).toEqual(payload);
    });

    it('submits urlencoded form data', async () => {
      const res = await summary({
        options: {method, uri: fixtures('/form/reflect'), form: {a: 1, b: 2}},
      });

      expect(res.statusCode).toBe(200);
      expect(res.body).toEqual({a: '1', b: '2'});
    });

    it('submits files', async () => {
      const result = await session.evaluate(requestPage.submitFile, {
        method,
        fileUri: PNG,
        uploadUri: fixtures('/files/reflect'),
      });

      expect(result.receivedType).toBe(result.sentType);
      expect(result.sameBytes).toBe(true);
    });

    it('emits upload progress events', async () => {
      const count = await session.evaluate(requestPage.uploadProgressCount, {
        method,
        fileUri: PNG,
        uploadUri: fixtures('/files/reflect'),
      });

      expect(count).toBeGreaterThan(0);
    });
  });

  // W07: a caller-supplied options.request replaces the built-in transport while both interceptor
  // phases still run around it.
  describe('custom transport (options.request)', () => {
    it('runs request interceptors, then the custom transport, then response interceptors', async () => {
      const result = await session.evaluate(requestPage.customTransport, {
        uri: fixtures('/json/get'),
      });

      expect(result).toEqual({
        rejected: false,
        called: 1,
        markerSeen: 'set-by-interceptor',
        statusCode: 200,
        body: {isObject: true},
      });
    });

    it('rejects a 404 from the custom transport with HttpError.NotFound', async () => {
      const result = await session.evaluate(requestPage.customTransport, {
        uri: fixtures('/not-a-route'),
      });

      expect(result).toEqual({
        rejected: true,
        called: 1,
        markerSeen: 'set-by-interceptor',
        statusCode: 404,
        isNotFound: true,
      });
    });
  });

  describe('browser coverage added in W04', () => {
    const corsOrigin = () => `http://localhost:${process.env.CORS_PORT}`;

    it('reads JSON from another origin that allows CORS', async () => {
      const res = await summary({options: {uri: `${corsOrigin()}/json/get`}});

      expect(res.statusCode).toBe(200);
      expect(res.body).toEqual({isObject: true});
    });

    it.each(['jar', 'withCredentials'] as const)(
      'passes cookies to endpoints on other origins with %s',
      async (flag) => {
        const statusCode = await session.evaluate(requestPage.cookieRoundTrip, {
          setUri: `${corsOrigin()}/cookies/set`,
          expectUri: `${corsOrigin()}/cookies/expect`,
          flag,
        });

        expect(statusCode).toBe(200);
      }
    );

    it('rejects a CORS-blocked response with NetworkOrCORSError and statusCode 0', async () => {
      const err = await rejection({
        options: {uri: `${process.env.HTTP_CORE_HARNESS_NO_CORS_ORIGIN}/`},
      });

      expect(err).toEqual(
        expect.objectContaining({
          rejected: true,
          isNetworkOrCORSError: true,
          statusCode: 0,
        })
      );
    });

    it('makes network errors look mostly like HTTP errors', async () => {
      const err = await rejection({uriOnly: 'http://localhost:1/not-a-route'});

      expect(err).toEqual(
        expect.objectContaining({
          rejected: true,
          isNetworkOrCORSError: true,
          statusCode: 0,
        })
      );
    });

    // D09 (fixed in W06): detection finishes before dispatch, so the detected type is on the wire
    // and in options.headers. Before, a typed Blob went out with the browser's own type and an
    // ArrayBuffer with none. ArrayBuffer detection still throws in browsers (CB-09, deferred, see
    // below), so it falls back to application/octet-stream.
    it.each([
      ['a typed Blob', 'blob', 'image/png', 'image/png'],
      ['an ArrayBuffer', 'arraybuffer', 'application/octet-stream', 'application/octet-stream'],
    ] as const)(
      'sends %s with content-type %p and records %p',
      async (title, kind, sent, written) => {
        const result = await session.evaluate(requestPage.sentContentType, {
          method: 'PUT',
          kind,
          fileUri: PNG,
          echoUri: '/harness/echo',
        });

        expect(result).toEqual({sent, writtenAfterwards: written});
      }
    );

    // SUSPECTED-BUG: file-type@16 needs a global Buffer, which neither bundle provides, so detect()
    // throws for ArrayBuffer and Uint8Array input in browsers (Node and the fake-XHR tests are
    // unaffected). @webex/helper-image calls detect() in browsers. Decision CB-09 (1 Dec 2026):
    // deferred during W06 (the fixing file-type releases are ESM-only, which Jest cannot load in
    // Node); keep this pin until a fix is decided.
    it('detect() resolves a Blob type but throws for ArrayBuffer and Uint8Array input', async () => {
      const result = await session.evaluate(requestPage.detectKinds, {fileUri: PNG});

      // The ReferenceError wording is engine-specific ("Buffer is not defined" in Chromium and
      // Firefox, "Can't find variable: Buffer" in WebKit).
      const missingBuffer = {ok: false, error: expect.stringMatching(/\bBuffer\b/)};

      expect(result).toEqual({
        blob: {ok: true, value: 'image/png'},
        arrayBuffer: missingBuffer,
        uint8Array: missingBuffer,
      });
    });
  });
});
