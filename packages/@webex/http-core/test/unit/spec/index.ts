import {afterEach, beforeEach, describe, expect, it, jest} from '@jest/globals';
import WebexTrackingIdInterceptor from '@webex/webex-core/src/interceptors/webex-tracking-id';
import UserAgentInterceptor from '@webex/webex-core/src/interceptors/webex-user-agent';
import {protoprepareFetchOptions, setTimingsAndFetch} from '@webex/http-core/src/index';
import type {HttpRequestOptions} from '@webex/http-core';

describe('http-core index tests', () => {
  describe('#protoprepareFetchOptions()', () => {
    it('uses default options and adds expected options', async () => {
      const defaultOptions = {
        interceptors: [WebexTrackingIdInterceptor.create(), UserAgentInterceptor.create()],
      };
      const options: HttpRequestOptions = {};

      const prepareFetchOptions = protoprepareFetchOptions(defaultOptions);

      await prepareFetchOptions(options);

      expect(options).toEqual({
        headers: {
          trackingid: 'undefined_1',
          'spark-user-agent': 'webex-js-sdk/development (node)',
        },
        keepalive: true,
      });

      expect(typeof options.logger).toBe('object');
      expect(typeof options.upload).toBe('object');
      expect(typeof options.download).toBe('object');
      expect(Array.isArray(options.interceptors)).toBe(true);
    });
  });

  describe('#setTimingsAndFetch()', () => {
    const now = Date.now();
    let originalFetch: typeof fetch;

    beforeEach(() => {
      originalFetch = global.fetch;
      global.fetch = jest.fn<typeof fetch>();
    });

    afterEach(() => {
      global.fetch = originalFetch;
      jest.useRealTimers();
    });

    it('calls fetch with expected options', async () => {
      jest.useFakeTimers({now});
      const options = {uri: 'foo'};

      setTimingsAndFetch(options);

      expect(global.fetch).toHaveBeenCalledTimes(1);
      expect(global.fetch).toHaveBeenCalledWith('foo', {
        // @ts-expect-error: setTimingsAndFetch hands fetch the SDK options, which RequestInit does not describe
        uri: 'foo',
        $timings: {requestStart: now, networkStart: now},
      });
    });
  });
});
