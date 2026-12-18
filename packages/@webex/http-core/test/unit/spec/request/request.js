import {assert} from '@webex/test-helper-chai';
import sinon from 'sinon';
import nodeRequest from '../../../../src/request/request';

const requestBehavior = {
  run() {},
};

jest.mock('request', () => (options, callback) => {
  requestBehavior.run(options, callback);

  return {on() {}};
});

describe('node request', () => {
  const sandbox = sinon.createSandbox();

  beforeEach(() => {
    sandbox.stub(requestBehavior, 'run');
  });

  afterEach(() => {
    sandbox.restore();
  });

  it('does not log a presigned voicemail URL when the download fails', async () => {
    const signedUrl = 'https://storage.example/vm?X-Amz-Signature=secret';
    const warnings = [];

    requestBehavior.run.callsFake((options, callback) => {
      callback(new Error('socket hang up'));
    });

    const response = await nodeRequest({
      uri: signedUrl,
      method: 'GET',
      headers: {},
      logger: {warn: (...args) => warnings.push(args)},
    });

    const logged = JSON.stringify(warnings);

    assert.equal(response.statusCode, 0);
    assert.include(logged, '[REDACTED]');
    assert.notInclude(logged, 'X-Amz-Signature=secret');
    assert.notInclude(logged, signedUrl);
  });

  it('logs an ordinary network error', async () => {
    const warnings = [];

    requestBehavior.run.callsFake((options, callback) => {
      callback(new Error('socket hang up'));
    });

    await nodeRequest({
      uri: 'https://cxapi.example/api/v1/telephony/voiceMessages/message-1',
      method: 'GET',
      headers: {},
      logger: {warn: (...args) => warnings.push(args)},
    });

    assert.equal(warnings[0][0].message, 'socket hang up');
    assert.notInclude(JSON.stringify(warnings), '[REDACTED]');
  });
});
