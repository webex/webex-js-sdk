/*!
 * Copyright (c) 2015-2020 Cisco Systems, Inc. See LICENSE file.
 */

import {Interceptor} from '@webex/http-core';

/**
 * @class
 */
export default class LocusRetryStatusInterceptor extends Interceptor {
  /**
   * @returns {LocusRetryStatusInterceptor}
   */
  static create() {
    // @ts-ignore
    return new LocusRetryStatusInterceptor({webex: this});
  }

  /**
   * Check whether a URI is a Locus /hashtree or /sync endpoint.
   * @param {string} uri
   * @returns {boolean}
   */
  private static isLocusHashtreeOrSync(uri: string): boolean {
    try {
      const {pathname} = new URL(uri);

      return (
        pathname.includes('/locus/') &&
        (pathname.endsWith('/hashtree') || pathname.endsWith('/sync'))
      );
    } catch {
      return false;
    }
  }

  onResponseError(options, reason) {
    // The LLM channel owns cooldowns and Retry-After for recovery registrations.
    if (options.isLlmReassignment === true) {
      return Promise.reject(reason);
    }

    // Don't retry /hashtree or /sync calls for 429 or any 5xx — during a sync storm retries
    // make things worse. The normal sync timers will handle recovery for these endpoints.
    if (
      (reason.statusCode === 429 || reason.statusCode >= 500) &&
      LocusRetryStatusInterceptor.isLocusHashtreeOrSync(options.uri)
    ) {
      return Promise.reject(reason);
    }

    if ((reason.statusCode === 503 || reason.statusCode === 429) && options.uri.includes('locus')) {
      const {hasRetriedLocusRequest} = options;
      const retryAfterSeconds = Number(reason.headers?.['retry-after']);
      const retryAfterTime =
        Number.isFinite(retryAfterSeconds) && retryAfterSeconds > 0
          ? retryAfterSeconds * 1000
          : 2000;

      if (hasRetriedLocusRequest) {
        return Promise.reject(reason);
      }

      return this.handleRetryRequestLocusServiceError(options, retryAfterTime);
    }

    return Promise.reject(reason);
  }

  /**
   * Retry a Locus request once, carrying its retry allowance through the request pipeline.
   * @param {Object} options associated with the request
   * @param {number} retryAfterTime response Retry-After converted to milliseconds, or default delay
   * @returns {Promise}
   */
  handleRetryRequestLocusServiceError(options, retryAfterTime) {
    return new Promise((resolve, reject) => {
      const timeout = setTimeout(() => {
        clearTimeout(timeout);

        // @ts-ignore
        this.webex
          .request({
            method: options.method,
            uri: options.uri,
            body: options.body,
            hasRetriedLocusRequest: true,
          })
          .then(resolve)
          .catch(reject);
      }, retryAfterTime);
    });
  }
}
