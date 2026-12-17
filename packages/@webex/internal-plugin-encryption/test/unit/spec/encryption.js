/*!
 * Copyright (c) 2015-2020 Cisco Systems, Inc. See LICENSE file.
 */
/* eslint-disable no-underscore-dangle */
import Url from 'url';

import {assert} from '@webex/test-helper-chai';
import MockWebex from '@webex/test-helper-mock-webex';
import sinon from 'sinon';
import Encryption from '@webex/internal-plugin-encryption';

describe('internal-plugin-encryption', () => {
  describe('download', () => {
    let webex;

    beforeEach(() => {
      webex = new MockWebex({
        children: {
          encryption: Encryption,
        },
      });
    });

    describe('check _fetchDownloadUrl()', () => {
      const fileArray = [
        {
          url: 'https://files-api-intb1.ciscospark.com/v1/spaces/a0cba376-fc05-4b88-af4b-cfffa7465f9a/contents/1d3931e7-9e31-46bc-8084-d766a8f72c99/versions/5fa9caf87a98410aae49e0173856a974/bytes',
          options: undefined
        },
        {
          url: 'https://files-api-intb2.ciscospark.com/v1/spaces/a0cba376-fc05-4b88-af4b-cfffa7465f9a/contents/1d3931e7-9e31-46bc-8084-d766a8f72c99/versions/5fa9caf87a98410aae49e0173856a974/bytes',
          options: {params: {allow: false}}
        },
        {
          url: 'https://www.test-api.com/v1/spaces/test-path-name-space/contents/test-path-name-contents/versions/test-version/bytes',
          options: {useFileService: true}
        },
        {
          url: 'http://www.test-api.com/v1/spaces/test-path-name-space/contents/test-path-name-contents/versions/test-version/bytes',
          options: {useFileService: true, params: {allow: false}}
        },
      ];
      let spyStub;

      beforeEach(() => {
        const returnStub = (obj) => Promise.resolve(obj);

        spyStub = sinon.stub(webex.internal.encryption, 'request').callsFake(returnStub);

        fileArray.forEach((file) => webex.internal.encryption._fetchDownloadUrl(file.url, file.options));
      });

      it('verifying file service uris', () => {
        assert.equal(
          spyStub.args[0][0].uri,
          'https://files-api-intb1.ciscospark.com/v1/download/endpoints'
        );
        assert.equal(
          spyStub.args[1][0].uri,
          'https://files-api-intb2.ciscospark.com/v1/download/endpoints'
        );
        assert.equal(spyStub.args[2][0].uri, 'https://www.test-api.com/v1/download/endpoints');
        assert.equal(spyStub.args[3][0].uri, 'https://www.test-api.com/v1/download/endpoints');
      });

      it('verifying https', () => {
        assert.equal(Url.parse(spyStub.args[0][0].uri).protocol, 'https:');
        assert.equal(Url.parse(spyStub.args[1][0].uri).protocol, 'https:');
        assert.equal(Url.parse(spyStub.args[2][0].uri).protocol, 'https:');
        assert.equal(Url.parse(spyStub.args[3][0].uri).protocol, 'https:');
      });

      it('verifying endpoints', () => {
        assert.equal(spyStub.args[0][0].body.endpoints[0], fileArray[0].url);
        assert.equal(spyStub.args[1][0].body.endpoints[0], fileArray[1].url);
        assert.equal(spyStub.args[2][0].body.endpoints[0], fileArray[2].url);
        assert.equal(spyStub.args[3][0].body.endpoints[0], fileArray[3].url);
      });

      afterEach(() => {
        spyStub.resetHistory();
      });
    });
  });

  describe('decryptTextWithHeaders', () => {
    let webex;
    let getKeyStub;
    let joseDecryptStub;

    const testKey = 'https://kms.example.com/keys/test-key-id';
    const testJWEHeader = {
      alg: 'dir',
      enc: 'A256GCM',
      protection: 'EncryptedSensitive',
      ckey: 'Webex.Encryption.test',
    };
    const encodedTestJWEHeader = Buffer.from(JSON.stringify(testJWEHeader)).toString('base64url');
    const testJWE = `${encodedTestJWEHeader}..test.encrypted.data`;
    const testOptions = {onBehalfOf: 'test-user-uuid'};
    const mockJwk = {kty: 'oct', k: 'test-key-material'};
    const mockKey = {jwk: mockJwk};
    const mockDecryptedResult = {
      plaintext: Buffer.from('decrypted text'),
      header: {
        alg: 'dir',
        enc: 'A256GCM',
        protection: 'EncryptedSensitive',
        ckey: 'Webex.Encryption.test',
      },
      protected: ['alg', 'enc', 'protection', 'ckey'],
    };

    beforeEach(() => {
      webex = new MockWebex({
        children: {
          encryption: Encryption,
        },
      });
      getKeyStub = sinon.stub(webex.internal.encryption, 'getKey').resolves(mockKey);
      joseDecryptStub = sinon.stub(require('node-jose').JWE, 'createDecrypt').returns({
        decrypt: sinon.stub().resolves(mockDecryptedResult),
      });
    });

    afterEach(() => {
      getKeyStub.restore();
      joseDecryptStub.restore();
    });

    it('returns the decrypted text and protected header values', async () => {
      const result = await webex.internal.encryption.decryptTextWithHeaders(
        testKey,
        testJWE,
        testOptions
      );

      assert.calledOnceWithExactly(getKeyStub, testKey, testOptions);
      assert.calledOnceWithExactly(joseDecryptStub, mockJwk);
      assert.deepEqual(result, {
        plaintext: 'decrypted text',
        protectedHeaders: testJWEHeader,
      });
    });

    it('rejects JSON serialization before decrypting or returning merged header values', async () => {
      const jsonJWE = {
        protected: Buffer.from(JSON.stringify({metadata: {a: 1}})).toString('base64url'),
        unprotected: {metadata: {b: 2}},
        ciphertext: 'encrypted data',
      };

      await assert.isRejected(
        webex.internal.encryption.decryptTextWithHeaders(testKey, jsonJWE),
        /compact JWE/
      );

      assert.notCalled(getKeyStub);
      assert.notCalled(joseDecryptStub);
    });
  });

  describe('encryptTextWithHeaders', () => {
    let webex;
    let getKeyStub;
    let joseEncryptStub;
    let mockEncryptor;

    const testKey = 'https://kms.example.com/keys/test-key-id';
    const testPlaintext = 'text to encrypt';
    const testHeaders = {
      protection: 'EncryptedSensitive',
      ckey: 'Webex.Encryption.test',
    };
    const testOptions = {onBehalfOf: 'test-user-uuid'};
    const mockJwk = {kty: 'oct', k: 'test-key-material'};
    const mockKey = {jwk: mockJwk};
    const mockEncryptedJWE = 'eyJhbGciOiJkaXIiLCJlbmMiOiJBMjU2R0NNIn0..encrypted.data.here';

    beforeEach(() => {
      webex = new MockWebex({
        children: {
          encryption: Encryption,
        },
      });
      getKeyStub = sinon.stub(webex.internal.encryption, 'getKey').resolves(mockKey);
      mockEncryptor = {
        final: sinon.stub().resolves(mockEncryptedJWE),
      };
      joseEncryptStub = sinon.stub(require('node-jose').JWE, 'createEncrypt').returns(mockEncryptor);
    });

    afterEach(() => {
      getKeyStub.restore();
      joseEncryptStub.restore();
    });

    it('encrypts text with caller-supplied protected headers', async () => {
      const result = await webex.internal.encryption.encryptTextWithHeaders(
        testKey,
        testPlaintext,
        testHeaders,
        testOptions
      );

      assert.calledOnceWithExactly(getKeyStub, testKey, testOptions);
      assert.calledOnceWithExactly(
        joseEncryptStub,
        webex.internal.encryption.config.joseOptions,
        {
          key: mockJwk,
          header: {
            ...testHeaders,
            alg: 'dir',
          },
          reference: null,
        }
      );
      assert.calledOnceWithExactly(mockEncryptor.final, testPlaintext, 'utf8');
      assert.equal(result, mockEncryptedJWE);
    });
  });

  describe('decryptBinaryData', () => {
    let webex;

    beforeEach(() => {
      webex = new MockWebex({
        children: {
          encryption: Encryption,
        },
      });
    });

    describe('check decryptBinaryData()', () => {
      const testKey = 'https://kms.example.com/keys/test-key-id';
      const testJWE = 'eyJhbGciOiJkaXIiLCJlbmMiOiJBMjU2R0NNIn0..test.encrypted.data';
      const testOptions = {onBehalfOf: 'test-user-uuid'};
      const mockJwk = {kty: 'oct', k: 'test-key-material'};
      const mockKey = {jwk: mockJwk};
      const mockDecryptedResult = {payload: Buffer.from('decrypted binary data')};
      let getKeyStub;
      let joseDecryptStub;

      beforeEach(() => {
        getKeyStub = sinon.stub(webex.internal.encryption, 'getKey').resolves(mockKey);
        
        // Mock the jose.JWE.createDecrypt chain
        const mockDecryptor = {
          decrypt: sinon.stub().resolves(mockDecryptedResult)
        };
        joseDecryptStub = sinon.stub(require('node-jose').JWE, 'createDecrypt').returns(mockDecryptor);
      });

      it('should call getKey and jose.JWE.createDecrypt with correct parameters', async () => {
        await webex.internal.encryption.decryptBinaryData(testKey, testJWE, testOptions);
        
        assert.equal(getKeyStub.calledOnce, true);
        assert.equal(getKeyStub.args[0][0], testKey);
        assert.deepEqual(getKeyStub.args[0][1], testOptions);

        assert.equal(joseDecryptStub.calledOnce, true);
        assert.equal(joseDecryptStub.args[0][0], mockJwk);
      });

      it('should call decrypt with ciphertext', async () => {
        await webex.internal.encryption.decryptBinaryData(testKey, testJWE, testOptions);
        
        const mockDecryptor = joseDecryptStub.returnValues[0];
        assert.equal(mockDecryptor.decrypt.calledOnce, true);
        assert.equal(mockDecryptor.decrypt.args[0][0], testJWE);
      });

      it('should return the payload buffer', async () => {
        const result = await webex.internal.encryption.decryptBinaryData(testKey, testJWE, testOptions);
        
        assert.equal(result, mockDecryptedResult.payload);
        assert.equal(Buffer.isBuffer(result), true);
      });

      it('should work without options parameter', async () => {
        await webex.internal.encryption.decryptBinaryData(testKey, testJWE);
        
        assert.equal(getKeyStub.calledOnce, true);
        assert.equal(getKeyStub.args[0][0], testKey);
        assert.equal(getKeyStub.args[0][1], undefined);
      });

      afterEach(() => {
        getKeyStub.restore();
        joseDecryptStub.restore();
      });
    });
  });

  describe('encryptBinaryData', () => {
    let webex;

    beforeEach(() => {
      webex = new MockWebex({
        children: {
          encryption: Encryption,
        },
      });
    });

    describe('check encryptBinaryData()', () => {
      const testKey = 'https://kms.example.com/keys/test-key-id';
      const testData = Buffer.from('binary data to encrypt');
      const testOptions = {onBehalfOf: 'test-user-uuid'};
      const mockJwk = {kty: 'oct', k: 'test-key-material'};
      const mockKey = {jwk: mockJwk};
      const mockEncryptedJWE = 'eyJhbGciOiJkaXIiLCJlbmMiOiJBMjU2R0NNIn0..encrypted.data.here';
      let getKeyStub;
      let joseEncryptStub;
      let mockEncryptor;

      beforeEach(() => {
        getKeyStub = sinon.stub(webex.internal.encryption, 'getKey').resolves(mockKey);
        
        // Mock the jose.JWE.createEncrypt chain
        mockEncryptor = {
          final: sinon.stub().resolves(mockEncryptedJWE)
        };
        joseEncryptStub = sinon.stub(require('node-jose').JWE, 'createEncrypt').returns(mockEncryptor);
      });

      it('should call getKey and jose.JWE.createEncrypt with correct parameters', async () => {
        await webex.internal.encryption.encryptBinaryData(testKey, testData, testOptions);
        
        assert.equal(getKeyStub.calledOnce, true);
        assert.equal(getKeyStub.args[0][0], testKey);
        assert.deepEqual(getKeyStub.args[0][1], testOptions);

        assert.equal(joseEncryptStub.calledOnce, true);
        assert.deepEqual(joseEncryptStub.args[0][1], {
          key: mockJwk,
          header: {
            alg: 'dir',
          },
          reference: null,
        });
      });

      it('should call final with buffer', async () => {
        await webex.internal.encryption.encryptBinaryData(testKey, testData, testOptions);
        
        assert.equal(mockEncryptor.final.calledOnce, true);
        assert.equal(Buffer.isBuffer(mockEncryptor.final.args[0][0]), true);
      });

      it('should return the encrypted JWE string', async () => {
        const result = await webex.internal.encryption.encryptBinaryData(testKey, testData, testOptions);
        
        assert.equal(result, mockEncryptedJWE);
        assert.equal(typeof result, 'string');
      });

      it('should work without options parameter', async () => {
        await webex.internal.encryption.encryptBinaryData(testKey, testData);
        
        assert.equal(getKeyStub.calledOnce, true);
        assert.equal(getKeyStub.args[0][0], testKey);
        assert.equal(getKeyStub.args[0][1], undefined);
      });

      afterEach(() => {
        getKeyStub.restore();
        joseEncryptStub.restore();
      });
    });
  });
});
