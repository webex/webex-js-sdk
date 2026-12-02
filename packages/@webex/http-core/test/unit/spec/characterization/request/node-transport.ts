/*!
 * Copyright (c) 2015-2026 Cisco Systems, Inc. See LICENSE file.
 */

/**
 * Characterization baseline for the Node transport. W02 pinned
 * `src/request/request.js` over `request@2.88`; W06 retargeted the same scenarios to the Axios
 * façade, `src/request/transport.ts` with the Node platform module.
 *
 * Assertions changed in W06 name the decision that changed them: CB-xx, P-items, W05 §7.2, W06-n,
 * and D09, each listed in docs/adr/0003-axios-facade-replaces-request.md.
 * Every other assertion is the W02 behavior, unchanged. Do not edit an assertion to match new
 * behavior without a recorded decision.
 */

import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  jest,
} from '@jest/globals';
import http from 'http';
import {EventEmitter} from 'events';

import {CookieJar} from 'tough-cookie';
import type {HttpRequestOptions, ProgressInfo} from '@webex/http-core';
import transport from '@webex/http-core/src/request/transport';

import {
  PNG_BYTES,
  createSelfSignedCertificate,
  isolateProxyEnv,
  startFixtureServer,
  startProxyStub,
} from '../lib/servers';
import type {FixtureServer, ProxyStub} from '../lib/servers';

const makeOptions = (overrides: HttpRequestOptions = {}) => ({
  headers: {},
  download: new EventEmitter(),
  upload: new EventEmitter(),
  logger: {warn: jest.fn(), debug: jest.fn(), info: jest.fn()},
  ...overrides,
});

// Node core objects come from the outer realm under Jest's VM sandbox, so compare tags rather
// than prototype identity.
const tagOf = (value: unknown) => Object.prototype.toString.call(value);

const recordProgress = (options: ReturnType<typeof makeOptions>) => {
  const events: {download: ProgressInfo[]; upload: ProgressInfo[]} = {download: [], upload: []};

  options.download.on('progress', (event) => events.download.push(event));
  options.upload.on('progress', (event) => events.upload.push(event));

  return events;
};

describe('characterization: Node transport (Axios façade)', () => {
  let server: FixtureServer;
  let restoreProxyEnv: () => void;

  beforeAll(async () => {
    restoreProxyEnv = isolateProxyEnv();
    server = await startFixtureServer();
  });

  afterAll(async () => {
    await server.close();
    restoreProxyEnv();
  });

  beforeEach(() => {
    server.requests.length = 0;
  });

  describe('response shape', () => {
    // W05 §7.2: a plain object replaces request's IncomingMessage. W01 §6.1 found no reader of
    // the IncomingMessage-only fields (httpVersion, rawHeaders, trailers, socket).
    it('resolves a plain response object with the options object attached', async () => {
      const options = makeOptions({uri: `${server.origin}/json`, json: true});

      const response = await transport(options);

      expect(Object.keys(response).sort()).toEqual([
        'body',
        'headers',
        'method',
        'options',
        'statusCode',
        'statusMessage',
        'url',
      ]);
      expect(response.statusCode).toBe(200);
      expect(response.statusMessage).toBe('OK');
      expect(response.options).toBe(options);
      expect(response.body).toEqual({a: 1});
      expect(tagOf(response.headers)).toBe('[object Object]');
      expect(Object.getPrototypeOf(response.headers).constructor.name).toBe('Object');
      expect(response.headers['content-type']).toBe('application/json');
      expect('rawRequest' in response).toBe(false);
    });

    // P7 (W05 §8): the request URI and method, as in browsers. They were '' and null before.
    // Meetings reads `response.url` as `meetingLookupUrl` (plugin-meetings meeting-info-v2.ts:749).
    it('exposes the request URI and method on Node responses', async () => {
      const response = await transport(makeOptions({uri: `${server.origin}/json`, json: true}));

      expect(response.url).toBe(`${server.origin}/json`);
      expect(response.method).toBe('GET');
    });

    it('includes the serialized qs in the response url', async () => {
      const response = await transport(
        makeOptions({uri: `${server.origin}/json`, json: true, qs: {a: 1}})
      );

      expect(response.url).toBe(`${server.origin}/json?a=1`);
    });

    it('resolves rather than rejects for HTTP error statuses', async () => {
      const response = await transport(
        makeOptions({uri: `${server.origin}/status?code=500`, json: true})
      );

      expect(response.statusCode).toBe(500);
      expect(response.body).toEqual({message: 'status body'});
    });
  });

  describe('JSON request and response handling', () => {
    it.each([
      ['json: true, JSON body', '/json', {json: true}, {a: 1}, 'application/json'],
      ['no json key, JSON body', '/json', {}, '{"a":1}', undefined],
      ['json: false, JSON body', '/json', {json: false}, '{"a":1}', undefined],
      ['json: true, non-JSON text', '/text', {json: true}, 'hello', 'application/json'],
      [
        'json: true, JSON sent as text/plain',
        '/json-as-text',
        {json: true},
        {a: 1},
        'application/json',
      ],
      ['json: true, invalid JSON', '/invalid-json', {json: true}, '{bad', 'application/json'],
    ])('%s', async (title, path, extra, expectedBody, expectedAccept) => {
      const response = await transport(makeOptions({uri: `${server.origin}${path}`, ...extra}));

      expect(response.body).toEqual(expectedBody);
      expect(server.requests[0].headers.accept).toBe(expectedAccept);
    });

    it.each([
      ['204 with json: true', '/empty-204', {json: true}, undefined],
      ['empty 200 with json: true', '/empty-200', {json: true}, undefined],
      ['empty 200 without json', '/empty-200', {}, ''],
    ])('represents an %s body as %p', async (title, path, extra, expectedBody) => {
      const response = await transport(makeOptions({uri: `${server.origin}${path}`, ...extra}));

      expect(response.body).toBe(expectedBody);
    });

    it('serializes body as JSON with JSON accept and content-type when json is true', async () => {
      await transport(
        makeOptions({
          method: 'POST',
          uri: `${server.origin}/echo`,
          json: true,
          body: {x: [1, 2], y: {z: 'q'}},
        })
      );

      const [received] = server.requests;

      expect(received.body.toString()).toBe('{"x":[1,2],"y":{"z":"q"}}');
      expect(received.headers['content-type']).toBe('application/json');
      expect(received.headers.accept).toBe('application/json');
    });

    it('sends the json option itself as the body when json is an object', async () => {
      await transport(
        makeOptions({method: 'POST', uri: `${server.origin}/echo`, json: {k: 'v'}, body: {x: 1}})
      );

      expect(server.requests[0].body.toString()).toBe('{"k":"v"}');
    });

    it('sends a string body raw and without a content type when json is false', async () => {
      await transport(
        makeOptions({method: 'PUT', uri: `${server.origin}/echo`, json: false, body: 'raw text'})
      );

      const [received] = server.requests;

      expect(received.body.toString()).toBe('raw text');
      expect(received.headers['content-type']).toBeUndefined();
    });

    it('keeps a caller Accept header instead of adding the JSON default', async () => {
      await transport(
        makeOptions({uri: `${server.origin}/echo`, json: true, headers: {Accept: 'text/plain'}})
      );

      expect(server.requests[0].headers.accept).toBe('text/plain');
    });
  });

  describe('binary request bodies', () => {
    // CB-01 (fixed in W06): a caller content-type wins over the detected MIME type. Before, the
    // detected type replaced it on the wire and in options.headers.
    it('keeps a caller content-type for Buffer bodies', async () => {
      const options = makeOptions({
        method: 'PUT',
        uri: `${server.origin}/echo`,
        json: false,
        body: PNG_BYTES,
        headers: {'content-type': 'text/plain'},
      });

      await transport(options);

      expect(server.requests[0].headers['content-type']).toBe('text/plain');
      expect(options.headers['content-type']).toBe('text/plain');
      expect(server.requests[0].body.equals(PNG_BYTES)).toBe(true);
    });

    it('sends and records the detected MIME type when the caller set none', async () => {
      const options = makeOptions({
        method: 'PUT',
        uri: `${server.origin}/echo`,
        json: false,
        body: PNG_BYTES,
      });

      await transport(options);

      expect(server.requests[0].headers['content-type']).toBe('image/png');
      expect(options.headers['content-type']).toBe('image/png');
    });

    // Owner decision (1 Dec 2026, W06): binary bodies go out as bytes whatever json is, as in
    // browsers. request JSON-encoded a Buffer under json: true ({"type":"Buffer","data":[...]}).
    it('sends a Buffer body as bytes even when json is true', async () => {
      await transport(
        makeOptions({method: 'PUT', uri: `${server.origin}/echo`, json: true, body: PNG_BYTES})
      );

      const [received] = server.requests;

      expect(received.body.equals(PNG_BYTES)).toBe(true);
      expect(received.headers['content-type']).toBe('image/png');
      expect(received.headers.accept).toBe('application/json');
    });

    it('labels an unrecognized Buffer body as application/octet-stream', async () => {
      await transport(
        makeOptions({
          method: 'PUT',
          uri: `${server.origin}/echo`,
          json: false,
          body: Buffer.from('plain bytes'),
        })
      );

      expect(server.requests[0].headers['content-type']).toBe('application/octet-stream');
    });
  });

  describe('query strings and forms', () => {
    const nested = {a: 1, b: [1, 2], c: {d: 'e'}, s: 'x y&z'};

    it('serializes nested qs with indexed brackets and drops undefined values', async () => {
      await transport(
        makeOptions({
          uri: `${server.origin}/echo`,
          json: true,
          qs: {...nested, n: null, u: undefined, t: true},
        })
      );

      expect(server.requests[0].url).toBe(
        '/echo?a=1&b%5B0%5D=1&b%5B1%5D=2&c%5Bd%5D=e&s=x%20y%26z&n=&t=true'
      );
    });

    it('merges qs into a query string already present in the uri', async () => {
      await transport(makeOptions({uri: `${server.origin}/echo?pre=1`, json: true, qs: {a: 2}}));

      expect(server.requests[0].url).toBe('/echo?pre=1&a=2');
    });

    it('urlencodes form bodies with the same nested format', async () => {
      await transport(
        makeOptions({method: 'POST', uri: `${server.origin}/echo`, json: true, form: nested})
      );

      const [received] = server.requests;

      expect(received.headers['content-type']).toBe('application/x-www-form-urlencoded');
      expect(received.body.toString()).toBe('a=1&b%5B0%5D=1&b%5B1%5D=2&c%5Bd%5D=e&s=x%20y%26z');
    });

    it('sends formData as multipart with repeated fields and explicit file metadata', async () => {
      await transport(
        makeOptions({
          method: 'POST',
          uri: `${server.origin}/echo`,
          json: true,
          formData: {
            field: 'v',
            repeated: ['a', 'b'],
            file: {value: PNG_BYTES, options: {filename: 'p.png', contentType: 'image/png'}},
            bare: Buffer.from('bb'),
          },
        })
      );

      const [received] = server.requests;
      const body = received.body.toString('latin1');

      // The boundary is an opaque token; form-data 4 (through Axios) draws hex digits where
      // request's form-data 2 drew decimal ones.
      expect(received.headers['content-type']).toMatch(
        /^multipart\/form-data; boundary=-+[0-9a-f]+$/
      );
      expect(body).toContain('Content-Disposition: form-data; name="field"\r\n\r\nv\r\n');
      expect(body.split('name="repeated"')).toHaveLength(3);
      expect(body).toContain(
        'Content-Disposition: form-data; name="file"; filename="p.png"\r\nContent-Type: image/png'
      );
      expect(body).toContain(
        'Content-Disposition: form-data; name="bare"\r\nContent-Type: application/octet-stream\r\n\r\nbb'
      );
    });
  });

  describe('authentication', () => {
    it.each([
      [
        'user/pass with sendImmediately',
        {user: 'u', pass: 'p', sendImmediately: true},
        'Basic dTpw',
      ],
      ['username/password', {username: 'u', password: 'p'}, 'Basic dTpw'],
      ['bearer', {bearer: 'tok'}, 'Bearer tok'],
    ])('sends %s as an Authorization header', async (title, auth, expected) => {
      await transport(makeOptions({uri: `${server.origin}/echo`, json: true, auth}));

      expect(server.requests[0].headers.authorization).toBe(expected);
    });

    it('lets the auth option replace a caller authorization header', async () => {
      await transport(
        makeOptions({
          uri: `${server.origin}/echo`,
          json: true,
          headers: {authorization: 'Bearer header'},
          auth: {bearer: 'option'},
        })
      );

      expect(server.requests[0].headers.authorization).toBe('Bearer option');
    });
  });

  describe('binary responses', () => {
    it('decodes a binary response as a UTF-8 string without responseType', async () => {
      const response = await transport(makeOptions({uri: `${server.origin}/png`}));

      expect(response.body).toBe(PNG_BYTES.toString('utf8'));
    });

    it.each<'buffer' | 'blob'>(['buffer', 'blob'])(
      'returns a Buffer tagged with the detected MIME type for responseType %s',
      async (responseType) => {
        const options = makeOptions({uri: `${server.origin}/png`, responseType});

        const response = await transport(options);

        expect(Buffer.isBuffer(response.body)).toBe(true);
        expect((response.body as Buffer).equals(PNG_BYTES)).toBe(true);
        expect((response.body as Buffer & {type?: string}).type).toBe('image/png');
        expect((options as HttpRequestOptions).encoding).toBeNull();
      }
    );
  });

  describe('compression', () => {
    it('does not decompress gzip responses or advertise gzip by default', async () => {
      const response = await transport(makeOptions({uri: `${server.origin}/gzip`}));

      expect(response.body).not.toBe('zipped');
      expect(server.requests[0].headers['accept-encoding']).toBeUndefined();
    });

    it('decompresses and advertises gzip when gzip is true', async () => {
      const response = await transport(makeOptions({uri: `${server.origin}/gzip`, gzip: true}));

      expect(response.body).toBe('zipped');
      expect(server.requests[0].headers['accept-encoding']).toBe('gzip, deflate');
    });
  });

  describe('progress events', () => {
    it('emits an SDK ProgressEvent per downloaded chunk with the content-length total', async () => {
      const options = makeOptions({uri: `${server.origin}/json`, json: true});
      const events = recordProgress(options);

      await transport(options);

      expect(events.download).toHaveLength(1);
      expect(events.download[0].constructor.name).toBe('ProgressEvent');
      expect({...events.download[0]}).toEqual({loaded: 7, total: 7, lengthComputable: true});
    });

    it('reports a NaN total and no computable length for chunked responses', async () => {
      const options = makeOptions({uri: `${server.origin}/chunked`});
      const events = recordProgress(options);

      await transport(options);

      expect(events.download.map((event) => event.loaded)).toEqual([2, 4]);
      events.download.forEach((event) => {
        expect(event.total).toBeNaN();
        expect(event.lengthComputable).toBe(false);
      });
    });

    // P2 (W05 §8): Node now emits upload progress, as browsers do. It never did before.
    it('emits no download progress for an empty body and SDK ProgressEvents for the upload', async () => {
      const options = makeOptions({
        method: 'POST',
        uri: `${server.origin}/empty-200`,
        json: true,
        body: {a: 1},
      });
      const events = recordProgress(options);

      await transport(options);

      expect(events.download).toHaveLength(0);
      expect(events.upload.length).toBeGreaterThan(0);
      expect(events.upload[0].constructor.name).toBe('ProgressEvent');
      expect({...events.upload[events.upload.length - 1]}).toEqual({
        loaded: 7,
        total: 7,
        lengthComputable: true,
      });
    });
  });

  describe('redirects', () => {
    it('follows a same-host GET redirect and resolves the final response', async () => {
      const response = await transport(
        makeOptions({uri: `${server.origin}/redirect?to=/json`, json: true})
      );

      expect(response.statusCode).toBe(200);
      expect(response.body).toEqual({a: 1});
      expect(server.requests.map((request) => request.url)).toEqual([
        '/redirect?to=/json',
        '/json',
      ]);
    });

    it('does not follow a redirect for POST and resolves the 302', async () => {
      const response = await transport(
        makeOptions({
          method: 'POST',
          uri: `${server.origin}/redirect?to=/json`,
          json: true,
          body: {},
        })
      );

      expect(response.statusCode).toBe(302);
      expect(response.body).toBeUndefined();
      expect(server.requests).toHaveLength(1);
    });

    it('does not follow when followRedirect is false', async () => {
      const response = await transport(
        makeOptions({uri: `${server.origin}/redirect?to=/json`, json: true, followRedirect: false})
      );

      expect(response.statusCode).toBe(302);
      expect(server.requests).toHaveLength(1);
    });

    it.each([
      ['an authorization header', {headers: {authorization: 'Bearer secret'}}],
      ['the auth option', {auth: {bearer: 'secret'}}],
    ])('drops %s and sends no referer when redirected to another host', async (title, extra) => {
      const target = encodeURIComponent(`${server.ipOrigin}/echo`);

      await transport(
        makeOptions({uri: `${server.origin}/redirect?to=${target}`, json: true, ...extra})
      );

      const [first, second] = server.requests;

      expect(first.headers.authorization).toBe('Bearer secret');
      expect(second.headers.authorization).toBeUndefined();
      // P12 (W05 §8): request added a Referer naming the original URL; Axios sends none.
      expect(second.headers.referer).toBeUndefined();
    });

    it.each([
      ['the default limit', {}, 11],
      ['maxRedirects: 1', {maxRedirects: 1}, 2],
    ])(
      'resolves a statusCode 0 response after exceeding %s',
      async (title, extra, expectedRequests) => {
        const options = makeOptions({uri: `${server.origin}/loop`, json: true, ...extra});

        const response = await transport(options);

        expect(response.statusCode).toBe(0);
        expect(response.body).toBeInstanceOf(Error);
        expect((response.body as Error).message).toMatch(/^Exceeded maxRedirects/);
        expect(server.requests).toHaveLength(expectedRequests);
      }
    );
  });

  describe('cookies', () => {
    it('persists cookies in the shared jar for jar: true and withCredentials: true only', async () => {
      await transport(makeOptions({uri: `${server.origin}/set-cookie?name=shared`, jar: true}));
      await transport(makeOptions({uri: `${server.origin}/echo`, json: true, jar: true}));
      await transport(makeOptions({uri: `${server.origin}/echo`, json: true}));
      await transport(
        makeOptions({uri: `${server.origin}/echo`, json: true, withCredentials: true})
      );

      const cookies = server.requests.map((request) => request.headers.cookie);

      expect(cookies[1]).toContain('shared=1');
      expect(cookies[2]).toBeUndefined();
      expect(cookies[3]).toContain('shared=1');
    });

    it('converts withCredentials into jar: true on the options object', async () => {
      const options = makeOptions({uri: `${server.origin}/json`, withCredentials: true});

      await transport(options);

      expect(options.jar).toBe(true);
    });

    // CB-08 (W06): a tough-cookie CookieJar replaces request.jar() objects as the private jar.
    it('keeps cookies inside a caller-provided tough-cookie jar', async () => {
      const jar = new CookieJar();

      await transport(makeOptions({uri: `${server.origin}/set-cookie?name=private`, jar}));
      await transport(makeOptions({uri: `${server.origin}/echo`, json: true, jar}));
      await transport(makeOptions({uri: `${server.origin}/echo`, json: true, jar: true}));

      expect(server.requests[1].headers.cookie).toContain('private=1');
      expect(server.requests[2].headers.cookie || '').not.toContain('private=1');
    });

    // W11 R6: request sent jar requests through Node's keep-alive global agent; the cookie agents
    // that replace it must keep connections alive too, or every jar request reconnects.
    it.each([
      ['jar: true', () => true],
      ['a caller-provided tough-cookie jar', () => new CookieJar()],
    ])('reuses one connection for sequential requests with %s', async (title, makeJar) => {
      const jar = makeJar();

      for (let i = 0; i < 3; i += 1) {
        // eslint-disable-next-line no-await-in-loop
        await transport(makeOptions({uri: `${server.origin}/echo`, json: true, jar}));
      }

      expect(new Set(server.requests.map((request) => request.remotePort)).size).toBe(1);
    });

    // CB-08 (W06): other jar objects, such as request.jar() (this stand-in has its method names),
    // reject before anything is sent.
    it('rejects a jar that is not a tough-cookie CookieJar', async () => {
      const requestStyleJar = {_jar: {}, setCookie() {}, getCookieString() {}};

      await expect(
        // @ts-expect-error: a request.jar()-style object is not a tough-cookie CookieJar
        transport(makeOptions({uri: `${server.origin}/echo`, jar: requestStyleJar}))
      ).rejects.toThrow(/`jar` must be `true` or a tough-cookie CookieJar/);
      expect(server.requests).toHaveLength(0);
    });
  });

  describe('failures without an HTTP response', () => {
    it('resolves statusCode 0 carrying the error, the request headers, and a warning', async () => {
      const options = makeOptions({method: 'GET', uri: 'http://127.0.0.1:1/unreachable'});
      const uri = 'http://127.0.0.1:1/unreachable';

      const response = await transport(options);

      expect(Object.keys(response).sort()).toEqual([
        'body',
        'headers',
        'method',
        'options',
        'statusCode',
        'url',
      ]);
      expect(response.statusCode).toBe(0);
      expect(response.options).toBe(options);
      expect(response.headers).toBe(options.headers);
      expect(response.method).toBe('GET');
      // CB-02 (fixed in W06): the request URI. Before, options.url, which the pipeline nulls.
      expect(response.url).toBe(uri);
      expect(tagOf(response.body)).toBe('[object Error]');
      expect((response.body as NodeJS.ErrnoException).code).toBe('ECONNREFUSED');
      // W05 §7.2: a plain Error with message and code only; no Axios config leaks.
      expect(Object.keys(response.body as Error)).toEqual(['code']);
      // P10 (W05 §8): browser logging on both platforms. Before, warn(error) only.
      expect(options.logger.debug).toHaveBeenCalledWith(`start http GET to ${uri}`);
      expect(options.logger.warn).toHaveBeenCalledTimes(1);
      expect(options.logger.warn).toHaveBeenCalledWith(
        `HTTP error for GET to ${uri} :`,
        response.body
      );
    });

    it('reports a read timeout as statusCode 0 with ESOCKETTIMEDOUT', async () => {
      const response = await transport(makeOptions({uri: `${server.origin}/hang`, timeout: 50}));

      expect(response.statusCode).toBe(0);
      expect((response.body as NodeJS.ErrnoException).code).toBe('ESOCKETTIMEDOUT');
      // P11 (W05 §8): the message names the timeout, which network telemetry matches.
      expect((response.body as Error).message).toBe('timeout of 50ms exceeded');
    });
  });

  // P10 (W05 §8): the browser transport's logging, now on Node too. Before, Node logged nothing
  // for responses.
  describe('logging', () => {
    it.each([
      ['a success at debug', '/json', 'debug', 200],
      ['an error status at warn, with the body', '/status?code=500', 'warn', 500],
    ])('logs %s', async (title, path, level, statusCode) => {
      const options = makeOptions({uri: `${server.origin}${path}`, json: true});
      const uri = `${server.origin}${path}`;

      const response = await transport(options);

      expect(options.logger.debug).toHaveBeenCalledWith(`start http request to ${uri}`);
      if (level === 'debug') {
        expect(options.logger.debug).toHaveBeenCalledWith(
          `http request to ${uri} result: ${statusCode}`
        );
        expect(options.logger.warn).not.toHaveBeenCalled();
      } else {
        expect(options.logger.warn).toHaveBeenCalledTimes(1);
        expect(options.logger.warn).toHaveBeenCalledWith(
          `http request to ${uri} result: ${statusCode} body:`,
          response.body
        );
      }
    });

    it('skips log levels the caller logger lacks', async () => {
      const response = await transport(
        makeOptions({uri: `${server.origin}/json`, json: true, logger: {warn: jest.fn()}})
      );

      expect(response.statusCode).toBe(200);
    });
  });

  describe('proxies and agents', () => {
    let proxy: ProxyStub;

    beforeAll(async () => {
      proxy = await startProxyStub();
    });

    afterAll(async () => {
      await proxy.close();
    });

    beforeEach(() => {
      proxy.requests.length = 0;
    });

    afterEach(() => {
      ['HTTP_PROXY', 'NO_PROXY'].forEach((key) => delete process.env[key]);
    });

    it('sends an absolute-URI request with Proxy-Authorization through options.proxy', async () => {
      const proxyUrl = proxy.origin.replace('http://', 'http://puser:ppass@');

      const response = await transport(
        makeOptions({uri: `${server.origin}/json`, json: true, proxy: proxyUrl})
      );

      expect(response.body).toEqual({proxied: true, url: `${server.origin}/json`});
      expect(proxy.requests[0].headers['proxy-authorization']).toBe(
        `Basic ${Buffer.from('puser:ppass').toString('base64')}`
      );
      expect(server.requests).toHaveLength(0);
    });

    it.each<[string, Record<string, string>, HttpRequestOptions, boolean]>([
      ['uses HTTP_PROXY when options.proxy is unset', {HTTP_PROXY: 'proxy'}, {}, true],
      [
        'bypasses HTTP_PROXY for hosts in NO_PROXY',
        {HTTP_PROXY: 'proxy', NO_PROXY: 'localhost'},
        {},
        false,
      ],
      [
        'bypasses HTTP_PROXY when options.proxy is false',
        {HTTP_PROXY: 'proxy'},
        {proxy: false},
        false,
      ],
    ])('%s', async (title, env, extra, expectProxied) => {
      Object.entries(env).forEach(([key, value]) => {
        process.env[key] = value === 'proxy' ? proxy.origin : value;
      });

      await transport(makeOptions({uri: `${server.origin}/json`, json: true, ...extra}));

      expect(proxy.requests).toHaveLength(expectProxied ? 1 : 0);
      expect(server.requests).toHaveLength(expectProxied ? 0 : 1);
    });

    it('dispatches through a caller-supplied agent', async () => {
      const agent = new http.Agent();
      const addRequest = jest.spyOn(
        agent as http.Agent & {
          addRequest(request: http.ClientRequest, options: http.RequestOptions): void;
        },
        'addRequest'
      );

      await transport(makeOptions({uri: `${server.origin}/json`, json: true, agent}));

      expect(addRequest).toHaveBeenCalledTimes(1);
      agent.destroy();
    });

    // Owner decision (1 Dec 2026, W06): cookies ride on the agent under Axios, so combinations
    // where Axios replaces that agent reject instead of silently dropping the jar. request
    // accepted both. Proxies from HTTP(S)_PROXY cannot be detected and are a documented limitation.
    it.each([
      ['a caller-supplied agent', () => ({agent: new http.Agent()}), 'a custom `agent`'],
      [
        'an explicit proxy for an https URL',
        () => ({uri: 'https://localhost:1/json', proxy: proxy.origin}),
        '`proxy` for an https URL',
      ],
    ])('rejects a jar combined with %s', async (title, extra, message) => {
      const options = makeOptions({uri: `${server.origin}/json`, jar: true, ...extra()});

      await expect(transport(options)).rejects.toThrow(
        `\`jar\` cannot be combined with ${message}`
      );
      expect(server.requests).toHaveLength(0);
      expect(proxy.requests).toHaveLength(0);
      if (options.agent) {
        (options.agent as http.Agent).destroy();
      }
    });

    it('sends a jar request for an http URL through an explicit proxy', async () => {
      const response = await transport(
        makeOptions({uri: `${server.origin}/json`, json: true, jar: true, proxy: proxy.origin})
      );

      expect(response.body).toEqual({proxied: true, url: `${server.origin}/json`});
      expect(proxy.requests).toHaveLength(1);
    });
  });

  describe('TLS options', () => {
    const certificate = createSelfSignedCertificate();
    const describeTls = certificate ? describe : describe.skip;

    describeTls('against a self-signed HTTPS server', () => {
      let tlsServer: FixtureServer;

      beforeAll(async () => {
        tlsServer = await startFixtureServer({
          key: certificate!.key,
          cert: certificate!.cert,
          ca: [certificate!.cert],
          requestCert: true,
        });
      });

      afterAll(async () => {
        await tlsServer.close();
      });

      it('rejects an untrusted certificate as a statusCode 0 response', async () => {
        const response = await transport(
          makeOptions({uri: `${tlsServer.origin}/json`, json: true})
        );

        expect(response.statusCode).toBe(0);
        expect((response.body as NodeJS.ErrnoException).code).toBe('DEPTH_ZERO_SELF_SIGNED_CERT');
      });

      it.each([
        ['rejectUnauthorized: false', {rejectUnauthorized: false}],
        ['strictSSL: false', {strictSSL: false}],
        ['a trusted ca', {ca: certificate!.cert}],
      ])('accepts the certificate with %s', async (title, extra) => {
        const response = await transport(
          makeOptions({uri: `${tlsServer.origin}/json`, json: true, ...extra})
        );

        expect(response.statusCode).toBe(200);
      });

      it('presents a client certificate from cert and key', async () => {
        const response = await transport(
          makeOptions({
            uri: `${tlsServer.origin}/echo`,
            json: true,
            ca: certificate!.cert,
            cert: certificate!.cert,
            key: certificate!.key,
          })
        );

        expect((response.body as {clientCertificate?: boolean}).clientCertificate).toBe(true);
      });
    });
  });
});
