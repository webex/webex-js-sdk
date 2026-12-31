/*!
 * Copyright (c) 2015-2020 Cisco Systems, Inc. See LICENSE file.
 */

import {beforeEach, describe, expect, it} from '@jest/globals';
import {HttpError, HttpStatusInterceptor} from '@webex/http-core';

describe('http-core', () => {
  describe('Interceptors', () => {
    describe('HttpStatusInterceptor', () => {
      let interceptor: HttpStatusInterceptor;

      beforeEach(() => {
        interceptor = Reflect.apply(
          HttpStatusInterceptor.create,
          {
            sessionId: 'mock-webex_uuid',
          },
          []
        );
      });

      describe('#onResponse', () => {
        it('resolves on locus redirect error', async () => {
          const response = {
            statusCode: 404,
            body: {
              errorCode: 2000002,
            },
          };

          // @ts-expect-error: a minimal response without the headers and options an HttpResponse has
          await expect(interceptor.onResponse({}, response)).resolves.toBe(response);
        });

        it('rejects when locus redirect is not intended', async () => {
          const response = {
            statusCode: 404,
            body: {
              errorCode: 2000001,
            },
          };

          // @ts-expect-error: a minimal response without the headers and options an HttpResponse has
          await expect(interceptor.onResponse({}, response)).rejects.toBeInstanceOf(
            HttpError.NotFound
          );
        });

        it('resolves on appapi redirect error', async () => {
          const response = {
            statusCode: 404,
            body: {
              code: 404100,
            },
          };

          // @ts-expect-error: a minimal response without the headers and options an HttpResponse has
          await expect(interceptor.onResponse({}, response)).resolves.toBe(response);
        });

        it('rejects when appapi redirect is not intended', async () => {
          const response = {
            statusCode: 404,
            body: {
              errorCode: 404101,
            },
          };

          // @ts-expect-error: a minimal response without the headers and options an HttpResponse has
          await expect(interceptor.onResponse({}, response)).rejects.toBeInstanceOf(
            HttpError.NotFound
          );
        });
      });
    });
  });
});
