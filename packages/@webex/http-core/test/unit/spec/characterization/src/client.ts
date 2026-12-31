/*!
 * Copyright (c) 2015-2026 Cisco Systems, Inc. See LICENSE file.
 */

/**
 * Characterization baseline (W02; identifiers in docs/adr/0003-axios-facade-replaces-request.md) for the package entry,
 * `src/index.ts` (`src/index.js` until W06): the curried `request`/`defaults` clients, the
 * prepared-Fetch helpers, and the end-to-end status contract callers observe through the default
 * HttpStatusInterceptor. Assertions changed in W06 name their decision.
 */

import {afterAll, afterEach, beforeAll, describe, expect, it, jest} from '@jest/globals';

import {
  HttpError,
  HttpStatusInterceptor,
  defaults,
  protoprepareFetchOptions,
  request,
  setTimingsAndFetch,
} from '@webex/http-core/src/index';
import type {
  CustomTransport,
  HttpLogger,
  HttpRequestOptions,
  Interceptor,
} from '@webex/http-core/src/index';

import rejectionOf from '../lib/rejection';
import {isolateProxyEnv, startFixtureServer} from '../lib/servers';
import type {FixtureServer} from '../lib/servers';

const HIDDEN_KEYS = ['download', 'interceptors', 'logger', 'upload'];
const quietLogger = () => ({warn: jest.fn(), debug: jest.fn(), info: jest.fn()});
const capture = (response = {statusCode: 200, body: {}}) =>
  jest.fn<CustomTransport>().mockResolvedValue(response);

describe('characterization: package client (src/index.js)', () => {
  describe('calling conventions', () => {
    it('accepts a uri string and builds a fresh options object', async () => {
      const transport = capture();

      await defaults({request: transport, interceptors: [], logger: quietLogger()})(
        'https://example.test/a'
      );

      expect(transport.mock.calls[0][0].uri).toBe('https://example.test/a');
    });

    it('throws synchronously when a client has no interceptors configured', () => {
      const client = defaults({request: capture(), logger: quietLogger()});

      expect(() => client({uri: 'https://example.test/a'})).toThrow(TypeError);
    });

    it('accepts a uri string followed by an options object, which it mutates', async () => {
      const transport = capture();
      const options: HttpRequestOptions = {
        request: transport,
        logger: quietLogger(),
        method: 'PUT',
      };

      await request('https://example.test/a', options);

      expect(transport.mock.calls[0][0]).toBe(options);
      expect(options.uri).toBe('https://example.test/a');
      expect(options.method).toBe('PUT');
    });

    it('makes download, interceptors, logger, and upload non-enumerable but writable', async () => {
      const options: HttpRequestOptions = {
        uri: 'https://example.test/a',
        request: capture(),
        logger: quietLogger(),
      };

      await request(options);

      HIDDEN_KEYS.forEach((key) => {
        const descriptor = Object.getOwnPropertyDescriptor(options, key)!;

        expect(descriptor.enumerable).toBe(false);
        expect(descriptor.writable).toBe(true);
        expect(Object.keys(options)).not.toContain(key);
      });
    });

    it.each<[string, {json: HttpRequestOptions['json'] | null | number}, boolean, unknown]>([
      ['undefined json defaults to true', {json: undefined}, true, true],
      ['json: false is kept', {json: false}, true, false],
      ['json: null is deleted', {json: null}, false, undefined],
      ['json: 0 is deleted', {json: 0}, false, undefined],
      ['an object json is kept', {json: {k: 'v'}}, true, {k: 'v'}],
    ])(
      '%s',
      async (
        title: string,
        extra: {json: HttpRequestOptions['json'] | null | number},
        hasKey: boolean,
        expected: unknown
      ) => {
        const options = {
          uri: 'https://example.test/a',
          request: capture(),
          logger: quietLogger(),
          ...extra,
        };

        // @ts-expect-error: characterizes json values outside the published type (null, 0)
        await request(options);

        expect('json' in options).toBe(hasKey);
        expect(options.json).toEqual(expected);
      }
    );

    it('shares the default interceptors array by reference across calls', async () => {
      const first: HttpRequestOptions = {
        uri: 'https://example.test/a',
        request: capture(),
        logger: quietLogger(),
      };
      const second: HttpRequestOptions = {
        uri: 'https://example.test/b',
        request: capture(),
        logger: quietLogger(),
      };

      await request(first);
      await request(second);

      expect(first.interceptors).toBe(second.interceptors);
      expect(first.interceptors).toHaveLength(1);
      expect(first.interceptors![0]).toBeInstanceOf(HttpStatusInterceptor);
    });

    it('builds a client whose defaults never override caller options', async () => {
      const transport = capture();
      const client = defaults({json: false, method: 'POST', interceptors: [], request: transport});
      const options: HttpRequestOptions = {
        uri: 'https://example.test/a',
        method: 'GET',
        logger: quietLogger(),
      };

      await client(options);

      expect(options.method).toBe('GET');
      expect(options.json).toBe(false);
      expect(options.interceptors).toEqual([]);
    });

    it.each<[string, boolean, boolean]>([
      ['the caller logger when given', true, false],
      ['the logger of the object it is called on', false, true],
      ['console otherwise', false, false],
    ])('uses %s', async (title: string, withOwnLogger: boolean, asMethod: boolean) => {
      const ownLogger = quietLogger();
      const hostLogger = quietLogger();
      const options: HttpRequestOptions = {uri: 'https://example.test/a', request: capture()};

      if (withOwnLogger) {
        options.logger = ownLogger;
      }
      if (asMethod) {
        await {logger: hostLogger, request}.request(options);
      } else {
        await request(options);
      }

      let expected: HttpLogger = console;

      if (withOwnLogger) {
        expected = ownLogger;
      } else if (asMethod) {
        expected = hostLogger;
      }
      expect(options.logger).toBe(expected);
    });
  });

  describe('end-to-end status contract over the Node transport', () => {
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

    const statusUrl = (code: number, body?: string) =>
      `${server.origin}/status?code=${code}${body ? `&body=${encodeURIComponent(body)}` : ''}`;

    it.each<[string, () => string, HttpRequestOptions]>([
      ['200', () => `${server.origin}/json`, {}],
      ['302 for POST', () => `${server.origin}/redirect?to=/json`, {method: 'POST'}],
      ['404 Locus redirect body', () => statusUrl(404, '{"errorCode":2000002}'), {}],
      ['404 App API redirect body', () => statusUrl(404, '{"code":404100}'), {}],
    ])(
      'resolves a %s response',
      async (title: string, url: () => string, extra: HttpRequestOptions) => {
        const response = await request({uri: url(), logger: quietLogger(), ...extra});

        expect(response.statusCode).toBeGreaterThan(0);
      }
    );

    it.each<[number, keyof typeof HttpError]>([
      [404, 'NotFound'],
      [418, 'BadRequest'],
      [429, 'TooManyRequests'],
      [451, 'BadRequest'],
      [500, 'InternalServerError'],
      [599, 'InternalServerError'],
    ])('rejects %s with HttpError.%s', async (code: number, name: keyof typeof HttpError) => {
      const error = await rejectionOf(request({uri: statusUrl(code), logger: quietLogger()}));

      expect(error).toBeInstanceOf(HttpError);
      expect(error).toBeInstanceOf(HttpError[name]);
      expect(error.name).toBe(name);
      expect(error.statusCode).toBe(code);
      expect(error.message).toBe('status body');
    });

    it('attaches non-enumerable response metadata to a rejected error', async () => {
      const options = {uri: statusUrl(404), logger: quietLogger()};

      const error = await rejectionOf(request(options));

      // Error() defines `message` non-enumerable and Exception only reassigns it, so serializing an
      // HttpError (as Calling does with JSON.stringify) yields just the name.
      expect(Object.keys(error)).toEqual(['name']);
      expect(JSON.stringify(error)).toBe('{"name":"NotFound"}');
      ['body', 'headers', 'statusCode', 'method', 'url', 'rawHeaders', '_res'].forEach((key) => {
        expect(Object.getOwnPropertyDescriptor(error, key)!.enumerable).toBe(false);
      });
      expect(error.body).toEqual({message: 'status body'});
      expect(error.headers['content-type']).toBe('application/json');
      // W05 §7.2: responses are plain objects, so HttpError's IncomingMessage-only fields keep
      // their defaults. W01 §6.1 found no reader of them.
      expect(error.rawHeaders).toEqual([]);
      expect(error._res.options).toBe(options);
      // P7 (W05 §8): the request URI and method. Before, '' and null on Node.
      expect(error.url).toBe(options.uri);
      expect(error.method).toBe('GET');
    });

    it('rejects a network failure with NetworkOrCORSError carrying statusCode 0', async () => {
      const options: HttpRequestOptions = {
        uri: 'http://127.0.0.1:1/unreachable',
        logger: quietLogger(),
      };

      const error = await rejectionOf(request(options));

      expect(error).toBeInstanceOf(HttpError.NetworkOrCORSError);
      expect(error.statusCode).toBe(0);
      expect(error.message).toBe('connect ECONNREFUSED 127.0.0.1:1');
      expect(error.body.code).toBe('ECONNREFUSED');
      expect(error.headers).toBe(options.headers);
      // CB-02 (fixed in W06): the request URI. Before, options.url (undefined for uri callers,
      // null for url callers).
      expect(error.url).toBe('http://127.0.0.1:1/unreachable');
    });
  });

  describe('prepared-Fetch helpers', () => {
    afterEach(() => {
      jest.useRealTimers();
    });

    it('applies defaults, hides the same keys, runs request interceptors, and resolves the options', async () => {
      const onRequest = jest.fn((options: HttpRequestOptions) => {
        options.headers!.marker = 'set';

        return options;
      });
      const prepare = protoprepareFetchOptions({
        json: true,
        interceptors: [{logOptions() {}, onRequest} as unknown as Interceptor],
      });
      const options: HttpRequestOptions = {
        uri: 'https://example.test/a',
        method: 'POST',
        body: {a: 1},
        logger: quietLogger(),
      };

      const result = await prepare(options);

      expect(result).toBe(options);
      expect(onRequest).toHaveBeenCalledTimes(1);
      expect(options.headers).toEqual({
        marker: 'set',
        accept: 'application/json',
        'content-type': 'application/json',
      });
      expect(options.body).toBe('{"a":1}');
      expect(options.keepalive).toBe(true);
      HIDDEN_KEYS.forEach((key) => {
        expect(Object.getOwnPropertyDescriptor(options, key)!.enumerable).toBe(false);
      });
    });

    it('stamps both timings with the current time, keeps other timings, and calls fetch once', () => {
      jest.useFakeTimers({now: 1234567});
      const fetchResult = Promise.resolve('fetched');
      const originalFetch = global.fetch;

      global.fetch = jest.fn().mockReturnValue(fetchResult) as unknown as typeof fetch;

      try {
        const options = {uri: 'https://example.test/m', $timings: {requestStart: 1, other: 2}};

        const result = setTimingsAndFetch(options);

        expect(result).toBe(fetchResult);
        expect(global.fetch).toHaveBeenCalledTimes(1);
        expect(global.fetch).toHaveBeenCalledWith('https://example.test/m', options as RequestInit);
        expect((global.fetch as jest.Mock<typeof fetch>).mock.calls[0][1]).toBe(options);
        expect(options.$timings).toEqual({requestStart: 1234567, networkStart: 1234567, other: 2});
      } finally {
        global.fetch = originalFetch;
      }
    });
  });
});
