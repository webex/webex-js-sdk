/*!
 * Copyright (c) 2015-2026 Cisco Systems, Inc. See LICENSE file.
 */

import {get} from 'lodash';

import type {HttpRequestOptions} from '../types';

/**
 * @class
 */
export default class Interceptor {
  // Constructor attributes (for example `webex`) become read-only properties that subclasses read.
  [attribute: string]: any;

  /**
   * @constructor
   * @param {Object} attrs
   * @returns {UrlInterceptor}
   */
  constructor(attrs?: Record<string, unknown>) {
    if (attrs) {
      Object.keys(attrs).forEach((key) => {
        const value = attrs[key];

        Reflect.defineProperty(this, key, {
          enumerable: true,
          value,
        });
      });
    }
  }

  /**
   * Logs the options of a request. This should be utilized
   * during the intercepting process, but can be used at any
   * time otherwise.
   * @param {object} options
   * @returns {void}
   */
  logOptions(options: object = {}): void {
    const logger: {info(...args: unknown[]): void} | undefined = get(this, 'webex.logger', console);

    if (!process.env.ENABLE_VERBOSE_NETWORK_LOGGING || !logger) {
      return;
    }

    // prepend a header for the interceptor
    logger.info('/***** Interceptor ****************************************************\\');

    logger.info(`${this.constructor.name} - ${JSON.stringify(options, null, 2)}`);
  }

  /**
   * @abstract
   * @param {...any} args
   * @returns {Interceptor}
   */
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  static create(...args: any[]): Interceptor {
    throw new Error('`Interceptor.create()` must be defined');
  }

  /**
   * Transform request options before sending them
   * @param {Object} options
   * @param {...any} args
   * @returns {Promise<Object>}
   */
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  onRequest(options: HttpRequestOptions, ...args: any[]): any {
    return Promise.resolve(options);
  }

  /**
   * Handle request failures
   * @param {Object} options
   * @param {Error} reason
   * @returns {RejectedPromise<Error>}
   */
  onRequestError(options: HttpRequestOptions, reason: any): any {
    return Promise.reject(reason);
  }

  /**
   * Transform response before returning it
   * @param {Object} options
   * @param {HttpResponse} response
   * @returns {Promise<HttpResponse>}
   */
  onResponse(options: HttpRequestOptions, response: any): any {
    return Promise.resolve(response);
  }

  /**
   * Handle response errors
   * @param {Object} options
   * @param {WebexHttpError} reason
   * @returns {Promise<WebexHttpError>}
   */
  onResponseError(options: HttpRequestOptions, reason: any): any {
    return Promise.reject(reason);
  }
}
