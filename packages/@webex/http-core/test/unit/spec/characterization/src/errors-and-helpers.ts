/*!
 * Copyright (c) 2015-2026 Cisco Systems, Inc. See LICENSE file.
 */

/**
 * Characterization baseline (W02; identifiers in docs/adr/0003-axios-facade-replaces-request.md) for the published error taxonomy,
 * status interceptor, Interceptor base class, ProgressEvent, and detect.
 */

import {describe, expect, it, jest} from '@jest/globals';

import {
  HttpError,
  HttpStatusInterceptor,
  Interceptor,
  ProgressEvent,
  detect,
} from '@webex/http-core/src/index';
import type {HttpResponse} from '@webex/http-core/src/index';
import type {StatusCodeLike} from '@webex/http-core/src/http-error-subtypes';
import type {HttpStatusInterceptorOptions} from '@webex/http-core/src/interceptors/http-status';

import rejectionOf from '../lib/rejection';
import {PNG_BYTES} from '../lib/servers';

const CLIENT_ERRORS: Array<[number, keyof typeof HttpError]> = [
  [401, 'Unauthorized'],
  [402, 'PaymentRequired'],
  [403, 'Forbidden'],
  [404, 'NotFound'],
  [405, 'MethodNotAllowed'],
  [406, 'NotAcceptable'],
  [407, 'ProxyAuthenticationRequired'],
  [408, 'RequestTimeout'],
  [409, 'Conflict'],
  [410, 'Gone'],
  [411, 'LengthRequired'],
  [412, 'PreconditionFailed'],
  [413, 'RequestEntityTooLarge'],
  [414, 'RequestUriTooLong'],
  [415, 'UnsupportedMediaType'],
  [416, 'RequestRangeNotSatisfiable'],
  [417, 'ExpectationFailed'],
  [429, 'TooManyRequests'],
];

const SERVER_ERRORS: Array<[number, keyof typeof HttpError]> = [
  [501, 'NotImplemented'],
  [502, 'BadGateway'],
  [503, 'ServiceUnavailable'],
  [504, 'GatewayTimeout'],
  [505, 'HttpVersionNotSupported'],
];

describe('characterization: errors and helpers', () => {
  describe('HttpError taxonomy', () => {
    it.each<[number, keyof typeof HttpError, typeof HttpError]>([
      [0, 'NetworkOrCORSError', HttpError],
      [400, 'BadRequest', HttpError],
      [500, 'InternalServerError', HttpError],
      ...CLIENT_ERRORS.map(([code, name]): [number, keyof typeof HttpError, typeof HttpError] => [
        code,
        name,
        HttpError.BadRequest,
      ]),
      ...SERVER_ERRORS.map(([code, name]): [number, keyof typeof HttpError, typeof HttpError] => [
        code,
        name,
        HttpError.InternalServerError,
      ]),
    ])(
      'maps %s to %s, a direct subclass of the expected parent',
      (code: number, name: keyof typeof HttpError, parent: typeof HttpError) => {
        const Subtype = HttpError[code];

        expect(Subtype).toBe(HttpError[name]);
        expect(Subtype.name).toBe(name);
        expect(Object.getPrototypeOf(Subtype)).toBe(parent);
      }
    );

    it.each<[StatusCodeLike | null | undefined, string]>([
      [undefined, 'HttpError'],
      [null, 'HttpError'],
      [0, 'NetworkOrCORSError'],
      [404, 'NotFound'],
      ['404', 'NotFound'],
      [{statusCode: 503}, 'ServiceUnavailable'],
      [418, 'BadRequest'],
      [599, 'InternalServerError'],
      [302, 'HttpError'],
      [600, 'HttpError'],
      // CB-03 (fixed in W06): before, {statusCode: 0} fell through `statusCode.statusCode ||
      // statusCode` to the base class.
      [{statusCode: 0}, 'NetworkOrCORSError'],
    ])('select(%p) returns %s', (input: StatusCodeLike | null | undefined, name: string) => {
      expect(HttpError.select(input).name).toBe(name);
    });

    it('keeps the subtype statics enumerable and writable, as webex-core reassigns 429', () => {
      ['TooManyRequests', '429', 'select'].forEach((key) => {
        const descriptor = Object.getOwnPropertyDescriptor(HttpError, key)!;

        expect(descriptor.enumerable).toBe(true);
        expect(descriptor.writable).toBe(true);
      });
      expect(HttpError.makeSubTypes.name).toBe('makeSubTypes');
    });

    it('builds an independent subtype tree on a custom base with makeSubTypes', () => {
      class CustomError extends HttpError {}

      HttpError.makeSubTypes(CustomError);

      expect(CustomError.NotFound).not.toBe(HttpError.NotFound);
      expect(Object.getPrototypeOf(CustomError.NotFound)).toBe(CustomError.BadRequest);
      expect(CustomError.select(404)).toBe(CustomError.NotFound);
      expect(new CustomError.NotFound({statusCode: 404})).toBeInstanceOf(HttpError);
    });

    it.each<[string, unknown, string, unknown]>([
      ['a plain string body', 'plain text', 'plain text', 'plain text'],
      ['a stringified JSON body', '{"message":"m"}', 'm', {message: 'm'}],
      ['the first error key in errorKeys order', {message: 'm', error: 'e'}, 'e', undefined],
      ['nested error objects', {error: {message: 'deep'}}, 'deep', undefined],
      ['a body without error keys', {a: 1}, '{\n  "a": 1\n}', undefined],
      [
        'an undefined body',
        undefined,
        'An error was received while trying to fulfill the request',
        undefined,
      ],
      ['an empty string body', '', 'An error was received while trying to fulfill the request', ''],
      ['a numeric body', 5, 'An error was received while trying to fulfill the request', 5],
    ])(
      'derives the message from %s',
      (title: string, body: unknown, message: string, parsedBody: unknown) => {
        const error = new HttpError({statusCode: 400, body});

        expect(error.message).toBe(message);
        if (parsedBody !== undefined) {
          expect(error.body).toEqual(parsedBody);
        }
      }
    );

    it('defaults missing response metadata and keeps the raw response as _res', () => {
      const response = {statusCode: 400};

      const error = new HttpError(response);

      expect(error.headers).toEqual({});
      expect(error.rawHeaders).toEqual([]);
      expect(error.trailers).toEqual({});
      expect(error.rawTrailers).toEqual([]);
      expect(error._res).toBe(response);
      expect(error.name).toBe('HttpError');
    });
  });

  describe('HttpStatusInterceptor', () => {
    const response = (statusCode: number, body?: unknown) => ({statusCode, body} as HttpResponse);

    it.each<[string, HttpStatusInterceptorOptions | undefined, typeof HttpError]>([
      ['create() with no options', undefined, HttpError],
      ['options.error', {error: HttpError.BadRequest}, HttpError.BadRequest],
      ['options.ErrorConstructor', {ErrorConstructor: HttpError.NotFound}, HttpError.NotFound],
      [
        'options.error over options.ErrorConstructor',
        {error: HttpError.Gone, ErrorConstructor: HttpError.NotFound},
        HttpError.Gone,
      ],
    ])(
      'uses the error class from %s as a hidden, read-only property',
      (
        title: string,
        options: HttpStatusInterceptorOptions | undefined,
        expected: typeof HttpError
      ) => {
        const interceptor = HttpStatusInterceptor.create(options);
        const descriptor = Object.getOwnPropertyDescriptor(interceptor, 'ErrorConstructor')!;

        expect(interceptor.ErrorConstructor).toBe(expected);
        expect(descriptor.enumerable).toBe(false);
        expect(descriptor.writable).toBe(false);
      }
    );

    it.each<[string, HttpResponse]>([
      ['200', response(200, {})],
      ['399', response(399)],
      ['404 with errorCode 2000002', response(404, {errorCode: 2000002})],
      ['404 with code 404100', response(404, {code: 404100})],
    ])('resolves %s unchanged', async (title: string, res: HttpResponse) => {
      await expect(HttpStatusInterceptor.create().onResponse({}, res)).resolves.toBe(res);
    });

    it.each<[string, HttpResponse, string]>([
      ['400', response(400, {}), 'BadRequest'],
      [
        '404 with errorCode "2000002" as a string',
        response(404, {errorCode: '2000002'}),
        'NotFound',
      ],
      ['404 with an unparsed JSON string body', response(404, '{"errorCode":2000002}'), 'NotFound'],
      ['statusCode 0', response(0), 'NetworkOrCORSError'],
      // @ts-expect-error: characterizes a response without a statusCode
      ['an undefined statusCode', response(undefined), 'HttpError'],
    ])('rejects %s with %s', async (title: string, res: HttpResponse, name: string) => {
      const error = await rejectionOf(HttpStatusInterceptor.create().onResponse({}, res));

      expect(error.constructor.name).toBe(name);
    });
  });

  describe('Interceptor base class', () => {
    it('defines constructor attributes as enumerable, read-only properties', () => {
      const webex = {logger: {}};
      const interceptor = new Interceptor({webex});
      const descriptor = Object.getOwnPropertyDescriptor(interceptor, 'webex')!;

      expect(interceptor.webex).toBe(webex);
      expect(descriptor.enumerable).toBe(true);
      expect(descriptor.writable).toBe(false);
    });

    it('passes values through its default hooks', async () => {
      const interceptor = new Interceptor();
      const reason = new Error('reason');

      await expect(interceptor.onRequest({a: 1})).resolves.toEqual({a: 1});
      await expect(interceptor.onResponse({}, {b: 2})).resolves.toEqual({b: 2});
      await expect(interceptor.onRequestError({}, reason)).rejects.toBe(reason);
      await expect(interceptor.onResponseError({}, reason)).rejects.toBe(reason);
    });

    it('requires subclasses to define create()', () => {
      expect(() => Interceptor.create()).toThrow('`Interceptor.create()` must be defined');
    });

    it.each<[string, string | undefined, number]>([
      ['does not log without ENABLE_VERBOSE_NETWORK_LOGGING', undefined, 0],
      ['logs a header and the enumerable options with it', 'true', 2],
    ])('%s', (title: string, flag: string | undefined, expectedCalls: number) => {
      const original = process.env.ENABLE_VERBOSE_NETWORK_LOGGING;
      const logger = {info: jest.fn()};
      const options = {uri: 'https://example.test/a'};

      Reflect.defineProperty(options, 'hidden', {value: 'x', enumerable: false});
      if (flag) {
        process.env.ENABLE_VERBOSE_NETWORK_LOGGING = flag;
      } else {
        delete process.env.ENABLE_VERBOSE_NETWORK_LOGGING;
      }

      try {
        new Interceptor({webex: {logger}}).logOptions(options);
      } finally {
        if (original === undefined) {
          delete process.env.ENABLE_VERBOSE_NETWORK_LOGGING;
        } else {
          process.env.ENABLE_VERBOSE_NETWORK_LOGGING = original;
        }
      }

      expect(logger.info).toHaveBeenCalledTimes(expectedCalls);
      if (expectedCalls) {
        expect(logger.info.mock.calls[1][0]).toBe(
          'Interceptor - {\n  "uri": "https://example.test/a"\n}'
        );
      }
    });
  });

  describe('ProgressEvent', () => {
    it.each<[number | undefined | string, number, boolean]>([
      [5, 10, true],
      [5, 0, false],
      [5, NaN, false],
      [undefined, 10, false],
      ['5', 10, false],
    ])(
      'new ProgressEvent(%p, %p).lengthComputable is %s',
      (loaded: number | undefined | string, total: number, expected: boolean) => {
        // @ts-expect-error: characterizes a loaded count that is undefined or a string
        expect(new ProgressEvent(loaded, total).lengthComputable).toBe(expected);
      }
    );

    it('exposes loaded, total, and lengthComputable as enumerable read-only properties', () => {
      const event = new ProgressEvent(1, 2);

      ['loaded', 'total', 'lengthComputable'].forEach((key) => {
        const descriptor = Object.getOwnPropertyDescriptor(event, key)!;

        expect(descriptor.enumerable).toBe(true);
        expect(descriptor.writable).toBe(false);
      });
      expect({...event}).toEqual({loaded: 1, total: 2, lengthComputable: true});
    });
  });

  describe('detect', () => {
    const arrayBuffer = PNG_BYTES.buffer.slice(
      PNG_BYTES.byteOffset,
      PNG_BYTES.byteOffset + PNG_BYTES.length
    );

    it.each<[string, () => Blob | ArrayBuffer | Uint8Array, string]>([
      ['a typed Blob', () => new Blob(['x'], {type: 'text/plain'}), 'text/plain'],
      ['an untyped Blob', () => new Blob(['x']), ''],
      ['a PNG Buffer', () => PNG_BYTES, 'image/png'],
      ['a PNG Uint8Array', () => new Uint8Array(PNG_BYTES), 'image/png'],
      ['a PNG ArrayBuffer', () => arrayBuffer, 'image/png'],
      ['unrecognized bytes', () => Buffer.from('plain bytes'), 'application/octet-stream'],
    ])(
      'returns the MIME type for %s',
      async (title: string, makeInput: () => Blob | ArrayBuffer | Uint8Array, expected: string) => {
        await expect(detect(makeInput())).resolves.toBe(expected);
      }
    );

    it('rejects input that is not a Blob, ArrayBuffer, or Uint8Array', async () => {
      // @ts-expect-error: characterizes input of an unsupported type
      await expect(detect('not bytes')).rejects.toThrow(
        '`detect` requires a buffer of type Blob, ArrayBuffer, or Uint8Array'
      );
    });
  });
});
