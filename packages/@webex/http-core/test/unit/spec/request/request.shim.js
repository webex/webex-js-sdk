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

    it('does not log a presigned voicemail URL', async () => {
      const signedUrl = 'https://storage.example/vm?X-Amz-Signature=secret';
      const messages = [];

      window.XMLHttpRequest = class FakeXMLHttpRequest {
        constructor() {
          this.upload = new EventEmitter();
          this.status = 0;
          this.readyState = 0;
          this.response = '';
        }

        open() {}

        setRequestHeader() {}

        getAllResponseHeaders() {
          return '';
        }

        send() {
          this.status = 200;
          this.readyState = 4;
          this.response = 'ok';
          this.onload();
        }
      };

      await request({
        uri: signedUrl,
        method: 'GET',
        headers: {},
        cors: false,
        upload: new EventEmitter(),
        download: new EventEmitter(),
        logger: {
          debug: (message) => messages.push(message),
          warn: (message) => messages.push(message),
        },
      });

      const logged = messages.join('\n');

      assert.notInclude(logged, 'X-Amz-Signature=secret');
      assert.include(logged, '[REDACTED]');
    });

    it('redacts a CXAPI error body that contains voicemail secrets', async () => {
      const secretBody = JSON.stringify({
        contentURI: 'https://storage.example/vm?X-Amz-Signature=secret',
        kmsURI: 'kms://example/key',
      });
      const warnings = [];

      window.XMLHttpRequest = class FakeXMLHttpRequest {
        constructor() {
          this.upload = new EventEmitter();
          this.status = 0;
          this.readyState = 0;
          this.response = '';
        }

        open() {}

        setRequestHeader() {}

        getAllResponseHeaders() {
          return '';
        }

        send() {
          this.status = 400;
          this.readyState = 4;
          this.response = secretBody;
          this.onload();
        }
      };

      const response = await request({
        uri: 'https://cxapi.example/api/v1/telephony/voiceMessages/message-1',
        method: 'GET',
        headers: {},
        cors: false,
        upload: new EventEmitter(),
        download: new EventEmitter(),
        logger: {
          debug: () => {},
          warn: (...args) => warnings.push(args),
        },
      });

      const logged = JSON.stringify(warnings);

      assert.equal(response.statusCode, 400);
      assert.include(logged, '[REDACTED]');
      assert.notInclude(logged, 'contentURI');
      assert.notInclude(logged, 'kmsURI');
      assert.notInclude(logged, 'X-Amz-Signature=secret');
    });

    it('logs an error body that has no voicemail secret', async () => {
      const warnings = [];

      window.XMLHttpRequest = class FakeXMLHttpRequest {
        constructor() {
          this.upload = new EventEmitter();
          this.status = 0;
          this.readyState = 0;
          this.response = '';
        }

        open() {}

        setRequestHeader() {}

        getAllResponseHeaders() {
          return '';
        }

        send() {
          this.status = 400;
          this.readyState = 4;
          this.response = JSON.stringify({message: 'bad request'});
          this.onload();
        }
      };

      await request({
        uri: 'https://cxapi.example/api/v1/telephony/voiceMessages/message-1',
        method: 'GET',
        headers: {},
        cors: false,
        upload: new EventEmitter(),
        download: new EventEmitter(),
        logger: {
          debug: () => {},
          warn: (...args) => warnings.push(args),
        },
      });

      assert.include(JSON.stringify(warnings), 'bad request');
      assert.notInclude(JSON.stringify(warnings), '[REDACTED]');
    });
  });
});
