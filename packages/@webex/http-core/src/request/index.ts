/*!
 * Copyright (c) 2015-2026 Cisco Systems, Inc. See LICENSE file.
 */

import {EventEmitter} from 'events';

import type Interceptor from '../lib/interceptor';
import type {HttpRequestOptions} from '../types';
import transport from './transport';
import {intercept} from './utils';

/**
 * Runs the request interceptors, sends the request (through `options.request` when the caller
 * supplied one), then runs the response interceptors in reverse order.
 *
 * @param {Object} options
 * @returns {Promise}
 */
export default function request(options: HttpRequestOptions): Promise<any> {
  if (options.url) {
    options.uri = options.url;
    options.url = null;
  }

  options.headers = options.headers || {};

  options.download = new EventEmitter();
  options.upload = new EventEmitter();

  const interceptors = options.interceptors as Interceptor[];

  return intercept(options, interceptors, 'Request')
    .then((result) => {
      // if provided own request function, use that instead
      // there are use cases where developer may want to provide whatever request promise they wish
      // for example, may even use window.postMessages for parent iframe uses cases
      if (options.request) {
        return options.request(options, result);
      }

      return transport(options, result);
    })
    .then((response) => {
      return intercept(options, interceptors.slice().reverse(), 'Response', response);
    });
}
