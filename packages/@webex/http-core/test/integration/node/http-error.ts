/*!
 * Copyright (c) 2015-2026 Cisco Systems, Inc. See LICENSE file.
 */

/**
 * Jest port (W03) of the retired Mocha suite's http-error spec (deleted in W12); each `describe`
 * here keeps the legacy `it` title.
 */

import {describe, expect, it} from '@jest/globals';
import {HttpError} from '@webex/http-core';

const SUBTYPES: Array<[number, string]> = [
  [400, 'BadRequest'],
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
  [500, 'InternalServerError'],
  [501, 'NotImplemented'],
  [502, 'BadGateway'],
  [503, 'ServiceUnavailable'],
  [504, 'GatewayTimeout'],
  [505, 'HttpVersionNotSupported'],
];

describe('http-core', () => {
  describe('HttpError', () => {
    describe('has subtypes for all standard http errors', () => {
      it.each(SUBTYPES.map(([, name]) => name))('%s', (name) => {
        expect(HttpError).toHaveProperty(name);
      });
    });

    it('has a subtype for network or CORS errors', () => {
      expect(HttpError).toHaveProperty('NetworkOrCORSError');
    });

    describe('maps http status codes to their corresponding Error types', () => {
      it.each([[0, 'NetworkOrCORSError'], ...SUBTYPES])('%s maps to %s', (code, name) => {
        expect(HttpError[code]).toBe(HttpError[name as keyof typeof HttpError]);
      });
    });

    it('falls back to a default error message', () => {
      const error = new HttpError({statusCode: 400});

      expect(error.message).toBe('An error was received while trying to fulfill the request');
    });

    it('parses string responses', () => {
      const message = 'an error occurred';

      const error = new HttpError({statusCode: 400, body: message});

      expect(error.message).toBe(message);
    });

    it('parses JSON responses', () => {
      const message = {data: 'an error'};

      const error = new HttpError({statusCode: 400, body: message});

      expect(error.message).toBe(JSON.stringify(message, null, 2));
    });

    it('parses stringified JSON responses', () => {
      const message = JSON.stringify({data: 'an error'});

      const error = new HttpError({statusCode: 400, body: message});

      expect(error.message).toBe(JSON.stringify(JSON.parse(message), null, 2));
    });

    it('parses JSON responses for candidate error messages', () => {
      const message = 'an error occurred';

      const error = new HttpError({statusCode: 400, body: {error: message}});

      expect(error.message).toBe(message);
    });

    it('parses JSON responses for candidate error messages recursively', () => {
      const message = 'an error occurred';

      const error = new HttpError({statusCode: 400, body: {error: {errorString: message}}});

      expect(error.message).toBe(message);
    });

    describe('.select()', () => {
      describe('determines the correct Error object for the specified status code', () => {
        it('returns the base class without a status code', () => {
          expect(HttpError.select()).toBe(HttpError);
        });

        it.each([
          [0, 'NetworkOrCORSError'],
          ...SUBTYPES.filter(([code]) => code !== 429),
          [499, 'BadRequest'],
          [599, 'InternalServerError'],
        ])('select(%s) returns %s', (code, name) => {
          expect(HttpError.select(code)).toBe(HttpError[name as keyof typeof HttpError]);
        });

        it('returns the base class for 600', () => {
          expect(HttpError.select(600)).toBe(HttpError);
        });
      });
    });
  });
});
