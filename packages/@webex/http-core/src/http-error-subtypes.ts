/*!
 * Copyright (c) 2015-2026 Cisco Systems, Inc. See LICENSE file.
 */

import {isNil, isObject} from 'lodash';

/** Any error class that subtypes can extend, such as `HttpError` or webex-core's `WebexHttpError`. */
export type ErrorBase = new (...args: any[]) => Error;

/** A status code, or an object carrying one (such as a response). */
export type StatusCodeLike = number | string | {statusCode?: number | string};

/**
 * Adds the HTTP status subtype tree to `Base` as statics, keyed by name and by status code, plus
 * `select()`.
 *
 * Each subtype's `name` is defined explicitly, so `error.name` stays the class name in minified
 * bundles (CB-10).
 *
 * @param {ErrorBase} Base
 * @returns {void}
 */
export default function makeSubTypes(Base: ErrorBase): void {
  /**
   * NetworkOrCORSError
   */
  class NetworkOrCORSError extends Base {}
  /**
   * BadRequest
   */
  class BadRequest extends Base {}
  /**
   * Unauthorized
   */
  class Unauthorized extends BadRequest {}
  /**
   * PaymentRequired
   */
  class PaymentRequired extends BadRequest {}
  /**
   * Forbidden
   */
  class Forbidden extends BadRequest {}
  /**
   * NotFound
   */
  class NotFound extends BadRequest {}
  /**
   * MethodNotAllowed
   */
  class MethodNotAllowed extends BadRequest {}
  /**
   * NotAcceptable
   */
  class NotAcceptable extends BadRequest {}
  /**
   * ProxyAuthenticationRequired
   */
  class ProxyAuthenticationRequired extends BadRequest {}
  /**
   * RequestTimeout
   */
  class RequestTimeout extends BadRequest {}
  /**
   * Conflict
   */
  class Conflict extends BadRequest {}
  /**
   * Gone
   */
  class Gone extends BadRequest {}
  /**
   * LengthRequired
   */
  class LengthRequired extends BadRequest {}
  /**
   * PreconditionFailed
   */
  class PreconditionFailed extends BadRequest {}
  /**
   * RequestEntityTooLarge
   */
  class RequestEntityTooLarge extends BadRequest {}
  /**
   * RequestUriTooLong
   */
  class RequestUriTooLong extends BadRequest {}
  /**
   * UnsupportedMediaType
   */
  class UnsupportedMediaType extends BadRequest {}
  /**
   * RequestRangeNotSatisfiable
   */
  class RequestRangeNotSatisfiable extends BadRequest {}
  /**
   * ExpectationFailed
   */
  class ExpectationFailed extends BadRequest {}
  /**
   * TooManyRequests
   */
  class TooManyRequests extends BadRequest {}
  /**
   * InternalServerError
   */
  class InternalServerError extends Base {}
  /**
   * NotImplemented
   */
  class NotImplemented extends InternalServerError {}
  /**
   * BadGateway
   */
  class BadGateway extends InternalServerError {}
  /**
   * ServiceUnavailable
   */
  class ServiceUnavailable extends InternalServerError {}
  /**
   * GatewayTimeout
   */
  class GatewayTimeout extends InternalServerError {}
  /**
   * HttpVersionNotSupported
   */
  class HttpVersionNotSupported extends InternalServerError {}

  const subtypes = {
    NetworkOrCORSError,
    BadRequest,
    Unauthorized,
    PaymentRequired,
    Forbidden,
    NotFound,
    MethodNotAllowed,
    NotAcceptable,
    ProxyAuthenticationRequired,
    RequestTimeout,
    Conflict,
    Gone,
    LengthRequired,
    PreconditionFailed,
    RequestEntityTooLarge,
    RequestUriTooLong,
    UnsupportedMediaType,
    RequestRangeNotSatisfiable,
    ExpectationFailed,
    TooManyRequests,
    InternalServerError,
    NotImplemented,
    BadGateway,
    ServiceUnavailable,
    GatewayTimeout,
    HttpVersionNotSupported,
  };

  Object.entries(subtypes).forEach(([name, Subtype]) => {
    Reflect.defineProperty(Subtype, 'name', {configurable: true, value: name});
  });

  const statics: Record<string | number, unknown> = {
    0: NetworkOrCORSError,
    400: BadRequest,
    401: Unauthorized,
    402: PaymentRequired,
    403: Forbidden,
    404: NotFound,
    405: MethodNotAllowed,
    406: NotAcceptable,
    407: ProxyAuthenticationRequired,
    408: RequestTimeout,
    409: Conflict,
    410: Gone,
    411: LengthRequired,
    412: PreconditionFailed,
    413: RequestEntityTooLarge,
    414: RequestUriTooLong,
    415: UnsupportedMediaType,
    416: RequestRangeNotSatisfiable,
    417: ExpectationFailed,
    429: TooManyRequests,
    500: InternalServerError,
    501: NotImplemented,
    502: BadGateway,
    503: ServiceUnavailable,
    504: GatewayTimeout,
    505: HttpVersionNotSupported,
    ...subtypes,
    /**
     * Picks the subtype for a status code or a response-like object. `{statusCode: 0}` maps to
     * `NetworkOrCORSError` (CB-03).
     *
     * @param {number|string|Object} [statusCode]
     * @returns {ErrorBase}
     */
    select(statusCode?: StatusCodeLike | null): ErrorBase {
      if (isNil(statusCode)) {
        return Base;
      }

      const code = isObject(statusCode) ? statusCode.statusCode ?? statusCode : statusCode;
      const lookup = Base as unknown as Record<string, ErrorBase | undefined>;
      const E = lookup[String(code)];

      if (E) {
        return E;
      }

      // Fallback to the default for the category (e.g. BadRequest for 418)
      const category = parseInt(`${String(code).split('').shift()}00`, 10);

      return lookup[category] || Base;
    },
  };

  Object.assign(Base, statics);
}
