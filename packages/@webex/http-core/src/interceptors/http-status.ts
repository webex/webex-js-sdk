/*!
 * Copyright (c) 2015-2026 Cisco Systems, Inc. See LICENSE file.
 */

import HttpError from '../http-error';
import Interceptor from '../lib/interceptor';
import type {HttpRequestOptions, HttpResponse} from '../types';

const LOCUS_REDIRECT_ERROR = 2000002;
const APPAPI_REDIRECT_ERROR = 404100;

/** Options for `HttpStatusInterceptor.create()`; both keys name the error base class to use. */
export interface HttpStatusInterceptorOptions {
  error?: typeof HttpError;
  ErrorConstructor?: typeof HttpError;
}

/**
 * @class
 */
export default class HttpStatusInterceptor extends Interceptor {
  /**
   * @param {Object} webex
   * @param {Object} options
   * @returns {HttpStatusInterceptor}
   */
  constructor(webex?: unknown, options?: HttpStatusInterceptorOptions) {
    super(webex as Record<string, unknown>);
    const ErrorConstructor = (options && (options.error || options.ErrorConstructor)) || HttpError;

    Object.defineProperties(this, {
      ErrorConstructor: {
        value: ErrorConstructor,
      },
    });
  }

  /**
   * @param {Object} options
   * @returns {HttpStatusInterceptor}
   */
  static create(options?: HttpStatusInterceptorOptions): HttpStatusInterceptor {
    return new HttpStatusInterceptor(this, options);
  }

  /**
   * @param {Object} options
   * @param {HttpResponse} response
   * @returns {Promise}
   */
  onResponse(options: HttpRequestOptions, response: HttpResponse<any>): Promise<unknown> {
    if (response.statusCode) {
      if (response.statusCode < 400) {
        return Promise.resolve(response);
      }
      // to handle locus redirects
      if (
        response.statusCode === 404 &&
        response.body &&
        response.body.errorCode === LOCUS_REDIRECT_ERROR
      ) {
        return Promise.resolve(response);
      }
      // to handle appapi redirects
      if (
        response.statusCode === 404 &&
        response.body &&
        response.body.code === APPAPI_REDIRECT_ERROR
      ) {
        return Promise.resolve(response);
      }
    }

    // Note: the extra parenthesis below are required to make sure `new` is
    // applied to the correct method (i.e., the result of `select()`, not
    // `select()` itself).
    return Promise.reject(new (this.ErrorConstructor.select(response.statusCode))(response));
  }
}
