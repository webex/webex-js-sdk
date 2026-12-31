/*!
 * Copyright (c) 2015-2026 Cisco Systems, Inc. See LICENSE file.
 */

/**
 * Jest port (W03) of the Node-applicable cases of the retired Mocha suite's request spec
 * (deleted in W12); test/integration/browser/request.ts holds the browser-only cases.
 *
 * Differences from the legacy file:
 * - Upload fixtures come from lib/fixtures.ts instead of the broken `@webex/test-helper-file`.
 * - The multipart case returns its promise, so its assertion now runs.
 */

import {describe, expect, it, jest} from '@jest/globals';
import fs from 'fs';

import {HttpError, request} from '@webex/http-core';
import type {HttpRequestOptions} from '@webex/http-core';
import makeLocalUrl from '@webex/test-helper-make-local-url';

import {fixturePath, flakyIt, readFixture} from './lib/fixtures';

const rejectionOf = (promise: Promise<unknown>) =>
  promise.then(
    () => {
      throw new Error('Expected the request to reject');
    },
    (reason) => reason
  );

describe('http-core', () => {
  describe('request()', () => {
    describe('GET', () => {
      it('retrieves html', async () => {
        const res = await request({uri: makeLocalUrl('/')});

        expect(res.statusCode).toBe(200);
        expect(typeof res.body).toBe('string');
      });

      it('attaches the request options object to every response', async () => {
        const res = await request(makeLocalUrl('/'));

        expect(res).toHaveProperty('options');
        expect(res.options).toHaveProperty('uri');
        expect(res.options.uri).toBe(makeLocalUrl('/'));
      });

      it('accepts `uri` as a separate parameter from `options`', async () => {
        const res = await request(makeLocalUrl('/'));

        expect(res.statusCode).toBe(200);
        expect(typeof res.body).toBe('string');
      });

      it('normalizes `options.url` as `options.uri`', async () => {
        const res = await request({url: makeLocalUrl('/')});

        expect(res.statusCode).toBe(200);
        expect(typeof res.body).toBe('string');
      });

      it('retrieves JSON', async () => {
        const res = await request({uri: makeLocalUrl('/json/get')});

        expect(res.statusCode).toBe(200);
        expect(res.body).toEqual({isObject: true});
      });

      it('emits download progress events', async () => {
        const options: HttpRequestOptions = {uri: makeLocalUrl('/sample-image-small-one.png')};
        const promise = request(options);
        const listener = jest.fn();

        options.download!.on('progress', listener);

        await promise;

        expect(listener).toHaveBeenCalled();
      });

      describe('with responseType="buffer"', () => {
        it('retrieves a file as a buffer', async () => {
          const res = await request({
            uri: makeLocalUrl('/sample-image-small-one.png'),
            responseType: 'buffer',
          });

          expect(Buffer.isBuffer(res.body)).toBe(true);
        });
      });

      describe('with responseType="blob"', () => {
        // In Node the legacy `isBlobLike` helper is `isBuffer`.
        it('retrieves a file as a file', async () => {
          const res = await request({
            uri: makeLocalUrl('/sample-image-small-one.png'),
            responseType: 'blob',
          });

          expect(Buffer.isBuffer(res.body)).toBe(true);
        });
      });

      // SPARK-413317: calls a live external host; skipped in the legacy suite as well.
      it.skip('makes CORS compatible calls', async () => {
        const res = await request({uri: 'https://ds.ciscospark.com/v1/region/'});

        expect(res.statusCode).not.toBe(0);
      });

      it('fails with a subtyped error', async () => {
        const err = await rejectionOf(request({uri: makeLocalUrl('/not-a-route')}));

        expect(err).toBeInstanceOf(HttpError);
        expect(err).toBeInstanceOf(HttpError.BadRequest);
      });

      it('makes network errors look mostly like HTTP errors', async () => {
        const err = await rejectionOf(request('https://localhost:0/not-a-route'));

        expect(err).toBeInstanceOf(HttpError.NetworkOrCORSError);
      });

      it('passes cookies', async () => {
        await request({uri: makeLocalUrl('/cookies/set'), jar: true});
        const res = await request({uri: makeLocalUrl('/cookies/expect'), jar: true});

        expect(res.statusCode).toBe(200);
      });

      it('passes cookies to endpoints on other origins', async () => {
        const origin = `http://localhost:${process.env.CORS_PORT}`;

        const viaJar = request({uri: `${origin}/cookies/set`, jar: true})
          .then(() => request({uri: `${origin}/cookies/expect`, jar: true}))
          .then((res) => expect(res.statusCode).toBe(200));

        const viaCredentials = request({uri: `${origin}/cookies/set`, withCredentials: true})
          .then(() => request({uri: `${origin}/cookies/expect`, withCredentials: true}))
          .then((res) => expect(res.statusCode).toBe(200));

        await Promise.all([viaJar, viaCredentials]);
      });

      it.each([
        ['user/pass', {pass: 'basicpass', user: 'basicuser'}],
        ['username/password', {password: 'basicpass', username: 'basicuser'}],
      ])('makes Basic Auth authenticated requests with %s', async (title, auth) => {
        const res = await request({uri: makeLocalUrl('/requires-basic-auth'), auth});

        expect(res.statusCode).toBe(200);
      });

      it('makes Bearer Auth authenticated requests', async () => {
        const res = await request({
          uri: makeLocalUrl('/requires-bearer-auth'),
          auth: {bearer: 'bearertoken'},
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

        const res = await request({uri: makeLocalUrl('/return-qs-as-object'), qs});

        expect(res.body).toEqual(qs);
      });
    });

    flakyIt()('submits files as multipart form data', async () => {
      const filename = 'sample-powerpoint-two-page.ppt';

      const res = await request<Array<{originalname: string}>>({
        method: 'POST',
        uri: makeLocalUrl('/files/metadata'),
        formData: {
          files: [fs.createReadStream(fixturePath(filename))],
        },
        json: true,
      });

      // This asserts that the server received the file and was able to decode its filename.
      expect(res.body[0].originalname).toBe(filename);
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

        const res = await request({method, uri: makeLocalUrl('/json/set'), body: payload});

        expect(res.statusCode).toBe(200);
        expect(res.body).toEqual(payload);
      });

      it('submits urlencoded form data', async () => {
        // treat all types as strings because that`s how querystrings get parsed on the server
        const res = await request({method, uri: makeLocalUrl('/form/reflect'), form: {a: 1, b: 2}});

        expect(res.statusCode).toBe(200);
        expect(res.body).toEqual({a: '1', b: '2'});
      });

      it('submits files', async () => {
        const file = readFixture('sample-image-small-one.png');

        const res = await request<Buffer & {type: string}>({
          method,
          uri: makeLocalUrl('/files/reflect'),
          body: file,
          json: false,
          // Note: setting response type so the `reflect()ed` response is in a form we can use; this
          // is not needed for normal file uploads.
          responseType: 'blob',
        });

        expect(res.body.type).toBe('image/png');
        expect(res.body.equals(file)).toBe(true);
      });

      // Browser-only in the legacy suite (`inBrowser ? it : it.skip`); the Node transport emits no
      // upload progress. W04 covers it in real browsers.
      it.skip('emits upload progress events', () => {});
    });
  });
});
