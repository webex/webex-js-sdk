import {describe, expect, it} from '@jest/globals';
import * as utils from '@webex/http-core/src/request/utils';
import WebexTrackingIdInterceptor from '@webex/webex-core/src/interceptors/webex-tracking-id';
import UserAgentInterceptor from '@webex/webex-core/src/interceptors/webex-user-agent';
import type {HttpRequestOptions} from '@webex/http-core';

describe('Request utils', () => {
  describe('#intercept()', () => {
    it('updates options from interceptors', async () => {
      const options: HttpRequestOptions = {};
      const interceptors = [WebexTrackingIdInterceptor.create(), UserAgentInterceptor.create()];

      await utils.intercept(options, interceptors, 'Request');

      expect(Object.keys(options.headers!)).toHaveLength(2);
      expect(options.headers!.trackingid).toBe('undefined_1');
      expect(options.headers!['spark-user-agent']).toBe('webex-js-sdk/development (node)');
    });
  });

  describe('#prepareFetchOptions()', () => {
    it('updates options as expected', async () => {
      const options: HttpRequestOptions = {
        json: true,
        body: {foo: 'bar'},
        headers: {},
        interceptors: [WebexTrackingIdInterceptor.create(), UserAgentInterceptor.create()],
      };

      await utils.prepareFetchOptions(options);

      expect(options.headers).toEqual({
        accept: 'application/json',
        'content-type': 'application/json',
        trackingid: 'undefined_1',
        'spark-user-agent': 'webex-js-sdk/development (node)',
      });
      expect(options.body).toBe('{"foo":"bar"}');
      expect(options.download).toBeDefined();
      expect(options.upload).toBeDefined();
      expect(options.keepalive).toBe(true);
    });

    it('updates options as expected when accept and content-type exist', async () => {
      const options: HttpRequestOptions = {
        json: true,
        body: {foo: 'bar'},
        headers: {accept: 'foo', 'content-type': 'bar'},
        interceptors: [WebexTrackingIdInterceptor.create(), UserAgentInterceptor.create()],
      };

      await utils.prepareFetchOptions(options);

      expect(options.headers).toEqual({
        accept: 'foo',
        'content-type': 'bar',
        trackingid: 'undefined_1',
        'spark-user-agent': 'webex-js-sdk/development (node)',
      });
    });

    it('updates body as expected when json = some object', async () => {
      const options: HttpRequestOptions = {
        json: {bar: 'baz'},
        headers: {accept: 'foo', 'content-type': 'bar'},
        interceptors: [WebexTrackingIdInterceptor.create(), UserAgentInterceptor.create()],
      };

      await utils.prepareFetchOptions(options);

      expect(options.body).toBe('{"bar":"baz"}');
    });
  });
});
