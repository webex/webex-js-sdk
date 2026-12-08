import {assert} from '@webex/test-helper-chai';
import sinon from 'sinon';
import RequestLoggerInterceptor from '@webex/webex-core/src/interceptors/request-logger';
import ResponseLoggerInterceptor from '@webex/webex-core/src/interceptors/response-logger';
import Interceptor from '@webex/http-core/src/lib/interceptor';

describe('voicemail request logging', () => {
  const previous = process.env.ENABLE_VERBOSE_NETWORK_LOGGING;
  let logger;
  let requestLogger;
  let responseLogger;

  beforeEach(() => {
    process.env.ENABLE_VERBOSE_NETWORK_LOGGING = 'true';
    logger = {info: sinon.spy(), warn: sinon.spy(), error: sinon.spy()};
    requestLogger = new RequestLoggerInterceptor({webex: {logger}});
    responseLogger = new ResponseLoggerInterceptor({webex: {logger}});
  });

  afterEach(() => {
    if (previous === undefined) delete process.env.ENABLE_VERBOSE_NETWORK_LOGGING;
    else process.env.ENABLE_VERBOSE_NETWORK_LOGGING = previous;
  });

  it('redacts metadata response bodies, credentials and signed URLs', async () => {
    const options = {
      uri: 'https://cxapi.example/api/v1/telephony/voiceMessages/id',
      headers: {Authorization: 'private-token'},
      $timings: {networkStart: 0, networkEnd: 1, requestStart: 0, requestEnd: 1},
    };
    const body = {contentURI: 'https://storage.example/?X-Amz-Signature=private-signature', kmsURI: 'kms://private-key'};
    await requestLogger.onRequest(options);
    responseLogger.onResponse(options, {statusCode: 200, body, headers: {}});
    await assert.isRejected(responseLogger.onResponseError(options, {statusCode: 400, body, headers: {}}));
    const calls = JSON.stringify([...logger.info.args, ...logger.error.args, ...logger.warn.args]);
    assert.notInclude(calls, 'private-token');
    assert.notInclude(calls, 'private-signature');
    assert.notInclude(calls, 'private-key');
  });

  it('redacts signed download options in generic interceptor logging', () => {
    const interceptor = new Interceptor({webex: {logger}});
    interceptor.logOptions({uri: 'https://storage.example/?X-Amz-Signature=secret'});
    assert.notInclude(JSON.stringify(logger.info.args), 'secret');
  });
});
