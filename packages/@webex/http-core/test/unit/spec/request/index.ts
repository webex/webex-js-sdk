import {beforeEach, describe, expect, it, jest} from '@jest/globals';
import {EventEmitter} from 'events';
import request from '@webex/http-core/src/request';
import type {CustomTransport, HttpRequestOptions} from '@webex/http-core';
import * as transportModule from '../../../../src/request/transport';
import * as utils from '../../../../src/request/utils';

describe('request', () => {
  let interceptSpy: jest.SpiedFunction<typeof utils.intercept>;
  let requestStub: jest.SpiedFunction<typeof transportModule.default>;

  beforeEach(() => {
    interceptSpy = jest.spyOn(utils, 'intercept');
    requestStub = jest.spyOn(transportModule, 'default');
  });

  it('should modify options and call the transport if no custom request function is provided', async () => {
    const options: HttpRequestOptions = {
      url: 'http://example.com',
      headers: {},
      interceptors: [],
    };

    // @ts-expect-error: a string sentinel stands in for the transport's HttpResponse
    requestStub.mockResolvedValue('response');

    const result = await request(options);

    expect(result).toBe('response');
    expect(options.uri).toBe('http://example.com');
    expect(options.url).toBeNull();
    expect(options.headers).toEqual({});
    expect(options.download).toBeInstanceOf(EventEmitter);
    expect(options.upload).toBeInstanceOf(EventEmitter);
    expect(interceptSpy).toHaveBeenCalledTimes(2);
    expect(requestStub).toHaveBeenCalledTimes(1);
    expect(requestStub).toHaveBeenCalledWith(options, undefined);
  });

  it('should use custom request function if provided', async () => {
    const customRequest = jest.fn<CustomTransport>().mockResolvedValue('custom response');
    const options: HttpRequestOptions = {
      url: 'http://example.com',
      headers: {},
      interceptors: [],
      request: customRequest,
    };

    const result = await request(options);

    expect(result).toBe('custom response');
    expect(customRequest).toHaveBeenCalledTimes(1);
    expect(customRequest).toHaveBeenCalledWith(options, undefined);
    expect(interceptSpy).toHaveBeenCalledTimes(2);
    expect(requestStub).not.toHaveBeenCalled();
  });
});
