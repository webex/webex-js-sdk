import {assert} from '@webex/test-helper-chai';
import window from 'global/window';
import request from '@webex/http-core/src/request/request.shim';
import {EventEmitter} from 'events';

describe('Request shim', () => {
  describe('#setAuth()', () => {
    beforeAll(() => {
      global.Blob = function (content, options) {
        return { content, options };
      };
    });
    it('sets auth header', () => {

      class DummyXMLHttpRequest {
        upload = new EventEmitter();
      }

      window.XMLHttpRequest = DummyXMLHttpRequest;

      const options = {upload: new EventEmitter(), headers: [], method: 'post', ...options, auth: {user: 'test', pass: 'pw'}, logger: {warn: () => {}}};

      request(options);

      assert.equal(options.headers.Authorization, 'Basic dGVzdDpwdw==');
    });

    it('does not log a presigned voicemail URL', () => {
      const signedUrl = 'https://storage.example/vm?X-Amz-Signature=secret';
      const messages = [];
      const options = {
        uri: signedUrl,
        method: 'GET',
        headers: {},
        upload: new EventEmitter(),
        logger: {
          debug: (message) => messages.push(message),
          warn: (message) => messages.push(message),
        },
      };

      try {
        request(options);
      } catch (error) {
        // The stub transport may stop after the log line.
      }

      const logged = messages.join('\n');

      assert.notInclude(logged, 'X-Amz-Signature=secret');
      assert.include(logged, '[REDACTED]');
    });
  });
});
