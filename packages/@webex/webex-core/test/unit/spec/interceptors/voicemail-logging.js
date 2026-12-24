import {assert} from '@webex/test-helper-chai';
import RequestLoggerInterceptor from '../../../../src/interceptors/request-logger';
import ResponseLoggerInterceptor from '../../../../src/interceptors/response-logger';

describe('webex-core', () => {
  describe('voicemail log redaction', () => {
    const signedUrl = 'https://storage.example/vm?X-Amz-Signature=secret';
    const timings = {networkStart: 1, networkEnd: 2, requestStart: 1, requestEnd: 2};
    let info;
    let errors;
    let webex;

    beforeEach(() => {
      info = [];
      errors = [];
      webex = {
        logger: {
          info: (...args) => {
            info.push(args.map(String).join(' '));
          },
          error: (...args) => {
            errors.push(args.map(String).join(' '));
          },
          warn: () => {},
        },
      };
      process.env.ENABLE_VERBOSE_NETWORK_LOGGING = '1';
    });

    afterEach(() => {
      delete process.env.ENABLE_VERBOSE_NETWORK_LOGGING;
    });

    it('redacts a presigned URL from the request log', async () => {
      const interceptor = new RequestLoggerInterceptor({webex});

      await interceptor.onRequest({method: 'GET', uri: signedUrl, headers: {}, $timings: timings});

      const logged = info.join('\n');

      assert.notInclude(logged, 'X-Amz-Signature=secret');
      assert.include(logged, '[REDACTED]');
    });

    it('redacts contentURI and kmsURI from a verbose success body', () => {
      const interceptor = new ResponseLoggerInterceptor({webex});

      interceptor.onResponse(
        {uri: 'https://cxapi.example/api/v1/telephony/voiceMessages/abc', headers: {}, $timings: timings},
        {statusCode: 200, body: {contentURI: signedUrl, kmsURI: 'kms://voicemail-key'}}
      );

      const logged = info.join('\n');

      assert.notInclude(logged, 'X-Amz-Signature=secret');
      assert.notInclude(logged, 'kms://voicemail-key');
      assert.include(logged, '[REDACTED]');
    });

    it('redacts a verbose error body that contains a KMS URI', async () => {
      const interceptor = new ResponseLoggerInterceptor({webex});

      await interceptor
        .onResponseError(
          {uri: 'https://cxapi.example/api/v1/telephony/voiceMessages/abc', headers: {}, $timings: timings},
          {statusCode: 400, body: {kmsURI: 'kms://voicemail-key'}}
        )
        .catch(() => {});

      const logged = errors.join('\n');

      assert.notInclude(logged, 'kms://voicemail-key');
      assert.include(logged, '[REDACTED]');
    });
  });
});
