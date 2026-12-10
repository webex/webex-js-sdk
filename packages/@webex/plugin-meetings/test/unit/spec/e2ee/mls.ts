/*!
 * Copyright (c) 2015-2026 Cisco Systems, Inc. See LICENSE file.
 */
import 'jsdom-global/register';
import {assert} from '@webex/test-helper-chai';
import sinon from 'sinon';
import MLS from '@webex/plugin-meetings/src/e2ee/mls';
import LoggerProxy from '@webex/plugin-meetings/src/common/logs/logger-proxy';
import {LLM_CONNECT_TIMEOUT_MS} from '@webex/plugin-meetings/src/e2ee/constants';
import testUtils from '../../../utils/testUtils';

describe('plugin-meetings', () => {
  describe('MLS', () => {
    let fakeE2ee;
    let callbacks;
    let module;
    let webE2eeConstructor;
    let httpClient;
    let session;

    // Replaces the whole logger: other specs install loggers whose methods are already sinon stubs,
    // so stubbing individual methods of LoggerProxy.logger fails depending on test order.
    const stubLogger = () => {
      const logger = {
        info: sinon.stub(),
        log: sinon.stub(),
        warn: sinon.stub(),
        error: sinon.stub(),
        trace: sinon.stub(),
        debug: sinon.stub(),
      };

      sinon.stub(LoggerProxy, 'logger').value(logger);

      return logger;
    };

    const config = {
      participantId: 'user-1',
      deviceUrl: 'https://wdm.webex.com/device-1',
      deviceType: 'WEB',
      correlationId: 'corr-1',
      displayName: 'Alice',
      serviceUrl: 'https://mes.webex.com/group-1#v4&prejoinFeatures=regularMercuryEvents',
    };

    const buildFakeE2ee = () => {
      callbacks = {};
      const record = (name) =>
        sinon.stub().callsFake((cb) => {
          callbacks[name] = cb;
        });

      return {
        initialize: sinon.stub(),
        delete: sinon.stub(),
        addX509Credential: sinon.stub(),
        setTrustAnchors: sinon.stub(),
        setJoinTimeout: sinon.stub(),
        setCoalesceWindow: sinon.stub(),
        join: sinon.stub(),
        leave: sinon.stub(),
        handle: sinon.stub(),
        llmConnected: sinon.stub(),
        setLlmConnectedBeforeJoin: sinon.stub(),
        securityCode: sinon.stub().returns('CODE-1'),
        roster: sinon.stub().returns([]),
        isLeader: sinon.stub().returns(false),
        completeHttpRequest: sinon.stub(),
        completeWait: sinon.stub(),
        setOnNewTransaction: record('newTransaction'),
        setOnCompleteTransaction: record('completeTransaction'),
        setOnHttpRequest: record('httpRequest'),
        setOnWait: record('wait'),
        setOnGotKey: record('gotKey'),
        setOnUseKey: record('useKey'),
        setOnLeader: record('leader'),
        setOnPurgeBefore: record('purgeBefore'),
        setOnEvicted: record('evicted'),
        setOnAddRoster: record('addRoster'),
        setOnRemoveRoster: record('removeRoster'),
        setOnE2eeVersion: record('e2eeVersion'),
        setOnMissingCommit: record('missingCommit'),
        setOnLog: record('log'),
      };
    };

    beforeEach(() => {
      fakeE2ee = buildFakeE2ee();
      webE2eeConstructor = sinon.stub().returns(fakeE2ee);
      module = {WebE2EE: webE2eeConstructor};

      httpClient = {request: sinon.stub().resolves({result: 'ok', n: 1})};
      session = new MLS({httpClient, module});
    });

    afterEach(() => {
      sinon.restore();
    });

    describe('initialize', () => {
      it('wires callbacks and initializes without optional timeouts', () => {
        session.initialize(config);

        assert.calledOnceWithExactly(
          fakeE2ee.initialize,
          'user-1',
          'https://wdm.webex.com/device-1',
          'WEB',
          'corr-1',
          'Alice',
          'https://mes.webex.com/group-1#v4&prejoinFeatures=regularMercuryEvents'
        );
        assert.notCalled(fakeE2ee.setJoinTimeout);
        assert.notCalled(fakeE2ee.setCoalesceWindow);
        assert.notCalled(fakeE2ee.addX509Credential);
        assert.notCalled(fakeE2ee.setTrustAnchors);
      });

      it('does not initialize a second engine when called again', () => {
        session.initialize(config);
        session.initialize({...config, participantId: 'user-2'});

        assert.calledOnce(webE2eeConstructor);
        assert.calledOnceWithExactly(
          fakeE2ee.initialize,
          'user-1',
          'https://wdm.webex.com/device-1',
          'WEB',
          'corr-1',
          'Alice',
          'https://mes.webex.com/group-1#v4&prejoinFeatures=regularMercuryEvents'
        );
      });

      it('applies every credential in order, trust anchors, device type and custom timeouts', () => {
        const customCredential = {
          privateKey: new Uint8Array([9]),
          certChain: [new Uint8Array([1]), new Uint8Array([2])],
        };
        const webexCredential = {
          privateKey: new Uint8Array([8]),
          certChain: [new Uint8Array([3]), new Uint8Array([4])],
        };

        session.initialize({
          ...config,
          deviceType: 'MAC',
          credentials: [customCredential, webexCredential],
          trustAnchors: {webexCaRoots: 'ca-roots'},
          joinTimeout: 5000,
          coalesceWindow: 100,
        });

        assert.calledWith(fakeE2ee.initialize, 'user-1', 'https://wdm.webex.com/device-1', 'MAC');
        assert.deepEqual(fakeE2ee.addX509Credential.args, [
          [customCredential.privateKey, customCredential.certChain],
          [webexCredential.privateKey, webexCredential.certChain],
        ]);
        assert.calledOnceWithExactly(
          fakeE2ee.setTrustAnchors,
          'ca-roots',
          '',
          '',
          new Uint8Array()
        );
        assert.calledOnceWithExactly(fakeE2ee.setJoinTimeout, 5000);
        assert.calledOnceWithExactly(fakeE2ee.setCoalesceWindow, 100);
      });
    });

    describe('cleanUp', () => {
      it('unsets engine callbacks, clears pending waits and releases listeners and the engine', () => {
        const clock = sinon.useFakeTimers();

        try {
          session.initialize(config);

          const newKeyListener = sinon.stub();
          const gotKeyCallback = callbacks.gotKey;

          session.on('newKey', newKeyListener);
          callbacks.wait(1000, 1);
          session.cleanUp();

          [
            'setOnNewTransaction',
            'setOnCompleteTransaction',
            'setOnHttpRequest',
            'setOnWait',
            'setOnGotKey',
            'setOnUseKey',
            'setOnLeader',
            'setOnPurgeBefore',
            'setOnEvicted',
            'setOnAddRoster',
            'setOnRemoveRoster',
            'setOnE2eeVersion',
            'setOnMissingCommit',
            'setOnLog',
          ].forEach((setter) => {
            assert.calledTwice(fakeE2ee[setter]);
            assert.calledWithExactly(fakeE2ee[setter], null);
          });

          assert.calledOnce(fakeE2ee.delete);
          assert.equal(session.getSecurityCode(), '');

          gotKeyCallback({
            epoch: 1,
            base_key: new Uint8Array([1]),
            index: 0,
            index_bits: 1,
            sec_code: 'CODE-1',
          });
          clock.tick(1000);

          assert.notCalled(newKeyListener);
          assert.notCalled(fakeE2ee.completeWait);
        } finally {
          clock.restore();
        }
      });
    });

    describe('engine events', () => {
      beforeEach(() => {
        session.initialize(config);
      });

      it('emits joinSuccess on a successful join transaction', () => {
        const spy = sinon.stub();
        const baseKey = new Uint8Array([1, 2]);

        session.on('joinSuccess', spy);
        callbacks.newTransaction({id: 'tx-1', type: 'join'});
        callbacks.completeTransaction('tx-1', {
          status: 'join_success',
          epoch: 3,
          base_key: baseKey,
          index: 5,
          index_bits: 8,
          sec_code: 'SEC-CODE',
          sframe_cipher_suite: 1,
          sframe_epoch_bits: 4,
        });
        // Mutate the key to verify that we emit a copy.
        baseKey.fill(0);

        assert.calledOnce(spy);
        const payload = spy.firstCall.args[0];

        assert.equal(payload.epoch, 3);
        assert.equal(payload.securityCode, 'SEC-CODE');
        assert.deepEqual(payload.sframe, {cipherSuite: 1, epochBits: 4});
        assert.deepEqual(Array.from(payload.key.baseKey), [1, 2]);
        assert.equal(payload.key.index, 5);
        assert.equal(payload.key.indexBits, 8);
        assert.isFalse(payload.key.canEncrypt);
      });

      it('emits joinFailure when the join transaction fails', () => {
        const spy = sinon.stub();

        session.on('joinFailure', spy);
        callbacks.newTransaction({id: 'tx-1', type: 'join'});
        callbacks.completeTransaction('tx-1', {status: 'failure', reason: 'join_failure'});

        assert.calledOnceWithExactly(spy, {reason: 'join_failure'});
      });

      it('logs an update transaction failure without emitting joinFailure', () => {
        const errorLog = stubLogger().error;
        const joinFailureSpy = sinon.stub();

        session.on('joinFailure', joinFailureSpy);
        callbacks.newTransaction({id: 'update-1', type: 'update'});
        callbacks.completeTransaction('update-1', {status: 'failure', reason: 'update_override'});
        // A repeated completion is ignored after the transaction has been removed.
        callbacks.completeTransaction('update-1', {status: 'failure', reason: 'update_override'});

        assert.calledOnceWithExactly(
          errorLog,
          'e2ee: MLS --> update transaction failed (id=update-1, reason=update_override)'
        );
        assert.notCalled(joinFailureSpy);
      });

      it('does not emit joinFailure when an update succeeds', () => {
        const joinFailureSpy = sinon.stub();

        session.on('joinFailure', joinFailureSpy);
        callbacks.newTransaction({id: 'update-1', type: 'update'});
        callbacks.completeTransaction('update-1', {status: 'update_success'});

        assert.notCalled(joinFailureSpy);
      });

      it('ignores a join success result for an update transaction', () => {
        const joinSuccessSpy = sinon.stub();

        session.on('joinSuccess', joinSuccessSpy);
        callbacks.newTransaction({id: 'update-1', type: 'update'});
        callbacks.completeTransaction('update-1', {
          status: 'join_success',
          epoch: 3,
          base_key: new Uint8Array([1]),
          index: 0,
          index_bits: 0,
          sec_code: 'SEC-CODE',
          sframe_cipher_suite: 1,
          sframe_epoch_bits: 4,
        });

        assert.notCalled(joinSuccessSpy);
      });

      it('ignores completion for a transaction that was not registered', () => {
        const joinFailureSpy = sinon.stub();

        session.on('joinFailure', joinFailureSpy);
        callbacks.completeTransaction('unknown', {status: 'failure', reason: 'update_override'});

        assert.notCalled(joinFailureSpy);
      });

      it('ignores outstanding transaction completions after leave', () => {
        const joinFailureSpy = sinon.stub();

        session.on('joinFailure', joinFailureSpy);
        callbacks.newTransaction({id: 'join-1', type: 'join'});
        session.leave();
        callbacks.completeTransaction('join-1', {status: 'failure', reason: 'timeout'});

        assert.notCalled(joinFailureSpy);
      });

      it('does not emit events to a listener after it is removed', () => {
        const spy = sinon.stub();

        session.on('evicted', spy);
        callbacks.evicted();
        session.off('evicted', spy);
        callbacks.evicted();

        assert.calledOnceWithExactly(spy, undefined);
      });

      it('emits newKey when the engine reports a key', () => {
        const spy = sinon.stub();

        session.on('newKey', spy);
        callbacks.gotKey({
          epoch: 7,
          base_key: new Uint8Array([4, 5]),
          index: 1,
          index_bits: 2,
          sec_code: 'x',
        });

        assert.calledOnce(spy);
        const key = spy.firstCall.args[0];

        assert.equal(key.epoch, 7);
        assert.deepEqual(Array.from(key.baseKey), [4, 5]);
        assert.isFalse(key.canEncrypt);
      });

      it('emits useKey and purgeKeys', () => {
        const useKeySpy = sinon.stub();
        const purgeSpy = sinon.stub();

        session.on('useKey', useKeySpy);
        session.on('purgeKeys', purgeSpy);
        callbacks.useKey(9);
        callbacks.purgeBefore(4);

        assert.calledOnceWithExactly(useKeySpy, {epoch: 9});
        assert.calledOnceWithExactly(purgeSpy, {epoch: 4});
      });

      it('emits rosterAdded with mapped members and rosterRemoved with urls', () => {
        const addedSpy = sinon.stub();
        const removedSpy = sinon.stub();

        session.on('rosterAdded', addedSpy);
        session.on('rosterRemoved', removedSpy);
        callbacks.addRoster([
          {
            url: 'd1',
            display_name: 'Bob',
            device_type: 'WEB',
            validation_result: 0,
            x509: [
              {
                result: 0,
                member_certs: [
                  {
                    primary_name: 'bob@example.com',
                    common_name: 'Bob',
                    organization_name: 'Example',
                    email_addresses: ['bob@example.com'],
                    domain_names: ['example.com'],
                    not_before: 1000,
                    not_after: 2000,
                    signature_algorithm: 'rsa-sha256',
                    public_key_algorithm: 'rsaEncryption',
                    identity_type: 2,
                    der: new Uint8Array([1, 2, 3]),
                  },
                ],
              },
            ],
          },
        ]);
        callbacks.removeRoster(['d2']);

        assert.calledOnceWithExactly(addedSpy, [
          {
            deviceUrl: 'd1',
            displayName: 'Bob',
            deviceType: 'WEB',
            validationResult: 0,
            identityResults: [
              {
                result: 0,
                certificateChain: [
                  {
                    primaryName: 'bob@example.com',
                    commonName: 'Bob',
                    organizationName: 'Example',
                    emailAddresses: ['bob@example.com'],
                    domainNames: ['example.com'],
                    notBefore: 1000,
                    notAfter: 2000,
                    signatureAlgorithm: 'rsa-sha256',
                    publicKeyAlgorithm: 'rsaEncryption',
                    identityType: 2,
                    der: new Uint8Array([1, 2, 3]),
                  },
                ],
              },
            ],
          },
        ]);
        assert.calledOnceWithExactly(removedSpy, {urls: ['d2']});
      });

      it('emits leaderChanged, evicted and versionNegotiated', () => {
        const leaderSpy = sinon.stub();
        const evictedSpy = sinon.stub();
        const versionSpy = sinon.stub();

        session.on('leaderChanged', leaderSpy);
        session.on('evicted', evictedSpy);
        session.on('versionNegotiated', versionSpy);
        callbacks.leader();
        callbacks.evicted();
        callbacks.e2eeVersion(2);

        assert.calledOnceWithExactly(leaderSpy, {isLeader: true});
        assert.calledOnce(evictedSpy);
        assert.calledOnceWithExactly(versionSpy, {version: 2});
      });

      it('emits securityCodeChanged only when the code actually changes', () => {
        const spy = sinon.stub();

        session.on('securityCodeChanged', spy);

        // Establish the baseline security code via a successful join.
        fakeE2ee.securityCode.returns('CODE-1');
        callbacks.newTransaction({id: 'tx', type: 'join'});
        callbacks.completeTransaction('tx', {
          status: 'join_success',
          epoch: 1,
          base_key: new Uint8Array(),
          index: 0,
          index_bits: 0,
          sec_code: 'CODE-1',
          sframe_cipher_suite: 0,
          sframe_epoch_bits: 0,
        });

        // Same as the baseline code -> no emit.
        callbacks.addRoster([]);
        assert.notCalled(spy);

        // Changed -> emit once.
        fakeE2ee.securityCode.returns('CODE-2');
        callbacks.addRoster([]);
        callbacks.addRoster([]);
        callbacks.removeRoster(['d1']);
        callbacks.removeRoster(['d1']);
        assert.calledOnceWithExactly(spy, {code: 'CODE-2'});
      });
    });

    describe('http and wait routing', () => {
      beforeEach(() => {
        session.initialize(config);
      });

      const encodeJson = (value) => new TextEncoder().encode(JSON.stringify(value));
      const decodeJson = (bytes) => JSON.parse(new TextDecoder().decode(bytes));

      it('copies the request body before the callback returns, since the engine reuses that memory', async () => {
        const body = encodeJson({op: 'llmConnected'});

        callbacks.httpRequest({url: 'https://mes.webex.com/op', body, handlerId: 43});
        body.fill(0x7b);

        await testUtils.flushPromises();

        assert.calledOnceWithExactly(httpClient.request, 'https://mes.webex.com/op', {
          op: 'llmConnected',
        });
        assert.calledOnce(fakeE2ee.completeHttpRequest);
        assert.isTrue(fakeE2ee.completeHttpRequest.firstCall.args[1]);
      });

      it('decodes the request bytes, routes the object to the client and completes with encoded response bytes', async () => {
        callbacks.httpRequest({
          url: 'https://mes.webex.com/op',
          body: encodeJson({op: 'join', epoch: 2}),
          handlerId: 42,
        });

        assert.notCalled(httpClient.request);

        await testUtils.flushPromises();

        assert.calledOnceWithExactly(httpClient.request, 'https://mes.webex.com/op', {
          op: 'join',
          epoch: 2,
        });
        assert.calledOnce(fakeE2ee.completeHttpRequest);

        const [handlerId, success, body, code, message] =
          fakeE2ee.completeHttpRequest.firstCall.args;

        assert.equal(handlerId, 42);
        assert.isTrue(success);
        assert.instanceOf(body, Uint8Array);
        assert.deepEqual(decodeJson(body), {result: 'ok', n: 1});
        assert.equal(code, 0);
        assert.equal(message, '');
      });

      it('completes an undefined HTTP response as successful empty bytes', async () => {
        httpClient.request.resolves(undefined);

        callbacks.httpRequest({
          url: 'https://mes.webex.com/op',
          body: encodeJson({op: 'join'}),
          handlerId: 44,
        });

        await testUtils.flushPromises();

        assert.calledOnce(httpClient.request);
        assert.calledOnce(fakeE2ee.completeHttpRequest);

        const [handlerId, success, body, code, message] =
          fakeE2ee.completeHttpRequest.firstCall.args;

        assert.equal(handlerId, 44);
        assert.isTrue(success);
        assert.deepEqual(Array.from(body), []);
        assert.equal(code, 0);
        assert.equal(message, '');
      });

      [
        {
          description: 'passes the media-encryption error code from the response body',
          error: Object.assign(new Error('nope'), {code: 503, body: {errorCode: 78400011}}),
          expectedCode: 78400011,
          expectedMessage: 'nope',
        },
        {
          description: 'passes 0 when the rejection has no response body',
          error: Object.assign(new Error('network down'), {code: 503}),
          expectedCode: 0,
          expectedMessage: 'network down',
        },
        {
          description: 'passes 0 when the response body error code is not an integer',
          error: Object.assign(new Error('odd'), {body: {errorCode: '78400011'}}),
          expectedCode: 0,
          expectedMessage: 'odd',
        },
        {
          description: 'uses a default message when the rejection has none',
          error: {body: {errorCode: 78400003}},
          expectedCode: 78400003,
          expectedMessage: 'Request failed',
        },
      ].forEach(({description, error, expectedCode, expectedMessage}) => {
        it(`completes an http request as failed when the client rejects and ${description}`, async () => {
          const warnLog = stubLogger().warn;

          httpClient.request.rejects(error);

          callbacks.httpRequest({url: 'https://mes.webex.com/op', body: encodeJson({}), handlerId: 7});

          await testUtils.flushPromises();

          assert.calledOnceWithExactly(
            warnLog,
            `e2ee: MLS --> HTTP request failed (url=https://mes.webex.com/op, errorCode=${expectedCode}): ${expectedMessage}`
          );
          assert.calledOnce(fakeE2ee.completeHttpRequest);

          const [handlerId, success, body, code, message] =
            fakeE2ee.completeHttpRequest.firstCall.args;

          assert.equal(handlerId, 7);
          assert.isFalse(success);
          assert.equal(body.length, 0);
          assert.equal(code, expectedCode);
          assert.equal(message, expectedMessage);
        });
      });

      it('emits mediaEncryptionServiceFailure instead of rejecting when the engine throws on a failed completion', async () => {
        const errorLog = stubLogger().error;
        const mediaEncryptionServiceFailure = sinon.stub();
        const unhandledRejection = sinon.stub();

        process.on('unhandledRejection', unhandledRejection);
        session.on('mediaEncryptionServiceFailure', mediaEncryptionServiceFailure);
        httpClient.request.rejects(Object.assign(new Error('not leader'), {body: {errorCode: 78400011}}));
        // Emscripten surfaces a thrown C++ exception as its numeric pointer.
        fakeE2ee.completeHttpRequest.throws(12345);

        try {
          callbacks.httpRequest({url: 'https://mes.webex.com/op', body: encodeJson({}), handlerId: 7});

          await testUtils.flushPromises();
          await testUtils.flushPromises();
        } finally {
          process.off('unhandledRejection', unhandledRejection);
        }

        assert.calledOnce(fakeE2ee.completeHttpRequest);
        assert.calledOnce(errorLog);
        assert.match(
          errorLog.firstCall.args[0],
          /^e2ee: MLS --> engine threw while completing HTTP request \(success=false, errorCode=78400011\): /
        );
        assert.calledOnceWithExactly(mediaEncryptionServiceFailure, {errorCode: 78400011, message: 'not leader'});
        assert.notCalled(unhandledRejection);
      });

      it('emits mediaEncryptionServiceFailure without retrying completion when the engine throws on a successful completion', async () => {
        const errorLog = stubLogger().error;
        const mediaEncryptionServiceFailure = sinon.stub();

        session.on('mediaEncryptionServiceFailure', mediaEncryptionServiceFailure);
        fakeE2ee.completeHttpRequest.throws(new Error('json parse'));

        callbacks.httpRequest({url: 'https://mes.webex.com/op', body: encodeJson({}), handlerId: 7});

        await testUtils.flushPromises();

        assert.calledOnce(fakeE2ee.completeHttpRequest);
        assert.isTrue(fakeE2ee.completeHttpRequest.firstCall.args[1]);
        assert.calledOnceWithExactly(
          errorLog,
          'e2ee: MLS --> engine threw while completing HTTP request (success=true, errorCode=0): Error: json parse'
        );
        assert.calledOnceWithExactly(mediaEncryptionServiceFailure, {
          errorCode: 0,
          message: 'Engine failed to process HTTP response',
        });
      });

      it('logs and completes an http request as failed when the request body is not valid JSON', async () => {
        const errorLog = stubLogger().error;

        callbacks.httpRequest({
          url: 'https://mes.webex.com/op',
          body: new TextEncoder().encode('{not json'),
          handlerId: 8,
        });

        assert.notCalled(fakeE2ee.completeHttpRequest);

        await testUtils.flushPromises();

        assert.notCalled(httpClient.request);
        assert.calledOnce(errorLog);
        assert.match(
          errorLog.firstCall.args[0],
          /^e2ee: MLS --> failed to parse engine HTTP request body as JSON \(url=https:\/\/mes\.webex\.com\/op\): /
        );
        assert.calledOnce(fakeE2ee.completeHttpRequest);

        const [handlerId, success, body, code, message] =
          fakeE2ee.completeHttpRequest.firstCall.args;

        assert.equal(handlerId, 8);
        assert.isFalse(success);
        assert.equal(body.length, 0);
        assert.equal(code, 0);
        assert.match(message, /^Invalid JSON in HTTP request body: /);
      });

      it('logs and completes an http request as failed when the response cannot be serialized to JSON', async () => {
        const errorLog = stubLogger().error;

        httpClient.request.resolves({big: BigInt(1)});

        callbacks.httpRequest({url: 'https://mes.webex.com/op', body: encodeJson({}), handlerId: 9});

        await testUtils.flushPromises();

        assert.calledOnceWithExactly(httpClient.request, 'https://mes.webex.com/op', {});
        assert.calledOnce(errorLog);
        assert.match(
          errorLog.firstCall.args[0],
          /^e2ee: MLS --> failed to serialize HTTP response body as JSON \(url=https:\/\/mes\.webex\.com\/op\): /
        );
        assert.calledOnce(fakeE2ee.completeHttpRequest);

        const [handlerId, success, body, code, message] =
          fakeE2ee.completeHttpRequest.firstCall.args;

        assert.equal(handlerId, 9);
        assert.isFalse(success);
        assert.equal(body.length, 0);
        assert.equal(code, 0);
        assert.match(message, /^Unserializable HTTP response body: /);
      });

      it('schedules a wait and completes it', () => {
        const setTimeoutStub = sinon.stub(global, 'setTimeout');

        callbacks.wait(1500, 11);

        assert.calledOnce(setTimeoutStub);
        assert.equal(setTimeoutStub.firstCall.args[1], 1500);
        assert.notCalled(fakeE2ee.completeWait);

        setTimeoutStub.firstCall.args[0]();

        assert.calledOnceWithExactly(fakeE2ee.completeWait, 11);
      });
    });

    describe('log routing', () => {
      beforeEach(() => {
        session.initialize(config);
      });

      it('maps WASM log levels to the plugin logger', () => {
        const logger = stubLogger();

        // Engine LogLevel: fatal=1, error=2, warn=3, info=4, debug=5.
        callbacks.log(1, 'a fatal');
        callbacks.log(2, 'an error');
        callbacks.log(3, 'a warning');
        callbacks.log(4, 'an info');
        callbacks.log(5, 'a debug');

        assert.calledWithMatch(logger.error, 'a fatal');
        assert.calledWithMatch(logger.error, 'an error');
        assert.calledWithMatch(logger.warn, 'a warning');
        assert.calledWithMatch(logger.info, 'an info');
        assert.calledWithMatch(logger.debug, 'a debug');
      });
    });

    describe('delegating methods', () => {
      beforeEach(() => {
        session.initialize(config);
      });

      it('forwards lifecycle calls to the engine', () => {
        const event = new Uint8Array([1, 2, 3]);

        session.join();
        session.handleEvent(event, 'llm');
        session.setLlmConnectedBeforeJoin(true);
        session.llmConnected();
        session.leave();

        assert.calledOnce(fakeE2ee.join);
        assert.calledOnce(fakeE2ee.leave);
        assert.calledOnce(fakeE2ee.handle);
        assert.deepEqual(Array.from(fakeE2ee.handle.firstCall.args[0]), [1, 2, 3]);
        assert.calledOnceWithExactly(fakeE2ee.setLlmConnectedBeforeJoin, true);
        assert.calledOnce(fakeE2ee.llmConnected);
      });

      it('exposes security code, roster and leader state', () => {
        fakeE2ee.securityCode.returns('SEC');
        fakeE2ee.isLeader.returns(true);
        fakeE2ee.roster.returns([
          {url: 'd1', display_name: 'Bob', device_type: 'WEB', validation_result: 1},
        ]);

        assert.equal(session.getSecurityCode(), 'SEC');
        assert.isTrue(session.isLeader());
        assert.deepEqual(session.getRoster(), [
          {deviceUrl: 'd1', displayName: 'Bob', deviceType: 'WEB', validationResult: 1},
        ]);
      });
    });

    describe('joining before the LLM is connected', () => {
      const urlWithoutFeature = 'https://mes.webex.com/group-1#v4';
      let clock;

      beforeEach(() => {
        clock = sinon.useFakeTimers();
      });

      afterEach(() => {
        session.cleanUp();
        clock.restore();
      });

      const initializeWithUrl = (serviceUrl) => session.initialize({...config, serviceUrl});

      [
        {serviceUrl: 'https://mes.webex.com/group-1', defers: true},
        {serviceUrl: 'not a url#v4&prejoinFeatures=regularMercuryEvents', defers: true},
        {serviceUrl: urlWithoutFeature, defers: true},
        {serviceUrl: `${urlWithoutFeature}&prejoinFeatures=otherFeature`, defers: true},
        {serviceUrl: `${urlWithoutFeature}&regularMercuryEvents`, defers: true},
        {serviceUrl: `${urlWithoutFeature}&prejoinFeatures=regularMercuryEvents`, defers: false},
        {
          serviceUrl: `${urlWithoutFeature}&a=b&prejoinFeatures=otherFeature:regularMercuryEvents`,
          defers: false,
        },
      ].forEach(({serviceUrl, defers}) => {
        it(`${defers ? 'defers' : 'starts'} the engine join for ${serviceUrl}`, async () => {
          await initializeWithUrl(serviceUrl);

          session.join();

          assert.callCount(fakeE2ee.join, defers ? 0 : 1);
        });
      });

      it('starts a deferred join once the LLM connects, marking it connected before join', async () => {
        await initializeWithUrl(urlWithoutFeature);

        session.join();
        assert.notCalled(fakeE2ee.join);

        session.llmConnected();

        assert.calledOnceWithExactly(fakeE2ee.setLlmConnectedBeforeJoin, true);
        assert.calledOnce(fakeE2ee.join);
        assert.callOrder(fakeE2ee.setLlmConnectedBeforeJoin, fakeE2ee.join);
        assert.notCalled(fakeE2ee.llmConnected);

        session.llmConnected();

        assert.calledOnce(fakeE2ee.join);
        assert.calledOnce(fakeE2ee.llmConnected);
      });

      it('joins immediately when the LLM was already connected before join', async () => {
        await initializeWithUrl(urlWithoutFeature);

        session.setLlmConnectedBeforeJoin(true);
        session.join();

        assert.calledOnce(fakeE2ee.join);
      });

      it('cancels a deferred join on leave without touching the engine', async () => {
        await initializeWithUrl(urlWithoutFeature);

        session.join();
        session.leave();
        session.llmConnected();

        assert.notCalled(fakeE2ee.join);
        assert.notCalled(fakeE2ee.leave);
        assert.notCalled(fakeE2ee.setLlmConnectedBeforeJoin);
      });

      it('forgets the LLM connection on leave so a rejoin is deferred again', async () => {
        await initializeWithUrl(urlWithoutFeature);

        session.setLlmConnectedBeforeJoin(true);
        session.join();
        session.leave();
        session.join();

        assert.calledOnce(fakeE2ee.join);
        assert.calledOnce(fakeE2ee.leave);

        session.leave();
        session.join();

        assert.calledOnce(fakeE2ee.join);
      });

      describe('LLM connect timeout', () => {
        let joinFailure;

        beforeEach(async () => {
          joinFailure = sinon.stub();
          stubLogger();
          await initializeWithUrl(urlWithoutFeature);
          session.on('joinFailure', joinFailure);
        });

        it('emits joinFailure when the LLM does not connect in time', () => {
          session.join();

          clock.tick(LLM_CONNECT_TIMEOUT_MS - 1);
          assert.notCalled(joinFailure);

          clock.tick(1);
          assert.calledOnceWithExactly(joinFailure, {
            reason: 'llmConnectTimeout',
            message: `LLM did not connect within ${LLM_CONNECT_TIMEOUT_MS}ms`,
          });

          session.llmConnected();
          assert.notCalled(fakeE2ee.join);
        });

        it('does not time out once the LLM connected', () => {
          session.join();
          session.llmConnected();
          clock.tick(LLM_CONNECT_TIMEOUT_MS);

          assert.notCalled(joinFailure);
        });

        it('does not time out after leave', () => {
          session.join();
          session.leave();
          clock.tick(LLM_CONNECT_TIMEOUT_MS);

          assert.notCalled(joinFailure);
        });

        it('does not time out after cleanUp', () => {
          session.join();
          session.cleanUp();
          clock.tick(LLM_CONNECT_TIMEOUT_MS);

          assert.notCalled(joinFailure);
        });
      });

      it('emits joinFailure instead of throwing when the deferred join fails', async () => {
        const errorLog = stubLogger().error;
        const joinFailure = sinon.stub();

        await initializeWithUrl(urlWithoutFeature);
        session.on('joinFailure', joinFailure);
        fakeE2ee.join.throws(new Error('engine join failed'));

        session.join();
        session.llmConnected();

        assert.calledOnceWithExactly(joinFailure, {
          reason: 'startFailed',
          message: 'engine join failed',
        });
        assert.calledOnceWithExactly(
          errorLog,
          'e2ee: MLS --> llmConnected: deferred MLS join failed: Error: engine join failed'
        );
      });
    });

    describe('before initialization', () => {
      it('returns empty defaults and throws on lifecycle calls', () => {
        assert.equal(session.getSecurityCode(), '');
        assert.deepEqual(session.getRoster(), []);
        assert.isFalse(session.isLeader());
        assert.throws(() => session.join(), /not initialized/);
        assert.throws(() => session.leave(), /not initialized/);
        assert.throws(() => session.handleEvent(new Uint8Array(), 'llm'), /not initialized/);
      });
    });
  });
});
