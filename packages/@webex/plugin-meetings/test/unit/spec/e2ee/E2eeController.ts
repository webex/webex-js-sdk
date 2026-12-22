/*!
 * Copyright (c) 2015-2026 Cisco Systems, Inc. See LICENSE file.
 */
import 'jsdom-global/register';
import {assert} from '@webex/test-helper-chai';
import sinon from 'sinon';
import E2eeController from '@webex/plugin-meetings/src/e2ee/E2eeController';
import MLS from '@webex/plugin-meetings/src/e2ee/mls';
import * as MLSModule from '@webex/plugin-meetings/src/e2ee/mls';
import E2eeSignaling from '@webex/plugin-meetings/src/e2ee/E2eeSignaling';
import MediaKeyManager from '@webex/plugin-meetings/src/e2ee/MediaKeyManager';
import MeetingsUtil from '@webex/plugin-meetings/src/meetings/util';
import * as MemberMLSReconcilerModule from '@webex/plugin-meetings/src/e2ee/MemberMLSReconciler';
import WasmLoader from '@webex/plugin-meetings/src/common/wasm-loader';
import LoggerProxy from '@webex/plugin-meetings/src/common/logs/logger-proxy';
import {EVENT_TRIGGERS} from '@webex/plugin-meetings/src/constants';
import Metrics from '@webex/plugin-meetings/src/metrics';
import {E2eeState, E2eeValidationResult} from '@webex/plugin-meetings/src/e2ee/types';

describe('plugin-meetings', () => {
  describe('E2eeController', () => {
    let webex;
    let meeting;
    let reconcilerCtorStub;
    let reconciler;
    let wasmLoader;
    let identityProvider;
    let getLlmChannel;
    let createController;
    let e2ee;
    let events;
    let sessionHandlers;
    let rosterStub;
    let initializeStub;
    let onStub;
    let offStub;
    let joinStub;
    let leaveStub;
    let cleanUpStub;
    let signalingStartStub;
    let signalingStopStub;
    let sendBehavioralMetricStub;

    const OWN_DEVICE_URL = 'https://wdm.webex.com/device-1';
    const WASM_URL = '/assets/plugin-meetings/e2ee.wasm';
    const GROUP_URL = 'https://mes.webex.com/group-1';
    const LOCUS_URL = 'https://locus.webex.com/locus-1';
    const CREDENTIALS = [{privateKey: new Uint8Array([1]), certChain: [new Uint8Array([2])]}];
    const TRUST_ANCHORS = {webexCaRoots: 'ca', domainNameRoots: '', userIdentityRoots: ''};

    const emitSession = (event, payload?) => {
      if (event === 'joinSuccess') {
        payload = {
          sframe: {cipherSuite: 1, epochBits: 4},
          key: {
            epoch: 0,
            baseKey: new Uint8Array([1]),
            index: 0,
            indexBits: 8,
            canEncrypt: false,
          },
          ...payload,
        };
      }

      sessionHandlers[event]?.(payload);
    };

    const makeRosterEntry = ({deviceUrl, deviceType = 'WEB'}) => ({
      deviceUrl,
      deviceType,
      displayName: '',
      validationResult: E2eeValidationResult.Success,
    });

    const MEDIA_SERVICE = makeRosterEntry({
      deviceUrl: 'https://ms.webex.com/1',
      deviceType: 'MEDIA_SERVICE',
    });

    const addMediaServiceToRoster = () => {
      rosterStub.returns([MEDIA_SERVICE]);
      emitSession('rosterAdded', [MEDIA_SERVICE]);
    };

    const resetEventSpies = () => Object.values(events).forEach((spy: any) => spy.resetHistory());

    const assertSessionTornDown = () => {
      assert.calledOnce(signalingStopStub);
      assert.calledOnce(leaveStub);
      assert.calledOnce(cleanUpStub);
      assert.deepEqual(sessionHandlers, {});
    };

    const createDeferred = () => {
      let resolve;
      let reject;
      const promise = new Promise((res, rej) => {
        resolve = res;
        reject = rej;
      });

      return {promise, resolve, reject};
    };

    beforeEach(() => {
      sessionHandlers = {};
      reconciler = sinon.createStubInstance(MemberMLSReconcilerModule.default);
      reconcilerCtorStub = sinon.stub(MemberMLSReconcilerModule, 'default').returns(reconciler);
      initializeStub = sinon.stub(MLS.prototype, 'initialize');
      joinStub = sinon.stub(MLS.prototype, 'join');
      leaveStub = sinon.stub(MLS.prototype, 'leave');
      cleanUpStub = sinon.stub(MLS.prototype, 'cleanUp');
      rosterStub = sinon.stub(MLS.prototype, 'getRoster').returns([]);
      onStub = sinon.stub(MLS.prototype, 'on').callsFake((event, handler) => {
        sessionHandlers[event] = handler;
      });
      offStub = sinon.stub(MLS.prototype, 'off').callsFake((event) => {
        delete sessionHandlers[event];
      });
      signalingStartStub = sinon.stub(E2eeSignaling.prototype, 'start');
      signalingStopStub = sinon.stub(E2eeSignaling.prototype, 'stop');
      sendBehavioralMetricStub = sinon.stub(Metrics, 'sendBehavioralMetric');

      wasmLoader = sinon.createStubInstance(WasmLoader);
      wasmLoader.get.resolves({});
      identityProvider = {
        getCredentials: sinon.stub().resolves(CREDENTIALS),
        getTrustAnchors: sinon.stub().returns(TRUST_ANCHORS),
      };
      getLlmChannel = sinon.stub().returns(undefined);
      webex = {
        config: {meetings: {enableE2ee: true, deviceType: 'WEB'}},
        internal: {
          device: {userId: 'user-1', url: OWN_DEVICE_URL},
          mercury: {on: sinon.stub(), off: sinon.stub()},
        },
        request: sinon.stub().resolves({body: ''}),
      };
      meeting = {
        correlationId: 'corr-1',
        locusInfo: {
          url: LOCUS_URL,
          info: {isV2E2EEncrypted: true, mediaEncryptionGroupUrl: GROUP_URL},
        },
        members: {
          selfId: 's1',
          membersCollection: {
            get: (id) => (id === 's1' ? {name: 'Alice'} : undefined),
          },
          setMembersUpdateProcessor: sinon.stub(),
          reportMembersUpdated: sinon.stub(),
        },
      };
      createController = () =>
        new E2eeController({
          context: {
            getCorrelationId: () => meeting.correlationId,
            getLocusInfo: () => meeting.locusInfo,
            getLlmChannel,
            members: meeting.members,
          } as any,
          webex,
          wasmLoader,
          wasmUrl: WASM_URL,
          identityProvider,
        });
      e2ee = createController();

      events = {
        securityCode: sinon.spy(),
        sframeCipher: sinon.spy(),
        state: sinon.spy(),
        mediaServices: sinon.spy(),
        failure: sinon.spy(),
      };
      e2ee.on(EVENT_TRIGGERS.MEETING_E2EE_SECURITY_CODE_UPDATED, events.securityCode);
      e2ee.on(EVENT_TRIGGERS.MEETING_E2EE_SFRAME_CIPHER_UPDATED, events.sframeCipher);
      e2ee.on(EVENT_TRIGGERS.MEETING_E2EE_STATE_CHANGED, events.state);
      e2ee.on(EVENT_TRIGGERS.MEETING_E2EE_MEDIA_SERVICES_CHANGED, events.mediaServices);
      e2ee.on(EVENT_TRIGGERS.MEETING_E2EE_FAILURE, events.failure);
    });

    afterEach(() => {
      sinon.restore();
    });

    describe('constructor', () => {
      it('creates a reconciler over the members collection and registers it as the members-update processor', () => {
        assert.calledOnceWithExactly(reconcilerCtorStub, {
          membersCollection: meeting.members.membersCollection,
          reportMembersUpdated: sinon.match.func,
        });
        assert.isTrue(reconcilerCtorStub.calledWithNew());
        assert.calledOnceWithExactly(meeting.members.setMembersUpdateProcessor, sinon.match.func);
      });

      it('forwards Locus member updates to the reconciler', () => {
        const payload = {delta: {added: [{id: 'm1'}], updated: []}, isReplace: false};
        const [processor] = meeting.members.setMembersUpdateProcessor.firstCall.args;

        processor(payload);

        assert.calledOnceWithExactly(reconciler.processMembersUpdate, payload);
      });

      it('forwards members reported by the reconciler to Members', () => {
        const updatedMembers = [{id: 'm1'}, {id: 'm2'}];
        const [{reportMembersUpdated}] = reconcilerCtorStub.firstCall.args;

        reportMembersUpdated(updatedMembers);

        assert.calledOnceWithExactly(meeting.members.reportMembersUpdated, updatedMembers);
      });

      it('does not create a reconciler nor register a members-update processor when E2EE is disabled', () => {
        webex.config.meetings.enableE2ee = false;
        reconcilerCtorStub.resetHistory();
        meeting.members.setMembersUpdateProcessor.resetHistory();

        createController();

        assert.notCalled(reconcilerCtorStub);
        assert.notCalled(meeting.members.setMembersUpdateProcessor);
      });
    });

    describe('start', () => {
      [
        {
          when: 'WebAssembly is unsupported or disabled',
          setup: () => sinon.stub(MeetingsUtil, 'isE2eeEnabledAndSupported').returns(false),
        },
        {
          when: 'the meeting is not V2 E2E encrypted',
          setup: () => (meeting.locusInfo.info.isV2E2EEncrypted = false),
        },
        {
          when: 'there is no media-encryption group url',
          setup: () => (meeting.locusInfo.info.mediaEncryptionGroupUrl = undefined),
        },
        {when: 'there is no locus info', setup: () => (meeting.locusInfo = undefined)},
      ].forEach(({when, setup}) => {
        it(`is a no-op when ${when}`, async () => {
          setup();

          await e2ee.start();

          assert.equal(e2ee.state, E2eeState.Disabled);
          assert.notCalled(identityProvider.getCredentials);
          assert.notCalled(initializeStub);
          assert.notCalled(events.state);
        });
      });

      it('initializes the session, then starts signaling, then joins', async () => {
        await e2ee.start();

        assert.calledOnceWithExactly(wasmLoader.get, WASM_URL);
        assert.calledOnceWithExactly(identityProvider.getCredentials, 'user-1');
        assert.calledOnceWithExactly(initializeStub, {
          participantId: 'user-1',
          deviceUrl: OWN_DEVICE_URL,
          deviceType: 'WEB',
          correlationId: 'corr-1',
          displayName: 'Alice',
          serviceUrl: GROUP_URL,
          credentials: CREDENTIALS,
          trustAnchors: TRUST_ANCHORS,
        });
        sinon.assert.callOrder(initializeStub, signalingStartStub, joinStub);
        assert.deepEqual(events.state.args, [[{state: E2eeState.Initializing}], [{state: E2eeState.Joining}]]);
        assert.equal(e2ee.state, E2eeState.Joining);
      });

      it('uses an empty display name when the self member is unknown', async () => {
        meeting.members.selfId = 'unknown';

        await e2ee.start();

        assert.equal(initializeStub.firstCall.args[0].displayName, '');
      });

      it('gives MLS the loaded WASM module and a media-encryption service bound to webex.request', async () => {
        const module = {WebE2EE: sinon.stub()};

        wasmLoader.get.resolves(module);
        const mlsCtorSpy = sinon.spy(MLSModule, 'default');

        await e2ee.start();

        assert.calledOnceWithExactly(mlsCtorSpy, {
          httpClient: sinon.match.object,
          module,
        });
        assert.isTrue(mlsCtorSpy.calledWithNew());
        const [{httpClient}] = mlsCtorSpy.firstCall.args;

        assert.calledOnceWithExactly(wasmLoader.get, WASM_URL);

        webex.request.resolves({body: {ok: true}});
        const response = await httpClient.request(`${GROUP_URL}/commit`, {a: 1});

        assert.deepEqual(response, {ok: true});
        assert.calledOnceWithExactly(webex.request, {
          method: 'POST',
          service: 'media-encryption',
          url: `${GROUP_URL}/commit`,
          body: {a: 1},
        });
        assert.equal(webex.request.firstCall.thisValue, webex);
      });

      it('connects signaling to mercury, the LLM channel of this locus and the MLS session', async () => {
        signalingStartStub.restore();
        const handleEventStub = sinon.stub(MLS.prototype, 'handleEvent');
        const setLlmConnectedBeforeJoinStub = sinon.stub(
          MLS.prototype,
          'setLlmConnectedBeforeJoin'
        );
        const llm = {
          on: sinon.stub(),
          off: sinon.stub(),
          isConnected: sinon.stub().returns(true),
          getLocusUrl: sinon.stub().returns(LOCUS_URL),
        };

        getLlmChannel.returns(llm);

        await e2ee.start();

        assert.calledOnceWithExactly(setLlmConnectedBeforeJoinStub, true);

        const [event, onMercuryEvent] = webex.internal.mercury.on.firstCall.args;

        assert.calledWith(llm.on, event, sinon.match.func);

        onMercuryEvent({data: {type: 'welcome'}});

        assert.calledOnceWithExactly(
          handleEventStub,
          sinon.match.instanceOf(Uint8Array),
          'mercury'
        );
        assert.equal(
          new TextDecoder().decode(handleEventStub.firstCall.args[0]),
          '{"type":"welcome"}'
        );
      });

      it('ignores start while a session is starting or running', async () => {
        await Promise.all([e2ee.start(), e2ee.start()]);
        await e2ee.start();

        assert.calledOnce(initializeStub);
        assert.calledOnce(joinStub);
        assert.equal(e2ee.state, E2eeState.Joining);
      });

      it('can start again after stop', async () => {
        await e2ee.start();
        await e2ee.stop();

        await e2ee.start();

        assert.calledTwice(initializeStub);
        assert.calledTwice(joinStub);
        assert.equal(e2ee.state, E2eeState.Joining);
      });

      describe('when stopped during startup', () => {
        it('does not create a session if stopped while loading credentials', async () => {
          const credentials = createDeferred();

          identityProvider.getCredentials.returns(credentials.promise);
          const starting = e2ee.start();

          await e2ee.stop();
          credentials.resolve(CREDENTIALS);
          await starting;

          assert.notCalled(initializeStub);
          assert.notCalled(signalingStartStub);
          assert.notCalled(joinStub);
          assert.equal(e2ee.state, E2eeState.Left);
          assert.deepEqual(events.state.args, [[{state: E2eeState.Initializing}], [{state: E2eeState.Left}]]);
        });

        it('cleans up the initialized session when stopped', async () => {
          await e2ee.start();
          await e2ee.stop();

          assert.calledOnce(initializeStub);
          assert.calledOnce(leaveStub);
          assert.calledOnce(cleanUpStub);
          assert.deepEqual(sessionHandlers, {});
          assert.calledOnce(signalingStartStub);
          assert.calledOnce(joinStub);
          assert.equal(e2ee.state, E2eeState.Left);
        });

        it('lets a new start proceed while the cancelled one is still pending', async () => {
          const firstCredentials = createDeferred();

          identityProvider.getCredentials.onFirstCall().returns(firstCredentials.promise);
          const cancelledStart = e2ee.start();

          await e2ee.stop();
          await e2ee.start();
          firstCredentials.resolve(CREDENTIALS);
          await cancelledStart;

          assert.calledOnce(initializeStub);
          assert.calledOnce(joinStub);
          assert.equal(e2ee.state, E2eeState.Joining);
        });
      });

      it('defers fatal event cleanup until an MLS callback returns during join', async () => {
        joinStub.callsFake(() => {
          emitSession('joinFailure', {reason: 'join_failure'});
          assert.notCalled(leaveStub);
          assert.notCalled(events.failure);
        });

        await e2ee.start();

        assert.calledOnce(leaveStub);
        assert.calledOnce(joinStub);
        assert.equal(e2ee.state, E2eeState.Failed);
        assert.calledOnceWithExactly(events.failure, {reason: 'join_failure'});
      });

      [
        {
          when: 'the credentials cannot be fetched',
          fail: () => identityProvider.getCredentials.rejects(new Error('CA down')),
          errorMessage: 'CA down',
          sessionCreated: false,
        },
        {
          when: 'the WASM module fails to load with a non-Error value',
          fail: () => wasmLoader.get.callsFake(() => Promise.reject('boom')),
          errorMessage: 'boom',
          sessionCreated: false,
        },
        {
          when: 'the locus loses its media-encryption group url during startup',
          fail: () =>
            identityProvider.getCredentials.callsFake(async () => {
              meeting.locusInfo.info.mediaEncryptionGroupUrl = undefined;

              return CREDENTIALS;
            }),
          errorMessage: 'Meeting locus has no media encryption group URL',
          sessionCreated: false,
        },
        {
          when: 'the MLS session fails to initialize',
          fail: () => initializeStub.throws(new Error('MLS init failed')),
          errorMessage: 'MLS init failed',
          sessionCreated: true,
        },
      ].forEach(({when, fail, errorMessage, sessionCreated}) => {
        it(`fails and reports startFailed when ${when}`, async () => {
          fail();

          await e2ee.start();

          assert.equal(e2ee.state, E2eeState.Failed);
          assert.deepEqual(events.state.args, [[{state: E2eeState.Initializing}], [{state: E2eeState.Failed}]]);
          assert.calledOnceWithExactly(events.failure, {reason: 'startFailed', errorMessage});
          assert.calledOnceWithExactly(sendBehavioralMetricStub, 'js_sdk_e2ee_failure', {
            correlation_id: 'corr-1',
            state: E2eeState.Failed,
            reason: 'startFailed',
            errorMessage,
          });
          assert.notCalled(signalingStartStub);
          assert.notCalled(joinStub);
          assert.equal(leaveStub.callCount, sessionCreated ? 1 : 0);
          assert.deepEqual(sessionHandlers, {});
        });
      });
    });

    describe('llmChannelChanged', () => {
      let setLlmChannelStub;

      beforeEach(() => {
        setLlmChannelStub = sinon.stub(E2eeSignaling.prototype, 'setLlmChannel');
      });

      it('is a no-op before start', () => {
        e2ee.llmChannelChanged();

        assert.notCalled(setLlmChannelStub);
      });

      it('passes the current LLM channel to signaling', async () => {
        const replacementLlm = {id: 'replacement'};

        await e2ee.start();

        getLlmChannel.returns(replacementLlm);
        e2ee.llmChannelChanged();
        getLlmChannel.returns(undefined);
        e2ee.llmChannelChanged();

        assert.deepEqual(setLlmChannelStub.args, [[replacementLlm], [undefined]]);
      });
    });

    describe('session events', () => {
      beforeEach(async () => {
        await e2ee.start();
        resetEventSpies();
      });

      it('records the security code on joinSuccess without changing the join state', () => {
        emitSession('joinSuccess', {securityCode: 'SEC-1'});

        assert.equal(e2ee.getSecurityCode(), 'SEC-1');
        assert.calledOnceWithExactly(events.securityCode, {securityCode: 'SEC-1'});
        assert.equal(e2ee.state, E2eeState.Joining);
        assert.notCalled(rosterStub);
      });

      it('exposes the SFrame cipher string on joinSuccess and emits it once', () => {
        assert.isUndefined(e2ee.getSframeCipher());

        emitSession('joinSuccess', {securityCode: 'SEC-1'});
        emitSession('joinSuccess', {securityCode: 'SEC-2'});

        assert.equal(e2ee.getSframeCipher(), 'AES_256_GCM_SHA512_128');
        assert.calledOnceWithExactly(events.sframeCipher, {sframeCipher: 'AES_256_GCM_SHA512_128'});
      });

      it('updates the security code on securityCodeChanged', () => {
        emitSession('securityCodeChanged', {code: 'SEC-2'});

        assert.equal(e2ee.getSecurityCode(), 'SEC-2');
        assert.calledOnceWithExactly(events.securityCode, {securityCode: 'SEC-2'});
      });

      it('marks joined only once our own device url is in the roster', () => {
        emitSession('rosterAdded', [makeRosterEntry({deviceUrl: 'https://wdm.webex.com/other'})]);
        assert.equal(e2ee.state, E2eeState.Joining);

        emitSession('rosterAdded', [makeRosterEntry({deviceUrl: OWN_DEVICE_URL})]);
        assert.equal(e2ee.state, E2eeState.Joined);
        assert.calledOnceWithExactly(events.state, {state: E2eeState.Joined});
      });

      it('uses roster changes without reading the full roster', async () => {
        await e2ee.start();
        emitSession('rosterAdded', [
          MEDIA_SERVICE,
          makeRosterEntry({deviceUrl: OWN_DEVICE_URL}),
        ]);

        assert.equal(e2ee.state, E2eeState.Joined);
        assert.isTrue(e2ee.hasUntrustedMediaServices);
        assert.notCalled(rosterStub);
      });

      it('emits a media-services change only when their presence in the roster changes', () => {
        assert.isFalse(e2ee.hasUntrustedMediaServices);

        const anotherMediaService = makeRosterEntry({
          deviceUrl: 'https://ms.webex.com/2',
          deviceType: 'MEDIA_SERVICE',
        });

        emitSession('rosterAdded', [MEDIA_SERVICE, anotherMediaService]);
        assert.isTrue(e2ee.hasUntrustedMediaServices);

        emitSession('rosterRemoved', {urls: [MEDIA_SERVICE.deviceUrl]});
        assert.isTrue(e2ee.hasUntrustedMediaServices);

        emitSession('rosterRemoved', {urls: [anotherMediaService.deviceUrl]});
        assert.isFalse(e2ee.hasUntrustedMediaServices);

        assert.deepEqual(events.mediaServices.args, [
          [{hasMediaServices: true}],
          [{hasMediaServices: false}],
        ]);
      });

      [
        {
          event: 'joinFailure',
          payload: {reason: 'join_failure'},
          state: E2eeState.Failed,
          reason: 'join_failure',
          details: {},
        },
        {
          event: 'joinFailure',
          payload: {reason: 'startFailed', message: 'std::runtime_error: deferred join failed'},
          state: E2eeState.Failed,
          reason: 'startFailed',
          details: {errorMessage: 'std::runtime_error: deferred join failed'},
        },
        {
          event: 'mediaEncryptionServiceFailure',
          payload: {errorCode: 78400011, message: 'not leader'},
          state: E2eeState.Failed,
          reason: 'mediaEncryptionServiceFailure',
          details: {errorCode: 78400011, errorMessage: 'not leader'},
        },
        {event: 'evicted', payload: undefined, state: E2eeState.Evicted, reason: 'evicted', details: {}},
      ].forEach(({event, payload, state, reason, details}) => {
        it(`tears down the session, moves to ${state} and reports a failure on ${event} (${reason})`, async () => {
          emitSession('joinSuccess', {securityCode: 'SEC-1'});
          resetEventSpies();

          emitSession(event, payload);
          await Promise.resolve();

          assertSessionTornDown();
          assert.calledOnce(reconciler.reset);
          assert.equal(e2ee.state, state);
          assert.isUndefined(e2ee.getSecurityCode());
          assert.calledOnceWithExactly(events.securityCode, {securityCode: undefined});
          assert.isUndefined(e2ee.getSframeCipher());
          assert.calledOnceWithExactly(events.sframeCipher, {sframeCipher: undefined});
          assert.calledOnceWithExactly(events.state, {state});
          assert.calledOnceWithExactly(events.failure, {reason, ...details});
          assert.calledOnceWithExactly(sendBehavioralMetricStub, 'js_sdk_e2ee_failure', {
            correlation_id: 'corr-1',
            state,
            reason,
            ...details,
          });
        });

        it(`creates a fresh session when started again after ${event} (${reason})`, async () => {
          const failedSession = initializeStub.firstCall.thisValue;

          emitSession(event, payload);
          await Promise.resolve();
          resetEventSpies();

          await e2ee.start();

          assert.calledTwice(initializeStub);
          assert.notStrictEqual(initializeStub.secondCall.thisValue, failedSession);
          assert.calledTwice(joinStub);
          assert.equal(e2ee.state, E2eeState.Joining);
          assert.deepEqual(events.state.args, [[{state: E2eeState.Initializing}], [{state: E2eeState.Joining}]]);
          assert.notCalled(events.failure);
        });
      });

      it('ignores start once joined', async () => {
        await e2ee.start();
        emitSession('rosterAdded', [makeRosterEntry({deviceUrl: OWN_DEVICE_URL})]);

        await e2ee.start();

        assert.calledOnce(initializeStub);
        assert.equal(e2ee.state, E2eeState.Joined);
      });
    });

    describe('media encryption', () => {
      const SFRAME = {cipherSuite: 1, epochBits: 4};
      const KEY = {
        epoch: 3,
        baseKey: new Uint8Array([7, 8, 9]),
        index: 2,
        indexBits: 8,
        canEncrypt: false,
      };

      describe('requiresMediaEncryption', () => {
        it('is true when the meeting requires E2EE', () => {
          assert.isTrue(e2ee.requiresMediaEncryption);
        });

        [
          {
            when: 'E2EE is unsupported or disabled',
            setup: () => sinon.stub(MeetingsUtil, 'isE2eeEnabledAndSupported').returns(false),
          },
          {
            when: 'the meeting is not V2 E2E encrypted',
            setup: () => (meeting.locusInfo.info.isV2E2EEncrypted = false),
          },
          {
            when: 'there is no media-encryption group url',
            setup: () => (meeting.locusInfo.info.mediaEncryptionGroupUrl = undefined),
          },
        ].forEach(({when, setup}) => {
          it(`is false when ${when}`, () => {
            setup();

            assert.isFalse(e2ee.requiresMediaEncryption);
          });
        });
      });

      it('attaches the media connection to the key manager', () => {
        const setConnectionStub = sinon.stub(MediaKeyManager.prototype, 'setConnection');
        const connection = {id: 'media connection'};

        e2ee.setMediaConnection(connection);
        e2ee.setMediaConnection(undefined);

        assert.deepEqual(setConnectionStub.args, [[connection], [undefined]]);
      });

      describe('MLS key events', () => {
        let handleJoinSuccessStub;
        let handleNewKeyStub;
        let handleUseKeyStub;
        let handlePurgeBeforeStub;
        let clearStub;

        beforeEach(async () => {
          handleJoinSuccessStub = sinon.stub(MediaKeyManager.prototype, 'handleJoinSuccess');
          handleNewKeyStub = sinon.stub(MediaKeyManager.prototype, 'handleNewKey');
          handleUseKeyStub = sinon.stub(MediaKeyManager.prototype, 'handleUseKey');
          handlePurgeBeforeStub = sinon.stub(MediaKeyManager.prototype, 'handlePurgeBefore');
          clearStub = sinon.stub(MediaKeyManager.prototype, 'clear');

          await e2ee.start();
        });

        it('handles joinSuccess with a single listener: records the security code and passes the SFrame params and key to the key manager', () => {
          emitSession('joinSuccess', {securityCode: 'SEC-1', sframe: SFRAME, key: KEY});

          assert.equal(e2ee.getSecurityCode(), 'SEC-1');
          assert.calledOnceWithExactly(handleJoinSuccessStub, SFRAME, KEY);
          assert.notCalled(handleNewKeyStub);
          assert.notCalled(handleUseKeyStub);
          assert.notCalled(handlePurgeBeforeStub);
        });

        it('passes newKey to the key manager', () => {
          emitSession('newKey', KEY);

          assert.calledOnceWithExactly(handleNewKeyStub, KEY);
          assert.notCalled(handleJoinSuccessStub);
        });

        it('passes the useKey epoch to the key manager', () => {
          emitSession('useKey', {epoch: 5});

          assert.calledOnceWithExactly(handleUseKeyStub, 5);
          assert.notCalled(handlePurgeBeforeStub);
        });

        it('passes the purgeKeys epoch to the key manager', () => {
          emitSession('purgeKeys', {epoch: 6});

          assert.calledOnceWithExactly(handlePurgeBeforeStub, 6);
          assert.notCalled(handleUseKeyStub);
        });

        it('stops forwarding key events after the session is stopped', async () => {
          await e2ee.stop();

          emitSession('newKey', KEY);
          emitSession('useKey', {epoch: 5});
          emitSession('purgeKeys', {epoch: 6});

          assert.notCalled(handleNewKeyStub);
          assert.notCalled(handleUseKeyStub);
          assert.notCalled(handlePurgeBeforeStub);
        });

        it('does not clear the key state while the session is running', () => {
          assert.notCalled(clearStub);
        });

        it('clears the key state when the session is stopped', async () => {
          await e2ee.stop();

          assert.calledOnce(clearStub);
        });

        it('clears the key state when the session fails', async () => {
          await e2ee.stop();
          clearStub.resetHistory();
          initializeStub.throws(new Error('MLS init failed'));

          await e2ee.start();

          assert.equal(e2ee.state, E2eeState.Failed);
          assert.calledOnce(clearStub);
        });
      });
    });

    describe('roster reconciliation', () => {
      const entry = makeRosterEntry({deviceUrl: OWN_DEVICE_URL});

      beforeEach(async () => {
        await e2ee.start();
      });

      it('applies roster additions and removals to the reconciler', () => {
        emitSession('rosterAdded', [entry]);

        assert.calledOnceWithExactly(reconciler.applyRosterAdded, [entry]);
        assert.notCalled(reconciler.applyRosterRemoved);

        emitSession('rosterRemoved', {urls: [OWN_DEVICE_URL]});

        assert.calledOnceWithExactly(reconciler.applyRosterRemoved, [OWN_DEVICE_URL]);
        assert.calledOnce(reconciler.applyRosterAdded);
      });

      it('resets the reconciler on stop', async () => {
        await e2ee.stop();

        assert.calledOnce(reconciler.reset);
      });

      it('applies roster changes from the new session after a restart', async () => {
        await e2ee.stop();
        await e2ee.start();

        emitSession('rosterAdded', [entry]);
        emitSession('rosterRemoved', {urls: [OWN_DEVICE_URL]});

        assert.calledOnce(reconciler.reset);
        assert.calledOnceWithExactly(reconciler.applyRosterAdded, [entry]);
        assert.calledOnceWithExactly(reconciler.applyRosterRemoved, [OWN_DEVICE_URL]);
      });
    });

    describe('stop', () => {
      it('is a silent no-op when E2EE was never started', async () => {
        const loggerInfoStub = sinon.stub();

        // Replace the whole logger: other specs install loggers whose methods are already sinon
        // stubs, so stubbing LoggerProxy.logger.info directly fails depending on test order.
        sinon.stub(LoggerProxy, 'logger').value({...LoggerProxy.logger, info: loggerInfoStub});

        await e2ee.stop();

        assert.equal(e2ee.state, E2eeState.Disabled);
        assert.notCalled(signalingStopStub);
        assert.notCalled(leaveStub);
        assert.notCalled(reconciler.reset);
        assert.notCalled(events.state);
        assert.notCalled(loggerInfoStub);
      });

      it('tears down the session and moves to left without reporting a failure', async () => {
        await e2ee.start();
        emitSession('joinSuccess', {securityCode: 'SEC-1'});
        resetEventSpies();

        await e2ee.stop();

        assertSessionTornDown();
        assert.equal(e2ee.state, E2eeState.Left);
        assert.isUndefined(e2ee.getSecurityCode());
        assert.calledOnceWithExactly(events.securityCode, {securityCode: undefined});
        assert.isUndefined(e2ee.getSframeCipher());
        assert.calledOnceWithExactly(events.sframeCipher, {sframeCipher: undefined});
        assert.calledOnceWithExactly(events.state, {state: E2eeState.Left});
        assert.notCalled(events.failure);
        assert.notCalled(sendBehavioralMetricStub);
      });

      it('reports media services gone when they were present', async () => {
        await e2ee.start();
        addMediaServiceToRoster();
        resetEventSpies();

        await e2ee.stop();

        assert.isFalse(e2ee.hasUntrustedMediaServices);
        assert.calledOnceWithExactly(events.mediaServices, {hasMediaServices: false});
      });

      it('does nothing when called again', async () => {
        await e2ee.start();
        await e2ee.stop();
        signalingStopStub.resetHistory();
        leaveStub.resetHistory();
        resetEventSpies();

        await e2ee.stop();

        assert.equal(e2ee.state, E2eeState.Left);
        assert.notCalled(signalingStopStub);
        assert.notCalled(leaveStub);
        assert.notCalled(events.state);
      });

      [
        {step: 'signaling.stop', fail: () => signalingStopStub.throws(new Error('stop failed'))},
        {step: 'session.off', fail: () => offStub.throws(new Error('off failed'))},
        {step: 'session.leave', fail: () => leaveStub.throws(new Error('leave failed'))},
        {
          step: 'reconciler.reset',
          fail: () => reconciler.reset.throws(new Error('reset failed')),
        },
      ].forEach(({step, fail}) => {
        it(`still completes cleanup when ${step} throws`, async () => {
          await e2ee.start();
          addMediaServiceToRoster();
          resetEventSpies();
          fail();

          await e2ee.stop();

          assert.calledOnce(signalingStopStub);
          assert.calledOnce(leaveStub);
          assert.equal(offStub.callCount, onStub.callCount);
          assert.calledOnceWithExactly(events.mediaServices, {hasMediaServices: false});
          assert.equal(e2ee.state, E2eeState.Left);
        });
      });
    });
  });
});
