/*!
 * Copyright (c) 2015-2026 Cisco Systems, Inc. See LICENSE file.
 */

/**
 * Characterization baseline for the browser transport. W02 pinned
 * `src/request/request.shim.js` over the vendored XHR fork; W06 retargeted the scenarios to the
 * Axios façade, `src/request/transport.ts` with `platform.browser.ts`, running Axios's browser
 * build (the one bundlers pick) and its XHR adapter.
 *
 * A recording fake XMLHttpRequest stands at the lower boundary, so these tests pin what reaches
 * XHR and how the response is normalized. Real-browser behavior (CORS, cookies, automatic Blob
 * content types, network progress, frozen hosts) belongs to test/integration/browser.
 *
 * Assertions changed in W06 name their decision: CB-xx, P-items, W05 §7.1 and §7.2, and D09, each
 * listed in docs/adr/0003-axios-facade-replaces-request.md. Every other assertion is the W02 behavior.
 * Header names are compared as Axios spells them (`Content-Type`); HTTP header names are
 * case-insensitive, and the fork spelled them differently per header.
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
import {EventEmitter} from 'events';

import type {HttpAuth, HttpRequestOptions, HttpResponse} from '@webex/http-core';

import FakeXMLHttpRequest, {FakeResponse} from '../lib/fake-xhr';
import {PNG_BYTES} from '../lib/servers';

const SRC = '../../../../../src';
const JSON_HEADERS = 'Content-Type: application/json\r\nTrackingID: abc';
const FAILURE_KEYS = ['body', 'headers', 'method', 'options', 'statusCode', 'url'];

const makeOptions = (overrides: HttpRequestOptions = {}) => ({
  method: 'GET',
  uri: 'https://example.test/path',
  headers: {},
  download: new EventEmitter(),
  upload: new EventEmitter(),
  logger: {warn: jest.fn(), debug: jest.fn()},
  ...overrides,
});

const pngArrayBuffer = () =>
  PNG_BYTES.buffer.slice(PNG_BYTES.byteOffset, PNG_BYTES.byteOffset + PNG_BYTES.length);

const waitFor = async (predicate: () => boolean) => {
  for (let i = 0; i < 200 && !predicate(); i += 1) {
    // eslint-disable-next-line no-await-in-loop
    await new Promise((resolve) => setImmediate(resolve));
  }
};

const formEntries = (formData: FormData) =>
  [...formData.entries()].map(([name, value]) =>
    typeof value === 'string' ? [name, value] : [name, `${value.name}|${value.type}|${value.size}`]
  );

describe('characterization: browser transport (Axios façade, XHR adapter)', () => {
  const saved: Record<string, unknown> = {};
  let transport: (options: HttpRequestOptions) => Promise<HttpResponse>;

  /**
   * Starts a request and waits for the XHR it sends. Axios dispatches asynchronously.
   * @param {Object} options
   * @returns {Promise<{promise: Promise, xhr: FakeXMLHttpRequest}>}
   */
  const start = async (options: HttpRequestOptions) => {
    const before = FakeXMLHttpRequest.instances.length;
    const promise = transport(options);

    await waitFor(
      () => FakeXMLHttpRequest.instances.length > before && FakeXMLHttpRequest.last().sent
    );

    return {promise, xhr: FakeXMLHttpRequest.instances[before]};
  };

  /**
   * Sends a request and completes it with the given response.
   * @param {Object} options
   * @param {Object} response
   * @returns {Promise<{response: Object, xhr: FakeXMLHttpRequest}>}
   */
  const roundTrip = async (
    options: HttpRequestOptions,
    response: FakeResponse = {
      responseText: '{}',
      headers: JSON_HEADERS,
    }
  ) => {
    const {promise, xhr} = await start(options);

    xhr.respond(response);

    return {response: await promise, xhr};
  };

  beforeAll(() => {
    ['XMLHttpRequest', 'window', 'document'].forEach((name) => {
      saved[name] = (global as Record<string, unknown>)[name];
    });
    // Axios decides at load time whether it runs in a standard browser.
    global.XMLHttpRequest = FakeXMLHttpRequest as unknown as typeof XMLHttpRequest;
    global.window = {location: {href: 'https://example.test/'}} as typeof window;
    global.document = {} as Document;

    jest.isolateModules(() => {
      jest.doMock('axios', () => jest.requireActual('axios/dist/browser/axios.cjs'));
      jest.doMock(`${SRC}/request/platform`, () =>
        jest.requireActual(`${SRC}/request/platform.browser`)
      );
      // eslint-disable-next-line global-require
      transport = require(`${SRC}/request/transport`).default;
    });
  });

  afterAll(() => {
    Object.entries(saved).forEach(([name, value]) => {
      if (value === undefined) {
        delete (global as Record<string, unknown>)[name];
      } else {
        (global as Record<string, unknown>)[name] = value;
      }
    });
  });

  beforeEach(() => {
    FakeXMLHttpRequest.instances.length = 0;
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  describe('request translation', () => {
    it('opens one asynchronous XHR with the method and uri and no credentials by default', async () => {
      const {xhr} = await roundTrip(makeOptions());

      expect(FakeXMLHttpRequest.instances).toHaveLength(1);
      expect(xhr.openArgs!.slice(0, 3)).toEqual(['GET', 'https://example.test/path', true]);
      expect(xhr.withCredentials).toBe(false);
      expect(xhr.sentBody).toBeNull();
      // Unset, so rawRequest.response stays text (Calling voicemail parses it as XML).
      expect(xhr.responseType).toBeUndefined();
    });

    it('defaults a missing method to GET and logs it as "request"', async () => {
      const options = makeOptions({method: undefined});

      const {xhr} = await roundTrip(options);

      expect(xhr.openArgs![0]).toBe('GET');
      expect(options.logger.debug).toHaveBeenCalledWith(
        'start http request to https://example.test/path'
      );
    });

    // P3 (W05 §8): Accept on both platforms. Before, browsers sent none here.
    it('sends a JSON Accept header for a bodiless json: true request', async () => {
      const {xhr} = await roundTrip(makeOptions({json: true}));

      expect(xhr.requestHeaders).toEqual({accept: 'application/json'});
    });

    // P4 (W05 §8): headers go to the request only. Before, the shim also wrote capitalized
    // Accept and Content-Type into options.headers.
    it('JSON-encodes a body with json: true without writing options.headers', async () => {
      const options = makeOptions({method: 'POST', body: {x: [1, 2]}, json: true});

      const {xhr} = await roundTrip(options);

      expect(xhr.sentBody).toBe('{"x":[1,2]}');
      expect(xhr.requestHeaders).toEqual({
        accept: 'application/json',
        'Content-Type': 'application/json',
      });
      expect(options.headers).toEqual({});
    });

    // W05 §7.1 (Node semantics): without a json key the body is sent as given. Before, the shim
    // JSON-encoded it. Through request() and webex-core, json defaults to true.
    it('hands a body to XHR unchanged when there is no json key', async () => {
      const body = {x: [1, 2]};

      const {xhr} = await roundTrip(makeOptions({method: 'POST', body}));

      expect(xhr.sentBody).toEqual(body);
      expect(xhr.requestHeaders).toEqual({});
    });

    // CB-04 (fixed in W06): an object-valued json option is the JSON body, as on Node. Before, the
    // raw body object went to XHR without JSON headers.
    it('sends the json option serialized when json is an object', async () => {
      const {xhr} = await roundTrip(makeOptions({method: 'POST', json: {k: 'v'}, body: {x: 1}}));

      expect(xhr.sentBody).toBe('{"k":"v"}');
      expect(xhr.requestHeaders).toEqual({
        accept: 'application/json',
        'Content-Type': 'application/json',
      });
    });

    it('sends a string body raw and without a content type when json is false', async () => {
      const {xhr} = await roundTrip(makeOptions({method: 'PUT', json: false, body: 'raw'}));

      expect(xhr.sentBody).toBe('raw');
      expect(xhr.requestHeaders).toEqual({});
    });

    it('urlencodes form bodies in the same nested format as Node', async () => {
      const {xhr} = await roundTrip(
        makeOptions({method: 'POST', json: true, form: {a: 1, b: [1, 2], c: {d: 'e'}, s: 'x y&z'}})
      );

      expect(xhr.sentBody).toBe('a=1&b%5B0%5D=1&b%5B1%5D=2&c%5Bd%5D=e&s=x%20y%26z');
      // P3: json: true adds Accept here too.
      expect(xhr.requestHeaders).toEqual({
        accept: 'application/json',
        'Content-Type': 'application/x-www-form-urlencoded',
      });
    });

    it('builds FormData with repeated fields and File names', async () => {
      const {xhr} = await roundTrip(
        makeOptions({
          method: 'POST',
          formData: {
            field: 'v',
            repeated: ['a', 'b'],
            file: new File(['x'], 'f.txt', {type: 'text/plain'}),
            blob: new Blob(['yz'], {type: 'text/plain'}),
            arrayBuffer: pngArrayBuffer(),
          },
        })
      );

      expect(xhr.sentBody).toBeInstanceOf(FormData);
      expect(formEntries(xhr.sentBody as FormData)).toEqual([
        ['field', 'v'],
        ['repeated', 'a'],
        ['repeated', 'b'],
        ['file', 'f.txt|text/plain|1'],
        ['blob', 'blob|text/plain|2'],
        // CB-07 (fixed in W06): a converted ArrayBuffer is uploaded as "untitled". Before, "blob".
        ['arrayBuffer', 'untitled||29'],
      ]);
      expect(xhr.requestHeaders).toEqual({});
    });

    it('appends nested qs to the uri with indexed brackets', async () => {
      const {xhr, response} = await roundTrip(
        makeOptions({
          json: true,
          qs: {a: 1, b: [1, 2], c: {d: 'e'}, s: 'x y&z', n: null, u: undefined, t: true},
        })
      );

      const expected =
        'https://example.test/path?a=1&b%5B0%5D=1&b%5B1%5D=2&c%5Bd%5D=e&s=x%20y%26z&n=&t=true';

      expect(xhr.openArgs![1]).toBe(expected);
      expect(response.url).toBe(expected);
    });

    // CB-05 (fixed in W06): merged with "&", as on Node. Before, a second "?".
    it('merges qs into a query already present in the uri', async () => {
      const {xhr} = await roundTrip(
        makeOptions({uri: 'https://example.test/path?pre=1', json: true, qs: {a: 2}})
      );

      expect(xhr.openArgs![1]).toBe('https://example.test/path?pre=1&a=2');
    });
  });

  describe('authentication', () => {
    // P4: auth no longer lands in options.headers.
    it.each([
      ['user/pass', {user: 'u', pass: 'p'}, {authorization: 'Basic dTpw'}],
      ['username/password', {username: 'u', password: 'p'}, {authorization: 'Basic dTpw'}],
      ['bearer', {bearer: 'tok'}, {authorization: 'Bearer tok'}],
    ])(
      'sends %s auth to the XHR only',
      async (title: string, auth: HttpAuth, expected: Record<string, string>) => {
        const options = makeOptions({auth});

        const {xhr} = await roundTrip(options);

        expect(xhr.requestHeaders).toEqual(expected);
        expect(options.headers).toEqual({});
      }
    );

    it('lets bearer auth overwrite a lowercase caller authorization header', async () => {
      const {xhr} = await roundTrip(
        makeOptions({headers: {authorization: 'Bearer header'}, auth: {bearer: 'option'}})
      );

      expect(xhr.requestHeaders).toEqual({authorization: 'Bearer option'});
    });

    // CB-06 (fixed in W06): the auth option replaces a caller header in any letter case. Before,
    // both headers reached XHR.
    it('lets Basic auth replace a caller authorization header', async () => {
      const {xhr} = await roundTrip(
        makeOptions({headers: {Authorization: 'Bearer header'}, auth: {user: 'u', pass: 'p'}})
      );

      expect(xhr.requestHeaders).toEqual({authorization: 'Basic dTpw'});
    });

    it('resolves statusCode 0 with the thrown error when Basic credentials are not Latin-1', async () => {
      const options = makeOptions({auth: {user: 'u', pass: '€'}});

      const response = await transport(options);

      expect(Object.keys(response).sort()).toEqual(FAILURE_KEYS);
      expect(response.statusCode).toBe(0);
      expect(response.headers).toBe(options.headers);
      expect(response.url).toBe(options.uri);
      expect((response.body as Error).name).toBe('InvalidCharacterError');
      // P10: the failure line now carries a message before the error.
      expect(options.logger.warn).toHaveBeenCalledTimes(1);
      expect(options.logger.warn).toHaveBeenCalledWith(
        'XHR error for GET to https://example.test/path :',
        response.body
      );
      expect(FakeXMLHttpRequest.instances).toHaveLength(0);
    });
  });

  describe('credentials and response types', () => {
    it.each([
      ['jar: true', {jar: true}, true],
      ['withCredentials: true', {withCredentials: true}, true],
      ['neither', {}, false],
    ])(
      'sets XHR withCredentials for %s',
      async (title: string, extra: HttpRequestOptions, expected: boolean) => {
        const {xhr} = await roundTrip(makeOptions(extra));

        expect(xhr.withCredentials).toBe(expected);
      }
    );

    it.each<[HttpRequestOptions['responseType'], string]>([
      ['buffer', 'arraybuffer'],
      ['blob', 'blob'],
    ])(
      'maps responseType %s to XHR responseType %s',
      async (responseType: HttpRequestOptions['responseType'], expected: string) => {
        const {xhr} = await roundTrip(makeOptions({responseType}));

        expect(xhr.responseType).toBe(expected);
      }
    );

    it('returns the XHR ArrayBuffer as the body for responseType buffer, without a type', async () => {
      const arrayBuffer = pngArrayBuffer();

      const {response} = await roundTrip(makeOptions({responseType: 'buffer'}), {
        response: arrayBuffer,
        headers: 'Content-Type: image/png',
      });

      expect(response.body).toBe(arrayBuffer);
      expect((response.body as {type?: unknown}).type).toBeUndefined();
    });
  });

  // D09 (fixed in W06): detection finishes before dispatch and a caller content-type wins.
  // Before, the shim sent without a content type and wrote the detected type into
  // options.headers afterwards. (In real browsers ArrayBuffer detection still fails, CB-09, and
  // the request goes out as application/octet-stream; see test/integration/browser/request.ts.)
  describe('browser MIME detection (D09)', () => {
    it.each([
      ['a Blob', () => new Blob([PNG_BYTES], {type: 'image/png'})],
      ['an ArrayBuffer', pngArrayBuffer],
    ])(
      'sends %s body with the detected content type',
      async (title: string, makeBody: () => Blob | ArrayBuffer) => {
        const options = makeOptions({method: 'PUT', body: makeBody()});

        const {xhr, promise} = await start(options);

        expect(xhr.requestHeaders).toEqual({'Content-Type': 'image/png'});
        expect(options.headers['content-type']).toBe('image/png');
        // P6: json is no longer forced to false for binary bodies.
        expect(options.json).toBeUndefined();

        xhr.respond({responseText: '', headers: JSON_HEADERS});
        await promise;
      }
    );

    it('keeps a caller content-type for a Blob body', async () => {
      const {xhr} = await roundTrip(
        makeOptions({
          method: 'PUT',
          headers: {'content-type': 'x/y'},
          body: new Blob([PNG_BYTES], {type: 'image/png'}),
        })
      );

      expect(xhr.requestHeaders).toEqual({'Content-Type': 'x/y'});
    });

    it('sends an untyped Blob without a content type', async () => {
      const options = makeOptions({method: 'PUT', body: new Blob(['plain'])});

      const {xhr} = await roundTrip(options);

      expect(xhr.requestHeaders).toEqual({});
      expect(options.headers).toEqual({});
    });
  });

  describe('response normalization', () => {
    it('resolves a response with options attached and lowercase parsed headers', async () => {
      const options = makeOptions({json: true});

      const {response, xhr} = await roundTrip(options, {
        responseText: '{"a":1}',
        headers: JSON_HEADERS,
      });

      // W05 §7.2: statusMessage joins the browser response.
      expect(Object.keys(response).sort()).toEqual([
        'body',
        'headers',
        'method',
        'options',
        'rawRequest',
        'statusCode',
        'statusMessage',
        'url',
      ]);
      expect(response.statusCode).toBe(200);
      expect(response.statusMessage).toBe('OK');
      expect(response.body).toEqual({a: 1});
      expect(response.headers).toEqual({'content-type': 'application/json', trackingid: 'abc'});
      expect(Object.getPrototypeOf(response.headers)).toBe(Object.prototype);
      expect(response.method).toBe('GET');
      expect(response.url).toBe('https://example.test/path');
      expect(response.rawRequest).toBe(xhr);
      expect((response.rawRequest as FakeXMLHttpRequest).responseText).toBe('{"a":1}');
      expect(response.options).toBe(options);
    });

    // P5 and P6 (W05 §8): Node semantics. Before, browsers parsed JSON text whatever json was,
    // and an empty body was null.
    it.each([
      ['keeps a JSON string when json is unset', {}, '{"a":1}', '{"a":1}'],
      ['keeps a JSON string when json is false', {json: false}, '{"a":1}', '{"a":1}'],
      ['parses JSON when json is true', {json: true}, '{"a":1}', {a: 1}],
      ['keeps a non-JSON string', {json: true}, 'hello', 'hello'],
      [
        'keeps invalid JSON from a JSON request as a string',
        {method: 'POST', json: true, body: {x: 1}},
        '{bad',
        '{bad',
      ],
      ['represents an empty body as an empty string when json is unset', {}, '', ''],
      ['represents an empty body as undefined when json is true', {json: true}, '', undefined],
    ])(
      '%s',
      async (title: string, extra: HttpRequestOptions, responseText: string, expected: unknown) => {
        const {response} = await roundTrip(makeOptions(extra), {
          responseText,
          headers: JSON_HEADERS,
        });

        expect(response.body).toEqual(expected);
      }
    );

    it('maps the IE 1223 status to 204', async () => {
      const {response} = await roundTrip(makeOptions(), {status: 1223, responseText: ''});

      expect(response.statusCode).toBe(204);
    });

    it('resolves HTTP error statuses and logs them as warnings', async () => {
      const options = makeOptions({json: true});

      const {response} = await roundTrip(options, {status: 500, responseText: '{"message":"no"}'});

      expect(response.statusCode).toBe(500);
      expect(response.body).toEqual({message: 'no'});
      expect(options.logger.warn).toHaveBeenCalledTimes(1);
      expect(options.logger.warn).toHaveBeenCalledWith(
        'http GET to https://example.test/path result: 500 body:',
        {message: 'no'}
      );
    });

    // P9 (W05 §8): Node's failure shape on both platforms. Before, browsers resolved an undefined
    // body, empty headers, and rawRequest.
    it.each([
      [
        'a loadend with status 0',
        (xhr: FakeXMLHttpRequest) => xhr.respond({status: 0}),
        'Request aborted',
      ],
      ['onerror', (xhr: FakeXMLHttpRequest) => xhr.fail({message: 'boom'}), 'boom'],
    ])(
      'resolves statusCode 0 with an Error body and the request headers for %s',
      async (title: string, fail: (xhr: FakeXMLHttpRequest) => void, message: string) => {
        const options = makeOptions({headers: {trackingid: 't'}});
        const {promise, xhr} = await start(options);

        fail(xhr);
        const response = await promise;

        expect(Object.keys(response).sort()).toEqual(FAILURE_KEYS);
        expect(response.statusCode).toBe(0);
        expect(response.body).toBeInstanceOf(Error);
        expect((response.body as Error).message).toBe(message);
        expect(Object.keys(response.body as Error)).toEqual(['code']);
        expect(response.headers).toBe(options.headers);
        expect(response.url).toBe('https://example.test/path');
        expect(response.options).toBe(options);
        expect(options.logger.warn).toHaveBeenCalledWith(
          'XHR error for GET to https://example.test/path :',
          response.body
        );
      }
    );

    // P11 (W05 §8): ETIMEDOUT with a message naming the timeout. Before, the fork aborted on its
    // own timer and the body was undefined.
    it('resolves statusCode 0 with ETIMEDOUT when the native timeout fires', async () => {
      const options = makeOptions({timeout: 10});
      const {promise} = await start(options);

      const response = await promise;

      expect(response.statusCode).toBe(0);
      expect((response.body as Error & {code?: string}).code).toBe('ETIMEDOUT');
      expect((response.body as Error).message).toBe('timeout of 10ms exceeded');
    });
  });

  describe('progress events', () => {
    // Listening on xhr.upload forces a CORS preflight, so only body-carrying methods do.
    it.each([
      ['POST', true],
      ['PUT', true],
      ['PATCH', true],
      ['post', true],
      ['GET', false],
      ['DELETE', false],
    ])('binds upload progress for %s: %s', async (method: string, bound: boolean) => {
      // Axios removes its listeners when the request settles, so look while it is in flight.
      const {xhr, promise} = await start(makeOptions({method}));

      expect((xhr.upload.listeners.progress || []).length > 0).toBe(bound);

      xhr.respond({responseText: '{}', headers: JSON_HEADERS});
      await promise;
    });

    // P1 (W05 §8): browsers keep receiving the native event (Meetings logs its timeStamp).
    it('re-emits the native XHR progress event objects', async () => {
      const options = makeOptions({method: 'POST', body: {a: 1}, json: true});
      const download = jest.fn();
      const upload = jest.fn();
      const downloadEvent = {loaded: 5, total: 10, lengthComputable: true, timeStamp: 1};
      const uploadEvent = {loaded: 3, total: 10, lengthComputable: true, timeStamp: 2};

      options.download.on('progress', download);
      options.upload.on('progress', upload);
      const {promise, xhr} = await start(options);

      xhr.dispatch('progress', downloadEvent);
      xhr.upload.dispatch('progress', uploadEvent);
      await waitFor(() => download.mock.calls.length > 0 && upload.mock.calls.length > 0);
      xhr.respond({responseText: '{}', headers: JSON_HEADERS});
      await promise;

      expect(download.mock.calls[0][0]).toBe(downloadEvent);
      expect(upload.mock.calls[0][0]).toBe(uploadEvent);
    });
  });
});
