/*!
 * Copyright (c) 2015-2026 Cisco Systems, Inc. See LICENSE file.
 */

/**
 * Custom-transport evidence (W07; identifiers in docs/adr/0003-axios-facade-replaces-request.md): a caller-supplied `options.request`
 * replaces the built-in Axios transport while both interceptor phases still run around it.
 */

import {describe, expect, it, jest} from '@jest/globals';
import {HttpError, HttpStatusInterceptor, Interceptor, request} from '@webex/http-core';
import type {HttpRequestOptions, HttpResponse} from '@webex/http-core';
import makeLocalUrl from '@webex/test-helper-make-local-url';

const rejectionOf = (promise: Promise<unknown>) =>
  promise.then(
    () => {
      throw new Error('Expected the request to reject');
    },
    (reason) => reason
  );

/**
 * Performs the exchange with Node's own fetch, as an application routing around http-core's
 * transport would.
 * @param {Object} options
 * @returns {Promise<Object>} an SDK-shaped response
 */
const fetchTransport = async (options: HttpRequestOptions): Promise<HttpResponse> => {
  const res = await fetch(options.uri as string, {method: options.method || 'GET'});
  const text = await res.text();
  let body: unknown = text;

  try {
    body = JSON.parse(text);
  } catch (error) {
    // Not JSON; keep the text.
  }

  return {
    statusCode: res.status,
    headers: Object.fromEntries(res.headers.entries()),
    body,
    options,
  };
};

/**
 * Adds a marker header, to show request interceptors run before a custom transport.
 */
class MarkerInterceptor extends Interceptor {
  /**
   * @returns {MarkerInterceptor}
   */
  static create(): MarkerInterceptor {
    return new MarkerInterceptor();
  }

  /**
   * @param {Object} options
   * @returns {Object}
   */
  onRequest(options: HttpRequestOptions): HttpRequestOptions {
    options.headers!.marker = 'set-by-interceptor';

    return options;
  }
}

describe('http-core', () => {
  describe('request() with a custom transport (options.request)', () => {
    it('runs request interceptors, then the custom transport, then response interceptors', async () => {
      const transport = jest.fn(fetchTransport);

      const res = await request({
        uri: makeLocalUrl('/json/get'),
        request: transport,
        interceptors: [MarkerInterceptor.create(), HttpStatusInterceptor.create()],
      });

      expect(res.statusCode).toBe(200);
      expect(res.body).toEqual({isObject: true});
      expect(transport).toHaveBeenCalledTimes(1);
      expect(transport.mock.calls[0][0].headers!.marker).toBe('set-by-interceptor');
    });

    it('rejects a 404 from the custom transport with HttpError.NotFound', async () => {
      const err = await rejectionOf(
        request({uri: makeLocalUrl('/not-a-route'), request: fetchTransport})
      );

      expect(err).toBeInstanceOf(HttpError.NotFound);
      expect(err.statusCode).toBe(404);
    });

    it('rejects a statusCode 0 result from the custom transport with NetworkOrCORSError', async () => {
      const offline = (options: HttpRequestOptions) =>
        Promise.resolve({statusCode: 0, options, headers: {}, body: new Error('offline')});

      const err = await rejectionOf(request({uri: makeLocalUrl('/json/get'), request: offline}));

      expect(err).toBeInstanceOf(HttpError.NetworkOrCORSError);
    });
  });
});
