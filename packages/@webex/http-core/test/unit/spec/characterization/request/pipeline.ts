/*!
 * Copyright (c) 2015-2026 Cisco Systems, Inc. See LICENSE file.
 */

/**
 * Characterization baseline (W02; identifiers in docs/adr/0003-axios-facade-replaces-request.md) for the request pipeline,
 * `src/request/index.ts` and `src/request/utils.ts`.
 *
 * The caller-visible `options.request` hook stands in for the transport, so these tests pin the
 * pipeline contract independently of either platform transport.
 */

import {describe, expect, it, jest} from '@jest/globals';
import {EventEmitter} from 'events';

import type {CustomTransport, HttpRequestOptions, Interceptor} from '@webex/http-core';
import pipeline from '@webex/http-core/src/request';
import {prepareFetchOptions} from '@webex/http-core/src/request/utils';

/**
 * Builds an interceptor that records each hook call into `calls`.
 * @param {string} name
 * @param {Array} calls
 * @param {Object} [overrides]
 * @returns {Object}
 */
const recordingInterceptor = (
  name: string,
  calls: string[],
  overrides: Partial<Interceptor> = {}
) => ({
  logOptions: jest.fn(),
  onRequest: (options: HttpRequestOptions, value: unknown) => {
    calls.push(`${name}.onRequest`);

    return value;
  },
  onRequestError: (options: HttpRequestOptions, reason: unknown) => {
    calls.push(`${name}.onRequestError`);

    return Promise.reject(reason);
  },
  onResponse: (options: HttpRequestOptions, response: unknown) => {
    calls.push(`${name}.onResponse`);

    return response;
  },
  onResponseError: (options: HttpRequestOptions, reason: unknown) => {
    calls.push(`${name}.onResponseError`);

    return Promise.reject(reason);
  },
  ...overrides,
});

describe('characterization: request pipeline', () => {
  describe('option normalization', () => {
    it('moves url to uri, nulls url, and defaults headers', async () => {
      const options: HttpRequestOptions = {
        url: 'https://example.test/a',
        interceptors: [],
        request: jest.fn<CustomTransport>().mockResolvedValue({}),
      };

      await pipeline(options);

      expect(options.uri).toBe('https://example.test/a');
      expect(options.url).toBeNull();
      expect(options.headers).toEqual({});
    });

    it('lets url replace an existing uri', async () => {
      const options: HttpRequestOptions = {
        uri: 'https://example.test/old',
        url: 'https://example.test/new',
        interceptors: [],
        request: jest.fn<CustomTransport>().mockResolvedValue({}),
      };

      await pipeline(options);

      expect(options.uri).toBe('https://example.test/new');
    });

    it('replaces caller-supplied download and upload emitters with fresh ones per call', async () => {
      const callerDownload = new EventEmitter();
      const callerUpload = new EventEmitter();
      const options: HttpRequestOptions = {
        uri: 'https://example.test/a',
        download: callerDownload,
        upload: callerUpload,
        interceptors: [],
        request: jest.fn<CustomTransport>().mockResolvedValue({}),
      };

      await pipeline(options);

      expect(options.download).toBeInstanceOf(EventEmitter);
      expect(options.upload).toBeInstanceOf(EventEmitter);
      expect(options.download).not.toBe(callerDownload);
      expect(options.upload).not.toBe(callerUpload);
    });
  });

  describe('interceptor ordering', () => {
    it('runs request hooks in order, dispatches once, then response hooks in reverse', async () => {
      const calls: string[] = [];
      const interceptors = [recordingInterceptor('a', calls), recordingInterceptor('b', calls)];
      const original = interceptors.slice();
      const response = {statusCode: 200};
      const customTransport = jest.fn(() => {
        calls.push('transport');

        return Promise.resolve(response);
      });
      const options: HttpRequestOptions = {
        uri: 'https://example.test/a',
        interceptors,
        request: customTransport,
      };

      const result = await pipeline(options);

      expect(calls).toEqual([
        'a.onRequest',
        'b.onRequest',
        'transport',
        'b.onResponse',
        'a.onResponse',
      ]);
      expect(result).toBe(response);
      expect(interceptors).toEqual(original);
      expect(customTransport).toHaveBeenCalledTimes(1);
      interceptors.forEach((interceptor) =>
        expect(interceptor.logOptions).toHaveBeenCalledTimes(2)
      );
    });

    it('passes the options and the last onRequest result to a custom transport', async () => {
      const customTransport = jest.fn<CustomTransport>().mockResolvedValue({});
      const options: HttpRequestOptions = {
        uri: 'https://example.test/a',
        // @ts-expect-error: a plain interceptor object without every hook
        interceptors: [{logOptions() {}, onRequest: () => 'from-interceptor'}],
        request: customTransport,
      };

      await pipeline(options);

      expect(customTransport).toHaveBeenCalledTimes(1);
      expect(customTransport).toHaveBeenCalledWith(options, 'from-interceptor');
    });

    it('passes values through interceptors that lack a hook', async () => {
      const response = {statusCode: 204};
      const options: HttpRequestOptions = {
        uri: 'https://example.test/a',
        // @ts-expect-error: a plain interceptor object without every hook
        interceptors: [{logOptions: jest.fn()}],
        request: jest.fn<CustomTransport>().mockResolvedValue(response),
      };

      await expect(pipeline(options)).resolves.toBe(response);
    });

    it('routes a request-phase rejection through later onRequestError hooks and skips dispatch', async () => {
      const calls: string[] = [];
      const failure = new Error('request failed');
      const customTransport = jest.fn<CustomTransport>().mockResolvedValue({});
      const options: HttpRequestOptions = {
        uri: 'https://example.test/a',
        interceptors: [
          recordingInterceptor('a', calls, {onRequest: () => Promise.reject(failure)}),
          recordingInterceptor('b', calls),
        ],
        request: customTransport,
      };

      await expect(pipeline(options)).rejects.toBe(failure);

      expect(calls).toEqual(['b.onRequestError']);
      expect(customTransport).not.toHaveBeenCalled();
    });

    it('skips every response hook when the transport rejects', async () => {
      const calls: string[] = [];
      const failure = new Error('transport failed');
      const options: HttpRequestOptions = {
        uri: 'https://example.test/a',
        interceptors: [recordingInterceptor('a', calls), recordingInterceptor('b', calls)],
        request: jest.fn<CustomTransport>().mockRejectedValue(failure),
      };

      await expect(pipeline(options)).rejects.toBe(failure);

      expect(calls).toEqual(['a.onRequest', 'b.onRequest']);
    });

    it('routes a response-phase rejection through the remaining onResponseError hooks', async () => {
      const calls: string[] = [];
      const failure = new Error('status');
      const options: HttpRequestOptions = {
        uri: 'https://example.test/a',
        interceptors: [
          recordingInterceptor('a', calls),
          recordingInterceptor('b', calls, {onResponse: () => Promise.reject(failure)}),
        ],
        request: jest.fn<CustomTransport>().mockResolvedValue({}),
      };

      await expect(pipeline(options)).rejects.toBe(failure);

      expect(calls).toEqual(['a.onRequest', 'b.onRequest', 'a.onResponseError']);
    });

    it('lets an onResponseError hook recover the response', async () => {
      const recovered = {statusCode: 200, recovered: true};
      const options: HttpRequestOptions = {
        uri: 'https://example.test/a',
        interceptors: [
          // @ts-expect-error: a plain interceptor object without every hook
          {logOptions() {}, onResponseError: () => recovered},
          // @ts-expect-error: a plain interceptor object without every hook
          {logOptions() {}, onResponse: () => Promise.reject(new Error('status'))},
        ],
        request: jest.fn<CustomTransport>().mockResolvedValue({}),
      };

      await expect(pipeline(options)).resolves.toBe(recovered);
    });
  });

  describe('prepareFetchOptions', () => {
    it.each<[string, HttpRequestOptions, HttpRequestOptions]>([
      [
        'GET with json: true adds only Accept',
        {method: 'GET', json: true},
        {headers: {accept: 'application/json'}, json: true},
      ],
      [
        'POST with json: true serializes body',
        {method: 'POST', json: true, body: {a: 1}},
        {
          headers: {accept: 'application/json', 'content-type': 'application/json'},
          json: true,
          body: '{"a":1}',
        },
      ],
      [
        'POST with an object json serializes the json option',
        {method: 'POST', json: {k: 'v'}, body: {a: 1}},
        {
          headers: {accept: 'application/json', 'content-type': 'application/json'},
          json: {k: 'v'},
          body: '{"k":"v"}',
        },
      ],
      [
        'HEAD with json: true does not serialize',
        {method: 'HEAD', json: true, body: {a: 1}},
        {headers: {accept: 'application/json'}, json: true, body: {a: 1}},
      ],
      [
        'json: false is deleted',
        {method: 'POST', json: false, body: 'raw'},
        {headers: {}, body: 'raw'},
      ],
      [
        'caller Accept and Content-Type are kept under their original keys',
        {method: 'POST', json: true, body: {}, headers: {Accept: 'x/a', 'Content-Type': 'x/c'}},
        {
          headers: {Accept: 'x/a', 'Content-Type': 'x/c', accept: 'x/a', 'content-type': 'x/c'},
          json: true,
          body: '{}',
        },
      ],
    ])('%s', async (title, input, expected) => {
      const options: HttpRequestOptions = {
        uri: 'https://example.test/a',
        interceptors: [],
        ...input,
      };

      const result = await prepareFetchOptions(options);

      expect(result).toBe(options);
      expect(options.headers).toEqual(expected.headers);
      expect(options.json).toEqual(expected.json);
      expect(options.body).toEqual(expected.body);
      expect(options.keepalive).toBe(true);
      expect(options.download).toBeInstanceOf(EventEmitter);
      expect(options.upload).toBeInstanceOf(EventEmitter);
    });

    it('normalizes url and runs only the request phase of the interceptors', async () => {
      const calls: string[] = [];
      const options: HttpRequestOptions = {
        url: 'https://example.test/a',
        interceptors: [recordingInterceptor('a', calls), recordingInterceptor('b', calls)],
      };

      await prepareFetchOptions(options);

      expect(options.uri).toBe('https://example.test/a');
      expect(options.url).toBeNull();
      expect(calls).toEqual(['a.onRequest', 'b.onRequest']);
    });
  });
});
