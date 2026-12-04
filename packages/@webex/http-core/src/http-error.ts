/*!
 * Copyright (c) 2015-2026 Cisco Systems, Inc. See LICENSE file.
 */

import {pick} from 'lodash';

import makeSubTypes, {StatusCodeLike} from './http-error-subtypes';
import Exception from './lib/exception';
import type {HttpResponse} from './types';

/** A response-like object an `HttpError` is built from. */
type ErrorSource = Partial<HttpResponse> & Record<string, unknown>;

/** Constructor type of `HttpError` and every class derived from it. */
type HttpErrorClass = typeof HttpError;

// The fields below are defined by `parse()` as non-enumerable, read-only properties. They are
// declared through interface merging so Babel emits no class-field initializers for them.
interface HttpError {
  readonly body: unknown;
  readonly httpVersion: unknown;
  readonly headers: Record<string, unknown>;
  readonly rawHeaders: unknown[];
  readonly trailers: Record<string, unknown>;
  readonly rawTrailers: unknown[];
  readonly method: string | undefined;
  readonly url: string | undefined;
  readonly statusCode: number | undefined;
  readonly statusMessage: string | undefined;
  readonly socket: unknown;
  readonly _res: ErrorSource;
}

/**
 * Base HttpError class. Unlikely to be thrown directly, but handy for general
 * type comparison.
 */
class HttpError extends Exception {
  /**
   * @example Extend via
   * MyError extends HttpError {
   *  static errorKeys = HttpError.errorKeys.concat([
   *    `key1`,
   *    `key2`
   *  ])
   * }
   *
   * @type {Array}
   */
  static errorKeys = ['error', 'errorString', 'response', 'errorResponse', 'message', 'msg'];

  /**
   * Default error string if no error can be extracted from the http response
   * @type {string}
   */
  static defaultMessage = 'An error was received while trying to fulfill the request';

  // Added by makeSubTypes() below. Type-only declarations: Babel strips fields without values.
  static NetworkOrCORSError: HttpErrorClass;
  static BadRequest: HttpErrorClass;
  static Unauthorized: HttpErrorClass;
  static PaymentRequired: HttpErrorClass;
  static Forbidden: HttpErrorClass;
  static NotFound: HttpErrorClass;
  static MethodNotAllowed: HttpErrorClass;
  static NotAcceptable: HttpErrorClass;
  static ProxyAuthenticationRequired: HttpErrorClass;
  static RequestTimeout: HttpErrorClass;
  static Conflict: HttpErrorClass;
  static Gone: HttpErrorClass;
  static LengthRequired: HttpErrorClass;
  static PreconditionFailed: HttpErrorClass;
  static RequestEntityTooLarge: HttpErrorClass;
  static RequestUriTooLong: HttpErrorClass;
  static UnsupportedMediaType: HttpErrorClass;
  static RequestRangeNotSatisfiable: HttpErrorClass;
  static ExpectationFailed: HttpErrorClass;
  static TooManyRequests: HttpErrorClass;
  static InternalServerError: HttpErrorClass;
  static NotImplemented: HttpErrorClass;
  static BadGateway: HttpErrorClass;
  static ServiceUnavailable: HttpErrorClass;
  static GatewayTimeout: HttpErrorClass;
  static HttpVersionNotSupported: HttpErrorClass;
  static select: (statusCode?: StatusCodeLike | null) => HttpErrorClass;
  static makeSubTypes: typeof makeSubTypes;
  static [statusCode: number]: HttpErrorClass;

  /**
   * Parses HttpResponse objects for useful information (status, headers, etc)
   * as well as attempting to extract a useful error message.
   * @param {HttpResponse} res
   * @returns {string}
   */
  parse(res: ErrorSource): unknown {
    // complexity is high here because of all the default values below.
    /* eslint complexity: [0] */
    let {body} = res;
    let message;

    switch (typeof body) {
      case 'string':
        try {
          body = JSON.parse(body);
          message = this.parseObject(body as Record<string, unknown>);
        } catch (err) {
          message = body;
        }
        break;
      case 'object':
        message = this.parseObject(body as Record<string, unknown>);
        break;
      default:
    }

    if (!message) {
      message = (this as unknown as {defaultMessage?: string}).defaultMessage;
    }

    Object.defineProperties(this, {
      body: {
        enumerable: false,
        value: body,
      },
      httpVersion: {
        enumerable: false,
        value: res.httpVersion,
      },
      headers: {
        enumerable: false,
        value: res.headers || {},
      },
      rawHeaders: {
        enumerable: false,
        value: res.rawHeaders || [],
      },
      trailers: {
        enumerable: false,
        value: res.trailers || {},
      },
      rawTrailers: {
        enumerable: false,
        value: res.rawTrailers || [],
      },
      method: {
        enumerable: false,
        value: res.method,
      },
      url: {
        enumerable: false,
        value: res.url,
      },
      statusCode: {
        enumerable: false,
        value: res.statusCode,
      },
      statusMessage: {
        enumerable: false,
        value: res.statusMessage,
      },
      socket: {
        enumerable: false,
        value: res.socket,
      },
      _res: {
        enumerable: false,
        value: res,
      },
    });

    return message;
  }

  /**
   * Recursively parses an error body looking for a likely error candidate
   * @param {object} body
   * @returns {string}
   */
  parseObject(body: Record<string, unknown>): unknown {
    // Search body for common names of error strings
    const messages = Object.values(pick(body, HttpError.errorKeys));

    // If no error candidate was found, stringify the entire body
    if (messages.length === 0) {
      return JSON.stringify(body, null, 2);
    }

    // Assume the first key found was the error explanation
    const message = messages[0];

    // If the explanation is an object, recurse and try again
    if (typeof message === 'object') {
      return this.parseObject(message as Record<string, unknown>);
    }

    // Return the first key
    return message;
  }
}

// Minifiers rename classes; keep the name Exception copies into `error.name` (CB-10).
Reflect.defineProperty(HttpError, 'name', {configurable: true, value: 'HttpError'});

makeSubTypes(HttpError);
HttpError.makeSubTypes = makeSubTypes;

export default HttpError;
