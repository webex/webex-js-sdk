/*!
 * Copyright (c) 2015-2026 Cisco Systems, Inc. See LICENSE file.
 */

/**
 * Jest-driven real-browser port (W04) of the retired Karma suite's http-error spec (deleted in
 * W12): the same checks, evaluated against the bundled `HttpError` inside each browser.
 */

import {beforeAll, describe, expect, it} from '@jest/globals';

import {openSession, targets} from './lib/browsers';
import errorsPage from './page/errors.page';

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
const NAMES = [...SUBTYPES.map(([, name]) => name), 'NetworkOrCORSError'];
const CODES: Array<[number, string]> = [[0, 'NetworkOrCORSError'], ...SUBTYPES];
const SELECTS: Array<[number | null, string]> = [
  [null, 'HttpError'],
  [0, 'NetworkOrCORSError'],
  ...SUBTYPES.filter(([code]) => code !== 429),
  [499, 'BadRequest'],
  [599, 'InternalServerError'],
  [600, 'HttpError'],
];

describe.each(targets())('http-core HttpError in %s with the %s bundle', (browserName, bundle) => {
  let facts: ReturnType<typeof errorsPage.httpErrorFacts>;

  beforeAll(async () => {
    const session = await openSession(browserName, bundle);

    try {
      facts = await session.evaluate(errorsPage.httpErrorFacts, {
        names: NAMES,
        codes: CODES,
        selects: SELECTS,
      });
    } finally {
      await session.close();
    }
  }, 60000);

  describe('has subtypes for all standard http errors and for network or CORS errors', () => {
    it.each(NAMES)('%s', (name) => {
      expect(facts.hasSubtype[name]).toBe(true);
    });
  });

  describe('maps http status codes to their corresponding Error types', () => {
    it.each(CODES)('%s maps to %s', (code) => {
      expect(facts.mapsCode[code]).toBe(true);
    });
  });

  it('falls back to a default error message', () => {
    expect(facts.defaultMessage).toBe('An error was received while trying to fulfill the request');
  });

  it('parses string responses', () => {
    expect(facts.stringMessage).toBe('an error occurred');
  });

  it('parses JSON responses', () => {
    expect(facts.jsonMessage).toBe(JSON.stringify({data: 'an error'}, null, 2));
  });

  it('parses stringified JSON responses', () => {
    expect(facts.stringifiedJsonMessage).toBe(JSON.stringify({data: 'an error'}, null, 2));
  });

  it('parses JSON responses for candidate error messages', () => {
    expect(facts.candidateMessage).toBe('an error occurred');
  });

  it('parses JSON responses for candidate error messages recursively', () => {
    expect(facts.recursiveCandidateMessage).toBe('an error occurred');
  });

  describe('.select() determines the correct Error object for the specified status code', () => {
    it.each(SELECTS)('select(%p) returns %s', (code) => {
      // @ts-expect-error: a null index reads the "null" key select() is recorded under
      expect(facts.selectsExpected[code]).toBe(true);
    });
  });

  // CB-10 (fixed in W06): HttpError and its subtypes define their names explicitly, so minified
  // bundles report the source names. Before, minification renamed them.
  it('reports the source class names in minified bundles', () => {
    expect(facts.runtimeNames).toEqual({
      base: 'HttpError',
      notFound: 'NotFound',
      instance: 'NotFound',
    });
  });
});
