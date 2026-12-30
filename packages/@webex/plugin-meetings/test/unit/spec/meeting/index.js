/*!
 * Copyright (c) 2015-2020 Cisco Systems, Inc. See LICENSE file.
 */
import {v4 as uuidv4} from 'uuid';
import 'jsdom-global/register';
import {cloneDeep, forEach, isEqual, isUndefined} from 'lodash';
import sinon from 'sinon';
import * as InternalMediaCoreModule from '@webex/internal-media-core';
import * as RemoteMediaManagerModule from '@webex/plugin-meetings/src/multistream/remoteMediaManager';
import StateMachine from 'javascript-state-machine';
import uuid from 'uuid';
import {assert, expect} from '@webex/test-helper-chai';
import {Credentials, WebexPlugin} from '@webex/webex-core';
import Support from '@webex/internal-plugin-support';
import MockWebex from '@webex/test-helper-mock-webex';
import StaticConfig from '@webex/plugin-meetings/src/common/config';
import ReconnectionNotStartedError from '@webex/plugin-meetings/src/common/errors/reconnection-not-started';
import {Defer} from '@webex/common';
import {
  FLOOR_ACTION,
  SHARE_STATUS,
  MEETING_INFO_FAILURE_REASON,
  PASSWORD_STATUS,
  EVENTS,
  EVENT_TRIGGERS,
  DESTINATION_TYPE,
  MEETING_REMOVED_REASON,
  LOCUSINFO,
  ICE_CONNECTION_TIMEOUT,
  DISPLAY_HINTS,
  SELF_POLICY,
  IP_VERSION,
  NETWORK_STATUS,
  ONLINE,
  OFFLINE,
  ROAP_OFFER_ANSWER_EXCHANGE_TIMEOUT,
  LOCUS_LLM_EVENT,
  RECORDING_STATE,
} from '@webex/plugin-meetings/src/constants';
import {
  ConnectionState,
  MediaConnectionEventNames,
  MediaCodecMimeType,
  StatsAnalyzerEventNames,
  StatsMonitorEventNames,
  Errors,
  ErrorType,
  RemoteTrackType,
  MediaType,
} from '@webex/internal-media-core';
import {LocalStreamEventNames} from '@webex/media-helpers';
import {CapabilityState, WebCapabilities} from '@webex/web-capabilities';
import EventsScope from '@webex/plugin-meetings/src/common/events/events-scope';
import Meetings, {CONSTANTS} from '@webex/plugin-meetings';
import Meeting, {ScreenShareFloorStatus} from '@webex/plugin-meetings/src/meeting';
import {E2eeState} from '@webex/plugin-meetings/src/e2ee/types';
import Members from '@webex/plugin-meetings/src/members';
import * as MembersImport from '@webex/plugin-meetings/src/members';
import Roap from '@webex/plugin-meetings/src/roap';
import MeetingRequest from '@webex/plugin-meetings/src/meeting/request';
import * as MeetingRequestImport from '@webex/plugin-meetings/src/meeting/request';
import LocusInfo from '@webex/plugin-meetings/src/locus-info';
import MediaProperties from '@webex/plugin-meetings/src/media/properties';
import MeetingUtil from '@webex/plugin-meetings/src/meeting/util';
import MembersUtil from '@webex/plugin-meetings/src/members/util';
import MeetingsUtil from '@webex/plugin-meetings/src/meetings/util';
import Media from '@webex/plugin-meetings/src/media/index';
import ReconnectionManager from '@webex/plugin-meetings/src/reconnection-manager';
import MediaUtil from '@webex/plugin-meetings/src/media/util';
import RecordingUtil from '@webex/plugin-meetings/src/recording-controller/util';
import ControlsOptionsUtil from '@webex/plugin-meetings/src/controls-options-manager/util';
import LoggerProxy from '@webex/plugin-meetings/src/common/logs/logger-proxy';
import LoggerConfig from '@webex/plugin-meetings/src/common/logs/logger-config';
import TriggerProxy from '@webex/plugin-meetings/src/common/events/trigger-proxy';
import Metrics from '@webex/plugin-meetings/src/metrics';
import BEHAVIORAL_METRICS from '@webex/plugin-meetings/src/metrics/constants';
import {MediaRequestManager} from '@webex/plugin-meetings/src/multistream/mediaRequestManager';
import * as ReceiveSlotManagerModule from '@webex/plugin-meetings/src/multistream/receiveSlotManager';
import * as SendSlotManagerModule from '@webex/plugin-meetings/src/multistream/sendSlotManager';
import {CallDiagnosticUtils} from '@webex/internal-plugin-metrics';
import * as LocusMediaRequestModule from '@webex/plugin-meetings/src/meeting/locusMediaRequest';

import CallDiagnosticLatencies from '@webex/internal-plugin-metrics/src/call-diagnostic/call-diagnostic-metrics-latencies';
import LLM, {DataChannelTokenType} from '@webex/internal-plugin-llm';
import Mercury, {Socket} from '@webex/internal-plugin-mercury';
import Breakouts from '@webex/plugin-meetings/src/breakouts';
import SimultaneousInterpretation from '@webex/plugin-meetings/src/interpretation';
import Webinar from '@webex/plugin-meetings/src/webinar';
import AIEnableRequest from '@webex/plugin-meetings/src/aiEnableRequest';
import {REACTION_RELAY_TYPES} from '../../../../src/reactions/constants';
import locus from '../fixture/locus';
import {
  UserNotJoinedError,
  MeetingNotActiveError,
  UserInLobbyError,
  AddMediaFailed,
  MediaConnectionTimedOutError,
} from '../../../../src/common/errors/webex-errors';
import WebExMeetingsErrors from '../../../../src/common/errors/webex-meetings-error';
import ParameterError from '../../../../src/common/errors/parameter';
import PasswordError from '../../../../src/common/errors/password-error';
import CaptchaError from '../../../../src/common/errors/captcha-error';
import PermissionError from '../../../../src/common/errors/permission';
import JoinWebinarError from '../../../../src/common/errors/join-webinar-error';
import IntentToJoinError from '../../../../src/common/errors/intent-to-join';
import MultistreamNotSupportedError from '../../../../src/common/errors/multistream-not-supported-error';
import {SdpResponseTimeoutError} from '@webex/plugin-meetings/src/common/errors/webex-errors';
import testUtils from '../../../utils/testUtils';
import {
  MeetingInfoV2CaptchaError,
  MeetingInfoV2PasswordError,
  MeetingInfoV2PolicyError,
  MeetingInfoV2JoinWebinarError,
  MeetingInfoV2JoinForbiddenError,
} from '../../../../src/meeting-info/meeting-info-v2';
import {
  DTLS_HANDSHAKE_FAILED_CLIENT_CODE,
  ICE_FAILED_WITHOUT_TURN_TLS_CLIENT_CODE,
  ICE_AND_REACHABILITY_FAILED_CLIENT_CODE,
  ICE_FAILED_WITH_TURN_TLS_CLIENT_CODE,
  ICE_FAILURE_CLIENT_CODE,
  MISSING_ROAP_ANSWER_CLIENT_CODE,
} from '@webex/internal-plugin-metrics/src/call-diagnostic/config';
import CallDiagnosticMetrics from '@webex/internal-plugin-metrics/src/call-diagnostic/call-diagnostic-metrics';
import {ERROR_DESCRIPTIONS} from '@webex/internal-plugin-metrics/src/call-diagnostic/config';
import MeetingCollection from '@webex/plugin-meetings/src/meetings/collection';

import {EVENT_TRIGGERS as VOICEAEVENTS, VoiceaChannel} from '@webex/internal-plugin-voicea';
import {createBrbState} from '@webex/plugin-meetings/src/meeting/brbState';
import JoinForbiddenError from '../../../../src/common/errors/join-forbidden-error';
import {EventEmitter} from 'stream';
describe('plugin-meetings', () => {
  const logger = {
    info: () => {},
    log: () => {},
    error: () => {},
    warn: () => {},
    trace: () => {},
    debug: () => {},
  };

  let fakeClock;

  beforeEach(() => {
    sinon.stub(Metrics, 'sendBehavioralMetric');
    fakeClock = sinon.useFakeTimers();
  });
  afterEach(() => {
    sinon.restore();
    fakeClock.restore();
  });

  before(() => {
    const MediaStream = {
      getVideoTracks: () => [
        {
          applyConstraints: () => {},
        },
      ],
    };

    Object.defineProperty(global.window.navigator, 'mediaDevices', {
      writable: true,
      value: {
        getDisplayMedia: sinon.stub().returns(Promise.resolve(MediaStream)),
        enumerateDevices: sinon.stub().returns(
          Promise.resolve([
            {
              deviceId: '',
              kind: 'audioinput',
              label: '',
              groupId: '29d9339cc77bffdd24cb69ee80f6d3200481099bcd0f29267558672de0430777',
            },
            {
              deviceId: '',
              kind: 'videoinput',
              label: '',
              groupId: '08d4f8200e7e4a3425ecf75b7edea9ae4acd934019f2a52217554bcc8e46604d',
            },
            {
              deviceId: '',
              kind: 'audiooutput',
              label: '',
              groupId: '29d9339cc77bffdd24cb69ee80f6d3200481099bcd0f29267558672de0430777',
            },
          ])
        ),
        getSupportedConstraints: sinon.stub().returns({
          sampleRate: true,
        }),
      },
    });

    Object.defineProperty(global.window.navigator, 'permissions', {
      writable: true,
      value: {
        query: sinon.stub().callsFake(async (arg) => {
          return {state: 'granted', name: arg.name};
        }),
      },
    });

    Object.defineProperty(global.window, 'MediaStream', {
      writable: true,
      value: MediaStream,
    });
    LoggerConfig.set({verboseEvents: true, enable: false});
    LoggerProxy.set(logger);
  });

  let webex;
  let meeting;
  let uuid1;
  let uuid2;
  let uuid3;
  let uuid4;
  let url1;
  let url2;
  let test1;
  let test2;
  let test3;
  let test4;
  let testDestination;
  let membersSpy;
  let meetingRequestSpy;
  let correlationId;
  let isoLocalClientMeetingJoinTime;
  let uploadEvent;

  beforeEach(() => {
    webex = new MockWebex({
      children: {
        meetings: Meetings,
        credentials: Credentials,
        support: Support,
        llm: LLM,
        mercury: Mercury,
      },
      config: {
        credentials: {
          client_id: 'mock-client-id',
        },
        meetings: {
          assetsBaseUrl: '/assets/plugin-meetings/',
          reconnection: {
            enabled: false,
          },
          mediaSettings: {},
          metrics: {},
          stats: {},
          experimental: {enableUnifiedMeetings: true},
          degradationPreferences: {maxMacroblocksLimit: 8192},
        },
        metrics: {
          type: ['behavioral'],
        },
      },
    });

    webex.internal.newMetrics.callDiagnosticMetrics.clearErrorCache = sinon.stub();
    webex.internal.newMetrics.callDiagnosticMetrics.clearEventLimitsForCorrelationId = sinon.stub();
    webex.internal.support.submitLogs = sinon.stub().returns(Promise.resolve());
    webex.internal.services = {get: sinon.stub().returns('locus-url')};
    webex.credentials.getOrgId = sinon.stub().returns('fake-org-id');
    webex.internal.metrics.submitClientMetrics = sinon.stub().returns(Promise.resolve());
    webex.meetings.uploadLogs = sinon.stub().returns(Promise.resolve());
    webex.meetings.reachability = {
      isAnyPublicClusterReachable: sinon.stub().resolves(true),
      isAnyClusterReachableViaProtocol: sinon.stub().resolves(false),
      getReachabilityResults: sinon.stub().resolves(undefined),
      getReachabilityMetrics: sinon.stub().resolves({}),
      stopReachability: sinon.stub(),
      isSubnetReachable: sinon.stub().returns(true),
    };
    webex.internal.llm.resolveSessionOwnership = sinon
      .stub()
      .callsFake((ownerMeetingId, sessionId) => {
        const currentOwner = webex.internal.llm.getOwnerMeetingId
          ? webex.internal.llm.getOwnerMeetingId(sessionId)
          : undefined;
        const canAssertOwnership = !!ownerMeetingId;

        return {
          currentOwner,
          canAssertOwnership,
          isOwner: !currentOwner || !canAssertOwnership || currentOwner === ownerMeetingId,
        };
      });
    webex.internal.llm.isDataChannelTokenEnabled = sinon.stub().resolves(false);
    webex.internal.llm.on = sinon.stub();
    // Factory pattern: createChannel returns a mock channel
    webex.internal.llm.createChannel = sinon.stub().callsFake(() => ({
      registerAndConnect: sinon.stub().resolves({}),
      disconnect: sinon.stub().resolves(),
      isConnected: sinon.stub().returns(false),
      isConnecting: sinon.stub().returns(false),
      isRegistrationRetryStopped: sinon.stub().returns(false),
      getLocusUrl: sinon.stub().returns(undefined),
      getDatachannelUrl: sinon.stub().returns(undefined),
      getDatachannelToken: sinon.stub().returns(undefined),
      setDatachannelToken: sinon.stub(),
      getBinding: sinon.stub().returns(undefined),
      setRefreshHandler: sinon.stub(),
      on: sinon.stub(),
      off: sinon.stub(),
    }));
    webex.internal.voicea.announce = sinon.stub();
    // Factory pattern: createChannel returns a mock voicea channel
    webex.internal.voicea.createChannel = sinon.stub().callsFake(() => ({
      on: sinon.stub(),
      off: sinon.stub(),
      onSpokenLanguageUpdate: sinon.stub(),
      onCaptionServiceIdUpdate: sinon.stub(),
      requestLanguage: sinon.stub(),
      setSpokenLanguage: sinon.stub(),
      turnOnCaptions: sinon.stub().resolves(),
      listenToEvents: sinon.stub(),
      deregisterEvents: sinon.stub(),
      getIsCaptionBoxOn: sinon.stub().returns(false),
      updateSubchannelSubscriptions: sinon.stub(),
      switchLLMChannel: sinon.stub().resolves(),
    }));
    webex.internal.newMetrics.callDiagnosticLatencies = new CallDiagnosticLatencies(
      {},
      {parent: webex}
    );
    membersSpy = sinon.spy(MembersImport, 'default');
    meetingRequestSpy = sinon.spy(MeetingRequestImport, 'default');

    sinon.stub(TriggerProxy, 'trigger').returns(true);
    Metrics.initialSetup(webex);
    MediaUtil.createMediaStream = sinon.stub().callsFake((tracks) => {
      return {
        getTracks: () => tracks,
      };
    });

    uuid1 = uuid.v4();
    uuid2 = uuid.v4();
    uuid3 = uuid.v4();
    uuid4 = uuid.v4();
    url1 = `https://example.com/${uuid.v4()}`;
    url2 = `https://example2.com/${uuid.v4()}`;
    test1 = `test-${uuid.v4()}`;
    test2 = `test2-${uuid.v4()}`;
    test3 = `test3-${uuid.v4()}`;
    test4 = `test4-${uuid.v4()}`;
    testDestination = `testDestination-${uuid.v4()}`;
    correlationId = uuid.v4();
    uploadEvent = new EventEmitter();
    uploadEvent.addListener('progress', () => {});

    meeting = new Meeting(
      {
        userId: uuid1,
        resource: uuid2,
        deviceUrl: uuid3,
        locus: {url: url1},
        destination: testDestination,
        destinationType: DESTINATION_TYPE.MEETING_ID,
        correlationId,
        selfId: uuid1,
      },
      {
        parent: webex,
      }
    );

    meeting.members.selfId = uuid1;
    meeting.selfId = uuid1;
  });

  describe('meeting index', () => {
    /**
     * Creates a mock LLM channel with sensible defaults that can be overridden.
     * @param {Object} overrides - Properties to override on the mock channel
     * @returns {Object} Mock channel object with sinon stubs
     */
    const createMockLLMChannel = (overrides = {}) => ({
      registerAndConnect: sinon.stub().resolves({}),
      disconnect: sinon.stub().resolves(),
      isConnected: sinon.stub().returns(false),
      isConnecting: sinon.stub().returns(false),
      isRegistrationRetryStopped: sinon.stub().returns(false),
      getLocusUrl: sinon.stub().returns(undefined),
      getDatachannelUrl: sinon.stub().returns(undefined),
      getDatachannelToken: sinon.stub().returns(undefined),
      setDatachannelToken: sinon.stub(),
      getBinding: sinon.stub().returns(undefined),
      setRefreshHandler: sinon.stub(),
      on: sinon.stub(),
      off: sinon.stub(),
      ...overrides,
    });

    describe('Meeting.trustState', () => {
      const createMeetingWithTrustState = ({
        joined = true,
        isV2E2EEncrypted = false,
        isBestEffortE2EEncryption = false,
        state = E2eeState.Disabled,
        hasUntrustedMediaServices = false,
      } = {}) => {
        const e2ee = new EventEmitter();

        e2ee.state = state;
        e2ee.hasUntrustedMediaServices = hasUntrustedMediaServices;
        const meetingWithE2ee = new Meeting(
          {
            userId: uuid1,
            resource: uuid2,
            deviceUrl: uuid3,
            locus: {url: url1},
            destination: testDestination,
            destinationType: DESTINATION_TYPE.MEETING_ID,
            correlationId,
            selfId: uuid1,
            e2eeManager: {createE2eeController: sinon.stub().returns(e2ee)},
          },
          {parent: webex}
        );

        meetingWithE2ee.locusInfo.info = {isV2E2EEncrypted, isBestEffortE2EEncryption};
        if (joined) {
          meetingWithE2ee.joinedWith = {state: 'JOINED'};
        }

        return meetingWithE2ee;
      };

      [
        {
          description: 'is undefined before we join Locus, even when MLS has failed',
          options: {joined: false, isV2E2EEncrypted: true, state: E2eeState.Failed},
          expected: undefined,
        },
        {
          description: 'is undefined before we join Locus (not e2ee meeting)',
          options: {joined: false, isV2E2EEncrypted: false},
          expected: undefined,
        },
        {
          description: 'is strong for a non-E2EE meeting with MLS disabled',
          options: {isV2E2EEncrypted: false, isBestEffortE2EEncryption: false},
          expected: 'strong',
        },
        {
          description: 'is strong for an adaptive meeting that has not joined MLS',
          options: {isV2E2EEncrypted: true, isBestEffortE2EEncryption: true},
          expected: 'adaptiveStrong',
        },
        {
          description: 'is calculating while MLS initializes for a strict E2EE meeting',
          options: {isV2E2EEncrypted: true, state: E2eeState.Initializing},
          expected: 'calculating',
        },
        {
          description: 'is calculating while MLS joins an adaptive E2EE meeting',
          options: {
            isV2E2EEncrypted: true,
            isBestEffortE2EEncryption: true,
            state: E2eeState.Joining,
          },
          expected: 'calculating',
        },
        {
          description: 'is zeroTrust after a strict E2EE meeting joins MLS without untrusted media services',
          options: {isV2E2EEncrypted: true, state: E2eeState.Joined},
          expected: 'zeroTrust',
        },
        {
          description:
            'is adaptiveZeroTrust after an adaptive E2EE meeting joins MLS without untrusted media services',
          options: {
            isV2E2EEncrypted: true,
            isBestEffortE2EEncryption: true,
            state: E2eeState.Joined,
          },
          expected: 'adaptiveZeroTrust',
        },
        {
          description: 'is strong when an E2EE meeting has untrusted media services',
          options: {
            isV2E2EEncrypted: true,
            state: E2eeState.Joined,
            hasUntrustedMediaServices: true,
          },
          expected: 'strong',
        },
        {
          description: 'is adaptiveStrong when an adaptive E2EE meeting has untrusted media services',
          options: {
            isV2E2EEncrypted: true,
            isBestEffortE2EEncryption: true,
            state: E2eeState.Joined,
            hasUntrustedMediaServices: true,
          },
          expected: 'adaptiveStrong',
        },
        {
          description: 'is strong when MLS is joined but the meeting is not marked E2EE', // this shouldn't ever happen in real life
          options: {isV2E2EEncrypted: false, state: E2eeState.Joined},
          expected: 'strong',
        },
        {
          description: 'is failed when MLS fails in a strict E2EE meeting',
          options: {isV2E2EEncrypted: true, state: E2eeState.Failed},
          expected: 'failed',
        },
        {
          description: 'is failed when MLS fails in an adaptive E2EE meeting',
          options: {
            isV2E2EEncrypted: true,
            isBestEffortE2EEncryption: true,
            state: E2eeState.Failed,
          },
          expected: 'failed',
        },
        {
          description: 'is strong after MLS leaves an E2EE meeting',
          options: {isV2E2EEncrypted: true, state: E2eeState.Left},
          expected: 'strong',
        },
        {
          description: 'is adaptiveStrong after MLS is evicted from an adaptive E2EE meeting',
          options: {
            isV2E2EEncrypted: true,
            isBestEffortE2EEncryption: true,
            state: E2eeState.Evicted,
          },
          expected: 'adaptiveStrong',
        },
      ].forEach(({description, options, expected}) => {
        it(description, () => {
          const meetingWithE2ee = createMeetingWithTrustState(options);

          assert.equal(meetingWithE2ee.trustState, expected);
        });
      });

      [
        {
          description: 'non-E2EE',
          info: {},
          e2eeState: E2eeState.Disabled,
          expectedTrustStates: ['strong'],
        },
        {
          description: 'strict E2EE',
          info: {isV2E2EEncrypted: true},
          e2eeState: E2eeState.Initializing,
          expectedTrustStates: ['calculating', 'zeroTrust'],
        },
        {
          description: 'best-effort E2EE',
          info: {isV2E2EEncrypted: true, isBestEffortE2EEncryption: true},
          e2eeState: E2eeState.Initializing,
          expectedTrustStates: ['calculating', 'adaptiveZeroTrust'],
        },
      ].forEach(({description, info, e2eeState, expectedTrustStates}) => {
        it(`emits trust updates for ${description} joins via Locus updateSelf`, () => {
          TriggerProxy.trigger.restore();
          const e2ee = new EventEmitter();

          e2ee.state = e2eeState;
          e2ee.start = sinon.stub().resolves();
          const meetingWithE2ee = new Meeting(
            {
              userId: uuid1,
              resource: uuid2,
              deviceUrl: uuid3,
              locus: {url: url1},
              destination: testDestination,
              destinationType: DESTINATION_TYPE.MEETING_ID,
              correlationId,
              selfId: uuid1,
              e2eeManager: {createE2eeController: sinon.stub().returns(e2ee)},
            },
            {parent: webex}
          );
          const listener = sinon.spy();
          const self = (state) => ({
            id: uuid1,
            identity: uuid1,
            state,
            devices: [{url: uuid3, state, mediaSessions: []}],
            status: {audioStatus: 'UNKNOWN', videoStatus: 'UNKNOWN'},
            controls: {audio: {}, role: {roles: []}},
          });

          webex.internal.device.url = uuid3;
          meetingWithE2ee.locusInfo.info = info;
          sinon.stub(meetingWithE2ee.members, 'locusSelfUpdate');
          sinon.stub(meetingWithE2ee, 'pstnUpdate');
          sinon.stub(meetingWithE2ee, 'requestScreenShareFloorIfPending');
          meetingWithE2ee.locusInfo.updateSelf(self('LEFT'));
          meetingWithE2ee.on(EVENT_TRIGGERS.MEETING_TRUST_STATE_CHANGED, listener);

          meetingWithE2ee.locusInfo.updateSelf(self('JOINED'));

          assert.equal(meetingWithE2ee.joinedWith.state, 'JOINED');
          assert.equal(meetingWithE2ee.trustState, expectedTrustStates[0]);

          if (expectedTrustStates.length > 1) {
            e2ee.state = E2eeState.Joined;
            e2ee.emit(EVENT_TRIGGERS.MEETING_E2EE_STATE_CHANGED, {state: E2eeState.Joined});
          }

          assert.equal(
            meetingWithE2ee.trustState,
            expectedTrustStates[expectedTrustStates.length - 1]
          );
          assert.callCount(listener, expectedTrustStates.length);
          expectedTrustStates.forEach((trustState, index) => {
            assert.calledWithExactly(listener.getCall(index), {trustState});
          });
        });
      });
    });

    describe('Public Api Contract', () => {
      describe('#constructor', () => {
        it('forwards E2EE controller events', () => {
          TriggerProxy.trigger.restore();
          const e2ee = new EventEmitter();
          const e2eeManager = {createE2eeController: sinon.stub().returns(e2ee)};
          const meetingWithE2ee = new Meeting(
            {
              userId: uuid1,
              resource: uuid2,
              deviceUrl: uuid3,
              locus: {url: url1},
              destination: testDestination,
              destinationType: DESTINATION_TYPE.MEETING_ID,
              correlationId,
              selfId: uuid1,
              e2eeManager,
            },
            {parent: webex}
          );

          const events = [
            [EVENT_TRIGGERS.MEETING_E2EE_SECURITY_CODE_UPDATED, {securityCode: 'SEC'}],
            [EVENT_TRIGGERS.MEETING_E2EE_STATE_CHANGED, {state: E2eeState.Joined}],
            [EVENT_TRIGGERS.MEETING_E2EE_MEDIA_SERVICES_CHANGED, {hasMediaServices: true}],
            [EVENT_TRIGGERS.MEETING_E2EE_FAILURE, {reason: 'joinFailure'}],
          ];

          events.forEach(([event, payload]) => {
            const listener = sinon.spy();

            meetingWithE2ee.on(event, listener);
            e2ee.emit(event, payload);
            assert.calledOnceWithExactly(listener, payload);
          });
        });

        it('provides the current meeting context to the E2EE controller', () => {
          TriggerProxy.trigger.restore();
          const e2ee = new EventEmitter();
          const e2eeManager = {createE2eeController: sinon.stub().returns(e2ee)};
          const meetingWithE2ee = new Meeting(
            {
              userId: uuid1,
              resource: uuid2,
              deviceUrl: uuid3,
              locus: {url: url1},
              destination: testDestination,
              destinationType: DESTINATION_TYPE.MEETING_ID,
              correlationId,
              selfId: uuid1,
              e2eeManager,
            },
            {parent: webex}
          );
          const e2eeContext = e2eeManager.createE2eeController.firstCall.args[0];

          assert.strictEqual(e2eeContext.members, meetingWithE2ee.members);
          assert.strictEqual(e2eeContext.getCorrelationId(), meetingWithE2ee.correlationId);
          assert.strictEqual(e2eeContext.getLocusInfo(), meetingWithE2ee.locusInfo);
          assert.strictEqual(e2eeContext.getLlmChannel(), meetingWithE2ee.llmChannel);

          meetingWithE2ee.correlationId = 'updated-correlation-id';
          const updatedLocusInfo = {url: 'https://locus.example.com/updated'};
          const updatedLlmChannel = createMockLLMChannel();
          meetingWithE2ee.locusInfo = updatedLocusInfo;
          meetingWithE2ee.llmChannel = updatedLlmChannel;

          assert.strictEqual(e2eeContext.getCorrelationId(), 'updated-correlation-id');
          assert.strictEqual(e2eeContext.getLocusInfo(), updatedLocusInfo);
          assert.strictEqual(e2eeContext.getLlmChannel(), updatedLlmChannel);
        });

        it('starts E2EE only when the current WDM device joins', () => {
          TriggerProxy.trigger.restore();
          const e2ee = new EventEmitter();

          e2ee.start = sinon.stub().resolves();
          const meetingWithE2ee = new Meeting(
            {
              userId: uuid1,
              resource: uuid2,
              deviceUrl: uuid3,
              locus: {url: url1},
              destination: testDestination,
              destinationType: DESTINATION_TYPE.MEETING_ID,
              correlationId,
              selfId: uuid1,
              e2eeManager: {createE2eeController: sinon.stub().returns(e2ee)},
            },
            {parent: webex}
          );

          sinon.stub(meetingWithE2ee.members, 'locusSelfUpdate');
          sinon.stub(meetingWithE2ee, 'pstnUpdate');
          sinon.stub(meetingWithE2ee, 'requestScreenShareFloorIfPending');

          meetingWithE2ee.locusInfo.emitScoped({}, EVENTS.LOCUS_INFO_UPDATE_SELF, {
            oldSelf: {state: 'JOINED'},
            newSelf: {
              state: 'JOINED',
              joinedWith: {url: uuid4, state: 'JOINED'},
            },
          });

          assert.notCalled(e2ee.start);

          meetingWithE2ee.locusInfo.emitScoped({}, EVENTS.LOCUS_INFO_UPDATE_SELF, {
            oldSelf: {state: 'JOINED', joinedWith: {url: uuid3, state: 'LEFT'}},
            newSelf: {state: 'JOINED', joinedWith: {url: uuid3, state: 'JOINED'}},
          });

          assert.calledOnce(e2ee.start);
        });

        it('stops E2EE when the current WDM device is moved back to lobby', () => {
          TriggerProxy.trigger.restore();
          const e2ee = new EventEmitter();

          e2ee.stop = sinon.stub().resolves();
          const meetingWithE2ee = new Meeting(
            {
              userId: uuid1,
              resource: uuid2,
              deviceUrl: uuid3,
              locus: {url: url1},
              destination: testDestination,
              destinationType: DESTINATION_TYPE.MEETING_ID,
              correlationId,
              selfId: uuid1,
              e2eeManager: {createE2eeController: sinon.stub().returns(e2ee)},
            },
            {parent: webex}
          );

          sinon.stub(meetingWithE2ee.members, 'locusSelfUpdate');
          sinon.stub(meetingWithE2ee, 'pstnUpdate');
          sinon.stub(meetingWithE2ee, 'requestScreenShareFloorIfPending');

          // Already unadmitted -> still unadmitted: not an entering-lobby edge, so do not stop.
          meetingWithE2ee.locusInfo.emitScoped({}, EVENTS.LOCUS_INFO_UPDATE_SELF, {
            oldSelf: {isUserUnadmitted: true},
            newSelf: {isUserUnadmitted: true},
          });

          assert.notCalled(e2ee.stop);

          // Admitted -> still admitted: not a lobby transition, so do not stop.
          meetingWithE2ee.locusInfo.emitScoped({}, EVENTS.LOCUS_INFO_UPDATE_SELF, {
            oldSelf: {isUserUnadmitted: false},
            newSelf: {isUserUnadmitted: false},
          });

          assert.notCalled(e2ee.stop);

          // Unadmitted -> admitted (host admits from lobby): the inverse edge must not stop E2EE.
          meetingWithE2ee.locusInfo.emitScoped({}, EVENTS.LOCUS_INFO_UPDATE_SELF, {
            oldSelf: {isUserUnadmitted: true},
            newSelf: {isUserUnadmitted: false},
          });

          assert.notCalled(e2ee.stop);

          // Admitted -> moved back to lobby: leave the MLS group. The controller self-guards when
          // E2EE was never started, so the listener calls stop() unconditionally on this edge.
          meetingWithE2ee.locusInfo.emitScoped({}, EVENTS.LOCUS_INFO_UPDATE_SELF, {
            oldSelf: {isUserUnadmitted: false},
            newSelf: {isUserUnadmitted: true},
          });

          assert.calledOnce(e2ee.stop);
        });

        it('stops E2EE when the current WDM device leaves the joined state', () => {
          TriggerProxy.trigger.restore();
          const e2ee = new EventEmitter();

          e2ee.stop = sinon.stub().resolves();
          const meetingWithE2ee = new Meeting(
            {
              userId: uuid1,
              resource: uuid2,
              deviceUrl: uuid3,
              locus: {url: url1},
              destination: testDestination,
              destinationType: DESTINATION_TYPE.MEETING_ID,
              correlationId,
              selfId: uuid1,
              e2eeManager: {createE2eeController: sinon.stub().returns(e2ee)},
            },
            {parent: webex}
          );

          sinon.stub(meetingWithE2ee.members, 'locusSelfUpdate');
          sinon.stub(meetingWithE2ee, 'pstnUpdate');
          sinon.stub(meetingWithE2ee, 'requestScreenShareFloorIfPending');

          meetingWithE2ee.locusInfo.emitScoped({}, EVENTS.LOCUS_INFO_UPDATE_SELF, {
            oldSelf: {joinedWith: {url: uuid3, state: 'JOINED'}},
            newSelf: {joinedWith: {url: uuid3, state: 'LEFT'}},
          });

          assert.calledOnce(e2ee.stop);
        });

        it('emits trust state changes caused by Locus and E2EE updates', () => {
          TriggerProxy.trigger.restore();
          const e2ee = new EventEmitter();

          e2ee.state = E2eeState.Initializing;
          e2ee.hasUntrustedMediaServices = false;
          e2ee.start = sinon.stub().resolves();
          e2ee.stop = sinon.stub().resolves();
          const meetingWithE2ee = new Meeting(
            {
              userId: uuid1,
              resource: uuid2,
              deviceUrl: uuid3,
              locus: {url: url1},
              destination: testDestination,
              destinationType: DESTINATION_TYPE.MEETING_ID,
              correlationId,
              selfId: uuid1,
              e2eeManager: {createE2eeController: sinon.stub().returns(e2ee)},
            },
            {parent: webex}
          );
          const listener = sinon.spy();

          assert.equal(EVENT_TRIGGERS.MEETING_TRUST_STATE_CHANGED, 'meeting:trustStateChanged');
          meetingWithE2ee.on(EVENT_TRIGGERS.MEETING_TRUST_STATE_CHANGED, listener);
          // E2EE meeting info alone does not produce a trust state until this device joins.
          meetingWithE2ee.locusInfo.info = {isV2E2EEncrypted: true};
          meetingWithE2ee.locusInfo.emitScoped({}, LOCUSINFO.EVENTS.MEETING_INFO_UPDATED, {
            isInitializing: false,
          });

          assert.isUndefined(meetingWithE2ee.trustState);
          assert.notCalled(listener);

          // This device joins while aggregate self.state stays JOINED; trust depends on joinedWith.
          meetingWithE2ee.joinedWith = {state: 'JOINED'};
          meetingWithE2ee.locusInfo.emitScoped({}, EVENTS.LOCUS_INFO_UPDATE_SELF, {
            oldSelf: {state: 'JOINED', joinedWith: {url: uuid3, state: 'NOT_JOINED'}},
            newSelf: {state: 'JOINED', joinedWith: {url: uuid3, state: 'JOINED'}},
          });

          assert.equal(meetingWithE2ee.trustState, 'calculating');
          assert.calledOnce(listener);
          assert.calledWithExactly(listener.getCall(0), {trustState: 'calculating'});

          // No trust-state input changed, so a duplicate self update must not emit again.
          meetingWithE2ee.locusInfo.emitScoped({}, EVENTS.LOCUS_INFO_UPDATE_SELF, {
            oldSelf: {state: 'JOINED', joinedWith: {url: uuid3, state: 'JOINED'}},
            newSelf: {state: 'JOINED', joinedWith: {url: uuid3, state: 'JOINED'}},
          });
          assert.calledOnce(listener);

          // MLS joining changes the trust state from calculating to zeroTrust.
          e2ee.state = E2eeState.Joined;
          e2ee.emit(EVENT_TRIGGERS.MEETING_E2EE_STATE_CHANGED, {state: E2eeState.Joined});

          assert.equal(meetingWithE2ee.trustState, 'zeroTrust');
          assert.calledTwice(listener);
          assert.calledWithExactly(listener.getCall(1), {trustState: 'zeroTrust'});

          // An untrusted media service downgrades zeroTrust to strong.
          e2ee.hasUntrustedMediaServices = true;
          e2ee.emit(EVENT_TRIGGERS.MEETING_E2EE_MEDIA_SERVICES_CHANGED, {hasMediaServices: true});

          assert.equal(meetingWithE2ee.trustState, 'strong');
          assert.calledThrice(listener);
          assert.calledWithExactly(listener.getCall(2), {trustState: 'strong'});

          // Locus enables best-effort encryption; the untrusted service keeps trust at adaptiveStrong.
          // (in real life best-effort encryption is not something that changes dynamically)
          meetingWithE2ee.locusInfo.info = {
            isV2E2EEncrypted: true,
            isBestEffortE2EEncryption: true,
          };
          meetingWithE2ee.locusInfo.emitScoped(
            {},
            LOCUSINFO.EVENTS.MEETING_INFO_UPDATED,
            {isInitializing: false}
          );

          assert.equal(meetingWithE2ee.trustState, 'adaptiveStrong');
          assert.calledWithExactly(listener.getCall(3), {trustState: 'adaptiveStrong'});

          // Removing the untrusted service restores the adaptive zero-trust state.
          e2ee.hasUntrustedMediaServices = false;
          e2ee.emit(EVENT_TRIGGERS.MEETING_E2EE_MEDIA_SERVICES_CHANGED, {hasMediaServices: false});

          assert.equal(meetingWithE2ee.trustState, 'adaptiveZeroTrust');
          assert.calledWithExactly(listener.getCall(4), {trustState: 'adaptiveZeroTrust'});

          // MLS failure takes precedence over the adaptive trust calculation.
          e2ee.state = E2eeState.Failed;
          e2ee.emit(EVENT_TRIGGERS.MEETING_E2EE_STATE_CHANGED, {state: E2eeState.Failed});

          assert.equal(meetingWithE2ee.trustState, 'failed');
          assert.calledWithExactly(listener.getCall(5), {trustState: 'failed'});

          // This device leaves while aggregate self.state remains JOINED.
          meetingWithE2ee.joinedWith = {state: 'LEFT'};
          meetingWithE2ee.locusInfo.emitScoped({}, EVENTS.LOCUS_INFO_UPDATE_SELF, {
            oldSelf: {state: 'JOINED', joinedWith: {url: uuid3, state: 'JOINED'}},
            newSelf: {state: 'JOINED', joinedWith: {url: uuid3, state: 'LEFT'}},
          });

          assert.isUndefined(meetingWithE2ee.trustState);
          assert.calledWithExactly(listener.getCall(6), {trustState: undefined});

          // The unchanged left state leaves trustState undefined without another event.
          meetingWithE2ee.locusInfo.emitScoped({}, EVENTS.LOCUS_INFO_UPDATE_SELF, {
            oldSelf: {state: 'JOINED', joinedWith: {url: uuid3, state: 'LEFT'}},
            newSelf: {state: 'JOINED', joinedWith: {url: uuid3, state: 'LEFT'}},
          });
          assert.callCount(listener, 7);
        });

        it('reports MLS failure while joined and is undefined after leaving', () => {
          const e2ee = new EventEmitter();

          e2ee.state = E2eeState.Joining;
          const meetingWithE2ee = new Meeting(
            {
              userId: uuid1,
              resource: uuid2,
              deviceUrl: uuid3,
              locus: {url: url1},
              destination: testDestination,
              destinationType: DESTINATION_TYPE.MEETING_ID,
              correlationId,
              selfId: uuid1,
              e2eeManager: {createE2eeController: sinon.stub().returns(e2ee)},
            },
            {parent: webex}
          );
          meetingWithE2ee.locusInfo.info = {isV2E2EEncrypted: true};

          assert.isUndefined(meetingWithE2ee.trustState);

          meetingWithE2ee.joinedWith = {state: 'JOINED'};
          assert.equal(meetingWithE2ee.trustState, 'calculating');

          e2ee.state = E2eeState.Failed;
          e2ee.emit(EVENT_TRIGGERS.MEETING_E2EE_STATE_CHANGED, {state: E2eeState.Failed});
          assert.equal(meetingWithE2ee.trustState, 'failed');

          meetingWithE2ee.joinedWith = {state: 'NOT_JOINED'};
          assert.isUndefined(meetingWithE2ee.trustState);
        });

        it('should have created a meeting object with public properties', () => {
          assert.exists(meeting);
          assert.exists(meeting.webex);
          assert.exists(meeting.options);
          assert.exists(meeting.attrs);
          assert.exists(meeting.id);
          assert.exists(meeting.correlationId);
          assert.equal(meeting.userId, uuid1);
          assert.equal(meeting.resource, uuid2);
          assert.equal(meeting.deviceUrl, uuid3);
          assert.equal(meeting.correlationId, correlationId);
          assert.deepEqual(meeting.callStateForMetrics, {correlationId, sessionCorrelationId: ''});
          assert.deepEqual(meeting.meetingInfo, {});
          assert.instanceOf(meeting.members, Members);
          assert.calledOnceWithExactly(
            membersSpy,
            {
              locusUrl: meeting.locusUrl,
              receiveSlotManager: meeting.receiveSlotManager,
              mediaRequestManagers: meeting.mediaRequestManagers,
              meeting,
            },
            {parent: meeting.webex}
          );
          assert.instanceOf(meeting.roap, Roap);
          assert.instanceOf(meeting.reconnectionManager, ReconnectionManager);
          assert.isNull(meeting.audio);
          assert.isNull(meeting.video);
          assert.instanceOf(meeting.meetingFiniteStateMachine, StateMachine);
          assert.isNull(meeting.conversationUrl);
          assert.equal(meeting.locusUrl, url1);
          assert.isNull(meeting.sipUri);
          assert.isNull(meeting.partner);
          assert.isNull(meeting.type);
          assert.isNull(meeting.owner);
          assert.isUndefined(meeting.isoLocalClientMeetingJoinTime);
          assert.isNull(meeting.hostId);
          assert.isNull(meeting.policy);
          assert.instanceOf(meeting.meetingRequest, MeetingRequest);
          assert.calledOnceWithExactly(
            meetingRequestSpy,
            {
              meeting,
            },
            {parent: meeting.webex}
          );
          assert.instanceOf(meeting.locusInfo, LocusInfo);
          assert.equal(meeting.fetchMeetingInfoTimeoutId, undefined);
          assert.instanceOf(meeting.mediaProperties, MediaProperties);
          assert.equal(meeting.passwordStatus, PASSWORD_STATUS.UNKNOWN);
          assert.equal(meeting.requiredCaptcha, null);
          assert.equal(meeting.meetingInfoFailureReason, undefined);
          assert.equal(meeting.destination, testDestination);
          assert.equal(meeting.destinationType, DESTINATION_TYPE.MEETING_ID);
          assert.instanceOf(meeting.breakouts, Breakouts);
          assert.instanceOf(meeting.simultaneousInterpretation, SimultaneousInterpretation);
          assert.instanceOf(meeting.webinar, Webinar);
          assert.instanceOf(meeting.aiEnableRequest, AIEnableRequest);
        });

        it('should call the callback with the meeting that has id already set', () => {
          let meetingIdFromCallback;
          // check that the meeting id is already set correctly at the time when the callback is called
          const meetingCreationCallback = sinon.stub().callsFake((meeting) => {
            meetingIdFromCallback = meeting.id;
          });

          meeting = new Meeting(
            {
              userId: uuid1,
              resource: uuid2,
              deviceUrl: uuid3,
              locus: {url: url1},
              destination: testDestination,
              destinationType: DESTINATION_TYPE.MEETING_ID,
              correlationId,
              selfId: uuid1,
            },
            {
              parent: webex,
            },
            meetingCreationCallback
          );
          assert.exists(meeting.id);
          assert.calledOnceWithExactly(meetingCreationCallback, meeting);
          assert.equal(meeting.id, meetingIdFromCallback);
        });

        it('creates MediaRequestManager instances', () => {
          assert.instanceOf(meeting.mediaRequestManagers.audio, MediaRequestManager);
          assert.instanceOf(meeting.mediaRequestManagers.video, MediaRequestManager);
          assert.instanceOf(meeting.mediaRequestManagers.screenShareAudio, MediaRequestManager);
          assert.instanceOf(meeting.mediaRequestManagers.screenShareVideo, MediaRequestManager);
        });

        it('getIngressPayloadType on webrtcMediaConnection is invoked for H264 when sending multistream video requests', () => {
          const getIngressPayloadType = sinon.stub().returns(97);

          meeting.isMultistream = true;
          meeting.mediaProperties.webrtcMediaConnection = {
            getIngressPayloadType,
            requestMedia: sinon.stub(),
          };

          const fakeReceiveSlot = {
            on: sinon.stub(),
            off: sinon.stub(),
            sourceState: 'live',
            mediaType: MediaType.VideoMain,
            wcmeReceiveSlot: {id: 'fake-wcme-slot'},
          };

          meeting.mediaRequestManagers.video.addRequest(
            {
              policyInfo: {
                policy: 'receiver-selected',
                csi: 42,
              },
              receiveSlots: [fakeReceiveSlot],
              codecInfo: {
                codec: 'h264',
                maxFs: 3600,
              },
            },
            true
          );

          assert.calledOnceWithExactly(
            getIngressPayloadType,
            MediaType.VideoMain,
            MediaCodecMimeType.H264
          );
        });

        it('getIngressPayloadType on webrtcMediaConnection is invoked for H264 and AV1 for slides video when AV1 slides support is enabled', () => {
          const localWebex = new MockWebex({
            children: {
              meetings: Meetings,
              credentials: Credentials,
              support: Support,
              llm: LLM,
              mercury: Mercury,
            },
            config: {
              credentials: {
                client_id: 'mock-client-id',
              },
              meetings: {
                assetsBaseUrl: '/assets/plugin-meetings/',
                reconnection: {
                  enabled: false,
                },
                mediaSettings: {},
                metrics: {},
                stats: {},
                experimental: {enableUnifiedMeetings: true},
                degradationPreferences: {maxMacroblocksLimit: 8192},
                enableAv1SlidesSupport: true,
              },
              metrics: {
                type: ['behavioral'],
              },
            },
          });

          localWebex.internal.newMetrics.callDiagnosticMetrics.clearErrorCache = sinon.stub();
          localWebex.internal.newMetrics.callDiagnosticMetrics.clearEventLimitsForCorrelationId =
            sinon.stub();
          localWebex.internal.support.submitLogs = sinon.stub().returns(Promise.resolve());
          localWebex.internal.services = {get: sinon.stub().returns('locus-url')};
          localWebex.credentials.getOrgId = sinon.stub().returns('fake-org-id');
          localWebex.internal.metrics.submitClientMetrics = sinon.stub().returns(Promise.resolve());
          localWebex.meetings.uploadLogs = sinon.stub().returns(Promise.resolve());
          localWebex.meetings.reachability = {
            isAnyPublicClusterReachable: sinon.stub().resolves(true),
            isAnyClusterReachableViaProtocol: sinon.stub().resolves(false),
            getReachabilityResults: sinon.stub().resolves(undefined),
            getReachabilityMetrics: sinon.stub().resolves({}),
            stopReachability: sinon.stub(),
            isSubnetReachable: sinon.stub().returns(true),
          };
          localWebex.internal.llm.isDataChannelTokenEnabled = sinon.stub().resolves(false);
          localWebex.internal.llm.on = sinon.stub();
          localWebex.internal.voicea.announce = sinon.stub();
          localWebex.internal.voicea.createChannel = sinon.stub().returns({
            on: sinon.stub(),
            off: sinon.stub(),
            switchLLMChannel: sinon.stub().resolves(),
          });
          localWebex.internal.newMetrics.callDiagnosticLatencies = new CallDiagnosticLatencies(
            {},
            {parent: localWebex}
          );

          Metrics.initialSetup(localWebex);

          const localMeeting = new Meeting(
            {
              userId: uuid1,
              resource: uuid2,
              deviceUrl: uuid3,
              locus: {url: url1},
              destination: testDestination,
              destinationType: DESTINATION_TYPE.MEETING_ID,
              correlationId,
              selfId: uuid1,
            },
            {
              parent: localWebex,
            }
          );

          const getIngressPayloadType = sinon.stub().callsFake((_mediaType, codecMimeType) => {
            if (codecMimeType === MediaCodecMimeType.H264) {
              return 97;
            }
            if (codecMimeType === MediaCodecMimeType.AV1) {
              return 98;
            }

            return undefined;
          });

          localMeeting.isMultistream = true;
          localMeeting.mediaProperties.webrtcMediaConnection = {
            getIngressPayloadType,
            requestMedia: sinon.stub(),
          };

          const fakeReceiveSlot = {
            on: sinon.stub(),
            off: sinon.stub(),
            sourceState: 'live',
            mediaType: MediaType.VideoSlides,
            wcmeReceiveSlot: {id: 'fake-wcme-slides-slot'},
          };

          localMeeting.mediaRequestManagers.screenShareVideo.addRequest(
            {
              policyInfo: {
                policy: 'receiver-selected',
                csi: 42,
              },
              receiveSlots: [fakeReceiveSlot],
              codecInfo: {
                codec: 'h264',
                maxFs: 3600,
              },
            },
            true
          );

          assert.calledWith(getIngressPayloadType, MediaType.VideoSlides, MediaCodecMimeType.H264);
          assert.calledWith(getIngressPayloadType, MediaType.VideoSlides, MediaCodecMimeType.AV1);
        });

        it('uses meeting id as correlation id if not provided in constructor', () => {
          const newMeeting = new Meeting(
            {
              userId: uuid1,
              resource: uuid2,
              deviceUrl: uuid3,
              locus: {url: url1},
              destination: testDestination,
              destinationType: DESTINATION_TYPE.MEETING_ID,
            },
            {
              parent: webex,
            }
          );
          assert.equal(newMeeting.correlationId, newMeeting.id);
          assert.deepEqual(newMeeting.callStateForMetrics, {
            correlationId: newMeeting.id,
            sessionCorrelationId: '',
          });
        });

        it('correlationId can be provided in callStateForMetrics', () => {
          const newMeeting = new Meeting(
            {
              userId: uuid1,
              resource: uuid2,
              deviceUrl: uuid3,
              locus: {url: url1},
              destination: testDestination,
              destinationType: DESTINATION_TYPE.MEETING_ID,
              callStateForMetrics: {
                correlationId: uuid4,
                joinTrigger: 'fake-join-trigger',
                loginType: 'fake-login-type',
              },
            },
            {
              parent: webex,
            }
          );
          assert.equal(newMeeting.correlationId, uuid4);
          assert.deepEqual(newMeeting.callStateForMetrics, {
            correlationId: uuid4,
            joinTrigger: 'fake-join-trigger',
            loginType: 'fake-login-type',
            sessionCorrelationId: '',
          });
        });

        it('sessionCorrelationId can be provided in callStateForMetrics', () => {
          const newMeeting = new Meeting(
            {
              userId: uuid1,
              resource: uuid2,
              deviceUrl: uuid3,
              locus: {url: url1},
              destination: testDestination,
              destinationType: DESTINATION_TYPE.MEETING_ID,
              callStateForMetrics: {
                correlationId: uuid4,
                sessionCorrelationId: uuid1,
                joinTrigger: 'fake-join-trigger',
                loginType: 'fake-login-type',
              },
            },
            {
              parent: webex,
            }
          );
          assert.exists(newMeeting.sessionCorrelationId);
          assert.equal(newMeeting.sessionCorrelationId, uuid1);
          assert.deepEqual(newMeeting.callStateForMetrics, {
            correlationId: uuid4,
            sessionCorrelationId: uuid1,
            joinTrigger: 'fake-join-trigger',
            loginType: 'fake-login-type',
          });
        });

        it('pstnCorrelationId getter/setter should work correctly', () => {
          const testPstnCorrelationId = uuid.v4();

          meeting.pstnCorrelationId = testPstnCorrelationId;
          assert.equal(meeting.pstnCorrelationId, testPstnCorrelationId);
          assert.equal(meeting.callStateForMetrics.pstnCorrelationId, testPstnCorrelationId);

          meeting.pstnCorrelationId = undefined;
          assert.equal(meeting.pstnCorrelationId, undefined);
          assert.equal(meeting.callStateForMetrics.pstnCorrelationId, undefined);
        });

        describe('creates ReceiveSlot manager instance', () => {
          let mockReceiveSlotManagerCtor;
          let providedCreateSlotCallback;
          let providedFindMemberIdByCsiCallback;

          beforeEach(() => {
            mockReceiveSlotManagerCtor = sinon
              .stub(ReceiveSlotManagerModule, 'ReceiveSlotManager')
              .callsFake((createSlotCallback, findMemberIdByCsiCallback) => {
                providedCreateSlotCallback = createSlotCallback;
                providedFindMemberIdByCsiCallback = findMemberIdByCsiCallback;

                return {updateMemberIds: sinon.stub()};
              });

            meeting = new Meeting(
              {
                userId: uuid1,
                resource: uuid2,
                deviceUrl: uuid3,
                locus: {url: url1},
                destination: testDestination,
                destinationType: DESTINATION_TYPE.MEETING_ID,
              },
              {
                parent: webex,
              }
            );

            meeting.mediaProperties.webrtcMediaConnection = {createReceiveSlot: sinon.stub()};
          });

          it('calls ReceiveSlotManager constructor', () => {
            assert.calledOnce(mockReceiveSlotManagerCtor);
            assert.isDefined(providedCreateSlotCallback);
            assert.isDefined(providedFindMemberIdByCsiCallback);
          });

          it('calls createReceiveSlot on the webrtc media connection in the createSlotCallback', async () => {
            assert.isDefined(providedCreateSlotCallback);

            await providedCreateSlotCallback(MediaType.VideoMain);

            assert.calledOnce(meeting.mediaProperties.webrtcMediaConnection.createReceiveSlot);
            assert.calledWith(
              meeting.mediaProperties.webrtcMediaConnection.createReceiveSlot,
              MediaType.VideoMain
            );
          });

          it('rejects createSlotCallback if there is no webrtc media connection', () => {
            assert.isDefined(providedCreateSlotCallback);

            meeting.mediaProperties.webrtcMediaConnection.createReceiveSlot.rejects({});

            assert.isRejected(providedCreateSlotCallback(MediaType.VideoMain));
          });

          it('calls findMemberByCsi in findMemberIdByCsiCallback and returns the right value', () => {
            assert.isDefined(providedFindMemberIdByCsiCallback);

            const fakeMember = {id: 'aaa-bbb'};

            sinon.stub(meeting.members, 'findMemberByCsi').returns(fakeMember);

            const memberId = providedFindMemberIdByCsiCallback(123);

            assert.calledOnce(meeting.members.findMemberByCsi);
            assert.calledWith(meeting.members.findMemberByCsi, 123);
            assert.equal(memberId, fakeMember.id);
          });

          it('returns undefined if findMemberByCsi does not find the member', () => {
            assert.isDefined(providedFindMemberIdByCsiCallback);

            sinon.stub(meeting.members, 'findMemberByCsi').returns(undefined);

            const memberId = providedFindMemberIdByCsiCallback(123);

            assert.calledOnce(meeting.members.findMemberByCsi);
            assert.calledWith(meeting.members.findMemberByCsi, 123);
            assert.equal(memberId, undefined);
          });
        });

        describe('creates SendSlot manager instance', () => {
          let mockSendSlotManagerCtor;

          beforeEach(() => {
            mockSendSlotManagerCtor = sinon.stub(SendSlotManagerModule, 'default');

            meeting = new Meeting(
              {
                userId: uuid1,
                resource: uuid2,
                deviceUrl: uuid3,
                locus: {url: url1},
                destination: testDestination,
                destinationType: DESTINATION_TYPE.MEETING_ID,
              },
              {
                parent: webex,
              }
            );

            meeting.mediaProperties.webrtcMediaConnection = {createSendSlot: sinon.stub()};
          });

          it('calls SendSlotManager constructor', () => {
            assert.calledOnce(mockSendSlotManagerCtor);
          });
        });
      });

      describe('#isLocusCall', () => {
        it('returns true if it is a call', () => {
          meeting.type = 'CALL';

          assert.isTrue(meeting.isLocusCall());
        });

        it('returns false if it is not a call', () => {
          meeting.type = 'MEETING';

          assert.isFalse(meeting.isLocusCall());
        });
      });
      describe('#invite', () => {
        it('should have #invite', () => {
          assert.exists(meeting.invite);
        });
        beforeEach(() => {
          meeting.members.addMember = sinon.stub().returns(Promise.resolve(test1));
        });
        it('should proxy members #addMember and return a promise', async () => {
          const invite = meeting.invite(uuid1, false);

          assert.calledOnce(meeting.members.addMember);
          assert.calledWith(meeting.members.addMember, uuid1, false);
        });
      });
      describe('#cancelPhoneInvite', () => {
        it('should have #invite', () => {
          assert.exists(meeting.cancelPhoneInvite);
        });
        beforeEach(() => {
          meeting.members.cancelPhoneInvite = sinon.stub().returns(Promise.resolve(test1));
        });
        it('should proxy members #cancelPhoneInvite and return a promise', async () => {
          const cancel = meeting.cancelPhoneInvite(uuid1);

          assert.exists(cancel.then);
          await cancel;
          assert.calledOnce(meeting.members.cancelPhoneInvite);
          assert.calledWith(meeting.members.cancelPhoneInvite, uuid1);
        });
      });
      describe('#cancelInviteByMemberId', () => {
        it('should have #cancelInviteByMemberId', () => {
          assert.exists(meeting.cancelInviteByMemberId);
        });
        beforeEach(() => {
          meeting.members.cancelInviteByMemberId = sinon.stub().returns(Promise.resolve(test1));
        });
        it('should proxy members #cancelInviteByMemberId and return a promise', async () => {
          const cancel = meeting.cancelInviteByMemberId({memberId: uuid1});

          assert.exists(cancel.then);
          await cancel;
          assert.calledOnce(meeting.members.cancelInviteByMemberId);
          assert.calledWith(meeting.members.cancelInviteByMemberId, {memberId: uuid1});
        });
      });
      describe('#admit', () => {
        it('should have #admit', () => {
          assert.exists(meeting.admit);
        });
        beforeEach(() => {
          meeting.members.admitMembers = sinon.stub().returns(Promise.resolve(test1));
        });
        it('should proxy members #admitMembers and return a promise', async () => {
          const admit = meeting.members.admitMembers([uuid1]);

          assert.exists(admit.then);
          await admit;
          assert.calledOnce(meeting.members.admitMembers);
          assert.calledWith(meeting.members.admitMembers, [uuid1]);
        });
        it('should call from a breakout session if caller is in a breakout session', async () => {
          const locusUrls = {
            authorizingLocusUrl: 'authorizingLocusUrl',
            mainLocusUrl: 'mainLocusUrl',
          };
          await meeting.admit([uuid1], locusUrls);
          assert.calledOnce(meeting.members.admitMembers);
          assert.calledWith(meeting.members.admitMembers, [uuid1], locusUrls);

          meeting.breakouts.set('locusUrl', 'authorizingLocusUrl');
          meeting.breakouts.set('mainLocusUrl', 'mainLocusUrl');
          await meeting.admit([uuid1]);
          const args = meeting.members.admitMembers.getCall(1).args;
          assert.deepEqual(args, [[uuid1], locusUrls]);
        });
      });
      describe('#transfer', () => {
        it('should have #transfer', () => {
          assert.exists(meeting.transfer);
        });

        it('should transfer host using the current locus when the target member is in the current session', async () => {
          sinon
            .stub(meeting.members.membersCollection, 'get')
            .withArgs(uuid2)
            .returns({isInMeeting: true});
          meeting.members.transferHostToMember = sinon.stub().resolves(test1);

          await meeting.transfer(uuid2, false);

          assert.calledOnceWithExactly(meeting.members.transferHostToMember, uuid2, false);
        });

        it('should transfer host using breakout locus when the target member is joined in a breakout session', async () => {
          sinon
            .stub(meeting.members.membersCollection, 'get')
            .withArgs(uuid2)
            .returns({isInMeeting: false});
          meeting.members.transferHostToMember = sinon.stub().resolves(test1);
          meeting.breakouts.breakouts = {
            models: [
              {
                members: {
                  membersCollection: {
                    get: sinon.stub().withArgs(uuid2).returns({isInMeeting: true}),
                  },
                },
                breakoutRosterLocus: {url: 'https://example.com/breakout-locus'},
              },
            ],
          };

          await meeting.transfer(uuid2, false);

          assert.calledOnceWithExactly(
            meeting.members.transferHostToMember,
            uuid2,
            false,
            'https://example.com/breakout-locus'
          );
        });

        it('should not use breakout locus when the breakout member is not in meeting', async () => {
          sinon
            .stub(meeting.members.membersCollection, 'get')
            .withArgs(uuid2)
            .returns({isInMeeting: false});
          meeting.members.transferHostToMember = sinon.stub().resolves(test1);
          meeting.breakouts.breakouts = {
            models: [
              {
                members: {
                  membersCollection: {
                    get: sinon.stub().withArgs(uuid2).returns({isInMeeting: false}),
                  },
                },
                breakoutRosterLocus: {url: 'https://example.com/breakout-locus'},
              },
            ],
          };

          await meeting.transfer(uuid2, false);

          assert.calledOnceWithExactly(
            meeting.members.transferHostToMember,
            uuid2,
            false,
            undefined
          );
        });
      });
      describe('#getMembers', () => {
        it('should have #getMembers', () => {
          assert.exists(meeting.getMembers);
        });
        it('should get the members object as an instance and return Members', async () => {
          const members = meeting.getMembers();

          assert.instanceOf(members, Members);
        });
      });

      describe('#joinWithMedia', () => {
        it('should have #joinWithMedia', () => {
          assert.exists(meeting.joinWithMedia);
        });

        const fakeRoapMessage = {id: 'fake TURN discovery message'};
        const fakeTurnServerInfo = {id: 'fake turn info'};
        const fakeJoinResult = {id: 'join result'};

        const joinOptions = {correlationId: '12345', enableMultistream: true};
        const mediaOptions = {audioEnabled: true, allowMediaInLobby: true};

        let generateTurnDiscoveryRequestMessageStub;
        let handleTurnDiscoveryHttpResponseStub;
        let abortTurnDiscoveryStub;
        let addMediaInternalStub;
        let supportsRTCPeerConnectionStub;

        let suspendDestroyMeetingStub;

        beforeEach(() => {
          supportsRTCPeerConnectionStub = sinon
            .stub(WebCapabilities, 'supportsRTCPeerConnection')
            .returns(CapabilityState.CAPABLE);

          meeting.join = sinon.stub().callsFake((joinOptions) => {
            meeting.isMultistream = joinOptions.enableMultistream;
            return Promise.resolve(fakeJoinResult);
          });
          addMediaInternalStub = sinon
            .stub(meeting, 'addMediaInternal')
            .returns(Promise.resolve(test4));

          generateTurnDiscoveryRequestMessageStub = sinon
            .stub(meeting.roap, 'generateTurnDiscoveryRequestMessage')
            .resolves({roapMessage: fakeRoapMessage});
          handleTurnDiscoveryHttpResponseStub = sinon
            .stub(meeting.roap, 'handleTurnDiscoveryHttpResponse')
            .resolves({turnServerInfo: fakeTurnServerInfo, turnDiscoverySkippedReason: undefined});
          abortTurnDiscoveryStub = sinon.stub(meeting.roap, 'abortTurnDiscovery');
          suspendDestroyMeetingStub = sinon.stub(meeting.locusInfo, 'suspendDestroyMeeting');
        });

        it('should work as expected', async () => {
          const result = await meeting.joinWithMedia({
            joinOptions,
            mediaOptions,
          });

          // check that TURN discovery is done with join and addMediaInternal() called
          assert.calledOnceWithExactly(meeting.join, {
            ...joinOptions,
            roapMessage: fakeRoapMessage,
          });
          assert.calledOnceWithExactly(generateTurnDiscoveryRequestMessageStub, meeting, true);
          assert.calledOnceWithExactly(
            handleTurnDiscoveryHttpResponseStub,
            meeting,
            fakeJoinResult
          );
          assert.calledOnceWithExactly(
            meeting.addMediaInternal,
            sinon.match.any,
            false,
            fakeTurnServerInfo,
            undefined,
            mediaOptions
          );

          assert.deepEqual(result, {join: fakeJoinResult, media: test4, multistreamEnabled: true});

          // resets joinWithMediaRetryInfo
          assert.deepEqual(meeting.joinWithMediaRetryInfo, {
            retryCount: 0,
            prevJoinResponse: undefined,
          });

          // suspendDestroyMeeting should be called with true at start and false on success
          assert.calledTwice(suspendDestroyMeetingStub);
          assert.calledWith(suspendDestroyMeetingStub.firstCall, true);
          assert.calledWith(suspendDestroyMeetingStub.secondCall, false);
        });

        it("should not call handleTurnDiscoveryHttpResponse if we don't send a TURN discovery request with join", async () => {
          generateTurnDiscoveryRequestMessageStub.resolves({roapMessage: undefined});

          const result = await meeting.joinWithMedia({
            joinOptions,
            mediaOptions,
          });

          // check that TURN discovery is done with join and addMediaInternal() called
          assert.calledOnceWithExactly(meeting.join, {
            ...joinOptions,
            roapMessage: undefined,
          });
          assert.calledOnceWithExactly(generateTurnDiscoveryRequestMessageStub, meeting, true);
          assert.notCalled(handleTurnDiscoveryHttpResponseStub);
          assert.notCalled(abortTurnDiscoveryStub);
          assert.calledOnceWithExactly(
            meeting.addMediaInternal,
            sinon.match.any,
            false,
            undefined,
            undefined,
            mediaOptions
          );

          assert.deepEqual(result, {join: fakeJoinResult, media: test4, multistreamEnabled: true});
          assert.equal(meeting.turnServerUsed, false);
        });

        it('should call abortTurnDiscovery() if we do not get a TURN server info', async () => {
          handleTurnDiscoveryHttpResponseStub.resolves({
            turnServerInfo: undefined,
            turnDiscoverySkippedReason: 'missing http response',
          });

          const result = await meeting.joinWithMedia({
            joinOptions,
            mediaOptions,
          });

          // check that TURN discovery is done with join and addMediaInternal() called
          assert.calledOnceWithExactly(meeting.join, {
            ...joinOptions,
            roapMessage: fakeRoapMessage,
          });
          assert.calledOnceWithExactly(generateTurnDiscoveryRequestMessageStub, meeting, true);
          assert.calledOnceWithExactly(
            handleTurnDiscoveryHttpResponseStub,
            meeting,
            fakeJoinResult
          );
          assert.calledOnceWithExactly(abortTurnDiscoveryStub);
          assert.calledOnceWithExactly(
            meeting.addMediaInternal,
            sinon.match.any,
            false,
            undefined,
            undefined,
            mediaOptions
          );

          assert.deepEqual(result, {join: fakeJoinResult, media: test4, multistreamEnabled: true});
        });

        it('should reject if join() fails', async () => {
          const error = new Error('fake');
          meeting.join = sinon.stub().returns(Promise.reject(error));
          meeting.locusUrl = null; // when join fails, we end up with null locusUrl

          const thrownError = await assert.isRejected(
            meeting.joinWithMedia({mediaOptions: {allowMediaInLobby: true}})
          );

          // should throw the first attempt's error
          assert.equal(thrownError, error);

          assert.calledTwice(abortTurnDiscoveryStub);

          assert.calledTwice(Metrics.sendBehavioralMetric);
          assert.calledWith(
            Metrics.sendBehavioralMetric,
            BEHAVIORAL_METRICS.JOIN_WITH_MEDIA_FAILURE,
            {
              correlation_id: meeting.correlationId,
              locus_id: undefined,
              reason: error.message,
              stack: error.stack,
              leaveErrorReason: undefined,
              isRetry: false,
            },
            {
              type: error.name,
            }
          );
          assert.calledWith(
            Metrics.sendBehavioralMetric,
            BEHAVIORAL_METRICS.JOIN_WITH_MEDIA_FAILURE,
            {
              correlation_id: meeting.correlationId,
              locus_id: undefined,
              reason: error.message,
              stack: error.stack,
              leaveErrorReason: undefined,
              isRetry: true,
            },
            {
              type: error.name,
            }
          );

          // resets joinWithMediaRetryInfo
          assert.deepEqual(meeting.joinWithMediaRetryInfo, {
            retryCount: 0,
            prevJoinResponse: undefined,
            firstError: undefined,
            prevError: undefined,
          });

          // suspendDestroyMeeting(true) called at start of each attempt, (false) only on final failure
          // 1st attempt: suspendDestroyMeeting(true), 2nd attempt (retry): suspendDestroyMeeting(true), final failure: suspendDestroyMeeting(false)
          assert.calledThrice(suspendDestroyMeetingStub);
          assert.calledWith(suspendDestroyMeetingStub.firstCall, true);
          assert.calledWith(suspendDestroyMeetingStub.secondCall, true);
          assert.calledWith(suspendDestroyMeetingStub.thirdCall, false);
        });

        it('should not retry if join() fails because the Locus user capacity is full', async () => {
          const error = new Error('Error Joining Meeting');
          error.error = {
            statusCode: 423,
            body: {errorCode: 2423001},
          };
          meeting.join = sinon.stub().rejects(error);

          const thrownError = await assert.isRejected(
            meeting.joinWithMedia({joinOptions, mediaOptions})
          );

          assert.equal(thrownError, error);
          assert.calledOnce(meeting.join);
          assert.calledOnce(generateTurnDiscoveryRequestMessageStub);
          assert.calledOnce(Metrics.sendBehavioralMetric);
          assert.calledTwice(suspendDestroyMeetingStub);
          assert.calledWith(suspendDestroyMeetingStub.firstCall, true);
          assert.calledWith(suspendDestroyMeetingStub.secondCall, false);
        });

        it('should still retry if join() fails with another HTTP 423 Locus error', async () => {
          const error = new Error('Error Joining Meeting');
          error.error = {
            statusCode: 423,
            body: {errorCode: 2423028},
          };
          meeting.join = sinon.stub().rejects(error);

          const thrownError = await assert.isRejected(
            meeting.joinWithMedia({joinOptions, mediaOptions})
          );

          assert.equal(thrownError, error);
          assert.calledTwice(meeting.join);
          assert.calledTwice(generateTurnDiscoveryRequestMessageStub);
          assert.calledTwice(Metrics.sendBehavioralMetric);
        });

        it('should throw the Locus user full error over firstError when the retry hits full capacity', async () => {
          const firstJoinError = new Error('first join error');
          const capacityError = new Error('Error Joining Meeting');
          capacityError.error = {
            statusCode: 423,
            body: {errorCode: 2423001},
          };

          meeting.join = sinon
            .stub()
            .onFirstCall()
            .rejects(firstJoinError)
            .onSecondCall()
            .rejects(capacityError);
          meeting.locusUrl = null; // join never succeeds

          const thrownError = await assert.isRejected(
            meeting.joinWithMedia({joinOptions, mediaOptions})
          );

          // join() runs once for the first attempt and once for the re-join
          assert.calledTwice(meeting.join);
          // the capacity error must take precedence over the stored firstError
          assert.equal(thrownError, capacityError);

          assert.deepEqual(meeting.joinWithMediaRetryInfo, {
            retryCount: 0,
            prevJoinResponse: undefined,
            firstError: undefined,
            prevError: undefined,
          });
        });

        it('should re-join on retry when join() fails on first attempt, and throw the first error if join fails again', async () => {
          const firstJoinError = new Error('first join error');
          const secondJoinError = new Error('second join error');

          meeting.join = sinon
            .stub()
            .onFirstCall()
            .rejects(firstJoinError)
            .onSecondCall()
            .rejects(secondJoinError);
          meeting.locusUrl = null; // join never succeeds

          const thrownError = await assert.isRejected(
            meeting.joinWithMedia({joinOptions, mediaOptions})
          );

          // join() should be called twice — once for the first attempt, once for the re-join
          assert.calledTwice(meeting.join);
          // TURN discovery should be attempted twice (once per join)
          assert.calledTwice(generateTurnDiscoveryRequestMessageStub);

          // should throw the first attempt's error, not the second
          assert.equal(thrownError, firstJoinError);

          assert.calledTwice(Metrics.sendBehavioralMetric);
          assert.calledWith(
            Metrics.sendBehavioralMetric.firstCall,
            BEHAVIORAL_METRICS.JOIN_WITH_MEDIA_FAILURE,
            sinon.match({reason: firstJoinError.message, isRetry: false}),
            sinon.match.any
          );
          assert.calledWith(
            Metrics.sendBehavioralMetric.secondCall,
            BEHAVIORAL_METRICS.JOIN_WITH_MEDIA_FAILURE,
            sinon.match({reason: secondJoinError.message, isRetry: true}),
            sinon.match.any
          );

          assert.deepEqual(meeting.joinWithMediaRetryInfo, {
            retryCount: 0,
            prevJoinResponse: undefined,
            firstError: undefined,
            prevError: undefined,
          });
        });

        it('should NOT call join() again on retry when join() succeeded but addMediaInternal() failed', async () => {
          const addMediaError = new Error('addMedia error');

          meeting.addMediaInternal = sinon
            .stub()
            .onFirstCall()
            .rejects(addMediaError)
            .onSecondCall()
            .resolves(test4);

          const result = await meeting.joinWithMedia({joinOptions, mediaOptions});

          assert.deepEqual(result, {join: fakeJoinResult, media: test4, multistreamEnabled: true});

          // join() should only be called once — the successful join result is reused on retry
          assert.calledOnce(meeting.join);
          // TURN discovery request is only generated once (on the first attempt alongside join)
          assert.calledOnce(generateTurnDiscoveryRequestMessageStub);
        });

        it('should resolve if join() fails the first time but succeeds the second time', async () => {
          const error = new Error('fake');
          meeting.join = sinon
            .stub()
            .onFirstCall()
            .returns(Promise.reject(error))
            .onSecondCall()
            .returns(Promise.resolve(fakeJoinResult));
          const leaveStub = sinon.stub(meeting, 'leave').resolves();

          const result = await meeting.joinWithMedia({
            joinOptions,
            mediaOptions,
          });

          assert.calledOnce(abortTurnDiscoveryStub);
          assert.calledTwice(meeting.join);
          assert.notCalled(leaveStub);

          assert.calledOnce(Metrics.sendBehavioralMetric);
          assert.calledWith(
            Metrics.sendBehavioralMetric.firstCall,
            BEHAVIORAL_METRICS.JOIN_WITH_MEDIA_FAILURE,
            {
              correlation_id: meeting.correlationId,
              locus_id: meeting.locusUrl.split('/').pop(),
              reason: error.message,
              stack: error.stack,
              leaveErrorReason: undefined,
              isRetry: false,
            },
            {
              type: error.name,
            }
          );

          // expect multistreamEnabled: false, because this test overrides the join meeting.join stub so it doesn't set the isMultistream flag
          assert.deepEqual(result, {join: fakeJoinResult, media: test4, multistreamEnabled: false});

          // resets joinWithMediaRetryInfo
          assert.deepEqual(meeting.joinWithMediaRetryInfo, {
            retryCount: 0,
            prevJoinResponse: undefined,
          });
        });

        it('should fail if called with allowMediaInLobby:false', async () => {
          meeting.join = sinon.stub().returns(Promise.resolve(test1));
          meeting.addMediaInternal = sinon.stub().returns(Promise.resolve(test4));

          await assert.isRejected(
            meeting.joinWithMedia({mediaOptions: {allowMediaInLobby: false}})
          );
        });

        it('should call leave() if addMediaInternal() fails and ignore leave() failure', async () => {
          const leaveError = new Error('leave error');
          const addMediaError = new Error('fake addMedia error');

          const leaveStub = sinon.stub(meeting, 'leave').rejects(leaveError);
          meeting.addMediaInternal = sinon.stub().rejects(addMediaError);

          await assert.isRejected(
            meeting.joinWithMedia({
              joinOptions: {resourceId: 'some resource'},
              mediaOptions: {allowMediaInLobby: true},
            }),
            addMediaError
          );

          assert.calledOnce(leaveStub);
          assert.calledOnceWithExactly(leaveStub, {
            resourceId: 'some resource',
            reason: 'joinWithMedia failure',
          });

          // Behavioral metric is sent on both calls of joinWithMedia
          assert.calledTwice(Metrics.sendBehavioralMetric);
          assert.calledWith(
            Metrics.sendBehavioralMetric.firstCall,
            BEHAVIORAL_METRICS.JOIN_WITH_MEDIA_FAILURE,
            {
              correlation_id: meeting.correlationId,
              locus_id: meeting.locusUrl.split('/').pop(),
              reason: addMediaError.message,
              stack: addMediaError.stack,
              leaveErrorReason: undefined,
              isRetry: false,
            },
            {
              type: addMediaError.name,
            }
          );
          assert.calledWith(
            Metrics.sendBehavioralMetric.secondCall,
            BEHAVIORAL_METRICS.JOIN_WITH_MEDIA_FAILURE,
            {
              correlation_id: meeting.correlationId,
              locus_id: meeting.locusUrl.split('/').pop(),
              reason: addMediaError.message,
              stack: addMediaError.stack,
              leaveErrorReason: leaveError.message,
              isRetry: true,
            },
            {
              type: addMediaError.name,
            }
          );
        });

        it('should throw the first attempt error when retry also fails with a different error', async () => {
          const firstError = new Error('first attempt error');
          const secondError = new Error('second attempt error');

          const addMediaInternalResults = [];
          meeting.addMediaInternal = sinon.stub().callsFake(() => {
            const defer = new Defer();
            addMediaInternalResults.push(defer);
            return defer.promise;
          });

          const leaveStub = sinon.stub(meeting, 'leave').resolves();

          const result = meeting.joinWithMedia({joinOptions, mediaOptions});

          await testUtils.flushPromises();

          // 1st attempt fails
          addMediaInternalResults[0].reject(firstError);
          await testUtils.flushPromises();

          // leave() should NOT be called after the 1st attempt (intermediate retry)
          assert.notCalled(leaveStub);

          // 2nd (final) attempt fails
          addMediaInternalResults[1].reject(secondError);
          const thrownError = await assert.isRejected(result);

          // should throw the first error, not the second
          assert.equal(thrownError, firstError);

          // leave() should only be called after the last (2nd) attempt
          assert.calledOnce(leaveStub);

          assert.calledTwice(Metrics.sendBehavioralMetric);
        });

        it('should throw the UserNotJoinedError as firstError when it occurs on the 1st attempt and 2nd attempt fails differently', async () => {
          const userNotJoinedError = new UserNotJoinedError();
          const secondError = new Error('second attempt error');

          const addMediaInternalResults = [];
          meeting.addMediaInternal = sinon.stub().callsFake(() => {
            const defer = new Defer();
            addMediaInternalResults.push(defer);
            return defer.promise;
          });

          const leaveStub = sinon.stub(meeting, 'leave').resolves();

          const result = meeting.joinWithMedia({joinOptions, mediaOptions});

          await testUtils.flushPromises();

          // 1st attempt fails with UserNotJoinedError — triggers a re-join
          addMediaInternalResults[0].reject(userNotJoinedError);
          await testUtils.flushPromises();

          // leave() should NOT be called after the 1st attempt (intermediate retry)
          assert.notCalled(leaveStub);

          // 2nd (final) attempt fails
          addMediaInternalResults[1].reject(secondError);
          const thrownError = await assert.isRejected(result);

          // should throw the first (UserNotJoinedError), not the second
          assert.equal(thrownError, userNotJoinedError);

          // join() called twice: original + re-join triggered by UserNotJoinedError in prevError
          assert.calledTwice(meeting.join);
          // leave() should only be called after the last (2nd) attempt
          assert.calledOnce(leaveStub);
          assert.calledTwice(Metrics.sendBehavioralMetric);
        });

        it('should throw the first UserNotJoinedError when it occurs on both 1st and 2nd attempts and a 3rd attempt also fails', async () => {
          const firstUserNotJoinedError = new UserNotJoinedError('first');
          const secondUserNotJoinedError = new UserNotJoinedError('second');
          const thirdError = new Error('third attempt error');

          const addMediaInternalResults = [];
          meeting.addMediaInternal = sinon.stub().callsFake(() => {
            const defer = new Defer();
            addMediaInternalResults.push(defer);
            return defer.promise;
          });

          const leaveStub = sinon.stub(meeting, 'leave').resolves();

          const result = meeting.joinWithMedia({joinOptions, mediaOptions});

          await testUtils.flushPromises();

          // 1st attempt fails with UserNotJoinedError — triggers a re-join
          addMediaInternalResults[0].reject(firstUserNotJoinedError);
          await testUtils.flushPromises();

          // leave() should NOT be called after the 1st attempt (intermediate retry)
          assert.notCalled(leaveStub);

          // 2nd attempt fails with UserNotJoinedError again — triggers another re-join
          addMediaInternalResults[1].reject(secondUserNotJoinedError);
          await testUtils.flushPromises();

          // leave() should NOT be called after the 2nd attempt (intermediate retry)
          assert.notCalled(leaveStub);

          // 3rd (final) attempt fails
          addMediaInternalResults[2].reject(thirdError);
          const thrownError = await assert.isRejected(result);

          // should throw the very first error across all 3 attempts
          assert.equal(thrownError, firstUserNotJoinedError);

          // join() called 3 times: original + 2 re-joins triggered by prevError being UserNotJoinedError
          assert.calledThrice(meeting.join);
          // leave() should only be called after the last (3rd) attempt
          assert.calledOnce(leaveStub);
          assert.calledThrice(Metrics.sendBehavioralMetric);
        });

        it('should call leave() if addMediaInternal() fails with a browser media error (TypeError)', async () => {
          const addMediaError = new Error('fake addMedia error');
          addMediaError.name = 'TypeError'; // This makes it a browser media error

          const leaveStub = sinon.stub(meeting, 'leave').resolves();
          meeting.addMediaInternal = sinon.stub().rejects(addMediaError);

          // When a browser media error occurs, it gets transformed into a special structure
          const rejectedError = await assert.isRejected(
            meeting.joinWithMedia({
              joinOptions,
              mediaOptions,
            })
          );

          // Verify the error was transformed with errorCode 2729
          assert.equal(rejectedError.error.body.errorCode, 2729);
          assert.equal(rejectedError.error.body.message, 'fake addMedia error');
          assert.equal(rejectedError.error.body.name, 'TypeError');

          assert.calledOnce(meeting.join);
          assert.calledOnce(meeting.addMediaInternal);
          assert.calledOnce(leaveStub);
          assert.calledOnceWithExactly(leaveStub, {
            resourceId: undefined,
            reason: 'joinWithMedia failure',
          });

          // Browser media errors don't retry, so behavioral metric is sent only once
          // NOTE: The error gets transformed, so the metric receives undefined for message/stack/name
          // because they're now nested in error.body instead of at the top level
          assert.calledOnce(Metrics.sendBehavioralMetric);
          assert.calledWith(
            Metrics.sendBehavioralMetric,
            BEHAVIORAL_METRICS.JOIN_WITH_MEDIA_FAILURE,
            {
              correlation_id: meeting.correlationId,
              locus_id: meeting.locusUrl.split('/').pop(),
              reason: undefined, // transformed error doesn't have .message at top level
              stack: undefined, // transformed error doesn't have .stack at top level
              leaveErrorReason: undefined,
              isRetry: false,
            },
            {
              type: undefined, // transformed error doesn't have .name at top level
            }
          );
        });

        it('should not call leave() if addMediaInternal() fails the first time and succeeds the second time and should only call join() once', async () => {
          const addMediaError = new Error('fake addMedia error');
          const leaveStub = sinon.stub(meeting, 'leave');

          meeting.addMediaInternal = sinon
            .stub()
            .onFirstCall()
            .rejects(addMediaError)
            .onSecondCall()
            .resolves(test4);

          const result = await meeting.joinWithMedia({
            joinOptions,
            mediaOptions,
          });

          assert.deepEqual(result, {join: fakeJoinResult, media: test4, multistreamEnabled: true});

          assert.calledOnce(meeting.join);
          assert.notCalled(leaveStub);

          assert.calledOnce(Metrics.sendBehavioralMetric);
          assert.calledWith(
            Metrics.sendBehavioralMetric.firstCall,
            BEHAVIORAL_METRICS.JOIN_WITH_MEDIA_FAILURE,
            {
              correlation_id: meeting.correlationId,
              locus_id: meeting.locusUrl.split('/').pop(),
              reason: addMediaError.message,
              stack: addMediaError.stack,
              leaveErrorReason: undefined,
              isRetry: false,
            },
            {
              type: addMediaError.name,
            }
          );
        });

        it('should send the right CA events when media connection fails', async () => {
          const fakeClientError = {id: 'error'};

          const fakeMediaConnection = {
            close: sinon.stub(),
            getConnectionState: sinon.stub().returns(ConnectionState.Connected),
            initiateOffer: sinon.stub().resolves({}),
            on: sinon.stub(),
            forceRtcMetricsSend: sinon.stub().resolves(),
          };

          // setup the stubs so that media connection always fails on waitForMediaConnectionConnected()
          addMediaInternalStub.restore();
          meeting.join.returns(
            Promise.resolve({id: 'join result', roapMessage: 'fake TURN discovery response'})
          );

          sinon.stub(Media, 'createMediaConnection').returns(fakeMediaConnection);
          sinon.stub(meeting, 'waitForRemoteSDPAnswer').resolves();
          sinon.stub(meeting.roap, 'doTurnDiscovery').resolves({turnServerInfo: 'fake turn info'});
          sinon
            .stub(meeting.mediaProperties, 'waitForMediaConnectionConnected')
            .rejects(new Error('fake error'));

          webex.meetings.reachability.isWebexMediaBackendUnreachable = sinon.stub().resolves(false);
          webex.internal.newMetrics.callDiagnosticMetrics.getErrorPayloadForClientErrorCode = sinon
            .stub()
            .returns(fakeClientError);

          // call joinWithMedia() - it should fail
          await assert.isRejected(
            meeting.joinWithMedia({
              joinOptions,
              mediaOptions,
            })
          );

          // check the right CA events have been sent:
          // calls at index 0 and 2 to submitClientEvent are for "client.media.capabilities" which we don't care about in this test
          assert.calledWithMatch(webex.internal.newMetrics.submitClientEvent.getCall(1), {
            name: 'client.ice.end',
            payload: {
              canProceed: false,
              icePhase: 'JOIN_MEETING_RETRY',
              errors: [fakeClientError],
            },
            options: {
              meetingId: meeting.id,
            },
          });
          assert.calledWithMatch(webex.internal.newMetrics.submitClientEvent.getCall(3), {
            name: 'client.ice.end',
            payload: {
              canProceed: false,
              icePhase: 'JOIN_MEETING_FINAL',
              errors: [fakeClientError],
            },
            options: {
              meetingId: meeting.id,
            },
          });
        });

        it('should force TURN discovery on the 2nd attempt, if addMediaInternal() fails the first time', async () => {
          const addMediaError = new Error('fake addMedia error');

          const fakeMediaConnection = {
            close: sinon.stub(),
            getConnectionState: sinon.stub().returns(ConnectionState.Connected),
            getPeerConnectionState: sinon.stub().returns('connected'),
            getIceConnectionState: sinon.stub().returns('completed'),
            getIceGatheringState: sinon.stub().returns('complete'),
            initiateOffer: sinon.stub().resolves({}),
            on: sinon.stub(),
            off: sinon.stub(),
            createSendSlot: sinon.stub(),
          };

          /* Setup the stubs so that the first call to addMediaInternal() fails
             and the 2nd call calls the real implementation - so that we can check that
             addMediaInternal() eventually calls meeting.roap.doTurnDiscovery() with isForced=true.
             As a result we need to also stub a few other methods like createMediaConnection() and waitForRemoteSDPAnswer() */
          sinon.stub(Media, 'createMediaConnection').returns(fakeMediaConnection);
          sinon.stub(meeting, 'waitForRemoteSDPAnswer').resolves();

          addMediaInternalStub.onFirstCall().rejects(addMediaError);
          addMediaInternalStub.onSecondCall().callsFake((...args) => {
            return addMediaInternalStub.wrappedMethod.bind(meeting)(...args);
          });

          sinon.stub(meeting.roap, 'doTurnDiscovery').resolves({turnServerInfo: 'fake turn info'});

          // calling joinWithMedia() with enableMultistream=false, because this test uses real addMediaInternal() implementation
          // and it requires less stubs when it's without multistream
          const result = await meeting.joinWithMedia({
            joinOptions: {...joinOptions, enableMultistream: false},
            mediaOptions,
          });

          assert.deepEqual(result, {
            join: fakeJoinResult,
            media: undefined,
            multistreamEnabled: false,
          });

          assert.calledOnce(meeting.join);

          // first addMediaInternal() call without forcing TURN
          assert.calledWith(
            meeting.addMediaInternal.firstCall,
            sinon.match.any,
            false,
            fakeTurnServerInfo,
            undefined,
            mediaOptions
          );

          // second addMediaInternal() call with forcing TURN
          assert.calledWith(
            meeting.addMediaInternal.secondCall,
            sinon.match.any,
            true,
            undefined,
            undefined,
            mediaOptions
          );

          // now check that TURN is actually forced by addMediaInternal(),
          // we're not checking the isReconnecting param value, because it depends on the full sequence of things
          // being done correctly (like SDP offer creation) and some of these are stubbed in this test
          assert.calledWith(meeting.roap.doTurnDiscovery, meeting, sinon.match.any, true);
        });

        it('should return the right icePhase in icePhaseCallback on 1st attempt and retry', async () => {
          const addMediaError = new Error('fake addMedia error');

          const icePhaseCallbacks = [];
          const addMediaInternalResults = [];

          meeting.addMediaInternal = sinon
            .stub()
            .callsFake((icePhaseCallback, _forceTurnDiscovery, _turnServerInfo) => {
              const defer = new Defer();

              icePhaseCallbacks.push(icePhaseCallback);
              addMediaInternalResults.push(defer);
              return defer.promise;
            });

          const result = meeting.joinWithMedia({
            joinOptions,
            mediaOptions,
          });

          await testUtils.flushPromises();

          // check the callback works correctly on the 1st attempt
          assert.equal(icePhaseCallbacks.length, 1);
          assert.equal(icePhaseCallbacks[0](), 'JOIN_MEETING_RETRY');

          // now trigger the failure, so that joinWithMedia() does a retry
          addMediaInternalResults[0].reject(addMediaError);

          await testUtils.flushPromises();

          // check the callback works correctly on the 2nd attempt:
          // retryCount=1 with a non-UserNotJoinedError is terminal, so icePhase must be JOIN_MEETING_FINAL
          assert.equal(icePhaseCallbacks.length, 2);
          assert.equal(icePhaseCallbacks[1](), 'JOIN_MEETING_FINAL');

          // trigger 2nd failure
          addMediaInternalResults[1].reject(addMediaError);

          await assert.isRejected(result);
        });

        it('should allow an additional retry when UserNotJoinedError occurs and return JOIN_MEETING_FINAL on the 3rd attempt', async () => {
          const genericError = new Error('generic error');
          const userNotJoinedError = new UserNotJoinedError();
          const thirdError = new Error('third error');

          const icePhaseCallbacks = [];
          const addMediaInternalResults = [];

          meeting.addMediaInternal = sinon.stub().callsFake((icePhaseCallback) => {
            const defer = new Defer();

            icePhaseCallbacks.push(icePhaseCallback);
            addMediaInternalResults.push(defer);
            return defer.promise;
          });

          const leaveStub = sinon.stub(meeting, 'leave').resolves();

          const result = meeting.joinWithMedia({
            joinOptions,
            mediaOptions,
          });

          await testUtils.flushPromises();

          // 1st attempt: retryCount=0 → JOIN_MEETING_RETRY
          assert.equal(icePhaseCallbacks.length, 1);
          assert.equal(icePhaseCallbacks[0](), 'JOIN_MEETING_RETRY');
          addMediaInternalResults[0].reject(genericError);

          await testUtils.flushPromises();

          // leave() should NOT be called after the 1st attempt (intermediate retry)
          assert.notCalled(leaveStub);

          // 2nd attempt: retryCount=1 → JOIN_MEETING_FINAL
          // (In real usage this callback is never invoked when UserNotJoinedError is thrown,
          // because UserNotJoinedError is thrown before waitForMediaConnectionConnected() is reached.)
          assert.equal(icePhaseCallbacks.length, 2);
          assert.equal(icePhaseCallbacks[1](), 'JOIN_MEETING_FINAL');
          addMediaInternalResults[1].reject(userNotJoinedError);

          await testUtils.flushPromises();

          // leave() should NOT be called after the 2nd attempt (intermediate retry)
          assert.notCalled(leaveStub);

          // 3rd attempt: retryCount=2 → JOIN_MEETING_FINAL
          assert.equal(icePhaseCallbacks.length, 3);
          assert.equal(icePhaseCallbacks[2](), 'JOIN_MEETING_FINAL');
          addMediaInternalResults[2].reject(thirdError);

          const thrownError = await assert.isRejected(result);

          // should throw the first error
          assert.equal(thrownError, genericError);

          // leave() should only be called once, after the last (3rd) attempt
          assert.calledOnce(leaveStub);
        });

        it('should re-join when retrying after a UserNotJoinedError', async () => {
          const userNotJoinedError = new UserNotJoinedError();

          const leaveStub = sinon.stub(meeting, 'leave').resolves();

          meeting.addMediaInternal = sinon
            .stub()
            .onFirstCall()
            .rejects(userNotJoinedError)
            .onSecondCall()
            .resolves(test4);

          const result = await meeting.joinWithMedia({joinOptions, mediaOptions});

          assert.deepEqual(result, {join: fakeJoinResult, media: test4, multistreamEnabled: true});

          // join() should be called twice — once for the first attempt, once for the re-join after UserNotJoinedError
          assert.calledTwice(meeting.join);
          // TURN discovery should be attempted twice (once per join)
          assert.calledTwice(generateTurnDiscoveryRequestMessageStub);
          // leave() should never be called when retrying after UserNotJoinedError
          assert.notCalled(leaveStub);
        });

        it('should re-join when isUserInLeftState returns true on retry', async () => {
          const addMediaError = new Error('addMedia error');

          sinon.stub(MeetingUtil, 'isUserInLeftState').returns(true);

          const leaveStub = sinon.stub(meeting, 'leave').resolves();

          meeting.addMediaInternal = sinon
            .stub()
            .onFirstCall()
            .rejects(addMediaError)
            .onSecondCall()
            .resolves(test4);

          const result = await meeting.joinWithMedia({joinOptions, mediaOptions});

          assert.deepEqual(result, {join: fakeJoinResult, media: test4, multistreamEnabled: true});

          // join() should be called twice — once for the first attempt, once because the user is in left state
          assert.calledTwice(meeting.join);
          assert.calledTwice(generateTurnDiscoveryRequestMessageStub);
          // leave() should never be called when retrying after isUserInLeftState returns true
          assert.notCalled(leaveStub);
        });

        [
          {
            errorName: 'SdpOfferCreationError',
            description: 'if we fail to create the offer on first attempt',
          },
          {
            errorName: 'WebrtcApiNotAvailableError',
            description: 'if RTCPeerConnection is not available',
          },
        ].forEach(({errorName, description}) => {
          it(`should not attempt a retry ${description}`, async () => {
            const addMediaError = new Error('fake addMedia error');
            addMediaError.name = errorName;

            meeting.addMediaInternal.rejects(addMediaError);
            sinon.stub(meeting, 'leave').resolves();

            await assert.isRejected(
              meeting.joinWithMedia({
                joinOptions,
                mediaOptions,
              }),
              addMediaError
            );

            // check that only 1 attempt was done
            assert.calledOnce(meeting.join);
            assert.calledOnce(meeting.addMediaInternal);
            assert.calledOnce(Metrics.sendBehavioralMetric);
            assert.calledWith(
              Metrics.sendBehavioralMetric.firstCall,
              BEHAVIORAL_METRICS.JOIN_WITH_MEDIA_FAILURE,
              {
                correlation_id: meeting.correlationId,
                locus_id: meeting.locusUrl.split('/').pop(),
                reason: addMediaError.message,
                stack: addMediaError.stack,
                leaveErrorReason: undefined,
                isRetry: false,
              },
              {
                type: addMediaError.name,
              }
            );
            assert.calledOnceWithExactly(meeting.leave, {
              resourceId: undefined,
              reason: 'joinWithMedia failure',
            });
          });
        });

        it('should ignore sendVideo/receiveVideo when videoEnabled is false', async () => {
          await meeting.joinWithMedia({
            joinOptions,
            mediaOptions: {
              videoEnabled: false,
              sendVideo: true,
              receiveVideo: true,
              allowMediaInLobby: true,
            },
          });

          assert.calledWithMatch(
            meeting.addMediaInternal,
            sinon.match.any,
            sinon.match.any,
            sinon.match.any,
            sinon.match.any,
            sinon.match.has('videoEnabled', false).and(sinon.match.has('allowMediaInLobby', true))
          );
        });

        it('should ignore sendAudio/receiveAudio when audioEnabled is false', async () => {
          await meeting.joinWithMedia({
            joinOptions,
            mediaOptions: {
              audioEnabled: false,
              sendAudio: true,
              receiveAudio: false,
              allowMediaInLobby: true,
            },
          });

          assert.calledWithMatch(
            meeting.addMediaInternal,
            sinon.match.any,
            sinon.match.any,
            sinon.match.any,
            sinon.match.any,
            sinon.match.has('audioEnabled', false).and(sinon.match.has('allowMediaInLobby', true))
          );
        });

        it('should use provided send/receive values when videoEnabled/audioEnabled are true or not set', async () => {
          await meeting.joinWithMedia({
            joinOptions,
            mediaOptions: {
              sendVideo: true,
              receiveVideo: false,
              sendAudio: false,
              receiveAudio: true,
              allowMediaInLobby: true,
            },
          });

          assert.calledWith(
            meeting.addMediaInternal,
            sinon.match.any,
            sinon.match.any,
            sinon.match.any,
            sinon.match.any,
            sinon.match({
              sendVideo: true,
              receiveVideo: false,
              sendAudio: false,
              receiveAudio: true,
            })
          );
        });

        describe('shouldRetryMediaWithOnlyTurnTLS', () => {
          it('should pass iceTransportPolicy=relay for multistream when previous error is DTLS failure over UDP and TLS is reachable', async () => {
            meeting.isMultistream = true;
            const dtlsError = new AddMediaFailed({iceConnected: true, connectionType: 'UDP'});

            webex.meetings.reachability.isAnyClusterReachableViaProtocol = sinon
              .stub()
              .resolves(true);

            addMediaInternalStub.onFirstCall().rejects(dtlsError);
            addMediaInternalStub.onSecondCall().resolves(test4);

            await meeting.joinWithMedia({joinOptions, mediaOptions});

            assert.calledWith(
              meeting.addMediaInternal.secondCall,
              sinon.match.any,
              sinon.match.any,
              sinon.match.any,
              'relay',
              mediaOptions
            );
          });

          [
            {
              title: 'TLS is not reachable',
              prevError: new AddMediaFailed({iceConnected: true, connectionType: 'UDP'}),
              tlsReachable: false,
              isMultistream: true,
            },
            {
              title: 'error is not AddMediaFailed',
              prevError: new Error('generic error'),
              tlsReachable: true,
              isMultistream: true,
            },
            {
              title: 'error is AddMediaFailed but not DTLS failure',
              prevError: new AddMediaFailed({iceConnected: false, connectionType: 'UDP'}),
              tlsReachable: true,
              isMultistream: true,
            },
            {
              title: 'error is DTLS failure but connectionType is not UDP',
              prevError: new AddMediaFailed({iceConnected: true, connectionType: 'TURN-TLS'}),
              tlsReachable: true,
              isMultistream: true,
            },
            {
              title: 'isMultistream is false',
              prevError: new AddMediaFailed({iceConnected: true, connectionType: 'UDP'}),
              tlsReachable: true,
              isMultistream: false,
            },
          ].forEach(({title, prevError, tlsReachable, isMultistream}) => {
            it(`should pass iceTransportPolicy=undefined when ${title}`, async () => {
              meeting.join = sinon.stub().callsFake(() => {
                meeting.isMultistream = isMultistream;
                return Promise.resolve(fakeJoinResult);
              });
              webex.meetings.reachability.isAnyClusterReachableViaProtocol = sinon
                .stub()
                .resolves(tlsReachable);

              addMediaInternalStub.onFirstCall().rejects(prevError);
              addMediaInternalStub.onSecondCall().resolves(test4);

              await meeting.joinWithMedia({joinOptions, mediaOptions});

              assert.calledWith(
                meeting.addMediaInternal.secondCall,
                sinon.match.any,
                sinon.match.any,
                sinon.match.any,
                undefined,
                mediaOptions
              );
            });
          });

          it('should pass iceTransportPolicy=undefined on first attempt (no prevError)', async () => {
            await meeting.joinWithMedia({joinOptions, mediaOptions});

            assert.calledWith(
              meeting.addMediaInternal.firstCall,
              sinon.match.any,
              sinon.match.any,
              sinon.match.any,
              undefined,
              mediaOptions
            );
          });
        });

        it('should throw immediately if RTCPeerConnection is not available', async () => {
          supportsRTCPeerConnectionStub.returns(CapabilityState.NOT_CAPABLE);

          await assert.isRejected(
            meeting.joinWithMedia({
              joinOptions,
              mediaOptions,
            }),
            Errors.WebrtcApiNotAvailableError
          );

          assert.notCalled(suspendDestroyMeetingStub);
          assert.notCalled(meeting.join);
          assert.notCalled(meeting.addMediaInternal);
        });

        [
          {description: '409 error from join()', statusCode: 409, useCause: false},
          {description: '403 error from join()', statusCode: 403, useCause: false},
          {
            description: '409 error in cause (e.g. AddMediaFailed)',
            statusCode: 409,
            useCause: true,
          },
          {
            description: '403 error in cause (e.g. AddMediaFailed)',
            statusCode: 403,
            useCause: true,
          },
        ].forEach(({description, statusCode, useCause}) => {
          it(`should re-join on retry when ${description}`, async () => {
            const error = useCause
              ? Object.assign(new Error('wrapped error'), {cause: {statusCode}})
              : Object.assign(new Error('locus error'), {statusCode});

            meeting.addMediaInternal = sinon
              .stub()
              .onFirstCall()
              .rejects(error)
              .onSecondCall()
              .resolves(test4);

            const result = await meeting.joinWithMedia({joinOptions, mediaOptions});

            assert.deepEqual(result, {
              join: fakeJoinResult,
              media: test4,
              multistreamEnabled: true,
            });

            // join() should be called twice — once for the first attempt, once for the re-join
            assert.calledTwice(meeting.join);
            assert.calledTwice(generateTurnDiscoveryRequestMessageStub);
          });
        });

        it('should allow up to JOIN_WITH_MEDIA_RETRY_MAX_COUNT retries for 409 errors', async () => {
          const error409 = Object.assign(new Error('locus dropped us'), {statusCode: 409});

          meeting.addMediaInternal = sinon.stub().rejects(error409);
          meeting.join = sinon.stub().callsFake(() => Promise.resolve(fakeJoinResult));
          sinon.stub(meeting, 'leave').resolves();

          await assert.isRejected(meeting.joinWithMedia({joinOptions, mediaOptions}));

          // JOIN_WITH_MEDIA_RETRY_MAX_COUNT is 2, so we expect 3 attempts total (initial + 2 retries)
          assert.callCount(meeting.join, 3);
          assert.callCount(meeting.addMediaInternal, 3);
        });

        it('should not retry on 1-1 calls', async () => {
          const addMediaError = new Error('addMedia error');

          sinon.stub(MeetingsUtil, 'isOneOnOneCall').returns(true);

          meeting.addMediaInternal = sinon.stub().rejects(addMediaError);
          sinon.stub(meeting, 'leave').resolves();

          await assert.isRejected(
            meeting.joinWithMedia({joinOptions, mediaOptions}),
            addMediaError
          );

          // should not retry - only 1 attempt
          assert.calledOnce(meeting.join);
          assert.calledOnce(meeting.addMediaInternal);
          assert.calledOnceWithExactly(
            Metrics.sendBehavioralMetric,
            BEHAVIORAL_METRICS.JOIN_WITH_MEDIA_FAILURE,
            {
              correlation_id: meeting.correlationId,
              locus_id: meeting.locusUrl.split('/').pop(),
              reason: addMediaError.message,
              stack: addMediaError.stack,
              leaveErrorReason: undefined,
              isRetry: false,
            },
            {
              type: addMediaError.name,
            }
          );
        });
      });
      describe('#isTranscriptionSupported', () => {
        it('should return false if the feature is not supported for the meeting', () => {
          meeting.locusInfo.controls = {transcribe: {caption: false}};

          assert.equal(meeting.isTranscriptionSupported(), false);
        });
        it('should return true if webex assitant is enabled', () => {
          meeting.locusInfo.controls = {transcribe: {caption: true}};

          assert.equal(meeting.isTranscriptionSupported(), true);
        });
      });

      describe('#update hesiod llm id', () => {
        let mockVoiceaChannel;
        beforeEach(() => {
          mockVoiceaChannel = {
            onCaptionServiceIdUpdate: sinon.stub(),
            on: sinon.stub(),
            off: sinon.stub(),
          };
          meeting.voiceaChannel = mockVoiceaChannel;
        });
        afterEach(() => {
          // Restore the original methods after each test
          sinon.restore();
        });
        it('should call voiceaChannel.onCaptionServiceIdUpdate when joined', async () => {
          meeting.joinedWith = {state: 'JOINED'};
          await meeting.locusInfo.emitScoped(
            {function: 'test', file: 'test'},
            LOCUSINFO.EVENTS.CONTROLS_MEETING_HESIOD_LLM_ID_UPDATED,
            {hesiodLlmId: '123a-456b-789c'}
          );
          assert.calledWith(mockVoiceaChannel.onCaptionServiceIdUpdate, '123a-456b-789c');
        });
      });

      describe('#update spoken language', () => {
        let mockVoiceaChannel;
        beforeEach(() => {
          mockVoiceaChannel = {
            onSpokenLanguageUpdate: sinon.stub(),
            on: sinon.stub(),
            off: sinon.stub(),
          };
          meeting.voiceaChannel = mockVoiceaChannel;
          meeting.transcription = {languageOptions: {currentSpokenLanguage: 'en'}};
        });
        afterEach(() => {
          // Restore the original methods after each test
          sinon.restore();
        });
        it('should call voiceaChannel.onSpokenLanguageUpdate when joined', async () => {
          meeting.joinedWith = {state: 'JOINED'};
          await meeting.locusInfo.emitScoped(
            {function: 'test', file: 'test'},
            LOCUSINFO.EVENTS.CONTROLS_MEETING_TRANSCRIPTION_SPOKEN_LANGUAGE_UPDATED,
            {spokenLanguage: 'fr'}
          );
          assert.calledWith(mockVoiceaChannel.onSpokenLanguageUpdate, 'fr', meeting.id);
          assert.equal(meeting.transcription.languageOptions.currentSpokenLanguage, 'fr');
          assert.calledWith(
            TriggerProxy.trigger,
            meeting,
            {file: 'meeting/index', function: 'setupLocusControlsListener'},
            EVENT_TRIGGERS.MEETING_TRANSCRIPTION_SPOKEN_LANGUAGE_UPDATED
          );
        });

        it('should also call voiceaChannel.onSpokenLanguageUpdate when not joined', async () => {
          meeting.joinedWith = {state: 'NOT_JOINED'};
          await meeting.locusInfo.emitScoped(
            {function: 'test', file: 'test'},
            LOCUSINFO.EVENTS.CONTROLS_MEETING_TRANSCRIPTION_SPOKEN_LANGUAGE_UPDATED,
            {spokenLanguage: 'de'}
          );
          assert.calledWith(mockVoiceaChannel.onSpokenLanguageUpdate, 'de');
          assert.equal(meeting.transcription.languageOptions.currentSpokenLanguage, 'de');
        });
      });

      describe('#startTranscription', () => {
        let mockVoiceaChannel;

        beforeEach(() => {
          mockVoiceaChannel = {
            on: sinon.stub(),
            off: sinon.stub(),
            listenToEvents: sinon.stub(),
            turnOnCaptions: sinon.stub().resolves(),
          };
          meeting.voiceaChannel = mockVoiceaChannel;
        });

        it('should subscribe to events for the first time and avoid subscribing for future transcription starts', async () => {
          meeting.joinedWith = {
            state: 'JOINED',
          };
          meeting.areVoiceaEventsSetup = false;
          meeting.roles = ['MODERATOR'];

          await meeting.startTranscription();

          assert.equal(mockVoiceaChannel.on.callCount, 4);
          assert.equal(meeting.areVoiceaEventsSetup, true);
          assert.calledOnce(mockVoiceaChannel.turnOnCaptions);

          await meeting.startTranscription();
          assert.equal(mockVoiceaChannel.on.callCount, 4);
          assert.equal(meeting.areVoiceaEventsSetup, true);
          assert.calledTwice(mockVoiceaChannel.turnOnCaptions);
        });

        it('should listen to events and turnOnCaptions for all users', async () => {
          meeting.joinedWith = {
            state: 'JOINED',
          };
          meeting.areVoiceaEventsSetup = false;

          await meeting.startTranscription();

          assert.equal(mockVoiceaChannel.on.callCount, 4);
          assert.equal(meeting.areVoiceaEventsSetup, true);
          assert.calledOnce(mockVoiceaChannel.turnOnCaptions);
        });

        it("should throw error if request doesn't work", async () => {
          meeting.request = sinon.stub().returns(Promise.reject());

          try {
            await meeting.startTranscription();
          } catch (err) {
            assert(err, {});
          }
        });
      });

      describe('#stopTranscription', () => {
        let mockVoiceaChannel;

        beforeEach(() => {
          mockVoiceaChannel = {
            on: sinon.stub(),
            off: sinon.stub(),
            listenToEvents: sinon.stub(),
            turnOnCaptions: sinon.stub(),
            deregisterEvents: sinon.stub(),
          };
          meeting.voiceaChannel = mockVoiceaChannel;
        });

        it('should stop listening to voicea events and also trigger a stop event', () => {
          meeting.stopTranscription();
          assert.equal(mockVoiceaChannel.off.callCount, 4);
          assert.equal(meeting.areVoiceaEventsSetup, false);
          assert.calledWith(
            TriggerProxy.trigger,
            sinon.match.instanceOf(Meeting),
            {
              file: 'meeting/index',
              function: 'triggerStopReceivingTranscriptionEvent',
            },
            EVENT_TRIGGERS.MEETING_STOPPED_RECEIVING_TRANSCRIPTION
          );
        });

        it('should stop listening to voicea events even when transcription is undefined', () => {
          meeting.transcription = undefined;
          meeting.stopTranscription();
          assert.equal(mockVoiceaChannel.off.callCount, 4);
          assert.equal(meeting.areVoiceaEventsSetup, false);
          assert.calledWith(
            TriggerProxy.trigger,
            sinon.match.instanceOf(Meeting),
            {
              file: 'meeting/index',
              function: 'triggerStopReceivingTranscriptionEvent',
            },
            EVENT_TRIGGERS.MEETING_STOPPED_RECEIVING_TRANSCRIPTION
          );
        });
      });

      describe('#setCaptionLanguage', () => {
        let mockVoiceaChannel;

        beforeEach(() => {
          meeting.isTranscriptionSupported = sinon.stub();
          meeting.transcription = {languageOptions: {}};
          mockVoiceaChannel = {
            on: sinon.stub(),
            off: sinon.stub(),
            setCaptionLanguage: sinon.stub(),
            requestLanguage: sinon.stub(),
          };
          meeting.voiceaChannel = mockVoiceaChannel;
        });

        afterEach(() => {
          // Restore the original methods after each test
          sinon.restore();
        });

        it('should reject if transcription is not supported', (done) => {
          meeting.isTranscriptionSupported.returns(false);

          meeting.setCaptionLanguage('fr').catch((error) => {
            assert.equal(error.message, 'Webex Assistant is not enabled/supported');
            done();
          });
        });

        it('should resolve with the language code on successful language update', (done) => {
          meeting.isTranscriptionSupported.returns(true);
          const languageCode = 'fr';

          meeting.setCaptionLanguage(languageCode).then((resolvedLanguageCode) => {
            assert.calledWith(mockVoiceaChannel.requestLanguage, languageCode);
            assert.equal(resolvedLanguageCode, languageCode);
            assert.equal(
              meeting.transcription.languageOptions.currentCaptionLanguage,
              languageCode
            );
            done();
          });

          assert.calledOnceWithMatch(mockVoiceaChannel.on, VOICEAEVENTS.CAPTION_LANGUAGE_UPDATE);

          // Trigger the event
          const voiceaListenerLangugeUpdate = mockVoiceaChannel.on.getCall(0).args[1];
          voiceaListenerLangugeUpdate({statusCode: 200, languageCode});
        });

        it('should reject if the statusCode in payload is not 200', (done) => {
          meeting.isTranscriptionSupported.returns(true);
          const languageCode = 'fr';
          const rejectPayload = {
            statusCode: 400,
            message: 'some error message',
          };

          meeting.setCaptionLanguage(languageCode).catch((payload) => {
            assert.equal(payload, rejectPayload);
            done();
          });

          assert.calledOnceWithMatch(mockVoiceaChannel.on, VOICEAEVENTS.CAPTION_LANGUAGE_UPDATE);

          // Trigger the event
          const voiceaListenerLangugeUpdate = mockVoiceaChannel.on.getCall(0).args[1];
          voiceaListenerLangugeUpdate(rejectPayload);
        });
      });

      describe('#setSpokenLanguage', () => {
        let mockVoiceaChannel;

        beforeEach(() => {
          meeting.isTranscriptionSupported = sinon.stub();
          meeting.transcription = {languageOptions: {}};
          mockVoiceaChannel = {
            on: sinon.stub(),
            off: sinon.stub(),
            setSpokenLanguage: sinon.stub(),
          };
          meeting.voiceaChannel = mockVoiceaChannel;
          meeting.roles = ['MODERATOR'];
        });

        afterEach(() => {
          // Restore the original methods after each test
          sinon.restore();
        });

        it('should reject if transcription is not supported', (done) => {
          meeting.isTranscriptionSupported.returns(false);

          meeting.setSpokenLanguage('fr').catch((error) => {
            assert.equal(error.message, 'Webex Assistant is not enabled/supported');
            done();
          });
        });

        it('should reject if current user is not a host', (done) => {
          meeting.isTranscriptionSupported.returns(true);
          meeting.roles = ['COHOST'];

          meeting.setSpokenLanguage('fr').catch((error) => {
            assert.equal(error.message, 'Only host can set spoken language');
            done();
          });
        });

        it('should resolve with the language code on successful language update', (done) => {
          meeting.isTranscriptionSupported.returns(true);
          const languageCode = 'fr';

          meeting.setSpokenLanguage(languageCode).then((resolvedLanguageCode) => {
            assert.calledWith(mockVoiceaChannel.setSpokenLanguage, languageCode);
            assert.equal(resolvedLanguageCode, languageCode);
            assert.equal(meeting.transcription.languageOptions.currentSpokenLanguage, languageCode);
            done();
          });

          assert.calledOnceWithMatch(mockVoiceaChannel.on, VOICEAEVENTS.SPOKEN_LANGUAGE_UPDATE);

          // Trigger the event
          const voiceaListenerLangugeUpdate = mockVoiceaChannel.on.getCall(0).args[1];
          voiceaListenerLangugeUpdate({languageCode});
        });

        it('should reject if the language code does not exist in payload', (done) => {
          meeting.isTranscriptionSupported.returns(true);
          const languageCode = 'fr';
          const rejectPayload = {
            message: 'some error message',
          };

          meeting.setSpokenLanguage(languageCode).catch((payload) => {
            assert.equal(payload, rejectPayload);
            done();
          });

          assert.calledOnceWithMatch(mockVoiceaChannel.on, VOICEAEVENTS.SPOKEN_LANGUAGE_UPDATE);

          // Trigger the event
          const voiceaListenerLangugeUpdate = mockVoiceaChannel.on.getCall(0).args[1];
          voiceaListenerLangugeUpdate(rejectPayload);
        });
      });

      describe('transcription events', () => {
        beforeEach(() => {
          meeting.trigger = sinon.stub();
        });

        it('should trigger meeting:caption-received event', () => {
          meeting.voiceaListenerCallbacks[VOICEAEVENTS.NEW_CAPTION]({});
          assert.calledWith(meeting.trigger, EVENT_TRIGGERS.MEETING_CAPTION_RECEIVED);
        });

        it('should retain and emit spoken languages for a host announcement', () => {
          const payload = {
            currentSpokenLanguage: 'en',
            spokenLanguages: ['en', 'fr'],
          };

          sinon.stub(meeting, 'getCurUserType').returns('host');

          meeting.voiceaListenerCallbacks[VOICEAEVENTS.VOICEA_ANNOUNCEMENT](payload);

          assert.deepEqual(meeting.transcription.languageOptions, payload);
          assert.calledWithExactly(
            meeting.trigger,
            EVENT_TRIGGERS.MEETING_STARTED_RECEIVING_TRANSCRIPTION,
            payload
          );
        });

        it('should emit without spoken languages for a non-host while preserving them internally', () => {
          const payload = {
            currentSpokenLanguage: 'en',
            spokenLanguages: ['en', 'fr'],
          };

          sinon.stub(meeting, 'getCurUserType').returns('attendee');

          meeting.voiceaListenerCallbacks[VOICEAEVENTS.VOICEA_ANNOUNCEMENT](payload);

          assert.deepEqual(meeting.transcription.languageOptions.spokenLanguages, ['en', 'fr']);
          assert.calledWithExactly(
            meeting.trigger,
            EVENT_TRIGGERS.MEETING_STARTED_RECEIVING_TRANSCRIPTION,
            {currentSpokenLanguage: 'en'}
          );
        });

        it('should trigger meeting:caption-received event', () => {
          meeting.voiceaListenerCallbacks[VOICEAEVENTS.NEW_CAPTION]({});
          assert.calledWith(meeting.trigger, EVENT_TRIGGERS.MEETING_CAPTION_RECEIVED);
        });
      });

      describe('#isReactionsSupported', () => {
        it('should return false if the feature is not supported for the meeting', () => {
          meeting.locusInfo.controls = {reactions: {enabled: false}};

          assert.equal(meeting.isReactionsSupported(), false);
        });
        it('should return true if the feature is not supported for the meeting', () => {
          meeting.locusInfo.controls = {reactions: {enabled: true}};

          assert.equal(meeting.isReactionsSupported(), true);
        });
      });

      describe('#pstnUpdate', () => {
        beforeEach(() => {
          meeting.locusInfo.self = {state: 'IDLE'};
          meeting.dialOutUrl = 'dialout:///8167d5ec-40c8-49b8-b49a-8717dbaa7d3a';
        });

        it('checks event MEETING_SELF_PHONE_AUDIO_UPDATE can return reason', () => {
          const fakePayload = {
            newSelf: {
              pstnDevices: [
                {
                  attendeeId: 'test-id',
                  url: 'dialout:///8167d5ec-40c8-49b8-b49a-8717dbaa7d3a',
                  deviceType: 'PROVISIONAL',
                  state: 'LEFT',
                  reason: 'FAILURE',
                },
              ],
            },
          };

          meeting.pstnUpdate(fakePayload);

          assert.calledWith(
            TriggerProxy.trigger,
            sinon.match.instanceOf(Meeting),
            {
              file: 'meeting/index',
              function: 'setUpLocusSelfListener',
            },
            EVENT_TRIGGERS.MEETING_SELF_PHONE_AUDIO_UPDATE,
            {
              dialIn: {
                status: '',
                attendeeId: undefined,
              },
              dialOut: {
                status: 'LEFT',
                attendeeId: 'test-id',
                reason: 'FAILURE',
              },
            }
          );
        });

        it('checks event MEETING_SELF_PHONE_AUDIO_UPDATE can return undefined reason', () => {
          const fakePayload = {
            newSelf: {
              pstnDevices: [
                {
                  attendeeId: 'test-id',
                  url: 'dialout:///8167d5ec-40c8-49b8-b49a-8717dbaa7d3a',
                  deviceType: 'PROVISIONAL',
                  state: 'LEFT',
                },
              ],
            },
          };

          meeting.pstnUpdate(fakePayload);

          assert.calledWith(
            TriggerProxy.trigger,
            sinon.match.instanceOf(Meeting),
            {
              file: 'meeting/index',
              function: 'setUpLocusSelfListener',
            },
            EVENT_TRIGGERS.MEETING_SELF_PHONE_AUDIO_UPDATE,
            {
              dialIn: {
                status: '',
                attendeeId: undefined,
              },
              dialOut: {
                status: 'LEFT',
                attendeeId: 'test-id',
                reason: undefined,
              },
            }
          );
        });
      });

      describe('#processRelayEvent', () => {
        it('should process a Reaction event type', () => {
          meeting.isReactionsSupported = sinon.stub().returns(true);
          meeting.config.receiveReactions = true;
          const fakeSendersName = 'Fake reactors name';
          meeting.members.membersCollection.get = sinon.stub().returns({name: fakeSendersName});
          const fakeReactionPayload = {
            type: 'fake_type',
            codepoints: 'fake_codepoints',
            shortcodes: 'fake_shortcodes',
            tone: {
              type: 'fake_tone_type',
              codepoints: 'fake_tone_codepoints',
              shortcodes: 'fake_tone_shortcodes',
            },
          };
          const fakeSenderPayload = {
            participantId: 'fake_participant_id',
          };
          const fakeProcessedReaction = {
            reaction: fakeReactionPayload,
            sender: {
              id: fakeSenderPayload.participantId,
              name: fakeSendersName,
            },
          };
          const fakeRelayEvent = {
            data: {
              relayType: REACTION_RELAY_TYPES.REACTION,
              reaction: fakeReactionPayload,
              sender: fakeSenderPayload,
            },
          };
          meeting.processRelayEvent(fakeRelayEvent);
          assert.calledWith(
            TriggerProxy.trigger,
            sinon.match.instanceOf(Meeting),
            {
              file: 'meeting/index',
              function: 'join',
            },
            EVENT_TRIGGERS.MEETING_RECEIVE_REACTIONS,
            fakeProcessedReaction
          );
        });

        it('should fail quietly if participantId does not exist in membersCollection', () => {
          LoggerProxy.logger.warn = sinon.stub();
          meeting.isReactionsSupported = sinon.stub().returns(true);
          meeting.config.receiveReactions = true;
          const fakeSendersName = 'Fake reactors name';
          const fakeReactionPayload = {
            type: 'fake_type',
            codepoints: 'fake_codepoints',
            shortcodes: 'fake_shortcodes',
            tone: {
              type: 'fake_tone_type',
              codepoints: 'fake_tone_codepoints',
              shortcodes: 'fake_tone_shortcodes',
            },
          };
          const fakeSenderPayload = {
            participantId: 'fake_participant_id',
          };
          const fakeProcessedReaction = {
            reaction: fakeReactionPayload,
            sender: {
              id: fakeSenderPayload.participantId,
              name: fakeSendersName,
            },
          };
          const fakeRelayEvent = {
            data: {
              relayType: REACTION_RELAY_TYPES.REACTION,
              reaction: fakeReactionPayload,
              sender: fakeSenderPayload,
            },
          };
          meeting.processRelayEvent(fakeRelayEvent);
          assert.calledWith(
            LoggerProxy.logger.warn,
            `Meeting:index#processRelayEvent --> Skipping handling of react for ${meeting.id}. participantId fake_participant_id does not exist in membersCollection.`
          );
          assert.neverCalledWith(
            TriggerProxy.trigger,
            sinon.match.instanceOf(Meeting),
            {
              file: 'meeting/index',
              function: 'join',
            },
            EVENT_TRIGGERS.MEETING_RECEIVE_REACTIONS,
            fakeProcessedReaction
          );
        });

        it('should process if participantId does not exist in membersCollection but has displayName in Webinar', () => {
          LoggerProxy.logger.warn = sinon.stub();
          meeting.isReactionsSupported = sinon.stub().returns(true);
          meeting.config.receiveReactions = true;
          meeting.locusInfo.info = {isWebinar: true};
          const fakeSendersName = 'Fake reactors name';
          const fakeReactionPayload = {
            type: 'fake_type',
            codepoints: 'fake_codepoints',
            shortcodes: 'fake_shortcodes',
            tone: {
              type: 'fake_tone_type',
              codepoints: 'fake_tone_codepoints',
              shortcodes: 'fake_tone_shortcodes',
            },
          };
          const fakeSenderPayload = {
            displayName: 'Fake reactors name',
            participantId: 'fake_participant_id',
          };
          const fakeProcessedReaction = {
            reaction: fakeReactionPayload,
            sender: {
              id: fakeSenderPayload.participantId,
              name: fakeSendersName,
            },
          };
          const fakeRelayEvent = {
            data: {
              relayType: REACTION_RELAY_TYPES.REACTION,
              reaction: fakeReactionPayload,
              sender: fakeSenderPayload,
            },
          };
          meeting.processRelayEvent(fakeRelayEvent);
          assert.calledWith(
            TriggerProxy.trigger,
            sinon.match.instanceOf(Meeting),
            {
              file: 'meeting/index',
              function: 'join',
            },
            EVENT_TRIGGERS.MEETING_RECEIVE_REACTIONS,
            fakeProcessedReaction
          );
        });

        [
          // Main session scenarios (no practice session active)
          {
            title:
              'should skip a reaction when the relay route does not match the LLM binding (main session)',
            route: 'wrong-route',
            channelBinding: 'main-binding',
            practiceSessionConnected: false,
            practiceSessionBinding: undefined,
            shouldProcess: false,
          },
          {
            title:
              'should process a reaction when the relay route matches the LLM binding (main session)',
            route: 'main-binding',
            channelBinding: 'main-binding',
            practiceSessionConnected: false,
            practiceSessionBinding: undefined,
            shouldProcess: true,
          },
          {
            title: 'should process a reaction when no LLM channel exists',
            route: 'some-route',
            channelBinding: null, // No channel
            practiceSessionConnected: false,
            practiceSessionBinding: undefined,
            shouldProcess: true,
          },
          {
            title: 'should process a reaction when LLM channel has no binding',
            route: 'some-route',
            channelBinding: undefined, // Channel exists but no binding
            practiceSessionConnected: false,
            practiceSessionBinding: undefined,
            shouldProcess: true,
          },
          // Practice session active scenarios
          {
            title: 'should skip a reaction routed to main binding when practice session is active',
            route: 'main-binding',
            channelBinding: 'main-binding',
            practiceSessionConnected: true,
            practiceSessionBinding: 'ps-binding',
            shouldProcess: false,
          },
          {
            title: 'should process a reaction routed to PS binding when practice session is active',
            route: 'ps-binding',
            channelBinding: 'main-binding',
            practiceSessionConnected: true,
            practiceSessionBinding: 'ps-binding',
            shouldProcess: true,
          },
          {
            title:
              'should skip a reaction routed to PS binding when practice session is NOT active',
            route: 'ps-binding',
            channelBinding: 'main-binding',
            practiceSessionConnected: false,
            practiceSessionBinding: 'ps-binding',
            shouldProcess: false,
          },
          {
            title:
              'should process a reaction routed to main binding when practice session is NOT active',
            route: 'main-binding',
            channelBinding: 'main-binding',
            practiceSessionConnected: false,
            practiceSessionBinding: 'ps-binding',
            shouldProcess: true,
          },
        ].forEach(
          ({
            title,
            route,
            channelBinding,
            practiceSessionConnected,
            practiceSessionBinding,
            shouldProcess,
          }) => {
            it(title, () => {
              meeting.isReactionsSupported = sinon.stub().returns(true);
              meeting.config.receiveReactions = true;
              const fakeSendersName = 'Fake reactors name';
              meeting.members.membersCollection.get = sinon.stub().returns({name: fakeSendersName});

              // Mock the llmChannel on the meeting
              if (channelBinding === null) {
                meeting.llmChannel = undefined;
              } else {
                meeting.llmChannel = {
                  getBinding: sinon.stub().returns(channelBinding),
                };
              }

              // Mock the webinar with practice session state
              meeting.webinar = {
                _practiceSessionLLMChannel: practiceSessionConnected
                  ? {isConnected: sinon.stub().returns(true)}
                  : undefined,
                isPracticeSessionLLMChannelConnected: sinon
                  .stub()
                  .returns(practiceSessionConnected),
                getPracticeSessionBinding: sinon.stub().returns(practiceSessionBinding),
              };

              const fakeReactionPayload = {
                type: 'fake_type',
                codepoints: 'fake_codepoints',
                shortcodes: 'fake_shortcodes',
              };
              const fakeSenderPayload = {
                participantId: 'fake_participant_id',
              };
              const fakeRelayEvent = {
                headers: {route},
                data: {
                  relayType: REACTION_RELAY_TYPES.REACTION,
                  reaction: fakeReactionPayload,
                  sender: fakeSenderPayload,
                },
              };
              const fakeProcessedReaction = {
                reaction: fakeReactionPayload,
                sender: {
                  id: fakeSenderPayload.participantId,
                  name: fakeSendersName,
                },
              };

              TriggerProxy.trigger.resetHistory();
              meeting.processRelayEvent(fakeRelayEvent);

              if (shouldProcess) {
                assert.calledWith(
                  TriggerProxy.trigger,
                  sinon.match.instanceOf(Meeting),
                  {
                    file: 'meeting/index',
                    function: 'join',
                  },
                  EVENT_TRIGGERS.MEETING_RECEIVE_REACTIONS,
                  fakeProcessedReaction
                );
              } else {
                assert.notCalled(TriggerProxy.trigger);
              }
            });
          }
        );
      });

      describe('#handleLLMOnline', () => {
        it('emits transcription connected events', () => {
          meeting.handleLLMOnline();
          assert.calledWith(
            TriggerProxy.trigger,
            sinon.match.instanceOf(Meeting),
            {
              file: 'meeting/index',
              function: 'handleLLMOnline',
            },
            EVENT_TRIGGERS.MEETING_TRANSCRIPTION_CONNECTED
          );
        });

        it('calls syncAllHashTreeDatasets on locusInfo', () => {
          sinon.stub(meeting.locusInfo, 'syncAllHashTreeDatasets').resolves();

          meeting.handleLLMOnline();

          assert.calledOnceWithExactly(meeting.locusInfo.syncAllHashTreeDatasets, {onlyLLM: true});
        });
      });

      describe('#join', () => {
        let sandbox = null;
        let setCorrelationIdSpy;
        const joinMeetingResult = 'JOIN_MEETINGS_OPTION_RESULT';

        beforeEach(() => {
          sandbox = sinon.createSandbox();
        });

        afterEach(() => {
          sandbox.restore();
          sandbox = null;
        });

        it('should have #join', () => {
          assert.exists(meeting.join);
        });

        beforeEach(() => {
          setCorrelationIdSpy = sinon.spy(meeting, 'setCorrelationId');
          meeting.setLocus = sinon.stub().returns(true);
          webex.meetings.registered = true;
          sinon.stub(meeting, 'updateLLMConnection').returns(Promise.resolve());
        });

        describe('successful', () => {
          beforeEach(() => {
            sandbox.stub(MeetingUtil, 'joinMeeting').returns(Promise.resolve(joinMeetingResult));
          });

          it('should join the meeting and return promise', async () => {
            const join = meeting.join({pstnAudioType: 'dial-in'});
            meeting.config.enableAutomaticLLM = true;

            assert.calledWith(webex.internal.newMetrics.submitClientEvent, {
              name: 'client.call.initiated',
              payload: {
                trigger: 'user-interaction',
                isRoapCallEnabled: true,
                pstnAudioType: 'dial-in',
              },
              options: {meetingId: meeting.id},
            });

            assert.exists(join.then);
            const result = await join;

            assert.calledOnce(MeetingUtil.joinMeeting);
            assert.calledOnce(webex.internal.device.meetingStarted);
            assert.equal(result, joinMeetingResult);
            // With factory pattern, event is registered on the channel, not the plugin
            if (meeting.llmChannel) {
              assert.calledWith(meeting.llmChannel.on, 'online', meeting.handleMainLLMOnline);
            }
          });

          [true, false].forEach((enableMultistream) => {
            it(`should instantiate LocusMediaRequest with correct parameters (enableMultistream=${enableMultistream})`, async () => {
              meeting.config.deviceType = 'web';
              meeting.webex.meetings.geoHintInfo = {regionCode: 'EU', countryCode: 'UK'};

              const mockLocusMediaRequestCtor = sinon
                .stub(LocusMediaRequestModule, 'LocusMediaRequest')
                .returns({
                  id: 'fake LocusMediaRequest instance',
                });

              await meeting.join({enableMultistream});

              assert.calledOnceWithExactly(
                mockLocusMediaRequestCtor,
                {
                  correlationId: meeting.correlationId,
                  meetingId: meeting.id,
                  device: {
                    url: meeting.deviceUrl,
                    deviceType: meeting.config.deviceType,
                    countryCode: 'UK',
                    regionCode: 'EU',
                  },
                  preferTranscoding: !enableMultistream,
                  getCurrentSelfUrl: sinon.match.func,
                  waitForSelfUrlChange: sinon.match.func,
                },
                {
                  parent: meeting.webex,
                }
              );
            });
          });

          it('should take trigger from meeting joinTrigger if available', () => {
            meeting.updateCallStateForMetrics({joinTrigger: 'fake-join-trigger'});
            const join = meeting.join();

            assert.calledWithMatch(webex.internal.newMetrics.submitClientEvent, {
              name: 'client.call.initiated',
              payload: {trigger: 'fake-join-trigger', isRoapCallEnabled: true},
              options: {meetingId: meeting.id},
            });
          });

          it('should not create new correlation ID on join immediately after create', async () => {
            await meeting.join();
            sinon.assert.notCalled(setCorrelationIdSpy);
          });

          it('should create new correlation ID when already joined', async () => {
            meeting.hasJoinedOnce = true;
            await meeting.join();
            sinon.assert.called(setCorrelationIdSpy);
          });

          it('should use provided correlation ID and not regenerate one when already joined', async () => {
            meeting.hasJoinedOnce = true;
            await meeting.join({correlationId: '123'});
            sinon.assert.called(setCorrelationIdSpy);
            assert.equal(meeting.correlationId, '123');
          });

          it('should not send client.call.initiated if told not to', async () => {
            await meeting.join({sendCallInitiated: false});

            sinon.assert.notCalled(webex.internal.newMetrics.submitClientEvent);
          });
        });

        describe('failure', () => {
          beforeEach(() => {
            sandbox.stub(MeetingUtil, 'joinMeeting').returns(Promise.reject());
            meeting.logger.log = sinon.stub().returns(true);
          });

          describe('guest join', () => {
            beforeEach(() => {
              MeetingUtil.isPinOrGuest = sinon.stub().returns(true);
              MeetingUtil.hasOwner = sinon.stub().returns(false);
            });
            it('should try to join the meeting and return intent failure promise', async () => {
              await meeting.join().catch(() => {
                assert.calledOnce(MeetingUtil.joinMeeting);
              });
            });
            it('should succeed when called again after IntentToJoinError error', async () => {
              let joinSucceeded = false;

              try {
                await meeting.join();
                joinSucceeded = true;
              } catch (e) {
                assert.instanceOf(e, IntentToJoinError);
              }
              assert.isFalse(joinSucceeded);

              // IntentToJoinError means that client should call join() again
              // with moderator and pin explicitly set
              MeetingUtil.joinMeeting = sinon.stub().returns(Promise.resolve());
              await meeting.join({pin: '1234', moderator: false});
              assert.calledWith(MeetingUtil.joinMeeting, meeting, {moderator: false, pin: '1234'});
            });
          });

          it('should throw error if device is not registered', async () => {
            webex.meetings.registered = false;
            await meeting.join().catch((error) => {
              assert.equal(error.message, 'Meeting:index#join --> Device not registered');
            });
          });

          it('should handle join failure', async () => {
            MeetingUtil.isPinOrGuest = sinon.stub().returns(false);
            webex.internal.newMetrics.submitClientEvent = sinon.stub();

            await meeting.join().catch(() => {
              assert.calledOnce(MeetingUtil.joinMeeting);

              assert.calledOnce(webex.internal.newMetrics.submitClientEvent);
              assert.calledWithMatch(webex.internal.newMetrics.submitClientEvent, {
                name: 'client.call.initiated',
                payload: {
                  trigger: 'user-interaction',
                  isRoapCallEnabled: true,
                  pstnAudioType: undefined,
                },
                options: {meetingId: meeting.id},
              });
            });
          });
          it('should fail if password is required', async () => {
            meeting.passwordStatus = PASSWORD_STATUS.REQUIRED;
            await assert.isRejected(meeting.join(), PasswordError);
          });
          it('should fail if captcha is required', async () => {
            meeting.requiredCaptcha = {captchaId: 'aaa'};
            await assert.isRejected(meeting.join(), CaptchaError);
          });
          describe('total failure', () => {
            beforeEach(() => {
              MeetingUtil.isPinOrGuest = sinon.stub().returns(false);
            });
          });
          it('should try to join the meeting and return promise reject', async () => {
            await meeting.join().catch(() => {
              assert.calledOnce(MeetingUtil.joinMeeting);
            });
          });
        });

        describe('lmm, transcription & permissionTokenRefresh decoupling', () => {
          beforeEach(() => {
            sandbox.stub(MeetingUtil, 'joinMeeting').returns(Promise.resolve(joinMeetingResult));
          });

          describe('llm', () => {
            beforeEach(() => {
              // Realistic post-sync locusInfo state: updateLLMConnection requires both
              // of these to be populated before it will create/register a channel.
              meeting.locusInfo.url = 'https://locus-a.example.com/locus/api/v1/loci/locus-id';
              meeting.locusInfo.info = {datachannelUrl: 'https://example.com/datachannel-url'};
            });

            it('makes sure that join does not wait for update llm connection promise', async () => {
              const defer = new Defer();

              meeting.config.enableAutomaticLLM = true;
              meeting.updateLLMConnection.returns(defer.promise);

              const result = await meeting.join();

              assert.equal(result, joinMeetingResult);

              defer.resolve();
            });

            it('should call updateLLMConnection as part of joining if config value is set', async () => {
              meeting.config.enableAutomaticLLM = true;
              meeting.updateLLMConnection.resolves();

              await meeting.join();

              assert.calledOnce(meeting.updateLLMConnection);
            });

            it('should not call updateLLMConnection as part of joining if config value is not set', async () => {
              meeting.updateLLMConnection.resolves();
              await meeting.join();

              assert.notCalled(meeting.updateLLMConnection);
            });

            it('handles catching error of llm connection later, and join still resolves', async () => {
              const defer = new Defer();

              meeting.config.enableAutomaticLLM = true;
              meeting.updateLLMConnection.returns(defer.promise);

              const result = await meeting.join();

              assert.equal(result, joinMeetingResult);

              defer.reject(new Error('bad day', {cause: 'bad weather'}));

              try {
                await defer.promise;
              } catch (err) {
                assert.deepEqual(Metrics.sendBehavioralMetric.getCalls()[0].args, [
                  BEHAVIORAL_METRICS.JOIN_SUCCESS,
                  {correlation_id: meeting.correlationId},
                ]);

                assert.deepEqual(Metrics.sendBehavioralMetric.getCalls()[1].args, [
                  BEHAVIORAL_METRICS.LLM_CONNECTION_AFTER_JOIN_FAILURE,
                  {
                    correlation_id: meeting.correlationId,
                    reason: err.message,
                    stack: err.stack,
                  },
                ]);
              }
            });

            it('updates E2EE signaling after the LLM channel connects', async () => {
              const e2ee = {llmChannelChanged: sinon.stub()};
              const mockChannel = createMockLLMChannel();

              meeting.e2ee = e2ee;
              sinon.stub(meeting, 'isJoined').returns(true);
              webex.internal.llm.createChannel.returns(mockChannel);
              meeting.updateLLMConnection.restore();

              await meeting.updateLLMConnection();

              assert.calledOnce(e2ee.llmChannelChanged);
              assert.strictEqual(meeting.llmChannel, mockChannel);
            });

            it('updates E2EE signaling when the LLM connection fails', async () => {
              const e2ee = {llmChannelChanged: sinon.stub()};
              const mockChannel = createMockLLMChannel({
                registerAndConnect: sinon.stub().rejects(new Error('connect failed')),
              });

              meeting.e2ee = e2ee;
              sinon.stub(meeting, 'isJoined').returns(true);
              webex.internal.llm.createChannel.returns(mockChannel);
              meeting.updateLLMConnection.restore();

              await assert.isRejected(meeting.updateLLMConnection(), 'connect failed');

              assert.calledTwice(e2ee.llmChannelChanged);
              assert.isUndefined(meeting.llmChannel);
            });

            it('updates E2EE signaling when the LLM channel is cleaned up', async () => {
              const e2ee = {llmChannelChanged: sinon.stub()};
              const mockChannel = createMockLLMChannel();

              meeting.e2ee = e2ee;
              meeting.llmChannel = mockChannel;
              sinon.stub(meeting.annotation, 'deregisterEvents');
              sinon.stub(meeting, 'clearLLMHealthCheckTimer');

              await meeting.cleanupLLMConneciton({preserveVoiceaChannel: true});

              assert.calledOnce(e2ee.llmChannelChanged);
              assert.isUndefined(meeting.llmChannel);
            });

            it('handles Locus LLM events', async () => {
              const locusInfoParseStub = sinon.stub(meeting.locusInfo, 'parse');
              sinon.stub(meeting, 'isJoined').returns(true);

              let locusLLMEventListener;
              const mockChannel = createMockLLMChannel({
                on: sinon.stub().callsFake((eventName, callback) => {
                  if (eventName === 'event:locus.state_message') {
                    locusLLMEventListener = callback;
                  }
                }),
              });
              webex.internal.llm.createChannel = sinon.stub().returns(mockChannel);

              meeting.updateLLMConnection.restore();

              await meeting.updateLLMConnection();

              assert.isDefined(locusLLMEventListener, 'LLM event listener should be registered');

              const eventData = {
                eventType: 'locus.state_message',
                stateElementsMessage: {
                  header: {messageId: 'msg-1'},
                  elements: [],
                },
              };

              locusLLMEventListener({data: eventData});

              assert.calledOnceWithExactly(locusInfoParseStub, meeting, eventData);
            });

            it('UpdateLLMConnection sends a metric if not connected after timeout', async () => {
              sinon.stub(meeting, 'isJoined').returns(true);

              const mockChannel = createMockLLMChannel({hasEverConnected: true});
              webex.internal.llm.createChannel = sinon.stub().returns(mockChannel);

              meeting.updateLLMConnection.restore();

              await meeting.updateLLMConnection();

              fakeClock.tick(3 * 60 * 1000);

              assert.calledWith(
                Metrics.sendBehavioralMetric,
                BEHAVIORAL_METRICS.LLM_HEALTHCHECK_FAILURE,
                {
                  correlation_id: meeting.correlationId,
                  hasEverConnected: true,
                }
              );
            });

            it('emits breakout join response metric only once per breakoutMoveId', async () => {
              sinon.stub(meeting, 'isJoined').returns(true);
              sinon.stub(meeting.webex.internal.llm, 'isConnected').returns(false);
              sinon.stub(meeting.webex.internal.llm, 'registerAndConnect').resolves({
                clientLLMDatachannelResponseTime: 10,
                clientLLMWebSocketConnectTime: 20,
              });

              meeting.meetingInfo.enableConvergedArchitecture = true;
              meeting.breakouts.set('breakoutMoveId', 'move-id-1');
              meeting.breakouts.set('sessionType', 'BREAKOUT');
              meeting.breakouts.set('status', 'OPEN');
              meeting.breakouts.set('currentBreakoutSession', {
                sessionId: 'session-id-1',
                groupId: 'group-id-1',
              });

              webex.internal.newMetrics.submitClientEvent.resetHistory();
              meeting.updateLLMConnection.restore();

              await meeting.updateLLMConnection();
              await meeting.updateLLMConnection();

              const joinResponseCalls = webex.internal.newMetrics.submitClientEvent
                .getCalls()
                .filter((call) => call.args[0]?.name === 'client.breakout-session.join.response');

              assert.lengthOf(joinResponseCalls, 1);
              assert.equal(joinResponseCalls[0].args[0].options.meetingId, meeting.id);
            });

            it('does not emit breakout join response metric when breakout session is missing', async () => {
              sinon.stub(meeting, 'isJoined').returns(true);
              sinon.stub(meeting.webex.internal.llm, 'isConnected').returns(false);
              sinon.stub(meeting.webex.internal.llm, 'registerAndConnect').resolves({
                clientLLMDatachannelResponseTime: 10,
                clientLLMWebSocketConnectTime: 20,
              });

              meeting.meetingInfo.enableConvergedArchitecture = true;
              meeting.breakouts.set('breakoutMoveId', 'move-id-1');

              webex.internal.newMetrics.submitClientEvent.resetHistory();
              meeting.updateLLMConnection.restore();

              await meeting.updateLLMConnection();

              const joinResponseCalls = webex.internal.newMetrics.submitClientEvent
                .getCalls()
                .filter((call) => call.args[0]?.name === 'client.breakout-session.join.response');

              assert.lengthOf(joinResponseCalls, 0);
            });

            it('does not emit failed breakout join response metric when breakout session is missing', async () => {
              sinon.stub(meeting, 'isJoined').returns(true);
              const mockChannel = createMockLLMChannel({
                registerAndConnect: sinon.stub().rejects(new Error('failed to connect LLM')),
              });
              webex.internal.llm.createChannel = sinon.stub().returns(mockChannel);

              meeting.meetingInfo.enableConvergedArchitecture = true;
              meeting.breakouts.set('breakoutMoveId', 'move-id-1');

              webex.internal.newMetrics.submitClientEvent.resetHistory();
              meeting.updateLLMConnection.restore();

              try {
                await meeting.updateLLMConnection();
                assert.fail('Expected updateLLMConnection to reject');
              } catch (error) {
                assert.equal(error.message, 'failed to connect LLM');
              }

              const joinResponseCalls = webex.internal.newMetrics.submitClientEvent
                .getCalls()
                .filter((call) => call.args[0]?.name === 'client.breakout-session.join.response');

              assert.lengthOf(joinResponseCalls, 0);
            });

            it('emits llm breakout join response metric after suppressing join response without llmLatency', async () => {
              sinon.stub(meeting, 'isJoined').returns(true);
              const mockChannel = createMockLLMChannel({
                registerAndConnect: sinon.stub().resolves({
                  clientLLMDatachannelResponseTime: 10,
                  clientLLMWebSocketConnectTime: 20,
                }),
              });
              webex.internal.llm.createChannel = sinon.stub().returns(mockChannel);

              meeting.config.enableAutomaticLLM = true;
              meeting.meetingInfo.enableConvergedArchitecture = true;
              meeting.breakouts.set('breakoutMoveId', 'move-id-1');
              meeting.breakouts.set('sessionType', 'BREAKOUT');
              meeting.breakouts.set('status', 'OPEN');
              meeting.breakouts.set('currentBreakoutSession', {
                sessionId: 'session-id-1',
                groupId: 'group-id-1',
              });

              assert.isFalse(meeting.shouldEmitBreakoutJoinResponseMetric('move-id-1'));

              webex.internal.newMetrics.submitClientEvent.resetHistory();
              meeting.updateLLMConnection.restore();

              await meeting.updateLLMConnection();

              const joinResponseCalls = webex.internal.newMetrics.submitClientEvent
                .getCalls()
                .filter((call) => call.args[0]?.name === 'client.breakout-session.join.response');

              assert.lengthOf(joinResponseCalls, 1);
              assert.deepEqual(joinResponseCalls[0].args[0].payload.llmLatency, {
                clientLLMDatachannelResponseTime: 10,
                clientLLMWebSocketConnectTime: 20,
              });
            });

            it('emits breakout join response metric with llmLatency when returning to main session', async () => {
              sinon.stub(meeting, 'isJoined').returns(true);
              const mockChannel = createMockLLMChannel({
                registerAndConnect: sinon.stub().resolves({
                  clientLLMDatachannelResponseTime: 10,
                  clientLLMWebSocketConnectTime: 20,
                }),
              });
              webex.internal.llm.createChannel = sinon.stub().returns(mockChannel);

              meeting.meetingInfo.enableConvergedArchitecture = true;
              meeting.breakouts.set('breakoutMoveId', 'move-id-1');
              meeting.breakouts.set('sessionType', 'MAIN');
              meeting.breakouts.set('status', 'OPEN');
              meeting.breakouts.set('currentBreakoutSession', {
                sessionId: 'session-id-1',
                groupId: 'group-id-1',
              });

              webex.internal.newMetrics.submitClientEvent.resetHistory();
              meeting.updateLLMConnection.restore();

              await meeting.updateLLMConnection();

              const joinResponseCalls = webex.internal.newMetrics.submitClientEvent
                .getCalls()
                .filter((call) => call.args[0]?.name === 'client.breakout-session.join.response');

              assert.lengthOf(joinResponseCalls, 1);
              assert.deepEqual(joinResponseCalls[0].args[0].payload.llmLatency, {
                clientLLMDatachannelResponseTime: 10,
                clientLLMWebSocketConnectTime: 20,
              });
            });

            it('uses the partial datachannel timing from the error when the websocket connect fails', async () => {
              sinon.stub(meeting, 'isJoined').returns(true);
              const connectError = new Error('failed to connect LLM');
              connectError.timing = {clientLLMDatachannelResponseTime: 42};
              const mockChannel = createMockLLMChannel({
                registerAndConnect: sinon.stub().rejects(connectError),
              });
              webex.internal.llm.createChannel = sinon.stub().returns(mockChannel);

              meeting.meetingInfo.enableConvergedArchitecture = true;
              meeting.breakouts.set('breakoutMoveId', 'move-id-1');
              meeting.breakouts.set('sessionType', 'BREAKOUT');
              meeting.breakouts.set('status', 'OPEN');
              meeting.breakouts.set('currentBreakoutSession', {
                sessionId: 'session-id-1',
                groupId: 'group-id-1',
              });

              webex.internal.newMetrics.submitClientEvent.resetHistory();
              meeting.updateLLMConnection.restore();

              try {
                await meeting.updateLLMConnection();
                assert.fail('Expected updateLLMConnection to reject');
              } catch (error) {
                assert.equal(error, connectError);
              }

              const joinResponseCalls = webex.internal.newMetrics.submitClientEvent
                .getCalls()
                .filter((call) => call.args[0]?.name === 'client.breakout-session.join.response');

              assert.lengthOf(joinResponseCalls, 1);
              assert.deepEqual(joinResponseCalls[0].args[0].payload.llmLatency, {
                clientLLMDatachannelResponseTime: 42,
                clientLLMWebSocketConnectTime: 0,
              });
            });

            it('reports the partial datachannel timing on client.llm.connect.response when the websocket connect fails during initial join', async () => {
              sinon.stub(meeting, 'isJoined').returns(true);
              const connectError = new Error('failed to connect LLM');
              connectError.timing = {clientLLMDatachannelResponseTime: 42};
              const mockChannel = createMockLLMChannel({
                registerAndConnect: sinon.stub().rejects(connectError),
              });
              webex.internal.llm.createChannel = sinon.stub().returns(mockChannel);

              webex.internal.newMetrics.submitClientEvent.resetHistory();
              meeting.updateLLMConnection.restore();

              try {
                await meeting.updateLLMConnection({isInitialJoinPhase: true});
                assert.fail('Expected updateLLMConnection to reject');
              } catch (error) {
                assert.equal(error, connectError);
              }

              const connectResponseCalls = webex.internal.newMetrics.submitClientEvent
                .getCalls()
                .filter((call) => call.args[0]?.name === 'client.llm.connect.response');

              assert.lengthOf(connectResponseCalls, 1);
              assert.deepEqual(connectResponseCalls[0].args[0].payload.llmLatency, {
                clientLLMDatachannelResponseTime: 42,
                clientLLMWebSocketConnectTime: 0,
              });
            });

            it('clears the LLM health check timer when disconnecting LLM', async () => {
              const isJoinedStub = sinon.stub(meeting, 'isJoined');

              const mockChannel = createMockLLMChannel();
              webex.internal.llm.createChannel = sinon.stub().returns(mockChannel);

              meeting.updateLLMConnection.restore();

              // First: join and connect
              isJoinedStub.returns(true);
              await meeting.updateLLMConnection();

              assert.exists(meeting.llmHealthCheckTimer);

              // Simulate existing connected channel that will be cleaned up
              mockChannel.isConnected.returns(true);
              meeting.llmChannel = mockChannel;

              // Now leave the meeting - this should trigger cleanup
              isJoinedStub.returns(false);
              meeting.locusInfo.url = 'some-url';
              meeting.locusInfo.info = {datachannelUrl: 'some-datachannel-url'};

              await meeting.updateLLMConnection();

              // After cleanup (not joined), timer should be cleared
              assert.isUndefined(meeting.llmHealthCheckTimer);
              assert.calledOnce(mockChannel.disconnect);

              Metrics.sendBehavioralMetric.resetHistory();
              fakeClock.tick(3 * 60 * 1000);

              assert.neverCalledWith(
                Metrics.sendBehavioralMetric,
                BEHAVIORAL_METRICS.LLM_HEALTHCHECK_FAILURE
              );
            });

            describe('guards against an unsynced locusInfo url/datachannelUrl', () => {
              beforeEach(() => {
                sinon.stub(meeting, 'isJoined').returns(true);
                meeting.updateLLMConnection.restore();
              });

              it('does nothing and does not create a channel when locusInfo.url is missing', async () => {
                meeting.locusInfo.url = undefined;
                meeting.locusInfo.info = {datachannelUrl: 'https://example.com/datachannel-url'};

                const result = await meeting.updateLLMConnection();

                assert.isUndefined(result);
                assert.notCalled(webex.internal.llm.createChannel);
                assert.isUndefined(meeting.llmChannel);
              });

              it('does nothing and does not create a channel when locusInfo.info.datachannelUrl is missing', async () => {
                meeting.locusInfo.url = 'https://locus-a.example.com/locus/api/v1/loci/locus-id';
                meeting.locusInfo.info = {datachannelUrl: undefined};

                const result = await meeting.updateLLMConnection();

                assert.isUndefined(result);
                assert.notCalled(webex.internal.llm.createChannel);
                assert.isUndefined(meeting.llmChannel);
              });

              it('does nothing and does not create a channel when locusInfo.info itself is missing', async () => {
                meeting.locusInfo.url = 'https://locus-a.example.com/locus/api/v1/loci/locus-id';
                meeting.locusInfo.info = undefined;

                const result = await meeting.updateLLMConnection();

                assert.isUndefined(result);
                assert.notCalled(webex.internal.llm.createChannel);
                assert.isUndefined(meeting.llmChannel);
              });

              it('disconnects a stale existing channel even when locusInfo has not resynced new urls', async () => {
                // Simulate a healthy, already-connected channel from a prior,
                // fully-synced call to updateLLMConnection, holding real URLs.
                const mockChannel = createMockLLMChannel({
                  isConnected: sinon.stub().returns(true),
                  getLocusUrl: sinon
                    .stub()
                    .returns('https://locus-a.example.com/locus/api/v1/loci/old-locus-id'),
                  getDatachannelUrl: sinon
                    .stub()
                    .returns('https://example.com/old-datachannel-url'),
                });

                meeting.llmChannel = mockChannel;

                // A later lobby-transition event (e.g. SELF_UNADMITTED_GUEST on rejoin)
                // fires updateLLMConnection again before locusInfo has resynced the new
                // session's urls. The stale channel must still be disconnected so it stops
                // processing events for the prior (now-left) session while the user waits
                // in the lobby; a new channel must not be created with the empty urls.
                meeting.locusInfo.url = undefined;
                meeting.locusInfo.info = {datachannelUrl: undefined};

                const result = await meeting.updateLLMConnection();

                assert.isUndefined(result);
                assert.calledOnce(mockChannel.disconnect);
                assert.isUndefined(meeting.llmChannel);
                assert.notCalled(webex.internal.llm.createChannel);
              });

              it('proceeds to create and register a channel once both url and datachannelUrl are present', async () => {
                const mockChannel = createMockLLMChannel();
                webex.internal.llm.createChannel = sinon.stub().returns(mockChannel);

                meeting.locusInfo.url = 'https://locus-a.example.com/locus/api/v1/loci/locus-id';
                meeting.locusInfo.info = {datachannelUrl: 'https://example.com/datachannel-url'};

                await meeting.updateLLMConnection();

                assert.calledOnce(webex.internal.llm.createChannel);
                assert.calledOnceWithExactly(
                  mockChannel.registerAndConnect,
                  meeting.locusInfo.url,
                  meeting.locusInfo.info.datachannelUrl,
                  sinon.match.any
                );
              });
            });
          });

          describe('refreshPermissionToken', () => {
            it('should continue if permissionTokenRefresh fails with a generic error', async () => {
              meeting.checkAndRefreshPermissionToken = sinon.stub().rejects(new Error('bad day'));
              const stateMachineFailSpy = sinon.spy(meeting.meetingFiniteStateMachine, 'fail');

              try {
                const result = await meeting.join();
                assert.notCalled(stateMachineFailSpy);
                assert.equal(result, joinMeetingResult);
                assert.calledOnceWithExactly(
                  meeting.checkAndRefreshPermissionToken,
                  30,
                  'ttl-join'
                );
              } catch (error) {
                assert.fail('join should not throw an Error');
              }
            });

            it('should throw if permissionTokenRefresh fails with a captcha error', async () => {
              meeting.checkAndRefreshPermissionToken = sinon
                .stub()
                .rejects(new CaptchaError('bad captcha'));
              const stateMachineFailSpy = sinon.spy(meeting.meetingFiniteStateMachine, 'fail');

              try {
                await meeting.join();
                assert.fail('join should have thrown a Captcha Error.');
              } catch (error) {
                assert.calledOnce(stateMachineFailSpy);
                assert.calledOnceWithExactly(
                  meeting.checkAndRefreshPermissionToken,
                  30,
                  'ttl-join'
                );
                assert.instanceOf(error, CaptchaError);
                assert.equal(error.message, 'bad captcha');
                assert.notCalled(MeetingUtil.joinMeeting);
              }
            });

            it('should throw if permissionTokenRefresh fails with a password error', async () => {
              meeting.checkAndRefreshPermissionToken = sinon
                .stub()
                .rejects(new PasswordError('bad password'));
              const stateMachineFailSpy = sinon.spy(meeting.meetingFiniteStateMachine, 'fail');

              try {
                await meeting.join();
                assert.fail('join should have thrown a Password Error.');
              } catch (error) {
                assert.calledOnce(stateMachineFailSpy);
                assert.calledOnceWithExactly(
                  meeting.checkAndRefreshPermissionToken,
                  30,
                  'ttl-join'
                );
                assert.instanceOf(error, PasswordError);
                assert.equal(error.message, 'bad password');
                assert.notCalled(MeetingUtil.joinMeeting);
              }
            });

            it('should throw if permissionTokenRefresh fails with a permission error', async () => {
              meeting.checkAndRefreshPermissionToken = sinon
                .stub()
                .rejects(new PermissionError('bad permission'));
              const stateMachineFailSpy = sinon.spy(meeting.meetingFiniteStateMachine, 'fail');

              try {
                await meeting.join();
                assert.fail('join should have thrown a Permission Error.');
              } catch (error) {
                assert.calledOnce(stateMachineFailSpy);
                assert.calledOnceWithExactly(
                  meeting.checkAndRefreshPermissionToken,
                  30,
                  'ttl-join'
                );
                assert.instanceOf(error, PermissionError);
                assert.equal(error.message, 'bad permission');
                assert.notCalled(MeetingUtil.joinMeeting);
              }
            });
          });
        });
      });

      describe('#addMedia', () => {
        const muteStateStub = {
          handleClientRequest: sinon.stub().returns(Promise.resolve(true)),
        };

        let fakeMediaConnection;

        beforeEach(async () => {
          fakeMediaConnection = {
            close: sinon.stub(),
            getConnectionState: sinon.stub().returns(ConnectionState.Connected),
            initiateOffer: sinon.stub().resolves({}),
            on: sinon.stub(),
          };
          meeting.mediaProperties.setMediaDirection = sinon.stub().returns(true);
          meeting.mediaProperties.waitForMediaConnectionConnected = sinon.stub().resolves();
          meeting.mediaProperties.getCurrentConnectionInfo = sinon.stub().resolves({
            connectionType: 'udp',
            selectedCandidatePairChanges: 2,
            numTransports: 1,
            ipVersion: 'IPv6',
          });
          meeting.audio = muteStateStub;
          meeting.video = muteStateStub;
          sinon.stub(MeetingUtil, 'getIpVersion').returns(IP_VERSION.ipv4_and_ipv6);
          sinon.stub(Media, 'createMediaConnection').returns(fakeMediaConnection);
          sinon.stub(meeting, 'setupMediaConnectionListeners');
          sinon.stub(meeting, 'setMercuryListener');
          sinon
            .stub(meeting.roap, 'doTurnDiscovery')
            .resolves({turnServerInfo: {}, turnDiscoverySkippedReason: undefined});
          sinon.stub(meeting, 'waitForRemoteSDPAnswer').resolves();

          // normally the first Roap message we send is creating confluence, so mock LocusMediaRequest.isConfluenceCreated()
          // to return false the first time it's called and true the 2nd time, to simulate how it would happen for real
          meeting.locusMediaRequest = {
            isConfluenceCreated: sinon
              .stub()
              .onFirstCall()
              .returns(false)
              .onSecondCall()
              .returns(true),
          };
        });

        it('should have #addMedia', () => {
          assert.exists(meeting.addMedia);
        });

        it('logs a compact remote media manager configuration', async () => {
          const loggerInfoStub = sinon.stub(LoggerProxy.logger, 'info');
          const remoteMediaManagerConfig = {
            audio: {
              numOfActiveSpeakerStreams: 3,
              numOfScreenShareStreams: 1,
            },
            video: {
              preferLiveVideo: true,
              initialLayoutId: 'initial',
              layouts: {
                initial: {activeSpeakerVideoPaneGroups: []},
                excluded: {activeSpeakerVideoPaneGroups: []},
              },
            },
          };

          const error = await assert.isRejected(
            meeting.addMediaInternal(() => 'JOIN_MEETING_FINAL', false, undefined, undefined, {
              remoteMediaManagerConfig,
            })
          );

          assert.instanceOf(error, MeetingNotActiveError);
          assert.calledOnceWithExactly(
            loggerInfoStub,
            `Meeting:index#addMedia --> called with: options=${JSON.stringify({
              remoteMediaManagerConfig:
                RemoteMediaManagerModule.getRemoteMediaManagerConfigForLogging(
                  remoteMediaManagerConfig
                ),
            })}, turnServerInfo=undefined, forceTurnDiscovery=false, iceTransportPolicy=undefined`
          );
        });

        it('should reject promise if meeting is not active and the meeting in lobby is not enabled', async () => {
          const result = await assert.isRejected(meeting.addMedia({allowMediaInLobby: false}));

          assert.instanceOf(result, MeetingNotActiveError);
        });

        it('should reject promise if user already in left state', async () => {
          meeting.meetingState = 'ACTIVE';
          meeting.locusInfo.parsedLocus = {self: {state: 'LEFT'}};
          const result = await assert.isRejected(meeting.addMedia());

          assert.instanceOf(result, UserNotJoinedError);
        });

        it('should reject promise if user is in lobby ', async () => {
          meeting.meetingState = 'ACTIVE';
          meeting.locusInfo.parsedLocus = {self: {state: 'IDLE'}};
          meeting.isUserUnadmitted = true;

          try {
            await meeting.addMedia();
            assert.fail('addMedia should have thrown an exception.');
          } catch (err) {
            assert.instanceOf(err, UserInLobbyError);
          }
        });

        it('should send metrics and reset the statsAnalyzer to null if addMedia throws an error without a turn server retry', async () => {
          meeting.meetingState = 'ACTIVE';

          meeting.webex.meetings.reachability = {
            getReachabilityMetrics: sinon.stub().resolves({
              someReachabilityMetric1: 'some value1',
              someReachabilityMetric2: 'some value2',
            }),
            stopReachability: sinon.stub(),
            isSubnetReachable: sinon.stub().returns(false),
          };

          const forceRtcMetricsSend = sinon.stub().resolves();

          // setup the mock to return an incomplete object - this will cause addMedia to fail
          // because some methods (like on() or initiateOffer()) are missing
          Media.createMediaConnection = sinon.stub().returns({
            close: sinon.stub(),
            forceRtcMetricsSend,
          });

          const mockStatsMonitor = {removeAllListeners: sinon.stub()};
          const mockNetworkQualityMonitor = {removeAllListeners: sinon.stub()};

          // set a statsAnalyzer and statsMonitor on the meeting so that we can check that they get reset to null
          meeting.statsAnalyzer = {stopAnalyzer: sinon.stub().resolves()};
          meeting.statsMonitor = mockStatsMonitor;
          meeting.networkQualityMonitor = mockNetworkQualityMonitor;
          const error = await assert.isRejected(meeting.addMedia());

          assert.calledOnce(forceRtcMetricsSend);
          assert.calledOnce(mockStatsMonitor.removeAllListeners);
          assert.calledOnce(mockNetworkQualityMonitor.removeAllListeners);

          assert.isNull(meeting.statsAnalyzer);
          assert.isNull(meeting.statsMonitor);
          assert.isNull(meeting.networkQualityMonitor);

          assert(webex.internal.newMetrics.submitInternalEvent.calledTwice);
          assert.calledWith(webex.internal.newMetrics.submitInternalEvent.firstCall, {
            name: 'internal.client.add-media.turn-discovery.start',
          });
          assert.calledWith(webex.internal.newMetrics.submitInternalEvent.secondCall, {
            name: 'internal.client.add-media.turn-discovery.end',
          });
          assert(Metrics.sendBehavioralMetric.calledTwice);
          assert.calledWith(
            Metrics.sendBehavioralMetric.firstCall,
            BEHAVIORAL_METRICS.TURN_DISCOVERY_LATENCY,
            {
              correlation_id: meeting.correlationId,
              turnServerUsed: true,
              retriedWithTurnServer: false,
              latency: undefined,
            }
          );
          assert.calledWith(
            Metrics.sendBehavioralMetric.secondCall,
            BEHAVIORAL_METRICS.ADD_MEDIA_FAILURE,
            {
              correlation_id: meeting.correlationId,
              locus_id: meeting.locusUrl.split('/').pop(),
              reason: error.message,
              stack: error.stack,
              code: error.code,
              turnDiscoverySkippedReason: undefined,
              turnServerUsed: true,
              retriedWithTurnServer: false,
              isMultistream: false,
              isJoinWithMediaRetry: false,
              iceTransportPolicy: 'all',
              signalingState: 'unknown',
              connectionState: 'unknown',
              iceConnectionState: 'unknown',
              connectionType: 'udp',
              someReachabilityMetric1: 'some value1',
              someReachabilityMetric2: 'some value2',
              selectedCandidatePairChanges: 2,
              subnet_reachable: null,
              selected_cluster: null,
              selected_subnet: null,
              numTransports: 1,
              iceCandidatesCount: 0,
              ipver: 1,
            }
          );
        });

        it('should reset the webrtcMediaConnection to null if addMedia throws an error', async () => {
          meeting.meetingState = 'ACTIVE';
          // setup the mock so that a media connection is created, but its initiateOffer() method fails
          Media.createMediaConnection = sinon.stub().returns({
            initiateOffer: sinon.stub().throws(new Error('fake error')),
            close: sinon.stub(),
          });
          const result = await assert.isRejected(meeting.addMedia());

          assert(webex.internal.newMetrics.submitInternalEvent.calledTwice);
          assert.calledWith(webex.internal.newMetrics.submitInternalEvent.firstCall, {
            name: 'internal.client.add-media.turn-discovery.start',
          });
          assert.calledWith(webex.internal.newMetrics.submitInternalEvent.secondCall, {
            name: 'internal.client.add-media.turn-discovery.end',
          });
          assert(Metrics.sendBehavioralMetric.calledTwice);
          assert.calledWith(
            Metrics.sendBehavioralMetric.firstCall,
            BEHAVIORAL_METRICS.TURN_DISCOVERY_LATENCY,
            {
              correlation_id: meeting.correlationId,
              turnServerUsed: true,
              retriedWithTurnServer: false,
              latency: undefined,
            }
          );
          assert.calledWith(
            Metrics.sendBehavioralMetric.secondCall,
            BEHAVIORAL_METRICS.ADD_MEDIA_FAILURE,
            sinon.match({
              correlation_id: meeting.correlationId,
              locus_id: meeting.locusUrl.split('/').pop(),
              reason: result.message,
              turnDiscoverySkippedReason: undefined,
              turnServerUsed: true,
              isMultistream: false,
              signalingState: 'unknown',
              connectionState: 'unknown',
              iceConnectionState: 'unknown',
              subnet_reachable: null,
              selected_cluster: null,
              selected_subnet: null,
              ipver: 1,
            })
          );

          assert.instanceOf(result, Error);
          assert.isNull(meeting.mediaProperties.webrtcMediaConnection);
        });

        it('should send metrics and reset the statsAnalyzer to null if waitForRemoteSDPAnswer fails', async () => {
          meeting.meetingState = 'ACTIVE';
          meeting.webex.meetings.reachability = {
            getReachabilityMetrics: sinon.stub().resolves({
              someReachabilityMetric1: 'some value1',
              someReachabilityMetric2: 'some value2',
            }),
            isSubnetReachable: sinon.stub().returns(true),
          };

          meeting.waitForRemoteSDPAnswer = sinon.stub().rejects();

          const mockStatsMonitor = {removeAllListeners: sinon.stub()};
          const mockNetworkQualityMonitor = {removeAllListeners: sinon.stub()};

          // set a statsAnalyzer and statsMonitor on the meeting so that we can check that they get reset to null
          meeting.statsAnalyzer = {stopAnalyzer: sinon.stub().resolves()};
          meeting.statsMonitor = mockStatsMonitor;
          meeting.networkQualityMonitor = mockNetworkQualityMonitor;

          const error = await assert.isRejected(meeting.addMedia());

          assert.isNull(meeting.statsAnalyzer);
          assert.isNull(meeting.statsMonitor);
          assert.isNull(meeting.networkQualityMonitor);

          assert.calledOnce(mockStatsMonitor.removeAllListeners);
          assert.calledOnce(mockNetworkQualityMonitor.removeAllListeners);

          assert(webex.internal.newMetrics.submitInternalEvent.calledTwice);
          assert.calledWith(webex.internal.newMetrics.submitInternalEvent.firstCall, {
            name: 'internal.client.add-media.turn-discovery.start',
          });
          assert.calledWith(webex.internal.newMetrics.submitInternalEvent.secondCall, {
            name: 'internal.client.add-media.turn-discovery.end',
          });
          assert(Metrics.sendBehavioralMetric.calledTwice);
          assert.calledWith(
            Metrics.sendBehavioralMetric.firstCall,
            BEHAVIORAL_METRICS.TURN_DISCOVERY_LATENCY,
            {
              correlation_id: meeting.correlationId,
              turnServerUsed: true,
              retriedWithTurnServer: false,
              latency: undefined,
            }
          );
          assert.calledWith(
            Metrics.sendBehavioralMetric.secondCall,
            BEHAVIORAL_METRICS.ADD_MEDIA_FAILURE,
            {
              correlation_id: meeting.correlationId,
              locus_id: meeting.locusUrl.split('/').pop(),
              reason: error.message,
              stack: error.stack,
              code: error.code,
              turnDiscoverySkippedReason: undefined,
              turnServerUsed: true,
              retriedWithTurnServer: false,
              isMultistream: false,
              isJoinWithMediaRetry: false,
              iceTransportPolicy: 'all',
              signalingState: 'unknown',
              connectionState: 'unknown',
              iceConnectionState: 'unknown',
              connectionType: 'udp',
              someReachabilityMetric1: 'some value1',
              someReachabilityMetric2: 'some value2',
              selectedCandidatePairChanges: 2,
              numTransports: 1,
              iceCandidatesCount: 0,
              subnet_reachable: null,
              selected_cluster: null,
              selected_subnet: null,
              ipver: 1,
            }
          );
        });

        it('should include the peer connection properties correctly for multistream', async () => {
          meeting.meetingState = 'ACTIVE';
          // setup the mock to return an incomplete object - this will cause addMedia to fail
          // because some methods (like on() or initiateOffer()) are missing
          Media.createMediaConnection = sinon.stub().returns({
            close: sinon.stub(),
            multistreamConnection: {
              pc: {
                pc: {
                  signalingState: 'have-local-offer',
                  connectionState: 'connecting',
                  iceConnectionState: 'checking',
                },
              },
            },
          });
          // set a statsAnalyzer and statsMonitor on the meeting so that we can check that they get reset to null
          meeting.statsAnalyzer = {stopAnalyzer: sinon.stub().resolves()};
          meeting.statsMonitor = {removeAllListeners: sinon.stub()};
          const error = await assert.isRejected(meeting.addMedia());

          assert(webex.internal.newMetrics.submitInternalEvent.calledTwice);
          assert.calledWith(webex.internal.newMetrics.submitInternalEvent.firstCall, {
            name: 'internal.client.add-media.turn-discovery.start',
          });
          assert.calledWith(webex.internal.newMetrics.submitInternalEvent.secondCall, {
            name: 'internal.client.add-media.turn-discovery.end',
          });
          assert(Metrics.sendBehavioralMetric.calledTwice);
          assert.calledWith(
            Metrics.sendBehavioralMetric.firstCall,
            BEHAVIORAL_METRICS.TURN_DISCOVERY_LATENCY,
            {
              correlation_id: meeting.correlationId,
              turnServerUsed: true,
              retriedWithTurnServer: false,
              latency: undefined,
            }
          );
          assert.calledWith(
            Metrics.sendBehavioralMetric,
            BEHAVIORAL_METRICS.ADD_MEDIA_FAILURE,
            sinon.match({
              correlation_id: meeting.correlationId,
              locus_id: meeting.locusUrl.split('/').pop(),
              reason: error.message,
              stack: error.stack,
              code: error.code,
              turnDiscoverySkippedReason: undefined,
              turnServerUsed: true,
              isMultistream: false,
              signalingState: 'have-local-offer',
              connectionState: 'connecting',
              iceConnectionState: 'checking',
              subnet_reachable: null,
              selected_cluster: null,
              selected_subnet: null,
              ipver: 1,
            })
          );

          assert.isNull(meeting.statsAnalyzer);
          assert.isNull(meeting.statsMonitor);
        });

        it('should include the peer connection properties correctly for transcoded', async () => {
          meeting.meetingState = 'ACTIVE';
          // setup the mock to return an incomplete object - this will cause addMedia to fail
          // because some methods (like on() or initiateOffer()) are missing
          Media.createMediaConnection = sinon.stub().returns({
            close: sinon.stub(),
            mediaConnection: {
              pc: {
                signalingState: 'have-local-offer',
                connectionState: 'connecting',
                iceConnectionState: 'checking',
              },
            },
          });

          const mockStatsMonitor = {removeAllListeners: sinon.stub()};
          const mockNetworkQualityMonitor = {removeAllListeners: sinon.stub()};

          // set a statsAnalyzer and statsMonitor on the meeting so that we can check that they get reset to null
          meeting.statsAnalyzer = {stopAnalyzer: sinon.stub().resolves()};
          meeting.statsMonitor = mockStatsMonitor;
          meeting.networkQualityMonitor = mockNetworkQualityMonitor;
          const error = await assert.isRejected(meeting.addMedia());

          assert(webex.internal.newMetrics.submitInternalEvent.calledTwice);
          assert.calledWith(webex.internal.newMetrics.submitInternalEvent.firstCall, {
            name: 'internal.client.add-media.turn-discovery.start',
          });
          assert.calledWith(webex.internal.newMetrics.submitInternalEvent.secondCall, {
            name: 'internal.client.add-media.turn-discovery.end',
          });
          assert(Metrics.sendBehavioralMetric.calledTwice);
          assert.calledWith(
            Metrics.sendBehavioralMetric.firstCall,
            BEHAVIORAL_METRICS.TURN_DISCOVERY_LATENCY,
            {
              correlation_id: meeting.correlationId,
              turnServerUsed: true,
              retriedWithTurnServer: false,
              latency: undefined,
            }
          );
          assert.calledWith(
            Metrics.sendBehavioralMetric,
            BEHAVIORAL_METRICS.ADD_MEDIA_FAILURE,
            sinon.match({
              correlation_id: meeting.correlationId,
              locus_id: meeting.locusUrl.split('/').pop(),
              reason: error.message,
              stack: error.stack,
              code: error.code,
              turnDiscoverySkippedReason: undefined,
              turnServerUsed: true,
              isMultistream: false,
              signalingState: 'have-local-offer',
              connectionState: 'connecting',
              iceConnectionState: 'checking',
              subnet_reachable: null,
              selected_cluster: null,
              selected_subnet: null,
              ipver: 1,
            })
          );

          assert.isNull(meeting.statsAnalyzer);
          assert.isNull(meeting.statsMonitor);
          assert.isNull(meeting.networkQualityMonitor);
          assert.calledOnce(mockStatsMonitor.removeAllListeners);
          assert.calledOnce(mockNetworkQualityMonitor.removeAllListeners);
        });

        it('should work the second time addMedia is called in case the first time fails', async () => {
          meeting.meetingState = 'ACTIVE';

          // setup the mock to cause addMedia() to fail
          Media.createMediaConnection = sinon.stub().returns({
            initiateOffer: sinon.stub().throws(new Error('fake error')),
            close: sinon.stub(),
          });

          await assert.isRejected(meeting.addMedia());

          // reset the mock to a good one, that doesn't fail
          Media.createMediaConnection = sinon.stub().returns(fakeMediaConnection);

          try {
            await meeting.addMedia({
              mediaSettings: {},
            });
          } catch (err) {
            assert.fail('should not throw an error');
          }
        });

        it('sends correct CA event when times out waiting for SDP answer', async () => {
          const eventListeners = {};
          const clock = sinon.useFakeTimers();

          // these 2 are stubbed, we need the real versions:
          meeting.waitForRemoteSDPAnswer.restore();
          meeting.setupMediaConnectionListeners.restore();

          meeting.meetingState = 'ACTIVE';

          // setup a mock media connection that will trigger an offer when initiateOffer() is called
          Media.createMediaConnection = sinon.stub().returns({
            initiateOffer: sinon.stub().callsFake(() => {
              // simulate offer being generated
              eventListeners[MediaConnectionEventNames.LOCAL_SDP_OFFER_GENERATED]();

              return Promise.resolve();
            }),
            close: sinon.stub(),
            on: (event, listener) => {
              eventListeners[event] = listener;
            },
            forceRtcMetricsSend: sinon.stub().resolves(),
          });

          const getErrorPayloadForClientErrorCodeStub =
            (webex.internal.newMetrics.callDiagnosticMetrics.getErrorPayloadForClientErrorCode =
              sinon
                .stub()
                .callsFake(({clientErrorCode}) => ({errorCode: clientErrorCode, fatal: true})));

          const result = meeting.addMedia();
          await testUtils.flushPromises();

          // simulate timeout waiting for the SDP answer that never comes
          await clock.tickAsync(ROAP_OFFER_ANSWER_EXCHANGE_TIMEOUT);

          await assert.isRejected(
            result,
            SdpResponseTimeoutError,
            'Timed out waiting for REMOTE SDP ANSWER'
          );

          assert.calledOnceWithExactly(getErrorPayloadForClientErrorCodeStub, {
            clientErrorCode: 2007,
          });
          assert.calledWithMatch(webex.internal.newMetrics.submitClientEvent, {
            name: 'client.media-engine.remote-sdp-received',
            payload: {
              canProceed: false,
              errors: [{errorCode: 2007, fatal: true}],
            },
            options: {
              meetingId: meeting.id,
              rawError: sinon.match.instanceOf(Error),
            },
          });
        });

        it('if an error occurs after media request has already been sent, and the user waits until the server kicks them out, a UserNotJoinedError should be thrown when attempting to addMedia again', async () => {
          meeting.meetingState = 'ACTIVE';
          // setup the mock to cause addMedia() to fail
          Media.createMediaConnection = sinon.stub().returns({
            initiateOffer: sinon.stub().throws(new Error('fake error')),
            close: sinon.stub(),
          });
          await meeting.addMedia().catch((err) => {
            assert.exists(err);
          });
          // After a couple seconds, server kicks user out
          meeting.locusInfo.parsedLocus = {self: {state: 'LEFT'}};
          await meeting.addMedia().catch((err) => {
            assert.instanceOf(err, UserNotJoinedError);
          });
        });

        it('if an error occurs after media request has already been sent, and the user does NOT wait until the server kicks them out, the user should be able to addMedia successfully', async () => {
          meeting.meetingState = 'ACTIVE';
          // setup the mock to cause addMedia() to fail
          Media.createMediaConnection = sinon.stub().returns({
            initiateOffer: sinon.stub().throws(new Error('fake error')),
            close: sinon.stub(),
          });
          await meeting.addMedia().catch((err) => {
            assert.exists(err);
          });

          Media.createMediaConnection = sinon.stub().returns(fakeMediaConnection);
          await meeting.addMedia().catch((err) => {
            assert.fail('No error should appear: ', err);
          });
        });

        const checkWorking = ({allowMediaInLobby} = {}) => {
          assert.calledOnce(meeting.roap.doTurnDiscovery);
          assert.calledWith(meeting.roap.doTurnDiscovery, meeting, false);
          assert(webex.internal.newMetrics.submitInternalEvent.calledTwice);
          assert.calledWith(webex.internal.newMetrics.submitInternalEvent.firstCall, {
            name: 'internal.client.add-media.turn-discovery.start',
          });
          assert.calledWith(webex.internal.newMetrics.submitInternalEvent.secondCall, {
            name: 'internal.client.add-media.turn-discovery.end',
          });
          assert.calledOnce(meeting.mediaProperties.setMediaDirection);
          assert.calledOnce(Media.createMediaConnection);
          assert.calledWith(
            Media.createMediaConnection,
            false,
            meeting.getMediaConnectionDebugId(),
            meeting.id,
            sinon.match({turnServerInfo: undefined})
          );
          assert.calledOnce(meeting.setMercuryListener);
          assert.calledOnce(fakeMediaConnection.initiateOffer);
          assert.equal(meeting.allowMediaInLobby, allowMediaInLobby);
          assert.calledOnce(webex.meetings.reachability.stopReachability);
        };

        it('should attach the media and return promise', async () => {
          meeting.roap.doTurnDiscovery = sinon
            .stub()
            .resolves({turnServerInfo: undefined, turnDiscoverySkippedReason: undefined});

          meeting.meetingState = 'ACTIVE';
          const media = meeting.addMedia({
            mediaSettings: {},
          });

          assert.exists(media);
          await media;

          checkWorking();
        });

        it('should upload logs periodically', async () => {
          const clock = sinon.useFakeTimers();

          meeting.roap.doTurnDiscovery = sinon
            .stub()
            .resolves({turnServerInfo: undefined, turnDiscoverySkippedReason: undefined});

          let logUploadCounter = 0;

          TriggerProxy.trigger.callsFake((meetingObject, options, event) => {
            if (
              meetingObject === meeting &&
              options.file === 'meeting/index' &&
              options.function === 'uploadLogs' &&
              event === 'REQUEST_UPLOAD_LOGS'
            ) {
              logUploadCounter += 1;
            }
          });

          meeting.config.logUploadIntervalMultiplicationFactor = 1;
          meeting.meetingState = 'ACTIVE';

          await meeting.addMedia({
            mediaSettings: {},
          });

          const checkLogCounter = (delayInMinutes, expectedCounter) => {
            const delayInMilliseconds = delayInMinutes * 60 * 1000;

            // first check that the counter is not increased just before the delay
            clock.tick(delayInMilliseconds - 50);
            assert.equal(logUploadCounter, expectedCounter - 1);

            // and now check that it has reached expected value after the delay
            clock.tick(50);
            assert.equal(logUploadCounter, expectedCounter);
          };

          checkLogCounter(0.1, 1);
          checkLogCounter(15, 2);
          checkLogCounter(30, 3);
          checkLogCounter(60, 4);
          checkLogCounter(60, 5);

          // simulate media connection being removed -> 1 more upload should happen, but nothing more afterwards
          meeting.mediaProperties.webrtcMediaConnection = undefined;
          checkLogCounter(60, 6);

          clock.tick(120 * 1000 * 60);
          assert.equal(logUploadCounter, 6);

          clock.restore();
        });

        it('should attach the media and return promise when in the lobby if allowMediaInLobby is set', async () => {
          meeting.roap.doTurnDiscovery = sinon
            .stub()
            .resolves({turnServerInfo: undefined, turnDiscoverySkippedReason: undefined});

          meeting.meetingState = 'ACTIVE';
          meeting.locusInfo.parsedLocus = {self: {state: 'IDLE'}};
          meeting.isUserUnadmitted = true;
          const media = meeting.addMedia({
            allowMediaInLobby: true,
          });

          assert.exists(media);
          await media;

          checkWorking({allowMediaInLobby: true});
        });

        const setupLobbyTest = () => {
          meeting.roap.doTurnDiscovery = sinon
            .stub()
            .resolves({turnServerInfo: undefined, turnDiscoverySkippedReason: undefined});

          meeting.meetingState = 'ACTIVE';
          meeting.locusInfo.parsedLocus = {self: {state: 'IDLE'}};
          meeting.isUserUnadmitted = true;

          // Mock locusMediaRequest
          meeting.locusMediaRequest = {
            send: sinon.stub().resolves(),
            isConfluenceCreated: sinon.stub().returns(false),
          };

          sinon.stub(RemoteMediaManagerModule, 'RemoteMediaManager').returns({
            start: sinon.stub().resolves(),
            on: sinon.stub(),
            logAllReceiveSlots: sinon.stub(),
          });

          meeting.isMultistream = true;

          const createFakeStream = (id) => ({
            on: sinon.stub(),
            off: sinon.stub(),
            userMuted: false,
            systemMuted: false,
            get muted() {
              return this.userMuted || this.systemMuted;
            },
            setUnmuteAllowed: sinon.stub(),
            setUserMuted: sinon.stub(),
            outputStream: {
              getTracks: () => [{id}],
            },
            getSettings: sinon.stub().returns({}),
          });

          return {
            fakeMicrophoneStream: createFakeStream('fake mic'),
            fakeCameraStream: createFakeStream('fake camera'),
          };
        };

        it('should not publish any local streams when in the lobby and allowPublishMediaInLobby is false', async () => {
          const {fakeMicrophoneStream, fakeCameraStream} = setupLobbyTest();

          const publishStreamStub = sinon.stub();
          fakeMediaConnection.createSendSlot = sinon.stub().returns({
            publishStream: publishStreamStub,
            unpublishStream: sinon.stub(),
            setNamedMediaGroups: sinon.stub(),
          });
          sinon.spy(meeting.sendSlotManager, 'reset');

          await meeting.addMedia({
            allowMediaInLobby: true,
            allowPublishMediaInLobby: false,
            audioEnabled: true,
            videoEnabled: true,
            localStreams: {
              microphone: fakeMicrophoneStream,
              camera: fakeCameraStream,
            },
          });

          assert.calledOnce(meeting.sendSlotManager.reset);
          assert.notCalled(publishStreamStub);
        });

        it('should publish local streams when in the lobby and allowPublishMediaInLobby is true', async () => {
          const {fakeMicrophoneStream, fakeCameraStream} = setupLobbyTest();

          const audioSlot = {
            publishStream: sinon.stub(),
            unpublishStream: sinon.stub(),
            setNamedMediaGroups: sinon.stub(),
          };
          const videoSlot = {
            publishStream: sinon.stub(),
            unpublishStream: sinon.stub(),
            setNamedMediaGroups: sinon.stub(),
          };

          fakeMediaConnection.createSendSlot = sinon.stub().callsFake((mediaType) => {
            if (mediaType === 'AUDIO-MAIN') {
              return audioSlot;
            }
            return videoSlot;
          });
          sinon.spy(meeting.sendSlotManager, 'reset');

          await meeting.addMedia({
            allowMediaInLobby: true,
            allowPublishMediaInLobby: true,
            audioEnabled: true,
            videoEnabled: true,
            localStreams: {
              microphone: fakeMicrophoneStream,
              camera: fakeCameraStream,
            },
          });

          assert.calledOnce(meeting.sendSlotManager.reset);
          assert.calledOnceWithExactly(audioSlot.publishStream, fakeMicrophoneStream);
          assert.calledOnceWithExactly(videoSlot.publishStream, fakeCameraStream);
        });

        it('should create rtcMetrics and pass them to Media.createMediaConnection()', async () => {
          const setIntervalOriginal = window.setInterval;
          window.setInterval = sinon.stub().returns(1);

          // setup the minimum mocks required for multistream connection
          fakeMediaConnection.createSendSlot = sinon.stub().returns({
            publishStream: sinon.stub(),
            unpublishStream: sinon.stub(),
            setNamedMediaGroups: sinon.stub(),
          });
          sinon.stub(RemoteMediaManagerModule, 'RemoteMediaManager').returns({
            start: sinon.stub().resolves(),
            on: sinon.stub(),
            logAllReceiveSlots: sinon.stub(),
          });

          meeting.meetingState = 'ACTIVE';
          meeting.isMultistream = true;
          sinon.spy(meeting.sendSlotManager, 'reset');

          await meeting.addMedia({
            mediaSettings: {},
          });

          assert.calledOnce(meeting.sendSlotManager.reset);
          // check that rtcMetrics was passed to Media.createMediaConnection
          assert.calledOnce(Media.createMediaConnection);
          assert.calledWith(
            Media.createMediaConnection,
            true,
            meeting.getMediaConnectionDebugId(),
            meeting.id,
            sinon.match.hasNested('rtcMetrics.webex', webex)
          );

          window.setInterval = setIntervalOriginal;
        });

        it('should pass the turn server info to the peer connection', async () => {
          const FAKE_TURN_URL = 'turns:webex.com:3478';
          const FAKE_TURN_USER = 'some-turn-username';
          const FAKE_TURN_PASSWORD = 'some-password';

          meeting.meetingState = 'ACTIVE';
          Media.createMediaConnection.resetHistory();

          meeting.roap.doTurnDiscovery = sinon.stub().resolves({
            turnServerInfo: {
              urls: [FAKE_TURN_URL],
              username: FAKE_TURN_USER,
              password: FAKE_TURN_PASSWORD,
            },
            turnDiscoverySkippedReason: undefined,
          });
          const media = meeting.addMedia({
            mediaSettings: {},
          });

          assert.exists(media);
          await media;
          assert.calledOnce(meeting.roap.doTurnDiscovery);
          assert.calledWith(meeting.roap.doTurnDiscovery, meeting, false);
          assert.calledOnce(Media.createMediaConnection);
          assert.calledWith(
            Media.createMediaConnection,
            false,
            meeting.getMediaConnectionDebugId(),
            meeting.id,
            sinon.match({
              turnServerInfo: {
                urls: [FAKE_TURN_URL],
                username: FAKE_TURN_USER,
                password: FAKE_TURN_PASSWORD,
              },
            })
          );
          assert.calledOnce(fakeMediaConnection.initiateOffer);
        });

        it('should attach the media and return WebExMeetingsErrors when connection does not reach CONNECTED state', async () => {
          meeting.meetingState = 'ACTIVE';
          fakeMediaConnection.getConnectionState = sinon.stub().returns(ConnectionState.Connecting);
          const clock = sinon.useFakeTimers();
          const media = meeting.addMedia({
            mediaSettings: {},
          });

          await clock.tickAsync(ICE_CONNECTION_TIMEOUT);
          await testUtils.flushPromises();

          assert.exists(media);
          await media.catch((err) => {
            assert.instanceOf(err, WebExMeetingsErrors);
          });

          clock.restore();
        });

        it('should reject if waitForMediaConnectionConnected() rejects after turn server retry', async () => {
          const FAKE_ERROR = {fatal: true};
          const getErrorPayloadForClientErrorCodeStub =
            (webex.internal.newMetrics.callDiagnosticMetrics.getErrorPayloadForClientErrorCode =
              sinon.stub().returns(FAKE_ERROR));
          webex.meetings.reachability = {
            isWebexMediaBackendUnreachable: sinon.stub().resolves(false),
            getReachabilityMetrics: sinon.stub().resolves({}),
            stopReachability: sinon.stub(),
            isSubnetReachable: sinon.stub().returns(true),
          };
          const MOCK_CLIENT_ERROR_CODE = 2004;
          const generateClientErrorCodeForIceFailureStub = sinon
            .stub(CallDiagnosticUtils, 'generateClientErrorCodeForIceFailure')
            .returns(MOCK_CLIENT_ERROR_CODE);
          const FAKE_TURN_URL = 'turns:webex.com:3478';
          const FAKE_TURN_USER = 'some-turn-username';
          const FAKE_TURN_PASSWORD = 'some-password';
          let errorThrown = undefined;

          // Stub doTurnDiscovery so that on the first call we skip turn discovery
          meeting.roap.doTurnDiscovery = sinon
            .stub()
            .onFirstCall()
            .returns({
              turnServerInfo: undefined,
              turnDiscoverySkippedReason: 'reachability',
            })
            .onSecondCall()
            .returns({
              turnServerInfo: {
                urls: [FAKE_TURN_URL],
                username: FAKE_TURN_USER,
                password: FAKE_TURN_PASSWORD,
              },
              turnDiscoverySkippedReason: undefined,
            });
          meeting.meetingState = 'ACTIVE';
          const error = {iceConnected: false};
          meeting.mediaProperties.waitForMediaConnectionConnected.rejects(error);

          const forceRtcMetricsSend = sinon.stub().resolves();
          const closeMediaConnectionStub = sinon.stub();
          Media.createMediaConnection = sinon.stub().returns({
            close: closeMediaConnectionStub,
            forceRtcMetricsSend,
            getConnectionState: sinon.stub().returns(ConnectionState.Connected),
            initiateOffer: sinon.stub().resolves({}),
            on: sinon.stub(),
          });

          await meeting
            .addMedia({
              mediaSettings: {},
            })
            .catch((err) => {
              errorThrown = err;
              assert.instanceOf(err.cause, Error);
              assert.instanceOf(err, AddMediaFailed);
            });

          assert.calledTwice(generateClientErrorCodeForIceFailureStub);
          assert.calledWith(generateClientErrorCodeForIceFailureStub, {
            signalingState: 'unknown',
            iceConnected: false,
            turnServerUsed: false,
            unreachable: false,
          });
          assert.calledWith(generateClientErrorCodeForIceFailureStub, {
            signalingState: 'unknown',
            iceConnected: false,
            turnServerUsed: true,
            unreachable: false,
          });

          assert.calledTwice(getErrorPayloadForClientErrorCodeStub);
          assert.alwaysCalledWithExactly(getErrorPayloadForClientErrorCodeStub, {
            clientErrorCode: MOCK_CLIENT_ERROR_CODE,
          });

          assert.calledThrice(webex.internal.newMetrics.submitClientEvent);
          assert.calledWith(webex.internal.newMetrics.submitClientEvent.firstCall, {
            name: 'client.media.capabilities',
            payload: {
              mediaCapabilities: {
                rx: {
                  audio: false,
                  share: false,
                  share_audio: false,
                  video: false,
                  whiteboard: false,
                },
                tx: {
                  audio: false,
                  share: false,
                  share_audio: false,
                  video: false,
                  whiteboard: false,
                },
              },
            },
            options: {
              meetingId: meeting.id,
            },
          });
          assert.calledWith(webex.internal.newMetrics.submitClientEvent.secondCall, {
            name: 'client.ice.end',
            payload: {
              canProceed: true,
              icePhase: 'JOIN_MEETING_RETRY',
              errors: [FAKE_ERROR],
            },
            options: {
              meetingId: meeting.id,
              rawError: error,
            },
          });
          assert.calledWith(webex.internal.newMetrics.submitClientEvent.thirdCall, {
            name: 'client.ice.end',
            payload: {
              canProceed: false,
              icePhase: 'JOIN_MEETING_FINAL',
              errors: [FAKE_ERROR],
            },
            options: {
              meetingId: meeting.id,
              rawError: error,
            },
          });

          // Turn discovery internal events are sent twice this time as we go through establishMediaConnection a second time on the retry
          const submitInternalEventCalls = webex.internal.newMetrics.submitInternalEvent.getCalls();
          assert.equal(submitInternalEventCalls.length, 4);
          assert.deepEqual(submitInternalEventCalls[0].args, [
            {
              name: 'internal.client.add-media.turn-discovery.start',
            },
          ]);
          assert.deepEqual(submitInternalEventCalls[1].args, [
            {
              name: 'internal.client.add-media.turn-discovery.end',
            },
          ]);
          assert.deepEqual(submitInternalEventCalls[2].args, [
            {
              name: 'internal.client.add-media.turn-discovery.start',
            },
          ]);
          assert.deepEqual(submitInternalEventCalls[3].args, [
            {
              name: 'internal.client.add-media.turn-discovery.end',
            },
          ]);

          const sendBehavioralMetricCalls = Metrics.sendBehavioralMetric.getCalls();
          assert.equal(sendBehavioralMetricCalls.length, 3);
          assert.deepEqual(sendBehavioralMetricCalls[0].args, [
            BEHAVIORAL_METRICS.ADD_MEDIA_RETRY,
            {
              correlation_id: meeting.correlationId,
              state: meeting.state,
              meetingState: meeting.meetingState,
              reason: 'forcingTurnTls',
            },
          ]);
          assert.deepEqual(sendBehavioralMetricCalls[1].args, [
            BEHAVIORAL_METRICS.TURN_DISCOVERY_LATENCY,
            {
              correlation_id: meeting.correlationId,
              turnServerUsed: true,
              retriedWithTurnServer: true,
              latency: undefined,
            },
          ]);
          assert.deepEqual(sendBehavioralMetricCalls[2].args, [
            BEHAVIORAL_METRICS.ADD_MEDIA_FAILURE,
            {
              correlation_id: meeting.correlationId,
              locus_id: meeting.locusUrl.split('/').pop(),
              reason: errorThrown.message,
              stack: errorThrown.stack,
              code: errorThrown.code,
              turnDiscoverySkippedReason: undefined,
              turnServerUsed: true,
              retriedWithTurnServer: true,
              isMultistream: false,
              isJoinWithMediaRetry: false,
              iceTransportPolicy: 'all',
              signalingState: 'unknown',
              connectionState: 'unknown',
              iceConnectionState: 'unknown',
              connectionType: 'udp',
              selectedCandidatePairChanges: 2,
              numTransports: 1,
              iceCandidatesCount: 0,
              subnet_reachable: null,
              selected_cluster: null,
              selected_subnet: null,
              ipver: 1,
            },
          ]);

          // Check that doTurnDiscovery is called with th4 correct value of isForced
          const doTurnDiscoveryCalls = meeting.roap.doTurnDiscovery.getCalls();
          assert.equal(doTurnDiscoveryCalls.length, 2);
          assert.deepEqual(doTurnDiscoveryCalls[0].args, [meeting, false, false]);
          assert.deepEqual(doTurnDiscoveryCalls[1].args.slice(1), [true, true]);

          // Some clean up steps happens twice
          assert.calledTwice(forceRtcMetricsSend);
          assert.calledTwice(closeMediaConnectionStub);
          assert.isNull(meeting.mediaProperties.webrtcMediaConnection);

          assert.isOk(errorThrown);
        });

        [
          {iceConnected: true, iceConnectedAtLeastOnce: true, title: 'ICE connected'},
          {iceConnected: false, iceConnectedAtLeastOnce: true, title: 'ICE lost connectivity'},
          {iceConnected: false, iceConnectedAtLeastOnce: false, title: 'ICE never connected'},
        ].forEach(({iceConnected, iceConnectedAtLeastOnce, title}) => {
          it(`should propagate ${title} from waitForMediaConnectionConnected rejection to AddMediaFailed`, async () => {
            webex.meetings.reachability = {
              isWebexMediaBackendUnreachable: sinon.stub().resolves(false),
              getReachabilityMetrics: sinon.stub().resolves({}),
              stopReachability: sinon.stub(),
              isSubnetReachable: sinon.stub().returns(true),
            };
            webex.internal.newMetrics.callDiagnosticMetrics.getErrorPayloadForClientErrorCode =
              sinon.stub().returns({fatal: true});
            sinon.stub(CallDiagnosticUtils, 'generateClientErrorCodeForIceFailure').returns(2004);

            meeting.meetingState = 'ACTIVE';
            const rejectedResult = {iceConnected, iceConnectedAtLeastOnce};
            meeting.mediaProperties.waitForMediaConnectionConnected = sinon
              .stub()
              .rejects(rejectedResult);

            meeting.roap.doTurnDiscovery = sinon.stub().returns({
              turnServerInfo: {urls: ['turns:fake:443'], username: 'u', password: 'p'},
              turnDiscoverySkippedReason: undefined,
            });

            const forceRtcMetricsSend = sinon.stub().resolves();
            Media.createMediaConnection = sinon.stub().returns({
              close: sinon.stub(),
              forceRtcMetricsSend,
              getConnectionState: sinon.stub().returns(ConnectionState.Connected),
              initiateOffer: sinon.stub().resolves({}),
              on: sinon.stub(),
            });

            let thrownError;
            await meeting.addMedia({mediaSettings: {}}).catch((err) => {
              thrownError = err;
            });

            assert.instanceOf(thrownError, AddMediaFailed);
            assert.equal(thrownError.iceConnected, iceConnected);
            assert.equal(thrownError.iceConnectedAtLeastOnce, iceConnectedAtLeastOnce);
            assert.equal(thrownError.isDtlsHandshakeFailure, iceConnected);
            assert.calledWithExactly(
              webex.internal.newMetrics.submitClientEvent,
              sinon.match({name: 'client.ice.end', options: sinon.match({rawError: rejectedResult})})
            );
            // the AddMediaFailed cause should be the MediaConnectionTimedOutError, which in turn should
            // preserve the original rejected result as its cause, so that the web client
            // can find the CA-reported error in the eventErrorCache via the cause chain
            assert.instanceOf(thrownError.cause, MediaConnectionTimedOutError);
            assert.equal(thrownError.cause.cause, rejectedResult);
          });
        });

        describe('iceTransportPolicy=relay handling', () => {
          let createMediaConnectionStub;

          beforeEach(() => {
            webex.meetings.reachability = {
              isWebexMediaBackendUnreachable: sinon.stub().resolves(false),
              isAnyClusterReachableViaProtocol: sinon.stub().resolves(true),
              getReachabilityMetrics: sinon.stub().resolves({}),
              stopReachability: sinon.stub(),
              isSubnetReachable: sinon.stub().returns(true),
            };
            webex.internal.newMetrics.callDiagnosticMetrics.getErrorPayloadForClientErrorCode =
              sinon.stub().returns({fatal: true});
            sinon.stub(CallDiagnosticUtils, 'generateClientErrorCodeForIceFailure').returns(2004);

            meeting.meetingState = 'ACTIVE';
            meeting.mediaProperties.waitForMediaConnectionConnected = sinon.stub().resolves();

            createMediaConnectionStub = sinon.stub().returns({
              close: sinon.stub(),
              forceRtcMetricsSend: sinon.stub().resolves(),
              getConnectionState: sinon.stub().returns(ConnectionState.Connected),
              initiateOffer: sinon.stub().resolves({}),
              on: sinon.stub(),
            });
            Media.createMediaConnection = createMediaConnectionStub;
          });

          [
            {
              title:
                'should drop iceTransportPolicy=relay when TURN discovery returns no turn server info',
              turnServerInfo: undefined,
              turnDiscoverySkippedReason: 'reachability',
            },
            {
              title:
                'should drop iceTransportPolicy=relay when TURN discovery returns turnServerInfo with empty urls',
              turnServerInfo: {urls: [], username: 'u', password: 'p'},
              turnDiscoverySkippedReason: undefined,
            },
          ].forEach(({title, turnServerInfo, turnDiscoverySkippedReason}) => {
            it(title, async () => {
              meeting.roap.doTurnDiscovery = sinon.stub().returns({
                turnServerInfo,
                turnDiscoverySkippedReason,
              });

              await meeting.addMediaInternal(
                () => 'JOIN_MEETING_FINAL',
                false,
                undefined,
                'relay',
                {mediaSettings: {}}
              );

              assert.calledOnce(createMediaConnectionStub);
              const config = createMediaConnectionStub.firstCall.args[3];
              assert.isUndefined(config.iceTransportPolicy);

              const successCall = Metrics.sendBehavioralMetric
                .getCalls()
                .find((call) => call.args[0] === BEHAVIORAL_METRICS.ADD_MEDIA_SUCCESS);
              assert.isDefined(successCall);
              assert.equal(successCall.args[1].iceTransportPolicy, 'all');
            });
          });

          it('should send ADD_MEDIA_SUCCESS metric with iceTransportPolicy=relay when relay is used', async () => {
            meeting.roap.doTurnDiscovery = sinon.stub().returns({
              turnServerInfo: {
                urls: ['turns:turn-server:443?transport=tcp'],
                username: 'u',
                password: 'p',
              },
              turnDiscoverySkippedReason: undefined,
            });

            await meeting.addMediaInternal(() => 'JOIN_MEETING_FINAL', false, undefined, 'relay', {
              mediaSettings: {},
            });

            const successCall = Metrics.sendBehavioralMetric
              .getCalls()
              .find((call) => call.args[0] === BEHAVIORAL_METRICS.ADD_MEDIA_SUCCESS);
            assert.isDefined(successCall);
            assert.equal(successCall.args[1].iceTransportPolicy, 'relay');
          });

          it('should send ADD_MEDIA_FAILURE metric with iceTransportPolicy=relay when relay attempt fails', async () => {
            meeting.roap.doTurnDiscovery = sinon.stub().returns({
              turnServerInfo: {
                urls: ['turns:turn-server:443?transport=tcp'],
                username: 'u',
                password: 'p',
              },
              turnDiscoverySkippedReason: undefined,
            });

            meeting.mediaProperties.waitForMediaConnectionConnected = sinon
              .stub()
              .rejects(new MediaConnectionTimedOutError('timed out', true));

            await assert.isRejected(
              meeting.addMediaInternal(() => 'JOIN_MEETING_FINAL', false, undefined, 'relay', {
                mediaSettings: {},
              })
            );

            const failureCall = Metrics.sendBehavioralMetric
              .getCalls()
              .find((call) => call.args[0] === BEHAVIORAL_METRICS.ADD_MEDIA_FAILURE);
            assert.isDefined(failureCall);
            assert.equal(failureCall.args[1].iceTransportPolicy, 'relay');
          });
        });

        it('should resolve if waitForMediaConnectionConnected() rejects the first time but resolves the second time', async () => {
          const FAKE_ERROR = {fatal: true};
          webex.meetings.reachability = {
            isWebexMediaBackendUnreachable: sinon
              .stub()
              .onCall(0)
              .rejects()
              .onCall(1)
              .resolves(true)
              .onCall(2)
              .resolves(false),
            getReachabilityMetrics: sinon.stub().resolves({}),
            stopReachability: sinon.stub(),
            isSubnetReachable: sinon.stub().returns(true),
          };
          const getErrorPayloadForClientErrorCodeStub =
            (webex.internal.newMetrics.callDiagnosticMetrics.getErrorPayloadForClientErrorCode =
              sinon.stub().returns(FAKE_ERROR));
          const MOCK_CLIENT_ERROR_CODE = 2004;
          const generateClientErrorCodeForIceFailureStub = sinon
            .stub(CallDiagnosticUtils, 'generateClientErrorCodeForIceFailure')
            .returns(MOCK_CLIENT_ERROR_CODE);
          const FAKE_TURN_URL = 'turns:webex.com:3478';
          const FAKE_TURN_USER = 'some-turn-username';
          const FAKE_TURN_PASSWORD = 'some-password';
          let errorThrown = undefined;

          meeting.meetingState = 'ACTIVE';
          meeting.roap.doTurnDiscovery = sinon
            .stub()
            .onFirstCall()
            .returns({
              turnServerInfo: undefined,
              turnDiscoverySkippedReason: 'reachability',
            })
            .onSecondCall()
            .returns({
              turnServerInfo: {
                urls: [FAKE_TURN_URL],
                username: FAKE_TURN_USER,
                password: FAKE_TURN_PASSWORD,
              },
              turnDiscoverySkippedReason: undefined,
            });

          const mediaConnectionError = new Error('fake error');

          meeting.mediaProperties.waitForMediaConnectionConnected = sinon
            .stub()
            .onFirstCall()
            .rejects(mediaConnectionError)
            .onSecondCall()
            .resolves();

          const forceRtcMetricsSend = sinon.stub().resolves();
          const closeMediaConnectionStub = sinon.stub();
          Media.createMediaConnection = sinon.stub().returns({
            close: closeMediaConnectionStub,
            forceRtcMetricsSend,
            getConnectionState: sinon.stub().returns(ConnectionState.Connected),
            initiateOffer: sinon.stub().resolves({}),
            on: sinon.stub(),
          });

          await meeting
            .addMedia({
              mediaSettings: {},
            })
            .catch((err) => {
              errorThrown = err;
            });

          assert.calledOnce(generateClientErrorCodeForIceFailureStub);
          assert.calledWith(generateClientErrorCodeForIceFailureStub, {
            signalingState: 'unknown',
            iceConnected: undefined,
            turnServerUsed: false,
            unreachable: false,
          });

          assert.calledOnce(getErrorPayloadForClientErrorCodeStub);
          assert.calledWith(getErrorPayloadForClientErrorCodeStub, {
            clientErrorCode: MOCK_CLIENT_ERROR_CODE,
          });

          assert.calledThrice(webex.internal.newMetrics.submitClientEvent);
          assert.calledWith(webex.internal.newMetrics.submitClientEvent.firstCall, {
            name: 'client.media.capabilities',
            payload: {
              mediaCapabilities: {
                rx: {
                  audio: false,
                  share: false,
                  share_audio: false,
                  video: false,
                  whiteboard: false,
                },
                tx: {
                  audio: false,
                  share: false,
                  share_audio: false,
                  video: false,
                  whiteboard: false,
                },
              },
            },
            options: {
              meetingId: meeting.id,
            },
          });
          assert.calledWith(webex.internal.newMetrics.submitClientEvent.secondCall, {
            name: 'client.ice.end',
            payload: {
              canProceed: true,
              icePhase: 'JOIN_MEETING_RETRY',
              errors: [FAKE_ERROR],
            },
            options: {
              meetingId: meeting.id,
              rawError: mediaConnectionError,
            },
          });
          assert.calledWith(webex.internal.newMetrics.submitClientEvent.thirdCall, {
            name: 'client.media-engine.ready',
            payload: {
              ipVersion: 'IPv6',
            },
            options: {
              meetingId: meeting.id,
            },
          });

          // Turn discovery internal events are sent twice this time as we go through establishMediaConnection a second time on the retry
          const submitInternalEventCalls = webex.internal.newMetrics.submitInternalEvent.getCalls();
          assert.equal(submitInternalEventCalls.length, 4);
          assert.deepEqual(submitInternalEventCalls[0].args, [
            {
              name: 'internal.client.add-media.turn-discovery.start',
            },
          ]);
          assert.deepEqual(submitInternalEventCalls[1].args, [
            {
              name: 'internal.client.add-media.turn-discovery.end',
            },
          ]);
          assert.deepEqual(submitInternalEventCalls[2].args, [
            {
              name: 'internal.client.add-media.turn-discovery.start',
            },
          ]);
          assert.deepEqual(submitInternalEventCalls[3].args, [
            {
              name: 'internal.client.add-media.turn-discovery.end',
            },
          ]);

          const sendBehavioralMetricCalls = Metrics.sendBehavioralMetric.getCalls();
          assert.equal(sendBehavioralMetricCalls.length, 3);
          assert.deepEqual(sendBehavioralMetricCalls[0].args, [
            BEHAVIORAL_METRICS.ADD_MEDIA_RETRY,
            {
              correlation_id: meeting.correlationId,
              state: meeting.state,
              meetingState: meeting.meetingState,
              reason: 'forcingTurnTls',
            },
          ]);
          assert.deepEqual(sendBehavioralMetricCalls[1].args, [
            BEHAVIORAL_METRICS.TURN_DISCOVERY_LATENCY,
            {
              correlation_id: meeting.correlationId,
              turnServerUsed: true,
              retriedWithTurnServer: true,
              latency: undefined,
            },
          ]);
          assert.deepEqual(sendBehavioralMetricCalls[2].args, [
            BEHAVIORAL_METRICS.ADD_MEDIA_SUCCESS,
            {
              correlation_id: meeting.correlationId,
              locus_id: meeting.locusUrl.split('/').pop(),
              connectionType: 'udp',
              selectedCandidatePairChanges: 2,
              ipVersion: 'IPv6',
              ipver: 1,
              numTransports: 1,
              isMultistream: false,
              retriedWithTurnServer: true,
              isJoinWithMediaRetry: false,
              iceTransportPolicy: 'all',
              iceCandidatesCount: 0,
              subnet_reachable: null,
              selected_cluster: null,
              selected_subnet: null,
            },
          ]);
          meeting.roap.doTurnDiscovery;

          // Check that doTurnDiscovery is called with th4 correct value of isForced
          const doTurnDiscoveryCalls = meeting.roap.doTurnDiscovery.getCalls();
          assert.equal(doTurnDiscoveryCalls.length, 2);
          assert.deepEqual(doTurnDiscoveryCalls[0].args, [meeting, false, false]);
          assert.deepEqual(doTurnDiscoveryCalls[1].args, [meeting, true, true]);

          assert.calledOnce(forceRtcMetricsSend);
          assert.calledOnce(closeMediaConnectionStub);

          assert.isNotOk(errorThrown);
        });

        it('should call join if state is LEFT after first media connection attempt', async () => {
          const FAKE_TURN_URL = 'turns:webex.com:3478';
          const FAKE_TURN_USER = 'some-turn-username';
          const FAKE_TURN_PASSWORD = 'some-password';
          let errorThrown = undefined;

          meeting.meetingState = 'ACTIVE';
          meeting.state = 'LEFT';
          meeting.roap.doTurnDiscovery = sinon
            .stub()
            .onFirstCall()
            .returns({
              turnServerInfo: undefined,
              turnDiscoverySkippedReason: 'reachability',
            })
            .onSecondCall()
            .returns({
              turnServerInfo: {
                urls: [FAKE_TURN_URL],
                username: FAKE_TURN_USER,
                password: FAKE_TURN_PASSWORD,
              },
              turnDiscoverySkippedReason: undefined,
            });
          meeting.mediaProperties.waitForMediaConnectionConnected = sinon
            .stub()
            .onFirstCall()
            .rejects()
            .onSecondCall()
            .resolves();
          meeting.join = sinon.stub().resolves();

          const closeMediaConnectionStub = sinon.stub();
          Media.createMediaConnection = sinon.stub().returns({
            close: closeMediaConnectionStub,
            getConnectionState: sinon.stub().returns(ConnectionState.Connected),
            initiateOffer: sinon.stub().resolves({}),
            on: sinon.stub(),
          });

          await meeting
            .addMedia({
              mediaSettings: {},
            })
            .catch((err) => {
              errorThrown = err;
            });

          assert.isNotOk(errorThrown);
          assert.calledOnceWithExactly(meeting.join, {rejoin: true});
        });

        it('should reject if join attempt fails if state is LEFT after first media connection attempt', async () => {
          const FAKE_TURN_URL = 'turns:webex.com:3478';
          const FAKE_TURN_USER = 'some-turn-username';
          const FAKE_TURN_PASSWORD = 'some-password';
          let errorThrown = undefined;

          meeting.meetingState = 'ACTIVE';
          meeting.state = 'LEFT';
          meeting.roap.doTurnDiscovery = sinon
            .stub()
            .onFirstCall()
            .returns({
              turnServerInfo: undefined,
              turnDiscoverySkippedReason: 'reachability',
            })
            .onSecondCall()
            .returns({
              turnServerInfo: {
                urls: [FAKE_TURN_URL],
                username: FAKE_TURN_USER,
                password: FAKE_TURN_PASSWORD,
              },
              turnDiscoverySkippedReason: undefined,
            });
          meeting.mediaProperties.waitForMediaConnectionConnected = sinon
            .stub()
            .onFirstCall()
            .rejects()
            .onSecondCall()
            .resolves();
          meeting.join = sinon.stub().rejects();

          const closeMediaConnectionStub = sinon.stub();
          Media.createMediaConnection = sinon.stub().returns({
            close: closeMediaConnectionStub,
            getConnectionState: sinon.stub().returns(ConnectionState.Connected),
            initiateOffer: sinon.stub().resolves({}),
            on: sinon.stub(),
          });

          await meeting
            .addMedia({
              mediaSettings: {},
            })
            .catch((err) => {
              errorThrown = err;
            });

          assert.isOk(errorThrown);
          assert.calledOnceWithExactly(meeting.join, {rejoin: true});
        });

        it('should send ADD_MEDIA_SUCCESS metrics', async () => {
          meeting.meetingState = 'ACTIVE';
          meeting.webex.meetings.reachability = {
            getReachabilityMetrics: sinon.stub().resolves({
              someReachabilityMetric1: 'some value1',
              someReachabilityMetric2: 'some value2',
            }),
            stopReachability: sinon.stub(),
            isSubnetReachable: sinon.stub().returns(true),
          };
          meeting.mediaConnections = [
            {
              mediaAgentCluster: 'some.cluster',
            },
          ];
          meeting.iceCandidatesCount = 3;
          meeting.iceCandidateErrors.set('701_error', 3);
          meeting.iceCandidateErrors.set('701_turn_host_lookup_received_error', 1);
          MeetingUtil.getIpVersion.returns(IP_VERSION.only_ipv6);

          await meeting.addMedia({
            mediaSettings: {},
          });

          assert.calledTwice(Metrics.sendBehavioralMetric);
          assert.calledWith(
            Metrics.sendBehavioralMetric.secondCall,
            BEHAVIORAL_METRICS.ADD_MEDIA_SUCCESS,
            {
              correlation_id: meeting.correlationId,
              locus_id: meeting.locusUrl.split('/').pop(),
              connectionType: 'udp',
              selectedCandidatePairChanges: 2,
              ipVersion: 'IPv6',
              ipver: 6,
              numTransports: 1,
              isMultistream: false,
              retriedWithTurnServer: false,
              isJoinWithMediaRetry: false,
              iceTransportPolicy: 'all',
              someReachabilityMetric1: 'some value1',
              someReachabilityMetric2: 'some value2',
              iceCandidatesCount: 3,
              '701_error': 3,
              '701_turn_host_lookup_received_error': 1,
              subnet_reachable: null,
              selected_cluster: 'some.cluster',
              selected_subnet: null,
            }
          );

          assert.called(webex.internal.newMetrics.submitClientEvent);
          assert.calledWithMatch(webex.internal.newMetrics.submitClientEvent, {
            name: 'client.media-engine.ready',
            options: {
              meetingId: meeting.id,
            },
          });
        });

        it('should not send TURN_DISCOVERY_LATENCY metric if doTurnDiscovery fails', async () => {
          let errorThrown = undefined;

          // doTurnDiscovery returns undefined if something fails
          meeting.roap.doTurnDiscovery = sinon.stub().returns({
            turnServerInfo: undefined,
            turnDiscoverySkippedReason: undefined,
          });
          meeting.meetingState = 'ACTIVE';
          meeting.mediaProperties.waitForMediaConnectionConnected.rejects({iceConnected: false});

          const forceRtcMetricsSend = sinon.stub().resolves();
          const closeMediaConnectionStub = sinon.stub();
          Media.createMediaConnection = sinon.stub().returns({
            close: closeMediaConnectionStub,
            forceRtcMetricsSend,
            getConnectionState: sinon.stub().returns(ConnectionState.Connected),
            initiateOffer: sinon.stub().resolves({}),
            on: sinon.stub(),
          });

          await meeting
            .addMedia({
              mediaSettings: {},
            })
            .catch((err) => {
              errorThrown = err;
              assert.instanceOf(err, AddMediaFailed);
            });

          // Check that the only metric sent is ADD_MEDIA_FAILURE
          assert.calledOnceWithExactly(
            Metrics.sendBehavioralMetric,
            BEHAVIORAL_METRICS.ADD_MEDIA_FAILURE,
            {
              correlation_id: meeting.correlationId,
              locus_id: meeting.locusUrl.split('/').pop(),
              reason: errorThrown.message,
              stack: errorThrown.stack,
              code: errorThrown.code,
              turnDiscoverySkippedReason: undefined,
              turnServerUsed: true,
              retriedWithTurnServer: false,
              isMultistream: false,
              isJoinWithMediaRetry: false,
              iceTransportPolicy: 'all',
              signalingState: 'unknown',
              connectionState: 'unknown',
              iceConnectionState: 'unknown',
              connectionType: 'udp',
              selectedCandidatePairChanges: 2,
              numTransports: 1,
              subnet_reachable: null,
              selected_cluster: null,
              selected_subnet: null,
              iceCandidatesCount: 0,
              ipver: 1,
            }
          );

          assert.isOk(errorThrown);
        });

        it('should send ICE_CANDIDATE_ERROR metric if media connection fails and ice candidate errors have been gathered', async () => {
          let errorThrown = undefined;

          meeting.roap.doTurnDiscovery = sinon.stub().returns({
            turnServerInfo: undefined,
            turnDiscoverySkippedReason: undefined,
          });
          meeting.meetingState = 'ACTIVE';
          meeting.mediaProperties.waitForMediaConnectionConnected.rejects({iceConnected: false});

          const forceRtcMetricsSend = sinon.stub().resolves();
          const closeMediaConnectionStub = sinon.stub();
          Media.createMediaConnection = sinon.stub().returns({
            close: closeMediaConnectionStub,
            forceRtcMetricsSend,
            getConnectionState: sinon.stub().returns(ConnectionState.Connected),
            initiateOffer: sinon.stub().resolves({}),
            on: sinon.stub(),
          });

          meeting.iceCandidateErrors.set('701_error', 2);
          meeting.iceCandidateErrors.set('701_turn_host_lookup_received_error', 1);

          await meeting
            .addMedia({
              mediaSettings: {},
            })
            .catch((err) => {
              errorThrown = err;
              assert.instanceOf(err, AddMediaFailed);
            });

          // Check that the only metric sent is ADD_MEDIA_FAILURE
          assert.calledOnceWithExactly(
            Metrics.sendBehavioralMetric,
            BEHAVIORAL_METRICS.ADD_MEDIA_FAILURE,
            {
              correlation_id: meeting.correlationId,
              locus_id: meeting.locusUrl.split('/').pop(),
              reason: errorThrown.message,
              stack: errorThrown.stack,
              code: errorThrown.code,
              turnDiscoverySkippedReason: undefined,
              turnServerUsed: true,
              retriedWithTurnServer: false,
              isMultistream: false,
              isJoinWithMediaRetry: false,
              iceTransportPolicy: 'all',
              signalingState: 'unknown',
              connectionState: 'unknown',
              iceConnectionState: 'unknown',
              connectionType: 'udp',
              selectedCandidatePairChanges: 2,
              numTransports: 1,
              '701_error': 2,
              '701_turn_host_lookup_received_error': 1,
              subnet_reachable: null,
              selected_cluster: null,
              selected_subnet: null,
              iceCandidatesCount: 0,
              ipver: 1,
            }
          );

          assert.isOk(errorThrown);
        });

        it('should send subnet reachablity metrics if media connection success', async () => {
          meeting.roap.doTurnDiscovery = sinon.stub().returns({
            turnServerInfo: undefined,
            turnDiscoverySkippedReason: undefined,
          });
          meeting.meetingState = 'ACTIVE';
          meeting.mediaProperties.waitForMediaConnectionConnected.resolves();
          meeting.webex.meetings.reachability = {
            getReachabilityMetrics: sinon.stub().resolves({
              reachability_public_udp_success: 5,
            }),
            stopReachability: sinon.stub(),
            isSubnetReachable: sinon.stub().returns(false),
          };
          meeting.mediaServerIp = '1.2.3.4';
          meeting.mediaConnections = [
            {
              mediaAgentCluster: 'some.cluster',
            },
          ];

          const forceRtcMetricsSend = sinon.stub().resolves();
          const closeMediaConnectionStub = sinon.stub();
          Media.createMediaConnection = sinon.stub().returns({
            close: closeMediaConnectionStub,
            forceRtcMetricsSend,
            getConnectionState: sinon.stub().returns(ConnectionState.Connected),
            initiateOffer: sinon.stub().resolves({}),
            on: sinon.stub(),
          });

          await meeting.addMedia({
            mediaSettings: {},
          });

          assert.calledWith(Metrics.sendBehavioralMetric, BEHAVIORAL_METRICS.ADD_MEDIA_SUCCESS, {
            correlation_id: meeting.correlationId,
            locus_id: meeting.locusUrl.split('/').pop(),
            connectionType: 'udp',
            ipVersion: 'IPv6',
            ipver: 1,
            selectedCandidatePairChanges: 2,
            numTransports: 1,
            isMultistream: false,
            retriedWithTurnServer: false,
            isJoinWithMediaRetry: false,
            iceTransportPolicy: 'all',
            iceCandidatesCount: 0,
            reachability_public_udp_success: 5,
            subnet_reachable: false,
            selected_cluster: 'some.cluster',
            selected_subnet: '1.X.X.X',
          });
        });

        it('should send subnet reachablity metrics if media connection fails', async () => {
          let errorThrown = undefined;

          meeting.roap.doTurnDiscovery = sinon.stub().returns({
            turnServerInfo: undefined,
            turnDiscoverySkippedReason: undefined,
          });
          meeting.meetingState = 'ACTIVE';
          meeting.mediaProperties.waitForMediaConnectionConnected.rejects({iceConnected: false});
          meeting.webex.meetings.reachability = {
            getReachabilityMetrics: sinon.stub().resolves({
              reachability_public_udp_success: 5,
            }),
            stopReachability: sinon.stub(),
            isSubnetReachable: sinon.stub().returns(true),
          };
          meeting.mediaServerIp = '1.2.3.4';
          meeting.mediaConnections = [
            {
              mediaAgentCluster: 'some.cluster',
            },
          ];

          const forceRtcMetricsSend = sinon.stub().resolves();
          const closeMediaConnectionStub = sinon.stub();
          Media.createMediaConnection = sinon.stub().returns({
            close: closeMediaConnectionStub,
            forceRtcMetricsSend,
            getConnectionState: sinon.stub().returns(ConnectionState.Connected),
            initiateOffer: sinon.stub().resolves({}),
            on: sinon.stub(),
          });

          await meeting
            .addMedia({
              mediaSettings: {},
            })
            .catch((err) => {
              errorThrown = err;
              assert.instanceOf(err, AddMediaFailed);
            });

          // Check that the only metric sent is ADD_MEDIA_FAILURE
          assert.calledOnceWithExactly(
            Metrics.sendBehavioralMetric,
            BEHAVIORAL_METRICS.ADD_MEDIA_FAILURE,
            {
              correlation_id: meeting.correlationId,
              locus_id: meeting.locusUrl.split('/').pop(),
              reason: errorThrown.message,
              stack: errorThrown.stack,
              code: errorThrown.code,
              turnDiscoverySkippedReason: undefined,
              turnServerUsed: true,
              retriedWithTurnServer: false,
              isMultistream: false,
              isJoinWithMediaRetry: false,
              iceTransportPolicy: 'all',
              signalingState: 'unknown',
              connectionState: 'unknown',
              iceConnectionState: 'unknown',
              connectionType: 'udp',
              selectedCandidatePairChanges: 2,
              numTransports: 1,
              reachability_public_udp_success: 5,
              subnet_reachable: true,
              selected_cluster: 'some.cluster',
              selected_subnet: '1.X.X.X',
              iceCandidatesCount: 0,
              ipver: 1,
            }
          );

          assert.isOk(errorThrown);
        });

        describe('handles StatsAnalyzer events', () => {
          let prevConfigValue;
          let statsAnalyzerStub;

          beforeEach(async () => {
            meeting.meetingState = 'ACTIVE';
            meeting.remoteShareInstanceId = '1234';
            prevConfigValue = meeting.config.stats.enableStatsAnalyzer;

            meeting.config.stats.enableStatsAnalyzer = true;

            statsAnalyzerStub = new EventsScope();
            statsAnalyzerStub.getNetworkType = sinon.stub().returns('wifi');

            // mock the StatsAnalyzer constructor
            sinon.stub(InternalMediaCoreModule, 'StatsAnalyzer').returns(statsAnalyzerStub);

            await meeting.addMedia({
              mediaSettings: {},
            });
          });

          afterEach(() => {
            meeting.config.stats.enableStatsAnalyzer = prevConfigValue;
          });

          it('LOCAL_MEDIA_STARTED triggers "meeting:media:local:start" event and sends metrics', async () => {
            statsAnalyzerStub.emit(
              {file: 'test', function: 'test'},
              StatsAnalyzerEventNames.LOCAL_MEDIA_STARTED,
              {mediaType: 'audio'}
            );

            assert.calledWith(
              TriggerProxy.trigger,
              sinon.match.instanceOf(Meeting),
              {
                file: 'meeting/index',
                function: 'addMedia',
              },
              EVENT_TRIGGERS.MEETING_MEDIA_LOCAL_STARTED,
              {
                mediaType: 'audio',
              }
            );
            assert.calledWithMatch(webex.internal.newMetrics.submitClientEvent, {
              name: 'client.media.tx.start',
              payload: {mediaType: 'audio'},
              options: {
                meetingId: meeting.id,
              },
            });
          });

          it('LOCAL_MEDIA_STARTED triggers "meeting:media:local:start" event and does not send metric because we already have', async () => {
            meeting.shareCAEventSentStatus = {
              transmitStart: true,
              transmitStop: false,
              receiveStart: false,
              receiveStop: false,
            };
            statsAnalyzerStub.emit(
              {file: 'test', function: 'test'},
              StatsAnalyzerEventNames.LOCAL_MEDIA_STARTED,
              {mediaType: 'share'}
            );

            assert.calledWith(
              TriggerProxy.trigger,
              sinon.match.instanceOf(Meeting),
              {
                file: 'meeting/index',
                function: 'addMedia',
              },
              EVENT_TRIGGERS.MEETING_MEDIA_LOCAL_STARTED,
              {
                mediaType: 'share',
              }
            );
            assert.neverCalledWith(webex.internal.newMetrics.submitClientEvent, {
              name: 'client.media.tx.start',
              payload: {mediaType: 'share', shareInstanceId: meeting.remoteShareInstanceId},
              options: {
                meetingId: meeting.id,
              },
            });
          });

          it('LOCAL_MEDIA_STOPPED triggers the right metrics', async () => {
            statsAnalyzerStub.emit(
              {file: 'test', function: 'test'},
              StatsAnalyzerEventNames.LOCAL_MEDIA_STOPPED,
              {mediaType: 'video'}
            );

            assert.calledWithMatch(webex.internal.newMetrics.submitClientEvent, {
              name: 'client.media.tx.stop',
              payload: {mediaType: 'video'},
              options: {
                meetingId: meeting.id,
              },
            });
          });

          it('LOCAL_MEDIA_STOPPED does not send metric because we already have', async () => {
            meeting.shareCAEventSentStatus = {
              transmitStart: false,
              transmitStop: true,
              receiveStart: false,
              receiveStop: false,
            };
            statsAnalyzerStub.emit(
              {file: 'test', function: 'test'},
              StatsAnalyzerEventNames.LOCAL_MEDIA_STOPPED,
              {mediaType: 'share'}
            );

            assert.neverCalledWith(webex.internal.newMetrics.submitClientEvent, {
              name: 'client.media.tx.stop',
              payload: {mediaType: 'share', shareInstanceId: meeting.remoteShareInstanceId},
              options: {
                meetingId: meeting.id,
              },
            });
          });

          it('REMOTE_MEDIA_STARTED triggers "meeting:media:remote:start" event and sends metrics', async () => {
            statsAnalyzerStub.emit(
              {file: 'test', function: 'test'},
              StatsAnalyzerEventNames.REMOTE_MEDIA_STARTED,
              {mediaType: 'video'}
            );

            assert.calledWith(
              TriggerProxy.trigger,
              sinon.match.instanceOf(Meeting),
              {
                file: 'meeting/index',
                function: 'addMedia',
              },
              EVENT_TRIGGERS.MEETING_MEDIA_REMOTE_STARTED,
              {
                mediaType: 'video',
              }
            );
            assert.calledWithMatch(webex.internal.newMetrics.submitClientEvent, {
              name: 'client.media.rx.start',
              payload: {mediaType: 'video'},
              options: {
                meetingId: meeting.id,
              },
            });
          });

          it('REMOTE_MEDIA_STOPPED triggers the right metrics', async () => {
            statsAnalyzerStub.emit(
              {file: 'test', function: 'test'},
              StatsAnalyzerEventNames.REMOTE_MEDIA_STOPPED,
              {mediaType: 'audio'}
            );

            assert.calledWithMatch(webex.internal.newMetrics.submitClientEvent, {
              name: 'client.media.rx.stop',
              payload: {mediaType: 'audio'},
              options: {
                meetingId: meeting.id,
              },
            });
          });

          it('REMOTE_MEDIA_STARTED triggers "meeting:media:remote:start" event and sends metrics for share', async () => {
            statsAnalyzerStub.emit(
              {file: 'test', function: 'test'},
              StatsAnalyzerEventNames.REMOTE_MEDIA_STARTED,
              {mediaType: 'share'}
            );

            assert.calledWith(
              TriggerProxy.trigger,
              sinon.match.instanceOf(Meeting),
              {
                file: 'meeting/index',
                function: 'addMedia',
              },
              EVENT_TRIGGERS.MEETING_MEDIA_REMOTE_STARTED,
              {
                mediaType: 'share',
              }
            );
            assert.calledWithMatch(webex.internal.newMetrics.submitClientEvent, {
              name: 'client.media.rx.start',
              payload: {mediaType: 'share', shareInstanceId: meeting.remoteShareInstanceId},
              options: {
                meetingId: meeting.id,
              },
            });

            assert.calledWithMatch(webex.internal.newMetrics.submitClientEvent, {
              name: 'client.media.render.start',
              payload: {mediaType: 'share', shareInstanceId: meeting.remoteShareInstanceId},
              options: {
                meetingId: meeting.id,
              },
            });
          });

          it('REMOTE_MEDIA_STARTED triggers "meeting:media:remote:start" event and does not send metric because we already have', async () => {
            meeting.shareCAEventSentStatus = {
              transmitStart: false,
              transmitStop: false,
              receiveStart: true,
              receiveStop: false,
            };
            statsAnalyzerStub.emit(
              {file: 'test', function: 'test'},
              StatsAnalyzerEventNames.REMOTE_MEDIA_STARTED,
              {mediaType: 'share'}
            );

            assert.calledWith(
              TriggerProxy.trigger,
              sinon.match.instanceOf(Meeting),
              {
                file: 'meeting/index',
                function: 'addMedia',
              },
              EVENT_TRIGGERS.MEETING_MEDIA_REMOTE_STARTED,
              {
                mediaType: 'share',
              }
            );
            assert.neverCalledWith(webex.internal.newMetrics.submitClientEvent, {
              name: 'client.media.render.start',
              payload: {mediaType: 'share', shareInstanceId: meeting.remoteShareInstanceId},
              options: {
                meetingId: meeting.id,
              },
            });
            assert.neverCalledWith(webex.internal.newMetrics.submitClientEvent, {
              name: 'client.media.rx.start',
              payload: {mediaType: 'share', shareInstanceId: meeting.remoteShareInstanceId},
              options: {
                meetingId: meeting.id,
              },
            });
          });

          it('REMOTE_MEDIA_STOPPED triggers the right metrics for share', async () => {
            statsAnalyzerStub.emit(
              {file: 'test', function: 'test'},
              StatsAnalyzerEventNames.REMOTE_MEDIA_STOPPED,
              {mediaType: 'share'}
            );

            assert.calledWithMatch(webex.internal.newMetrics.submitClientEvent, {
              name: 'client.media.rx.stop',
              payload: {mediaType: 'share', shareInstanceId: meeting.remoteShareInstanceId},
              options: {
                meetingId: meeting.id,
              },
            });

            assert.calledWithMatch(webex.internal.newMetrics.submitClientEvent, {
              name: 'client.media.render.stop',
              payload: {mediaType: 'share', shareInstanceId: meeting.remoteShareInstanceId},
              options: {
                meetingId: meeting.id,
              },
            });
          });

          it('REMOTE_MEDIA_STOPPED does not send metric because we already have', async () => {
            meeting.shareCAEventSentStatus = {
              transmitStart: false,
              transmitStop: false,
              receiveStart: true,
              receiveStop: true,
            };
            statsAnalyzerStub.emit(
              {file: 'test', function: 'test'},
              StatsAnalyzerEventNames.REMOTE_MEDIA_STOPPED,
              {mediaType: 'share'}
            );
            assert.neverCalledWith(webex.internal.newMetrics.submitClientEvent, {
              name: 'client.media.render.stop',
              payload: {mediaType: 'share', shareInstanceId: meeting.remoteShareInstanceId},
              options: {
                meetingId: meeting.id,
              },
            });
            assert.neverCalledWith(webex.internal.newMetrics.submitClientEvent, {
              name: 'client.media.rx.stop',
              payload: {mediaType: 'share', shareInstanceId: meeting.remoteShareInstanceId},
              options: {
                meetingId: meeting.id,
              },
            });
          });

          it('counts the number of members that are in the meeting or lobby for MEDIA_QUALITY event', async () => {
            let fakeMembersCollection = {
              members: {
                member1: {isInMeeting: true, isInLobby: false},
                member2: {isInMeeting: false, isInLobby: true},
                member3: {isInMeeting: false, isInLobby: false},
                member4: {isInMeeting: true, isInLobby: false},
              },
            };
            sinon.stub(meeting, 'getMembers').returns({membersCollection: fakeMembersCollection});
            const fakeData = {intervalMetadata: {}};

            statsAnalyzerStub.emit(
              {file: 'test', function: 'test'},
              StatsAnalyzerEventNames.MEDIA_QUALITY,
              {data: fakeData}
            );

            assert.calledWithMatch(webex.internal.newMetrics.submitMQE, {
              name: 'client.mediaquality.event',
              options: {
                meetingId: meeting.id,
              },
              payload: {
                intervals: [
                  sinon.match.has('intervalMetadata', sinon.match.has('meetingUserCount', 3)),
                ],
              },
            });
            // Move member2 from lobby to neither in meeting nor lobby
            fakeMembersCollection.members.member2.isInLobby = false;

            statsAnalyzerStub.emit(
              {file: 'test', function: 'test'},
              StatsAnalyzerEventNames.MEDIA_QUALITY,
              {data: fakeData}
            );

            assert.calledWithMatch(webex.internal.newMetrics.submitMQE, {
              name: 'client.mediaquality.event',
              options: {
                meetingId: meeting.id,
              },
              payload: {
                intervals: [
                  sinon.match.has('intervalMetadata', sinon.match.has('meetingUserCount', 2)),
                ],
              },
            });
          });

          it('calls submitMQE correctly', async () => {
            const fakeData = {intervalMetadata: {bla: 'bla'}};

            statsAnalyzerStub.emit(
              {file: 'test', function: 'test'},
              StatsAnalyzerEventNames.MEDIA_QUALITY,
              {data: fakeData}
            );

            assert.calledWithMatch(webex.internal.newMetrics.submitMQE, {
              name: 'client.mediaquality.event',
              options: {
                meetingId: meeting.id,
              },
              payload: {
                intervals: [fakeData],
              },
            });
          });

          describe('handles STATS_UPDATE event for SRTP cipher detection', () => {
            it('emits MEETING_SRTP_CIPHER_UPDATED event when srtpCipher is found in transport stats', async () => {
              const fakeStats = new Map([
                [
                  'transport-1',
                  {
                    type: 'transport',
                    srtpCipher: 'AES_CM_128_HMAC_SHA1_80',
                    dtlsCipher: 'TLS_ECDHE_ECDSA_WITH_AES_128_GCM_SHA256',
                  },
                ],
                [
                  'outbound-rtp-1',
                  {
                    type: 'outbound-rtp',
                    ssrc: 12345,
                  },
                ],
              ]);

              statsAnalyzerStub.emit(
                {file: 'test', function: 'test'},
                StatsAnalyzerEventNames.STATS_UPDATE,
                {stats: fakeStats}
              );

              assert.calledWith(
                TriggerProxy.trigger,
                sinon.match.instanceOf(Meeting),
                {
                  file: 'meeting/index',
                  function: 'setupStatsAnalyzerEventHandlers',
                },
                EVENT_TRIGGERS.MEETING_SRTP_CIPHER_UPDATED,
                {srtpCipher: 'AES_CM_128_HMAC_SHA1_80'}
              );

              assert.equal(meeting.mediaProperties.srtpCipher, 'AES_CM_128_HMAC_SHA1_80');
            });

            it('updates meeting.mediaProperties.srtpCipher when cipher changes', async () => {
              const firstStats = new Map([
                [
                  'transport-1',
                  {
                    type: 'transport',
                    srtpCipher: 'AES_CM_128_HMAC_SHA1_80',
                  },
                ],
              ]);

              statsAnalyzerStub.emit(
                {file: 'test', function: 'test'},
                StatsAnalyzerEventNames.STATS_UPDATE,
                {stats: firstStats}
              );

              assert.equal(meeting.mediaProperties.srtpCipher, 'AES_CM_128_HMAC_SHA1_80');

              const secondStats = new Map([
                [
                  'transport-1',
                  {
                    type: 'transport',
                    srtpCipher: 'AEAD_AES_256_GCM',
                  },
                ],
              ]);

              TriggerProxy.trigger.resetHistory();

              statsAnalyzerStub.emit(
                {file: 'test', function: 'test'},
                StatsAnalyzerEventNames.STATS_UPDATE,
                {stats: secondStats}
              );

              assert.calledWith(
                TriggerProxy.trigger,
                sinon.match.instanceOf(Meeting),
                {
                  file: 'meeting/index',
                  function: 'setupStatsAnalyzerEventHandlers',
                },
                EVENT_TRIGGERS.MEETING_SRTP_CIPHER_UPDATED,
                {srtpCipher: 'AEAD_AES_256_GCM'}
              );

              assert.equal(meeting.mediaProperties.srtpCipher, 'AEAD_AES_256_GCM');
            });

            it('does not emit event when srtpCipher has not changed', async () => {
              const firstStats = new Map([
                [
                  'transport-1',
                  {
                    type: 'transport',
                    srtpCipher: 'AES_CM_128_HMAC_SHA1_80',
                  },
                ],
              ]);

              statsAnalyzerStub.emit(
                {file: 'test', function: 'test'},
                StatsAnalyzerEventNames.STATS_UPDATE,
                {stats: firstStats}
              );

              assert.equal(meeting.mediaProperties.srtpCipher, 'AES_CM_128_HMAC_SHA1_80');

              TriggerProxy.trigger.resetHistory();

              // Emit same cipher again
              statsAnalyzerStub.emit(
                {file: 'test', function: 'test'},
                StatsAnalyzerEventNames.STATS_UPDATE,
                {stats: firstStats}
              );

              // Should not trigger event again
              assert.neverCalledWith(
                TriggerProxy.trigger,
                sinon.match.instanceOf(Meeting),
                sinon.match.any,
                EVENT_TRIGGERS.MEETING_SRTP_CIPHER_UPDATED,
                sinon.match.any
              );

              // Cipher should remain the same
              assert.equal(meeting.mediaProperties.srtpCipher, 'AES_CM_128_HMAC_SHA1_80');
            });

            it('does not emit event when stats contain no transport with srtpCipher', async () => {
              const fakeStats = new Map([
                [
                  'outbound-rtp-1',
                  {
                    type: 'outbound-rtp',
                    ssrc: 12345,
                  },
                ],
                [
                  'inbound-rtp-1',
                  {
                    type: 'inbound-rtp',
                    ssrc: 67890,
                  },
                ],
              ]);

              statsAnalyzerStub.emit(
                {file: 'test', function: 'test'},
                StatsAnalyzerEventNames.STATS_UPDATE,
                {stats: fakeStats}
              );

              assert.neverCalledWith(
                TriggerProxy.trigger,
                sinon.match.instanceOf(Meeting),
                sinon.match.any,
                EVENT_TRIGGERS.MEETING_SRTP_CIPHER_UPDATED,
                sinon.match.any
              );

              assert.isUndefined(meeting.mediaProperties.srtpCipher);
            });

            it('does not emit event when transport stat has no srtpCipher property', async () => {
              const fakeStats = new Map([
                [
                  'transport-1',
                  {
                    type: 'transport',
                    dtlsCipher: 'TLS_ECDHE_ECDSA_WITH_AES_128_GCM_SHA256',
                    // no srtpCipher property
                  },
                ],
              ]);

              statsAnalyzerStub.emit(
                {file: 'test', function: 'test'},
                StatsAnalyzerEventNames.STATS_UPDATE,
                {stats: fakeStats}
              );

              assert.neverCalledWith(
                TriggerProxy.trigger,
                sinon.match.instanceOf(Meeting),
                sinon.match.any,
                EVENT_TRIGGERS.MEETING_SRTP_CIPHER_UPDATED,
                sinon.match.any
              );

              assert.isUndefined(meeting.mediaProperties.srtpCipher);
            });

            it('uses first transport with srtpCipher when multiple transports exist', async () => {
              const fakeStats = new Map([
                [
                  'transport-1',
                  {
                    type: 'transport',
                    srtpCipher: 'AES_CM_128_HMAC_SHA1_80',
                  },
                ],
                [
                  'transport-2',
                  {
                    type: 'transport',
                    srtpCipher: 'AEAD_AES_256_GCM',
                  },
                ],
                [
                  'outbound-rtp-1',
                  {
                    type: 'outbound-rtp',
                    ssrc: 12345,
                  },
                ],
              ]);

              statsAnalyzerStub.emit(
                {file: 'test', function: 'test'},
                StatsAnalyzerEventNames.STATS_UPDATE,
                {stats: fakeStats}
              );

              assert.calledWith(
                TriggerProxy.trigger,
                sinon.match.instanceOf(Meeting),
                {
                  file: 'meeting/index',
                  function: 'setupStatsAnalyzerEventHandlers',
                },
                EVENT_TRIGGERS.MEETING_SRTP_CIPHER_UPDATED,
                {srtpCipher: 'AES_CM_128_HMAC_SHA1_80'}
              );

              assert.equal(meeting.mediaProperties.srtpCipher, 'AES_CM_128_HMAC_SHA1_80');
            });

            it('handles empty stats map without errors', async () => {
              const emptyStats = new Map();

              statsAnalyzerStub.emit(
                {file: 'test', function: 'test'},
                StatsAnalyzerEventNames.STATS_UPDATE,
                {stats: emptyStats}
              );

              assert.neverCalledWith(
                TriggerProxy.trigger,
                sinon.match.instanceOf(Meeting),
                sinon.match.any,
                EVENT_TRIGGERS.MEETING_SRTP_CIPHER_UPDATED,
                sinon.match.any
              );

              assert.isUndefined(meeting.mediaProperties.srtpCipher);
            });

            it('logs cipher change when cipher is updated', async () => {
              const loggerSpy = sinon.spy(LoggerProxy.logger, 'info');

              meeting.mediaProperties.srtpCipher = 'AES_CM_128_HMAC_SHA1_80';

              const newStats = new Map([
                [
                  'transport-1',
                  {
                    type: 'transport',
                    srtpCipher: 'AEAD_AES_256_GCM',
                  },
                ],
              ]);

              statsAnalyzerStub.emit(
                {file: 'test', function: 'test'},
                StatsAnalyzerEventNames.STATS_UPDATE,
                {stats: newStats}
              );

              assert.calledWithMatch(
                loggerSpy,
                sinon.match(/SRTP cipher changed from AES_CM_128_HMAC_SHA1_80 to AEAD_AES_256_GCM/)
              );

              loggerSpy.restore();
            });
          });
        });

        describe('handles StatsMonitor events', () => {
          let statsMonitorStub;
          let prevConfigValue;
          let listeners;

          beforeEach(async () => {
            meeting.meetingState = 'ACTIVE';
            prevConfigValue = meeting.config.stats.enableStatsAnalyzer;

            meeting.config.stats.enableStatsAnalyzer = true;

            listeners = {};

            statsMonitorStub = {
              on: sinon.stub().callsFake((event, callback) => {
                listeners[event] = callback;
              }),
              removeAllListeners: sinon.stub(),
            };

            sinon.stub(meeting.mediaProperties, 'sendMediaIssueMetric');

            // mock the StatsMonitor constructor
            sinon.stub(InternalMediaCoreModule, 'StatsMonitor').returns(statsMonitorStub);

            await meeting.addMedia({
              mediaSettings: {},
            });
          });

          afterEach(() => {
            meeting.config.stats.enableStatsAnalyzer = prevConfigValue;
            sinon.restore();
          });

          describe('INBOUND_AUDIO_ISSUE event', () => {
            it('should not trigger event when no unmuted members exist', () => {
              const fakeEventData = {issueSubType: 'DECODE_RESULTS_IN_ZERO_AUDIO_LEVEL'};

              // Setup members that are either self or muted
              const mutedMember = {
                isSelf: false,
                isPairedWithSelf: false,
                isAudioMuted: true,
              };
              const selfMember = {
                isSelf: true,
                isPairedWithSelf: false,
                isAudioMuted: false,
              };
              const pairedMember = {
                isSelf: false,
                isPairedWithSelf: true,
                isAudioMuted: false,
              };
              meeting.members.membersCollection.getAll = sinon.stub().returns({
                member1: mutedMember,
                member2: selfMember,
                member3: pairedMember,
              });

              // Reset the stub to clear any previous calls
              TriggerProxy.trigger.resetHistory();

              // Emit the event from statsMonitor
              listeners[StatsMonitorEventNames.INBOUND_AUDIO_ISSUE](fakeEventData);

              assert.neverCalledWith(
                TriggerProxy.trigger,
                meeting,
                sinon.match.object,
                EVENT_TRIGGERS.MEDIA_INBOUND_AUDIO_ISSUE_DETECTED,
                fakeEventData
              );
              assert.notCalled(meeting.mediaProperties.sendMediaIssueMetric);
            });

            it('should trigger event and metric when there are multiple members and at least one is unmuted', () => {
              const fakeEventData = {issueSubType: 'DECODE_RESULTS_IN_ZERO_AUDIO_LEVEL'};

              // Setup mixed members - some muted, one unmuted
              const mutedMember = {
                isSelf: false,
                isPairedWithSelf: false,
                isAudioMuted: true,
              };
              const unmutedMember = {
                isSelf: false,
                isPairedWithSelf: false,
                isAudioMuted: false,
              };
              const selfMember = {
                isSelf: true,
                isPairedWithSelf: false,
                isAudioMuted: false,
              };
              meeting.members.membersCollection.getAll = sinon.stub().returns({
                member1: mutedMember,
                member2: unmutedMember,
                member3: selfMember,
              });
              meeting.isUserUnadmitted = false;

              // Reset the stub to clear any previous calls
              TriggerProxy.trigger.resetHistory();

              // Emit the event from statsMonitor
              listeners[StatsMonitorEventNames.INBOUND_AUDIO_ISSUE](fakeEventData);

              assert.calledWith(
                TriggerProxy.trigger,
                meeting,
                sinon.match.object,
                EVENT_TRIGGERS.MEDIA_INBOUND_AUDIO_ISSUE_DETECTED,
                fakeEventData
              );

              assert.calledOnceWithExactly(
                meeting.mediaProperties.sendMediaIssueMetric,
                'inbound_audio',
                fakeEventData.issueSubType,
                {
                  correlationId: meeting.correlationId,
                  isMultistream: meeting.isMultistream,
                }
              );
            });

            it('should not trigger event or metric when the user is in the lobby', () => {
              const fakeEventData = {issueSubType: 'DECODE_RESULTS_IN_ZERO_AUDIO_LEVEL'};

              const unmutedMember = {
                isSelf: false,
                isPairedWithSelf: false,
                isAudioMuted: false,
              };
              const selfMember = {
                isSelf: true,
                isPairedWithSelf: false,
                isAudioMuted: false,
              };
              meeting.members.membersCollection.getAll = sinon.stub().returns({
                member1: unmutedMember,
                member2: selfMember,
              });
              meeting.isUserUnadmitted = true;

              // Reset the stub to clear any previous calls
              TriggerProxy.trigger.resetHistory();

              // Emit the event from statsMonitor
              listeners[StatsMonitorEventNames.INBOUND_AUDIO_ISSUE](fakeEventData);

              assert.neverCalledWith(
                TriggerProxy.trigger,
                meeting,
                sinon.match.object,
                EVENT_TRIGGERS.MEDIA_INBOUND_AUDIO_ISSUE_DETECTED,
                fakeEventData
              );
              assert.notCalled(meeting.mediaProperties.sendMediaIssueMetric);
            });
          });
        });

        describe('bundlePolicy', () => {
          const FAKE_TURN_URL = 'turns:webex.com:3478';
          const FAKE_TURN_USER = 'some-turn-username';
          const FAKE_TURN_PASSWORD = 'some-password';

          beforeEach(() => {
            meeting.meetingState = 'ACTIVE';
            Media.createMediaConnection.resetHistory();

            meeting.roap.doTurnDiscovery = sinon.stub().resolves({
              turnServerInfo: {
                urls: [FAKE_TURN_URL],
                username: FAKE_TURN_USER,
                password: FAKE_TURN_PASSWORD,
              },
              turnDiscoverySkippedReason: undefined,
            });
          });

          const runCheck = async (bundlePolicy, expectedValue) => {
            const media = meeting.addMedia({
              mediaSettings: {},
              bundlePolicy,
            });

            assert.exists(media);
            await media;
            assert.calledOnce(meeting.roap.doTurnDiscovery);
            assert.calledWith(meeting.roap.doTurnDiscovery, meeting, false);
            assert.calledOnce(Media.createMediaConnection);
            assert.calledWith(
              Media.createMediaConnection,
              false,
              meeting.getMediaConnectionDebugId(),
              meeting.id,
              sinon.match({
                turnServerInfo: {
                  urls: [FAKE_TURN_URL],
                  username: FAKE_TURN_USER,
                  password: FAKE_TURN_PASSWORD,
                },
                bundlePolicy: expectedValue,
              })
            );
            assert.calledOnce(fakeMediaConnection.initiateOffer);
          };

          it('should pass bundlePolicy to createMediaConnection', async () => {
            await runCheck('max-compat', 'max-compat');
          });

          it('should pass max-bundle to createMediaConnection if bundlePolicy is not provided', async () => {
            await runCheck(undefined, 'max-bundle');
          });
        });

        describe('CA ice failures checks', () => {
          [
            {
              clientErrorCode: ICE_FAILURE_CLIENT_CODE,
              expectedErrorPayload: {
                errorDescription: ERROR_DESCRIPTIONS.ICE_FAILURE,
              },
            },
            {
              clientErrorCode: MISSING_ROAP_ANSWER_CLIENT_CODE,
              expectedErrorPayload: {
                errorDescription: ERROR_DESCRIPTIONS.MISSING_ROAP_ANSWER,
                category: 'media',
              },
            },
            {
              clientErrorCode: DTLS_HANDSHAKE_FAILED_CLIENT_CODE,
              expectedErrorPayload: {
                errorDescription: ERROR_DESCRIPTIONS.DTLS_HANDSHAKE_FAILED,
              },
            },
            {
              clientErrorCode: ICE_FAILED_WITHOUT_TURN_TLS_CLIENT_CODE,
              expectedErrorPayload: {
                errorDescription: ERROR_DESCRIPTIONS.ICE_FAILED_WITHOUT_TURN_TLS,
              },
            },
            {
              clientErrorCode: ICE_FAILED_WITH_TURN_TLS_CLIENT_CODE,
              expectedErrorPayload: {
                errorDescription: ERROR_DESCRIPTIONS.ICE_FAILED_WITH_TURN_TLS,
                category: 'media',
              },
            },
            {
              clientErrorCode: ICE_AND_REACHABILITY_FAILED_CLIENT_CODE,
              unreachable: true,
              expectedErrorPayload: {
                errorDescription: ERROR_DESCRIPTIONS.ICE_AND_REACHABILITY_FAILED,
                category: 'expected',
              },
            },
          ].forEach(({clientErrorCode, expectedErrorPayload, unreachable}) => {
            it(`should handle all ice failures correctly for ${clientErrorCode}`, async () => {
              // setting the method to the real implementation
              // because newMetrics is mocked completely in the webex-mock
              // the reason for this is that we want to test this on integration level
              const CD = new CallDiagnosticMetrics({}, {parent: webex});
              webex.internal.newMetrics.callDiagnosticMetrics.getErrorPayloadForClientErrorCode =
                CD.getErrorPayloadForClientErrorCode;

              webex.meetings.reachability = {
                isWebexMediaBackendUnreachable: sinon.stub().resolves(unreachable || false),
                stopReachability: sinon.stub(),
              };

              const generateClientErrorCodeForIceFailureStub = sinon
                .stub(CallDiagnosticUtils, 'generateClientErrorCodeForIceFailure')
                .returns(clientErrorCode);

              meeting.meetingState = 'ACTIVE';
              meeting.mediaProperties.waitForMediaConnectionConnected.rejects({
                iceConnected: false,
              });

              let errorThrown = false;

              await meeting
                .addMedia({
                  mediaSettings: {},
                })
                .catch(() => {
                  errorThrown = true;
                });

              assert.calledOnceWithExactly(generateClientErrorCodeForIceFailureStub, {
                signalingState: 'unknown',
                iceConnected: false,
                turnServerUsed: true,
                unreachable: unreachable || false,
              });

              const submitClientEventCalls = webex.internal.newMetrics.submitClientEvent.getCalls();

              assert.deepEqual(submitClientEventCalls[0].args, [
                {
                  name: 'client.media.capabilities',
                  payload: {
                    mediaCapabilities: {
                      rx: {
                        audio: false,
                        share: false,
                        share_audio: false,
                        video: false,
                        whiteboard: false,
                      },
                      tx: {
                        audio: false,
                        share: false,
                        share_audio: false,
                        video: false,
                        whiteboard: false,
                      },
                    },
                  },
                  options: {
                    meetingId: meeting.id,
                  },
                },
              ]);

              assert.deepEqual(submitClientEventCalls[1].args, [
                {
                  name: 'client.ice.end',
                  payload: {
                    canProceed: false,
                    icePhase: 'JOIN_MEETING_FINAL',
                    errors: [
                      {
                        fatal: true,
                        shownToUser: false,
                        name: 'other',
                        category: 'media',
                        errorCode: clientErrorCode,
                        serviceErrorCode: undefined,
                        rawErrorMessage: undefined,
                        ...expectedErrorPayload,
                      },
                    ],
                  },
                  options: {
                    meetingId: meeting.id,
                    rawError: {
                      iceConnected: false,
                    },
                  },
                },
              ]);

              assert.isTrue(errorThrown);
            });
          });
        });
      });

      describe(`#beRightBack`, () => {
        const fakeMultistreamRoapMediaConnection = {
          createSendSlot: sinon.stub().returns({
            setSourceStateOverride: sinon.stub().resolves(),
            clearSourceStateOverride: sinon.stub().resolves(),
          }),
        };

        beforeEach(() => {
          meeting.mediaProperties.webrtcMediaConnection = {createSendSlot: sinon.stub()};
          meeting.sendSlotManager.createSlot(
            fakeMultistreamRoapMediaConnection,
            MediaType.VideoMain
          );

          meeting.locusUrl = 'locus url';
          meeting.deviceUrl = 'device url';
          meeting.selfId = 'self id';
          meeting.brbState = createBrbState(meeting, false);
          sinon.stub(meeting.brbState, 'enable').resolves();
        });

        afterEach(() => {
          sinon.restore();
        });

        it('should have #beRightBack', () => {
          assert.exists(meeting.beRightBack);
        });

        describe('when in a multistream meeting', () => {
          beforeEach(() => {
            meeting.isMultistream = true;
          });

          it('should enable #beRightBack and return a promise', async () => {
            const brbResult = meeting.beRightBack(true);

            await brbResult;
            assert.exists(brbResult.then);
            assert.calledOnce(meeting.brbState.enable);
          });

          it('should disable #beRightBack and return a promise', async () => {
            const brbResult = meeting.beRightBack(false);

            await brbResult;
            assert.exists(brbResult.then);
            assert.calledOnce(meeting.brbState.enable);
          });

          it('should throw an error and reject the promise if setBrb fails', async () => {
            const error = new Error('setBrb failed');
            meeting.brbState.enable.rejects(error);

            try {
              await meeting.beRightBack(true);
            } catch (err) {
              assert.instanceOf(err, Error);
              assert.equal(err.message, 'setBrb failed');
              assert.isRejected(Promise.reject());
            }
          });

          it('updates remote mute state when brb is enabled', async () => {
            meeting.audio = {handleServerRemoteMuteUpdate: sinon.stub()};

            await meeting.beRightBack(true);

            sinon.assert.calledOnceWithExactly(
              meeting.audio.handleServerRemoteMuteUpdate,
              meeting,
              true
            );
          });

          it('does not update remote mute state when brb is disabled', async () => {
            meeting.audio = {handleServerRemoteMuteUpdate: sinon.stub()};

            await meeting.beRightBack(false);

            assert.notCalled(meeting.audio.handleServerRemoteMuteUpdate);
          });

          it('should reject when brb enable fails', async () => {
            meeting.brbState.enable.restore();

            const error = new Error();
            meeting.meetingRequest.setBrb = sinon.stub().rejects(error);

            await expect(meeting.beRightBack(true)).to.be.rejectedWith(error);

            assert.isFalse(meeting.brbState.state.syncToServerInProgress);
          });
        });
      });

      /* This set of tests are like semi-integration tests, they use real MuteState, Media, LocusMediaRequest and Roap classes.
         They mock the @webex/internal-media-core and sending of /media http requests to Locus.
         Their main purpose is to test that we send the right http requests to Locus and make right calls
         to @webex/internal-media-core when addMedia, updateMedia, publishTracks, unpublishTracks are called
         in various combinations.
      */
      [true, false].forEach((isMultistream) =>
        describe(`addMedia/updateMedia semi-integration tests (${
          isMultistream ? 'multistream' : 'transcoded'
        })`, () => {
          let fakeMicrophoneStream;
          let fakeRoapMediaConnection;
          let fakeMultistreamRoapMediaConnection;
          let roapMediaConnectionConstructorStub;
          let multistreamRoapMediaConnectionConstructorStub;
          let locusMediaRequestStub; // stub for /media requests to Locus

          const roapOfferMessage = {messageType: 'OFFER', sdp: 'sdp', seq: '1', tieBreaker: '123'};
          const roapOKMessage = {messageType: 'OK', seq: '1'};

          let expectedMediaConnectionConfig;
          let expectedDebugId;

          let clock;

          beforeEach(async () => {
            clock = sinon.useFakeTimers();

            sinon.stub(MeetingUtil, 'getIpVersion').returns(IP_VERSION.unknown);

            meeting.deviceUrl = 'deviceUrl';
            meeting.config.deviceType = 'web';
            meeting.isMultistream = isMultistream;
            meeting.meetingState = 'ACTIVE';
            meeting.selfUrl = 'selfUrl';
            meeting.mediaProperties.waitForMediaConnectionConnected = sinon.stub().resolves();
            meeting.mediaProperties.getCurrentConnectionInfo = sinon
              .stub()
              .resolves({connectionType: 'udp', selectedCandidatePairChanges: 2, numTransports: 1});
            meeting.setMercuryListener = sinon.stub();
            meeting.locusInfo.onFullLocus = sinon.stub();
            meeting.webex.meetings.geoHintInfo = {regionCode: 'EU', countryCode: 'UK'};
            meeting.webex.meetings.reachability.getReachabilityReportToAttachToRoap = sinon
              .stub()
              .resolves({id: 'fake reachability'});
            meeting.webex.meetings.reachability.getClientMediaPreferences = sinon
              .stub()
              .resolves({id: 'fake clientMediaPreferences'});
            meeting.roap.doTurnDiscovery = sinon.stub().resolves({
              turnServerInfo: {
                urls: [
                  'turns:turn-server-url1:443?transport=tcp',
                  'turns:turn-server-url2:443?transport=tcp',
                ],
                username: 'turn user',
                password: 'turn password',
              },
              turnDiscoverySkippedReason: 'reachability',
            });
            meeting.deferSDPAnswer = new Defer();
            meeting.deferSDPAnswer.resolve();
            meeting.webex.meetings.meetingCollection = new MeetingCollection();
            meeting.webex.meetings.meetingCollection.set(meeting);

            StaticConfig.set({bandwidth: {audio: 1234, video: 5678, startBitrate: 9876}});

            // setup things that are expected to be the same across all the tests and are actually irrelevant for these tests
            expectedDebugId = `MC-${meeting.id.substring(0, 4)}`;
            expectedMediaConnectionConfig = {
              iceServers: [
                {
                  urls: [
                    'turns:turn-server-url1:443?transport=tcp',
                    'turns:turn-server-url2:443?transport=tcp',
                  ],
                  username: 'turn user',
                  credential: 'turn password',
                },
              ],
              iceCandidatesTimeout: meeting.config.iceCandidatesGatheringTimeout,
              skipInactiveTransceivers: false,
              requireH264: true,
              sdpMunging: {
                convertPort9to0: false,
                addContentSlides: true,
                bandwidthLimits: {
                  audio: StaticConfig.meetings.bandwidth.audio,
                  video: StaticConfig.meetings.bandwidth.video,
                },
                startBitrate: StaticConfig.meetings.bandwidth.startBitrate,
                periodicKeyframes: 20,
                disableExtmap: !meeting.config.enableExtmap,
                disableRtx: !meeting.config.enableRtx,
              },
            };

            // setup stubs
            fakeMicrophoneStream = {
              on: sinon.stub(),
              off: sinon.stub(),
              getSettings: sinon.stub().returns({
                deviceId: 'some device id',
              }),
              userMuted: false,
              systemMuted: false,
              get muted() {
                return this.userMuted || this.systemMuted;
              },
              setUnmuteAllowed: sinon.stub(),
              setUserMuted: sinon.stub(),
              setServerMuted: sinon.stub(),
              outputStream: {
                getTracks: () => {
                  return [
                    {
                      id: 'fake mic',
                    },
                  ];
                },
              },
            };

            fakeRoapMediaConnection = {
              id: 'roap media connection',
              close: sinon.stub(),
              getConnectionState: sinon.stub().returns(ConnectionState.Connected),
              initiateOffer: sinon.stub().resolves({}),
              update: sinon.stub().resolves({}),
              on: sinon.stub(),
              roapMessageReceived: sinon.stub(),
            };

            fakeMultistreamRoapMediaConnection = {
              id: 'multistream roap media connection',
              close: sinon.stub(),
              getConnectionState: sinon.stub().returns(ConnectionState.Connected),
              initiateOffer: sinon.stub().resolves({}),
              on: sinon.stub(),
              requestMedia: sinon.stub(),
              createReceiveSlot: sinon.stub().resolves({on: sinon.stub()}),
              createSendSlot: sinon.stub().returns({
                publishStream: sinon.stub(),
                unpublishStream: sinon.stub(),
                setNamedMediaGroups: sinon.stub(),
              }),
              enableMultistreamAudio: sinon.stub(),
            };

            roapMediaConnectionConstructorStub = sinon
              .stub(InternalMediaCoreModule, 'RoapMediaConnection')
              .returns(fakeRoapMediaConnection);

            multistreamRoapMediaConnectionConstructorStub = sinon
              .stub(InternalMediaCoreModule, 'MultistreamRoapMediaConnection')
              .returns(fakeMultistreamRoapMediaConnection);

            locusMediaRequestStub = sinon.stub(WebexPlugin.prototype, 'request').resolves({
              body: {locus: {fullState: {}}},
              upload: sinon.match.instanceOf(EventEmitter),
              download: sinon.match.instanceOf(EventEmitter),
            });

            // setup some things and mocks so that the call to join() works
            // (we need to call join() because it creates the LocusMediaRequest instance
            // that's being tested in these tests)
            meeting.webex.meetings.registered = true;
            meeting.webex.internal.device.config = {};
            sinon.stub(MeetingUtil, 'parseLocusJoin').returns({
              id: 'fake locus from mocked join request',
              locusUrl: 'fake locus url',
              mediaId: 'fake media id',
              locus: {fullState: {}},
            });
            sinon.stub(meeting.meetingRequest, 'joinMeeting').resolves({
              headers: {
                trackingid: 'fake tracking id',
              },
            });
            await meeting.join({enableMultistream: isMultistream});
          });

          afterEach(() => {
            clock.restore();
            sinon.restore();
          });

          // helper function that waits until all promises are resolved and any queued up /media requests to Locus are sent out
          const stableState = async () => {
            await testUtils.flushPromises();
            clock.tick(1); // needed because LocusMediaRequest uses Lodash.defer()
          };

          const resetHistory = () => {
            locusMediaRequestStub.resetHistory();
            fakeRoapMediaConnection.update.resetHistory();
            try {
              meeting.sendSlotManager.getSlot(MediaType.AudioMain).publishStream.resetHistory();
            } catch (e) {}
          };

          const getRoapListener = () => {
            const roapMediaConnectionToCheck = isMultistream
              ? fakeMultistreamRoapMediaConnection
              : fakeRoapMediaConnection;

            for (let idx = 0; idx < roapMediaConnectionToCheck.on.callCount; idx += 1) {
              if (
                roapMediaConnectionToCheck.on.getCall(idx).args[0] ===
                MediaConnectionEventNames.ROAP_MESSAGE_TO_SEND
              ) {
                return roapMediaConnectionToCheck.on.getCall(idx).args[1];
              }
            }
            assert.fail(
              'listener for "roap:messageToSend" (MediaConnectionEventNames.ROAP_MESSAGE_TO_SEND) was not registered'
            );
          };

          // simulates a Roap offer being generated by the RoapMediaConnection
          const simulateRoapOffer = async (stubWaitingForAnswer = true) => {
            if (stubWaitingForAnswer) {
              meeting.deferSDPAnswer = {resolve: sinon.stub()};
            }
            const roapListener = getRoapListener();

            await roapListener({roapMessage: roapOfferMessage});
            await stableState();
          };

          // simulates a Roap OK being sent
          const simulateRoapOk = async () => {
            const roapListener = getRoapListener();

            await roapListener({roapMessage: roapOKMessage});
            await stableState();
          };

          const checkSdpOfferSent = ({audioMuted, videoMuted}) => {
            const {sdp, seq, tieBreaker} = roapOfferMessage;

            assert.calledWith(
              meeting.webex.meetings.reachability.getClientMediaPreferences,
              meeting.isMultistream,
              0
            );
            assert.calledWith(
              meeting.webex.meetings.reachability.getReachabilityReportToAttachToRoap
            );

            assert.calledWith(locusMediaRequestStub, {
              method: 'PUT',
              uri: `${meeting.selfUrl}/media`,
              body: {
                device: {
                  url: meeting.deviceUrl,
                  deviceType: meeting.config.deviceType,
                  regionCode: 'EU',
                  countryCode: 'UK',
                },
                correlationId: meeting.correlationId,
                localMedias: [
                  {
                    localSdp: `{"audioMuted":${audioMuted},"videoMuted":${videoMuted},"roapMessage":{"messageType":"OFFER","sdps":["${sdp}"],"version":"2","seq":"${seq}","tieBreaker":"${tieBreaker}","headers":["includeAnswerInHttpResponse","noOkInTransaction"]},"reachability":{"id":"fake reachability"}}`,
                    mediaId: 'fake media id',
                  },
                ],
                clientMediaPreferences: {
                  id: 'fake clientMediaPreferences',
                },
              },
              upload: sinon.match.instanceOf(EventEmitter),
              download: sinon.match.instanceOf(EventEmitter),
            });
          };

          const checkOkSent = ({audioMuted, videoMuted}) => {
            const {seq} = roapOKMessage;

            assert.calledWith(locusMediaRequestStub, {
              method: 'PUT',
              uri: `${meeting.selfUrl}/media`,
              body: {
                device: {
                  url: meeting.deviceUrl,
                  deviceType: meeting.config.deviceType,
                  countryCode: 'UK',
                  regionCode: 'EU',
                },
                correlationId: meeting.correlationId,
                clientMediaPreferences: {
                  id: 'fake clientMediaPreferences',
                },
                localMedias: [
                  {
                    localSdp: `{"audioMuted":${audioMuted},"videoMuted":${videoMuted},"roapMessage":{"messageType":"OK","version":"2","seq":"${seq}"},"reachability":{"id":"fake reachability"}}`,
                    mediaId: 'fake media id',
                  },
                ],
              },
              upload: sinon.match.instanceOf(EventEmitter),
              download: sinon.match.instanceOf(EventEmitter),
            });
          };

          const checkLocalMuteSentToLocus = ({audioMuted, videoMuted}) => {
            assert.calledWith(locusMediaRequestStub, {
              method: 'PUT',
              uri: `${meeting.selfUrl}/media`,
              body: {
                device: {
                  url: meeting.deviceUrl,
                  deviceType: meeting.config.deviceType,
                  regionCode: 'EU',
                  countryCode: 'UK',
                },
                correlationId: meeting.correlationId,
                localMedias: [
                  {
                    localSdp: `{"audioMuted":${audioMuted},"videoMuted":${videoMuted}}`,
                    mediaId: 'fake media id',
                  },
                ],
                respOnlySdp: true,
                usingResource: null,
              },
              upload: sinon.match.instanceOf(EventEmitter),
              download: sinon.match.instanceOf(EventEmitter),
            });
          };

          const checkMediaConnectionCreated = ({
            mediaConnectionConfig,
            localStreams,
            direction,
            remoteQualityLevel,
            expectedDebugId,
            meetingId,
            expectMultistream = isMultistream,
          }) => {
            if (expectMultistream) {
              const {iceServers} = mediaConnectionConfig;

              assert.calledOnceWithMatch(
                multistreamRoapMediaConnectionConstructorStub,
                {
                  iceServers,
                },
                meetingId
              );

              assert.calledWith(
                fakeMultistreamRoapMediaConnection.createSendSlot,
                MediaType.AudioMain,
                direction.audio !== 'inactive'
              );
              assert.calledWith(
                fakeMultistreamRoapMediaConnection.createSendSlot,
                MediaType.VideoMain,
                direction.video !== 'inactive'
              );
              assert.calledWith(
                fakeMultistreamRoapMediaConnection.createSendSlot,
                MediaType.AudioSlides,
                direction.screenShare !== 'inactive'
              );
              assert.calledWith(
                fakeMultistreamRoapMediaConnection.createSendSlot,
                MediaType.VideoSlides,
                direction.screenShare !== 'inactive'
              );

              for (let type in localStreams) {
                const stream = localStreams[type];
                if (stream !== undefined) {
                  switch (type) {
                    case 'audio':
                      if (stream?.readyState === 'ended') {
                        assert.notCalled(
                          meeting.sendSlotManager.getSlot(MediaType.AudioMain).publishStream
                        );
                        assert.throws(
                          meeting.publishStreams(localStreams),
                          `Attempted to publish microphone stream with ended readyState, correlationId=${meeting.correlationId}`
                        );
                      } else {
                        assert.calledOnceWithExactly(
                          meeting.sendSlotManager.getSlot(MediaType.AudioMain).publishStream,
                          stream
                        );
                      }
                      break;
                    case 'video':
                      if (stream?.readyState === 'ended') {
                        assert.notCalled(
                          meeting.sendSlotManager.getSlot(MediaType.VideoMain).publishStream
                        );
                        assert.throws(
                          meeting.publishStreams(localStreams),
                          `Attempted to publish camera stream with ended readyState, correlationId=${meeting.correlationId}`
                        );
                      } else {
                        assert.calledOnceWithExactly(
                          meeting.sendSlotManager.getSlot(MediaType.VideoMain).publishStream,
                          stream
                        );
                      }
                      break;
                    case 'screenShareAudio':
                      if (stream?.readyState === 'ended') {
                        assert.notCalled(
                          meeting.sendSlotManager.getSlot(MediaType.AudioSlides).publishStream
                        );
                        assert.throws(
                          meeting.publishStreams(localStreams),
                          `Attempted to publish screenShare audio stream with ended readyState, correlationId=${meeting.correlationId}`
                        );
                      } else {
                        assert.calledOnceWithExactly(
                          meeting.sendSlotManager.getSlot(MediaType.AudioSlides).publishStream,
                          stream
                        );
                      }
                      break;
                    case 'screenShareVideo':
                      if (stream?.readyState === 'ended') {
                        assert.notCalled(
                          meeting.sendSlotManager.getSlot(MediaType.VideoSlides).publishStream
                        );
                        assert.throws(
                          meeting.publishStreams(localStreams),
                          `Attempted to publish screenShare video stream with ended readyState, correlationId=${meeting.correlationId}`
                        );
                      } else {
                        assert.calledOnceWithExactly(
                          meeting.sendSlotManager.getSlot(MediaType.VideoSlides).publishStream,
                          stream
                        );
                      }
                      break;
                  }
                }
              }
            } else {
              assert.calledOnceWithExactly(
                roapMediaConnectionConstructorStub,
                mediaConnectionConfig,
                {
                  localTracks: {
                    audio: localStreams.audio?.outputStream?.getTracks()[0],
                    video: localStreams.video?.outputStream?.getTracks()[0],
                    screenShareVideo: localStreams.screenShareVideo?.outputStream?.getTracks()[0],
                    screenShareAudio: localStreams.screenShareAudio?.outputStream?.getTracks()[0],
                  },
                  direction: {
                    audio: direction.audio,
                    video: direction.video,
                    screenShareVideo: direction.screenShare,
                  },
                  remoteQualityLevel,
                },
                expectedDebugId
              );
            }
          };

          it('addMedia() works correctly when media is enabled without streams to publish', async () => {
            await meeting.addMedia();
            await simulateRoapOffer();
            await simulateRoapOk();

            // check RoapMediaConnection was created correctly
            checkMediaConnectionCreated({
              mediaConnectionConfig: expectedMediaConnectionConfig,
              localStreams: {
                audio: undefined,
                video: undefined,
                screenShareVideo: undefined,
                screenShareAudio: undefined,
              },
              direction: {
                audio: 'sendrecv',
                video: 'sendrecv',
                screenShare: 'recvonly',
              },
              remoteQualityLevel: 'HIGH',
              expectedDebugId,
              meetingId: meeting.id,
            });

            // and SDP offer was sent with the right audioMuted/videoMuted values
            checkSdpOfferSent({audioMuted: true, videoMuted: true});
            // check OK was sent with the right audioMuted/videoMuted values
            checkOkSent({audioMuted: true, videoMuted: true});

            // and that these were the only /media requests that were sent
            assert.calledTwice(locusMediaRequestStub);
          });

          it('addMedia() works correctly when media is enabled with streams to publish', async () => {
            await meeting.addMedia({localStreams: {microphone: fakeMicrophoneStream}});
            await simulateRoapOffer();
            await simulateRoapOk();

            // check RoapMediaConnection was created correctly
            checkMediaConnectionCreated({
              mediaConnectionConfig: expectedMediaConnectionConfig,
              localStreams: {
                audio: fakeMicrophoneStream,
                video: undefined,
                screenShareVideo: undefined,
                screenShareAudio: undefined,
              },
              direction: {
                audio: 'sendrecv',
                video: 'sendrecv',
                screenShare: 'recvonly',
              },
              remoteQualityLevel: 'HIGH',
              expectedDebugId,
              meetingId: meeting.id,
            });

            // and SDP offer was sent with the right audioMuted/videoMuted values
            checkSdpOfferSent({audioMuted: false, videoMuted: true});
            // check OK was sent with the right audioMuted/videoMuted values
            checkOkSent({audioMuted: false, videoMuted: true});

            // and that these were the only /media requests that were sent
            assert.calledTwice(locusMediaRequestStub);
          });

          it('addMedia() works correctly when media is enabled with streams to publish and stream is user muted', async () => {
            fakeMicrophoneStream.userMuted = true;

            await meeting.addMedia({localStreams: {microphone: fakeMicrophoneStream}});
            await simulateRoapOffer();
            await simulateRoapOk();

            // check RoapMediaConnection was created correctly
            checkMediaConnectionCreated({
              mediaConnectionConfig: expectedMediaConnectionConfig,
              localStreams: {
                audio: fakeMicrophoneStream,
                video: undefined,
                screenShareVideo: undefined,
                screenShareAudio: undefined,
              },
              direction: {
                audio: 'sendrecv',
                video: 'sendrecv',
                screenShare: 'recvonly',
              },
              remoteQualityLevel: 'HIGH',
              expectedDebugId,
              meetingId: meeting.id,
            });
            // and SDP offer was sent with the right audioMuted/videoMuted values
            checkSdpOfferSent({audioMuted: true, videoMuted: true});
            // check OK was sent with the right audioMuted/videoMuted values
            checkOkSent({audioMuted: true, videoMuted: true});

            // and that these were the only /media requests that were sent
            assert.calledTwice(locusMediaRequestStub);
          });

          it('addMedia() works correctly when media is enabled with tracks to publish and track is ended', async () => {
            fakeMicrophoneStream.readyState = 'ended';

            await meeting.addMedia({localStreams: {microphone: fakeMicrophoneStream}});
            await simulateRoapOffer();
            await simulateRoapOk();

            // check RoapMediaConnection was created correctly
            checkMediaConnectionCreated({
              mediaConnectionConfig: expectedMediaConnectionConfig,
              localStreams: {
                audio: undefined,
                video: undefined,
                screenShareVideo: undefined,
                screenShareAudio: undefined,
              },
              direction: {
                audio: 'sendrecv',
                video: 'sendrecv',
                screenShare: 'recvonly',
              },
              remoteQualityLevel: 'HIGH',
              expectedDebugId,
              meetingId: meeting.id,
            });
            // and SDP offer was sent with the right audioMuted/videoMuted values
            checkSdpOfferSent({audioMuted: true, videoMuted: true});
            // check OK was sent with the right audioMuted/videoMuted values
            checkOkSent({audioMuted: true, videoMuted: true});

            // and that these were the only /media requests that were sent
            assert.calledTwice(locusMediaRequestStub);
          });

          it('addMedia() works correctly when media is enabled with streams to publish and stream is system muted', async () => {
            fakeMicrophoneStream.systemMuted = true;

            await meeting.addMedia({localStreams: {microphone: fakeMicrophoneStream}});
            await simulateRoapOffer();
            await simulateRoapOk();

            // check RoapMediaConnection was created correctly
            checkMediaConnectionCreated({
              mediaConnectionConfig: expectedMediaConnectionConfig,
              localStreams: {
                audio: fakeMicrophoneStream,
                video: undefined,
                screenShareVideo: undefined,
                screenShareAudio: undefined,
              },
              direction: {
                audio: 'sendrecv',
                video: 'sendrecv',
                screenShare: 'recvonly',
              },
              remoteQualityLevel: 'HIGH',
              expectedDebugId,
              meetingId: meeting.id,
            });
            // and SDP offer was sent with the right audioMuted/videoMuted values
            checkSdpOfferSent({audioMuted: true, videoMuted: true});
            // check OK was sent with the right audioMuted/videoMuted values
            checkOkSent({audioMuted: true, videoMuted: true});

            // and that these were the only /media requests that were sent
            assert.calledTwice(locusMediaRequestStub);
          });

          it('addMedia() works correctly when media is disabled with streams to publish', async () => {
            await meeting.addMedia({
              localStreams: {microphone: fakeMicrophoneStream},
              audioEnabled: false,
            });
            await simulateRoapOffer();
            await simulateRoapOk();

            // check RoapMediaConnection was created correctly
            checkMediaConnectionCreated({
              mediaConnectionConfig: expectedMediaConnectionConfig,
              localStreams: {
                audio: fakeMicrophoneStream,
                video: undefined,
                screenShareVideo: undefined,
                screenShareAudio: undefined,
              },
              direction: {
                audio: 'inactive',
                video: 'sendrecv',
                screenShare: 'recvonly',
              },
              remoteQualityLevel: 'HIGH',
              expectedDebugId,
              meetingId: meeting.id,
            });

            // and SDP offer was sent with the right audioMuted/videoMuted values
            checkSdpOfferSent({audioMuted: true, videoMuted: true});
            // check OK was sent with the right audioMuted/videoMuted values
            checkOkSent({audioMuted: true, videoMuted: true});

            // and that these were the only /media requests that were sent
            assert.calledTwice(locusMediaRequestStub);
          });

          it('addMedia() works correctly when media is disabled with no streams to publish', async () => {
            await meeting.addMedia({audioEnabled: false});
            await simulateRoapOffer();
            await simulateRoapOk();

            // check RoapMediaConnection was created correctly
            checkMediaConnectionCreated({
              mediaConnectionConfig: expectedMediaConnectionConfig,
              localStreams: {
                audio: undefined,
                video: undefined,
                screenShareVideo: undefined,
                screenShareAudio: undefined,
              },
              direction: {
                audio: 'inactive',
                video: 'sendrecv',
                screenShare: 'recvonly',
              },
              remoteQualityLevel: 'HIGH',
              expectedDebugId,
              meetingId: meeting.id,
            });

            // and SDP offer was sent with the right audioMuted/videoMuted values
            checkSdpOfferSent({audioMuted: true, videoMuted: true});
            // check OK was sent with the right audioMuted/videoMuted values
            checkOkSent({audioMuted: true, videoMuted: true});

            // and that these were the only /media requests that were sent
            assert.calledTwice(locusMediaRequestStub);
          });

          it('addMedia() works correctly when video is disabled with no streams to publish', async () => {
            await meeting.addMedia({videoEnabled: false});
            await simulateRoapOffer();
            await simulateRoapOk();

            // check RoapMediaConnection was created correctly
            checkMediaConnectionCreated({
              mediaConnectionConfig: expectedMediaConnectionConfig,
              localStreams: {
                audio: undefined,
                video: undefined,
                screenShareVideo: undefined,
                screenShareAudio: undefined,
              },
              direction: {
                audio: 'sendrecv',
                video: 'inactive',
                screenShare: 'recvonly',
              },
              remoteQualityLevel: 'HIGH',
              expectedDebugId,
              meetingId: meeting.id,
            });

            // and SDP offer was sent with the right audioMuted/videoMuted values
            checkSdpOfferSent({audioMuted: true, videoMuted: true});
            // check OK was sent with the right audioMuted/videoMuted values
            checkOkSent({audioMuted: true, videoMuted: true});

            // and that these were the only /media requests that were sent
            assert.calledTwice(locusMediaRequestStub);
          });

          it('addMedia() works correctly when screen share is disabled with no streams to publish', async () => {
            await meeting.addMedia({shareAudioEnabled: false, shareVideoEnabled: false});
            await simulateRoapOffer();
            await simulateRoapOk();

            // check RoapMediaConnection was created correctly
            checkMediaConnectionCreated({
              mediaConnectionConfig: expectedMediaConnectionConfig,
              localStreams: {
                audio: undefined,
                video: undefined,
                screenShareVideo: undefined,
                screenShareAudio: undefined,
              },
              direction: {
                audio: 'sendrecv',
                video: 'sendrecv',
                screenShare: 'inactive',
              },
              remoteQualityLevel: 'HIGH',
              expectedDebugId,
              meetingId: meeting.id,
            });

            // and SDP offer was sent with the right audioMuted/videoMuted values
            checkSdpOfferSent({audioMuted: true, videoMuted: true});
            // check OK was sent with the right audioMuted/videoMuted values
            checkOkSent({audioMuted: true, videoMuted: true});

            // and that these were the only /media requests that were sent
            assert.calledTwice(locusMediaRequestStub);
          });

          describe('publishStreams()/unpublishStreams() calls', () => {
            [
              {mediaEnabled: true, expected: {direction: 'sendrecv', localMuteSentValue: false}},
              {
                mediaEnabled: false,
                expected: {direction: 'inactive', localMuteSentValue: undefined},
              },
            ].forEach(({mediaEnabled, expected}) => {
              it(`first publishStreams() call while media is ${
                mediaEnabled ? 'enabled' : 'disabled'
              }`, async () => {
                await meeting.addMedia({audioEnabled: mediaEnabled});
                await simulateRoapOffer();
                await simulateRoapOk();

                resetHistory();

                await meeting.publishStreams({microphone: fakeMicrophoneStream});
                await stableState();

                if (expected.localMuteSentValue !== undefined) {
                  // check local mute was sent and it was the only /media request
                  checkLocalMuteSentToLocus({
                    audioMuted: expected.localMuteSentValue,
                    videoMuted: true,
                  });
                  assert.calledOnce(locusMediaRequestStub);
                } else {
                  assert.notCalled(locusMediaRequestStub);
                }

                if (isMultistream) {
                  assert.calledOnceWithExactly(
                    meeting.sendSlotManager.getSlot(MediaType.AudioMain).publishStream,
                    fakeMicrophoneStream
                  );
                } else {
                  assert.calledOnceWithExactly(fakeRoapMediaConnection.update, {
                    localTracks: {
                      audio: fakeMicrophoneStream.outputStream.getTracks()[0],
                      video: null,
                      screenShareVideo: null,
                      screenShareAudio: null,
                    },
                    direction: {
                      audio: expected.direction,
                      video: 'sendrecv',
                      screenShareVideo: 'recvonly',
                    },
                    remoteQualityLevel: 'HIGH',
                  });
                }
              });

              it(`second publishStreams() call while media is ${
                mediaEnabled ? 'enabled' : 'disabled'
              }`, async () => {
                await meeting.addMedia({audioEnabled: mediaEnabled});
                await simulateRoapOffer();
                await simulateRoapOk();
                await meeting.publishStreams({microphone: fakeMicrophoneStream});
                await stableState();

                resetHistory();

                const fakeMicrophoneStream2 = {
                  on: sinon.stub(),
                  off: sinon.stub(),
                  userMuted: false,
                  systemMuted: false,
                  get muted() {
                    return this.userMuted || this.systemMuted;
                  },
                  setUnmuteAllowed: sinon.stub(),
                  setUserMuted: sinon.stub(),
                  outputStream: {
                    getTracks: () => {
                      return [
                        {
                          id: 'fake mic 2',
                        },
                      ];
                    },
                  },
                };

                await meeting.publishStreams({microphone: fakeMicrophoneStream2});
                await stableState();

                // only the roap media connection should be updated
                if (isMultistream) {
                  assert.calledOnceWithExactly(
                    meeting.sendSlotManager.getSlot(MediaType.AudioMain).publishStream,
                    fakeMicrophoneStream2
                  );
                } else {
                  assert.calledOnceWithExactly(fakeRoapMediaConnection.update, {
                    localTracks: {
                      audio: fakeMicrophoneStream2.outputStream.getTracks()[0],
                      video: null,
                      screenShareVideo: null,
                      screenShareAudio: null,
                    },
                    direction: {
                      audio: expected.direction,
                      video: 'sendrecv',
                      screenShareVideo: 'recvonly',
                    },
                    remoteQualityLevel: 'HIGH',
                  });
                }

                // and no other roap messages or local mute requests were sent
                assert.notCalled(locusMediaRequestStub);
              });

              it(`unpublishStreams() call while media is ${
                mediaEnabled ? 'enabled' : 'disabled'
              }`, async () => {
                await meeting.addMedia({audioEnabled: mediaEnabled});
                await simulateRoapOffer();
                await simulateRoapOk();
                await meeting.publishStreams({microphone: fakeMicrophoneStream});
                await stableState();

                resetHistory();

                await meeting.unpublishStreams([fakeMicrophoneStream]);
                await stableState();

                // the roap media connection should be updated
                if (isMultistream) {
                  assert.calledOnce(
                    meeting.sendSlotManager.getSlot(MediaType.AudioMain).unpublishStream
                  );
                } else {
                  assert.calledOnceWithExactly(fakeRoapMediaConnection.update, {
                    localTracks: {
                      audio: null,
                      video: null,
                      screenShareVideo: null,
                      screenShareAudio: null,
                    },
                    direction: {
                      audio: expected.direction,
                      video: 'sendrecv',
                      screenShareVideo: 'recvonly',
                    },
                    remoteQualityLevel: 'HIGH',
                  });
                }

                if (expected.localMuteSentValue !== undefined) {
                  // and local mute sent to Locus
                  checkLocalMuteSentToLocus({
                    audioMuted:
                      !expected.localMuteSentValue /* negation, because we're un-publishing */,
                    videoMuted: true,
                  });
                  assert.calledOnce(locusMediaRequestStub);
                } else {
                  assert.notCalled(locusMediaRequestStub);
                }
              });
            });
          });

          describe('updateMedia()', () => {
            const addMedia = async (enableMedia, stream) => {
              await meeting.addMedia({
                audioEnabled: enableMedia,
                localStreams: {microphone: stream},
              });
              await simulateRoapOffer();
              await simulateRoapOk();

              resetHistory();
            };

            const checkAudioEnabled = (expectedStream, expectedDirection) => {
              if (isMultistream) {
                assert.equal(
                  meeting.sendSlotManager.getSlot(MediaType.AudioMain).active,
                  expectedDirection !== 'inactive'
                );
              } else {
                assert.calledOnceWithExactly(fakeRoapMediaConnection.update, {
                  localTracks: {
                    audio: expectedStream?.outputStream.getTracks()[0] ?? null,
                    video: null,
                    screenShareVideo: null,
                    screenShareAudio: null,
                  },
                  direction: {
                    audio: expectedDirection,
                    video: 'sendrecv',
                    screenShareVideo: 'recvonly',
                  },
                  remoteQualityLevel: 'HIGH',
                });
              }
            };

            it('updateMedia() disables media when nothing is published', async () => {
              await addMedia(true);

              await meeting.updateMedia({audioEnabled: false});

              // the roap media connection should be updated
              checkAudioEnabled(null, 'inactive');

              // and that would trigger a new offer so we simulate it happening
              await simulateRoapOffer();

              // check SDP offer was sent with the right audioMuted/videoMuted values
              checkSdpOfferSent({audioMuted: true, videoMuted: true});

              // simulate OK being sent in response to remote answer being received
              await simulateRoapOk();

              // check OK was sent with the right audioMuted/videoMuted values
              checkOkSent({audioMuted: true, videoMuted: true});

              // and no other local mute requests were sent to Locus
              assert.calledTwice(locusMediaRequestStub);
            });

            it('updateMedia() enables media when nothing is published', async () => {
              await addMedia(false);

              await meeting.updateMedia({audioEnabled: true});

              // the roap media connection should be updated
              checkAudioEnabled(null, 'sendrecv');

              // and that would trigger a new offer so we simulate it happening
              await simulateRoapOffer();

              // check SDP offer was sent with the right audioMuted/videoMuted values
              checkSdpOfferSent({audioMuted: true, videoMuted: true});

              // simulate OK being sent in response to remote answer being received
              await simulateRoapOk();

              // check OK was sent with the right audioMuted/videoMuted values
              checkOkSent({audioMuted: true, videoMuted: true});

              // and no other local mute requests were sent to Locus
              assert.calledTwice(locusMediaRequestStub);
            });

            it('updateMedia() disables media when stream is published', async () => {
              await addMedia(true, fakeMicrophoneStream);

              await meeting.updateMedia({audioEnabled: false});
              await stableState();

              // the roap media connection should be updated
              checkAudioEnabled(fakeMicrophoneStream, 'inactive');

              checkLocalMuteSentToLocus({audioMuted: true, videoMuted: true});

              locusMediaRequestStub.resetHistory();

              // and that would trigger a new offer so we simulate it happening
              await simulateRoapOffer();

              // check SDP offer was sent with the right audioMuted/videoMuted values
              checkSdpOfferSent({audioMuted: true, videoMuted: true});

              // simulate OK being sent in response to remote answer being received
              await simulateRoapOk();

              // check OK was sent with the right audioMuted/videoMuted values
              checkOkSent({audioMuted: true, videoMuted: true});

              // and no other local mute requests were sent to Locus
              assert.calledTwice(locusMediaRequestStub);
            });

            it('updateMedia() enables media when stream is published', async () => {
              await addMedia(false, fakeMicrophoneStream);

              await meeting.updateMedia({audioEnabled: true});
              await stableState();

              // the roap media connection should be updated
              checkAudioEnabled(fakeMicrophoneStream, 'sendrecv');

              checkLocalMuteSentToLocus({audioMuted: false, videoMuted: true});

              locusMediaRequestStub.resetHistory();

              // and that would trigger a new offer so we simulate it happening
              await simulateRoapOffer();

              // check SDP offer was sent with the right audioMuted/videoMuted values
              checkSdpOfferSent({audioMuted: false, videoMuted: true});

              // simulate OK being sent in response to remote answer being received
              await simulateRoapOk();

              // check OK was sent with the right audioMuted/videoMuted values
              checkOkSent({audioMuted: false, videoMuted: true});

              // and no other local mute requests were sent to Locus
              assert.calledTwice(locusMediaRequestStub);
            });
          });

          [
            {mute: true, title: 'user muting a track before confluence is created'},
            {mute: false, title: 'user unmuting a track before confluence is created'},
          ].forEach(({mute, title}) =>
            it(title, async () => {
              // initialize the microphone mute state to opposite of what we do in the test
              fakeMicrophoneStream.userMuted = !mute;

              await meeting.addMedia({localStreams: {microphone: fakeMicrophoneStream}});
              await stableState();

              resetHistory();

              assert.equal(
                fakeMicrophoneStream.on.getCall(0).args[0],
                LocalStreamEventNames.UserMuteStateChange
              );
              const mutedListener = fakeMicrophoneStream.on.getCall(0).args[1];
              // simulate track being muted
              fakeMicrophoneStream.userMuted = mute;
              mutedListener(mute);

              await stableState();

              // nothing should happen
              assert.notCalled(locusMediaRequestStub);
              assert.notCalled(fakeRoapMediaConnection.update);

              // now simulate roap offer and ok
              await simulateRoapOffer();
              await simulateRoapOk();

              // it should be sent with the right mute status
              checkSdpOfferSent({audioMuted: mute, videoMuted: true});
              // check OK was sent with the right audioMuted/videoMuted values
              checkOkSent({audioMuted: mute, videoMuted: true});

              // nothing else should happen
              assert.calledTwice(locusMediaRequestStub);
              assert.notCalled(fakeRoapMediaConnection.update);
            })
          );

          [
            {mute: true, title: 'system muting a track before confluence is created'},
            {mute: false, title: 'system unmuting a track before confluence is created'},
          ].forEach(({mute, title}) =>
            it(title, async () => {
              // initialize the microphone mute state to opposite of what we do in the test
              fakeMicrophoneStream.systemMuted = !mute;

              await meeting.addMedia({localStreams: {microphone: fakeMicrophoneStream}});
              await stableState();

              resetHistory();

              assert.equal(
                fakeMicrophoneStream.on.getCall(0).args[0],
                LocalStreamEventNames.UserMuteStateChange
              );
              const mutedListener = fakeMicrophoneStream.on.getCall(0).args[1];
              // simulate track being muted
              fakeMicrophoneStream.systemMuted = mute;
              mutedListener(mute);

              await stableState();

              // nothing should happen
              assert.notCalled(locusMediaRequestStub);
              assert.notCalled(fakeRoapMediaConnection.update);

              // now simulate roap offer and ok
              await simulateRoapOffer();
              await simulateRoapOk();

              // it should be sent with the right mute status
              checkSdpOfferSent({audioMuted: mute, videoMuted: true});
              // check OK was sent with the right audioMuted/videoMuted values
              checkOkSent({audioMuted: mute, videoMuted: true});

              // nothing else should happen
              assert.calledTwice(locusMediaRequestStub);
              assert.notCalled(fakeRoapMediaConnection.update);
            })
          );

          if (isMultistream) {
            describe('fallback from multistream to transcoded', () => {
              let multistreamEventListeners;
              let transcodedEventListeners;
              let mockStatsAnalyzerCtor;
              let statsMonitorStub;

              const setupFakeRoapMediaConnection = (fakeRoapMediaConnection, eventListeners) => {
                fakeRoapMediaConnection.on.callsFake((eventName, cb) => {
                  eventListeners[eventName] = cb;
                });
                fakeRoapMediaConnection.initiateOffer.callsFake(() => {
                  // simulate offer being generated
                  eventListeners[MediaConnectionEventNames.LOCAL_SDP_OFFER_GENERATED]();

                  return Promise.resolve();
                });
              };

              beforeEach(() => {
                multistreamEventListeners = {};
                transcodedEventListeners = {};

                meeting.config.stats.enableStatsAnalyzer = true;

                setupFakeRoapMediaConnection(fakeRoapMediaConnection, transcodedEventListeners);
                setupFakeRoapMediaConnection(
                  fakeMultistreamRoapMediaConnection,
                  multistreamEventListeners
                );

                mockStatsAnalyzerCtor = sinon
                  .stub(InternalMediaCoreModule, 'StatsAnalyzer')
                  .callsFake(() => {
                    return {on: sinon.stub(), stopAnalyzer: sinon.stub()};
                  });

                statsMonitorStub = {
                  on: sinon.stub(),
                  removeAllListeners: sinon.stub(),
                };

                // mock the StatsMonitor constructor
                sinon.stub(InternalMediaCoreModule, 'StatsMonitor').returns(statsMonitorStub);

                webex.internal.newMetrics.callDiagnosticMetrics.getErrorPayloadForClientErrorCode =
                  sinon.stub();

                // setup the mock so that we get an SDP answer not from Homer
                locusMediaRequestStub.callsFake(() => {
                  return Promise.resolve({
                    body: {
                      locus: {},
                      mediaConnections: [
                        {
                          remoteSdp:
                            '{"audioMuted":false,"videoMuted":true,"roapMessage":{"messageType":"ANSWER","version":"2","seq":1,"sdps":["v=0\\r\\no=linus 0 1 IN IP4 23.89.67.4\\r\\ns=-\\r\\nc=IN IP4 23.89.67.4\\r\\n"],"headers":["noOkInTransaction"]},"type":"SDP"}',
                        },
                      ],
                    },
                  });
                });

                sinon.stub(meeting, 'closePeerConnections');
                sinon.stub(meeting.mediaProperties, 'unsetPeerConnection');
                sinon.stub(meeting.locusMediaRequest, 'downgradeFromMultistreamToTranscoded');
              });

              const runCheck = async (turnServerInfo, forceTurnDiscovery, iceTransportPolicy) => {
                // we're calling addMediaInternal() with mic stream,
                // so that we also verify that audioMute, videoMute info is correctly sent to backend
                const addMediaPromise = meeting.addMediaInternal(
                  () => '',
                  forceTurnDiscovery,
                  turnServerInfo,
                  iceTransportPolicy,
                  {
                    localStreams: {microphone: fakeMicrophoneStream},
                  }
                );
                await testUtils.flushPromises();
                await simulateRoapOffer(false);

                // check MultistreamRoapMediaConnection was created correctly
                checkMediaConnectionCreated({
                  expectMultistream: true,
                  mediaConnectionConfig: expectedMediaConnectionConfig,
                  localStreams: {
                    audio: fakeMicrophoneStream,
                    video: undefined,
                    screenShareVideo: undefined,
                    screenShareAudio: undefined,
                  },
                  direction: {
                    audio: 'sendrecv',
                    video: 'sendrecv',
                    screenShare: 'recvonly',
                  },
                  remoteQualityLevel: 'HIGH',
                  expectedDebugId,
                  meetingId: meeting.id,
                });

                // check that stats analyzer was created with the right config and store the reference to it so that we can later check that it was stopped
                assert.calledOnceWithExactly(
                  mockStatsAnalyzerCtor,
                  sinon.match({
                    isMultistream: true,
                    statsMonitor: statsMonitorStub,
                  })
                );
                const initialStatsAnalyzer = mockStatsAnalyzerCtor.returnValues[0];
                mockStatsAnalyzerCtor.resetHistory();

                // TURN discovery was done (if needed)
                if (turnServerInfo) {
                  assert.notCalled(meeting.roap.doTurnDiscovery);
                } else {
                  assert.calledWith(meeting.roap.doTurnDiscovery, meeting, false, false);
                }

                // and SDP offer was sent with the right audioMuted/videoMuted values
                checkSdpOfferSent({audioMuted: false, videoMuted: true});

                await testUtils.flushPromises();

                // at this point the meeting should have been downgraded to transcoded
                assert.equal(meeting.isMultistream, false);

                // iceTransportPolicy must be reset to undefined on downgrade to transcoded,
                // otherwise the transcoded retry could gather direct candidates while metrics report relay
                assert.isUndefined(meeting.addMediaData.iceTransportPolicy);

                // old stats analyzer stopped and new one created
                assert.calledOnce(initialStatsAnalyzer.stopAnalyzer);
                assert.calledOnceWithExactly(
                  mockStatsAnalyzerCtor,
                  sinon.match({
                    isMultistream: false,
                  })
                );

                // and correct cleanup of other things should have been done
                assert.calledOnceWithExactly(meeting.closePeerConnections, false);
                assert.calledOnceWithExactly(meeting.mediaProperties.unsetPeerConnection);
                assert.calledOnceWithExactly(
                  meeting.locusMediaRequest.downgradeFromMultistreamToTranscoded
                );

                // new connection should have been created
                checkMediaConnectionCreated({
                  expectMultistream: false,
                  mediaConnectionConfig: expectedMediaConnectionConfig,
                  localStreams: {
                    audio: fakeMicrophoneStream,
                    video: undefined,
                    screenShareVideo: undefined,
                    screenShareAudio: undefined,
                  },
                  direction: {
                    audio: 'sendrecv',
                    video: 'sendrecv',
                    screenShare: 'recvonly',
                  },
                  remoteQualityLevel: 'HIGH',
                  expectedDebugId,
                  meetingId: meeting.id,
                });

                // and new TURN discovery done (no matter if it was being done before or not)
                assert.calledWith(meeting.roap.doTurnDiscovery, meeting, true, true);

                // simulate new offer
                await simulateRoapOffer(false);
                checkSdpOfferSent({audioMuted: false, videoMuted: true});

                // overall there should have been 2 calls to locusMediaRequestStub, because 2 offers were sent
                assert.calledTwice(locusMediaRequestStub);

                // simulate answer being processed correctly
                transcodedEventListeners[MediaConnectionEventNames.REMOTE_SDP_ANSWER_PROCESSED]();

                // check that addMedia finally resolved
                await addMediaPromise;
              };

              it('addMedia() falls back to transcoded if SDP answer is not from Homer', async () => {
                // call addMediaInternal like addMedia() does it
                await runCheck(undefined, false);
              });

              it('addMediaInternal() correctly falls back to transcoded if SDP answer is not from Homer (joinWithMedia() case)', async () => {
                // call addMediaInternal the way joinWithMedia() does it - with TURN info already provided
                // and check that when we fallback to transcoded we still do another TURN discovery
                await runCheck(
                  {
                    urls: [
                      'turns:turn-server-url1:443?transport=tcp',
                      'turns:turn-server-url2:443?transport=tcp',
                    ],
                    username: 'turn user',
                    password: 'turn password',
                  },
                  false
                );
              });

              it('addMediaInternal() correctly falls back to transcoded if SDP answer is not from Homer (joinWithMedia() retry case)', async () => {
                // call addMediaInternal the way joinWithMedia() does it when it does a retry - with TURN info already provided
                // but also with forceTurnDiscovery=true - this shouldn't affect the flow for fallback to transcoded in any way
                // but doing it just for completeness
                await runCheck(
                  {
                    urls: [
                      'turns:turn-server-url1:443?transport=tcp',
                      'turns:turn-server-url2:443?transport=tcp',
                    ],
                    username: 'turn user',
                    password: 'turn password',
                  },
                  true
                );
              });

              it('resets iceTransportPolicy to undefined when falling back from multistream (relay) to transcoded', async () => {
                // simulate a relay-only retry falling back to transcoded and verify iceTransportPolicy is reset
                await runCheck(undefined, false, 'relay');
              });
            });
          }
        })
      );

      describe('#acknowledge', () => {
        it('should have #acknowledge', () => {
          assert.exists(meeting.acknowledge);
        });
        beforeEach(() => {
          meeting.meetingRequest.acknowledgeMeeting = sinon.stub().returns(Promise.resolve());
        });
        it('should acknowledge incoming and return a promise', async () => {
          const ack = meeting.acknowledge('INCOMING', false);

          assert.exists(ack.then);
          await ack;
          assert.calledOnce(meeting.meetingRequest.acknowledgeMeeting);
        });
        it('should acknowledge a non incoming and return a promise', async () => {
          const ack = meeting.acknowledge(test1, false);

          assert.exists(ack.then);
          await ack;
          assert.notCalled(meeting.meetingRequest.acknowledgeMeeting);
        });
      });
      describe('#decline', () => {
        it('should have #decline', () => {
          assert.exists(meeting.decline);
        });
        beforeEach(() => {
          meeting.meetingRequest.declineMeeting = sinon.stub().returns(Promise.resolve());
          meeting.meetingFiniteStateMachine.ring();
        });
        it('should decline the meeting and trigger meeting destroy for 1:1', async () => {
          await meeting.decline();
          assert.calledOnce(meeting.meetingRequest.declineMeeting);
        });
      });

      describe('#leave', () => {
        let sandbox;

        it('should have #leave', () => {
          assert.exists(meeting.leave);
        });

        it('should reject if meeting is already inactive', async () => {
          await meeting.leave().catch((err) => {
            assert.instanceOf(err, MeetingNotActiveError);
          });
        });

        it('should reject if meeting is already left', async () => {
          meeting.meetingState = 'ACTIVE';
          await meeting.leave().catch((err) => {
            assert.instanceOf(err, UserNotJoinedError);
          });
        });

        beforeEach(() => {
          sandbox = sinon.createSandbox();
          meeting.meetingFiniteStateMachine.ring();
          meeting.meetingFiniteStateMachine.join();
          meeting.meetingRequest.leaveMeeting = sinon
            .stub()
            .returns(Promise.resolve({body: 'test'}));
          meeting.locusInfo.onFullLocus = sinon.stub().returns(true);
          meeting.cleanupLocalStreams = sinon.stub().returns(Promise.resolve());
          meeting.closeRemoteStream = sinon.stub().returns(Promise.resolve());
          sandbox.stub(meeting, 'closeRemoteStreams').returns(Promise.resolve());
          meeting.closePeerConnections = sinon.stub().returns(Promise.resolve());
          meeting.unsetRemoteStreams = sinon.stub();
          meeting.statsAnalyzer = {stopAnalyzer: sinon.stub().resolves()};
          meeting.unsetPeerConnections = sinon.stub().returns(true);
          meeting.logger.error = sinon.stub().returns(true);
          meeting.clearMeetingData = sinon.stub().callsFake(async () => {
            meeting.audio = null;
            meeting.video = null;
          });
          webex.internal.voicea.off = sinon.stub().returns(true);
          meeting.stopTranscription = sinon.stub();
          meeting.transcription = {};

          meeting.annotation.deregisterEvents = sinon.stub();
          webex.internal.llm.off = sinon.stub();
          webex.internal.mercury.off = sinon.stub();
          meeting.mercuryOnlineHandler = sinon.stub();
          meeting.mercuryOfflineHandler = sinon.stub();

          // A meeting needs to be joined to leave
          meeting.meetingState = 'ACTIVE';
          meeting.state = 'JOINED';
        });
        afterEach(() => {
          sandbox.restore();
          sandbox = null;
        });
        it('should leave the meeting and return promise', async () => {
          const leave = meeting.leave();

          assert.exists(leave.then);
          await leave;
          assert.calledOnce(meeting.meetingRequest.leaveMeeting);
          assert.calledOnce(meeting.cleanupLocalStreams);
          assert.calledOnce(meeting.closeRemoteStreams);
          assert.calledOnce(meeting.closePeerConnections);
          assert.calledOnce(meeting.unsetRemoteStreams);
          assert.calledOnce(meeting.unsetPeerConnections);
          assert.calledOnce(meeting.clearMeetingData);
        });

        it('stops listening for LLM/Mercury and tears down transcription and annotation before calling Locus /leave', async () => {
          const onlineHandler = meeting.mercuryOnlineHandler;
          const offlineHandler = meeting.mercuryOfflineHandler;
          meeting.areVoiceaEventsSetup = true;

          const llmChannel = createMockLLMChannel();

          meeting.llmChannel = llmChannel;

          await meeting.leave();

          // All llm/mercury consumers (direct listeners, voicea transcription,
          // annotation) must be detached before the /leave request so that
          // in-flight events do not trigger unnecessary Locus syncs
          // (per Locus team recommendation).
          assert.callOrder(
            llmChannel.off,
            webex.internal.mercury.off,
            meeting.stopTranscription,
            meeting.annotation.deregisterEvents,
            meeting.meetingRequest.leaveMeeting
          );
          assert.calledWithExactly(
            llmChannel.off,
            'event:relay.event',
            meeting.processRelayEvent
          );
          assert.calledWithExactly(
            llmChannel.off,
            LOCUS_LLM_EVENT,
            meeting.processLocusLLMEvent
          );
          assert.calledWithExactly(webex.internal.mercury.off, ONLINE, onlineHandler);
          assert.calledWithExactly(webex.internal.mercury.off, OFFLINE, offlineHandler);
          assert.isUndefined(meeting.mercuryOnlineHandler);
          assert.isUndefined(meeting.mercuryOfflineHandler);
          assert.calledOnceWithExactly(meeting.stopTranscription);
          assert.calledOnceWithExactly(meeting.annotation.deregisterEvents);
          // Transcription is reset to initial state (not undefined)
          assert.isDefined(meeting.transcription);
          assert.deepEqual(meeting.transcription.captions, []);
          assert.equal(meeting.transcription.isCaptioning, false);
        });

        it('tears down llm/mercury/transcription/annotation even when /leave rejects', async () => {
          const onlineHandler = meeting.mercuryOnlineHandler;
          const offlineHandler = meeting.mercuryOfflineHandler;
          meeting.areVoiceaEventsSetup = true;
          meeting.meetingRequest.leaveMeeting = sinon
            .stub()
            .returns(Promise.reject(new Error('leave failed')));

          const llmChannel = createMockLLMChannel();

          meeting.llmChannel = llmChannel;

          await meeting.leave().catch(() => {});

          assert.calledWithExactly(
            llmChannel.off,
            'event:relay.event',
            meeting.processRelayEvent
          );
          assert.calledWithExactly(
            llmChannel.off,
            LOCUS_LLM_EVENT,
            meeting.processLocusLLMEvent
          );
          assert.calledWithExactly(webex.internal.mercury.off, ONLINE, onlineHandler);
          assert.calledWithExactly(webex.internal.mercury.off, OFFLINE, offlineHandler);
          assert.calledOnceWithExactly(meeting.stopTranscription);
          assert.calledOnceWithExactly(meeting.annotation.deregisterEvents);
        });

        it('should reset call diagnostic latencies correctly', async () => {
          const leave = meeting.leave();

          assert.exists(leave.then);
          await leave;
          assert.calledWith(webex.internal.newMetrics.submitInternalEvent, {
            name: 'internal.reset.join.latencies',
          });
        });

        describe('after audio/video is defined', () => {
          let handleClientRequest;

          beforeEach(() => {
            handleClientRequest = sinon.stub().returns(Promise.resolve(true));

            meeting.audio = {handleClientRequest};
            meeting.video = {handleClientRequest};
          });

          it('should delete audio and video state machines when leaving the meeting', async () => {
            const leave = meeting.leave();

            assert.exists(leave.then);
            await leave;

            assert.isNull(meeting.audio);
            assert.isNull(meeting.video);
          });
        });
        it('should leave the meeting without leaving resource', async () => {
          const leave = meeting.leave({resourceId: null});

          assert.exists(leave.then);
          await leave;
          assert.calledWith(meeting.meetingRequest.leaveMeeting, {
            locusUrl: meeting.locusUrl,
            correlationId: meeting.correlationId,
            selfId: meeting.selfId,
            resourceId: null,
            deviceUrl: meeting.deviceUrl,
          });
        });
        it('should leave the meeting on the resource', async () => {
          const leave = meeting.leave();

          assert.exists(leave.then);
          await leave;
          assert.calledWith(meeting.meetingRequest.leaveMeeting, {
            locusUrl: meeting.locusUrl,
            correlationId: meeting.correlationId,
            selfId: meeting.selfId,
            resourceId: meeting.resourceId,
            deviceUrl: meeting.deviceUrl,
          });
        });
        it('should leave the meeting on the resource with reason', async () => {
          const leave = meeting.leave({
            resourceId: meeting.resourceId,
            reason: MEETING_REMOVED_REASON.CLIENT_LEAVE_REQUEST,
          });

          assert.exists(leave.then);
          await leave;
          assert.calledWith(meeting.meetingRequest.leaveMeeting, {
            locusUrl: meeting.locusUrl,
            correlationId: meeting.correlationId,
            selfId: meeting.selfId,
            resourceId: meeting.resourceId,
            deviceUrl: meeting.deviceUrl,
            reason: MEETING_REMOVED_REASON.CLIENT_LEAVE_REQUEST,
          });
        });

        it('should send client.call.leave after meetingRequest.leaveMeeting', async () => {
          const leave = meeting.leave({clientEventLeaveReason: 'ended-by-locus'});

          await leave;

          assert.calledOnceWithExactly(webex.internal.newMetrics.submitClientEvent, {
            name: 'client.call.leave',
            payload: {
              trigger: 'user-interaction',
              canProceed: false,
              leaveReason: 'ended-by-locus',
            },
            options: {meetingId: meeting.id},
          });

          assert(
            webex.internal.newMetrics.submitClientEvent.calledAfter(
              meeting.meetingRequest.leaveMeeting
            )
          );
        });

        it('should send client.call.leave after meetingRequest.leaveMeeting when erroring', async () => {
          meeting.meetingRequest.leaveMeeting = sinon
            .stub()
            .returns(Promise.reject(new Error('forced')));

          await assert.isRejected(meeting.leave());

          assert.calledOnceWithExactly(webex.internal.newMetrics.submitClientEvent, {
            name: 'client.call.leave',
            payload: {
              trigger: 'user-interaction',
              canProceed: false,
              leaveReason: undefined,
              errors: [
                {
                  fatal: false,
                  errorDescription: 'forced',
                  category: 'signaling',
                  errorCode: 1000,
                  name: 'client.leave',
                  shownToUser: false,
                },
              ],
            },
            options: {meetingId: meeting.id},
          });

          assert(
            webex.internal.newMetrics.submitClientEvent.calledAfter(
              meeting.meetingRequest.leaveMeeting
            )
          );
        });
      });
      describe('#requestScreenShareFloor', () => {
        it('should have #requestScreenShareFloor', () => {
          assert.exists(meeting.requestScreenShareFloor);
        });

        beforeEach(() => {
          meeting.locusInfo.mediaShares = [{name: 'content', url: url1}];
          meeting.locusInfo.self = {url: url1};
          meeting.meetingRequest.changeMeetingFloor = sinon.stub().returns(Promise.resolve());
          meeting.mediaProperties.shareVideoStream = {};
          meeting.mediaProperties.mediaDirection.sendShare = true;
          meeting.deviceUrl = 'deviceUrl.com';
          meeting.state = 'JOINED';
          meeting.localShareInstanceId = '1234-5678';
        });

        afterEach(() => {
          sinon.restore();
        });

        it('should send the share', async () => {
          const share = meeting.requestScreenShareFloor();

          assert.exists(share.then);
          await share;
          assert.calledOnce(meeting.meetingRequest.changeMeetingFloor);

          assert.calledWith(meeting.meetingRequest.changeMeetingFloor, {
            disposition: FLOOR_ACTION.GRANTED,
            personUrl: url1,
            deviceUrl: 'deviceUrl.com',
            uri: url1,
            resourceUrl: undefined,
            shareInstanceId: '1234-5678',
          });

          assert.calledWith(webex.internal.newMetrics.submitClientEvent, {
            name: 'client.share.floor-grant.request',
            payload: {mediaType: 'share', shareInstanceId: '1234-5678'},
            options: {meetingId: meeting.id},
          });
        });

        it('should submit expected metric on failure', async () => {
          const error = new Error('forced');

          meeting.meetingRequest.changeMeetingFloor = sinon.stub().returns(Promise.reject(error));
          const getChangeMeetingFloorErrorPayloadSpy = sinon
            .stub(MeetingUtil, 'getChangeMeetingFloorErrorPayload')
            .returns('foo');

          await meeting.requestScreenShareFloor().catch((err) => {
            assert.equal(err, error);
          });

          assert.calledWith(meeting.meetingRequest.changeMeetingFloor, {
            disposition: 'GRANTED',
            personUrl: url1,
            deviceUrl: 'deviceUrl.com',
            uri: url1,
            resourceUrl: undefined,
            shareInstanceId: '1234-5678',
          });

          assert.calledWith(getChangeMeetingFloorErrorPayloadSpy, 'forced');

          // ensure the expected CA share metric is submitted
          assert.calledWith(webex.internal.newMetrics.submitClientEvent, {
            name: 'client.share.floor-granted.local',
            payload: {mediaType: 'share', errors: 'foo', shareInstanceId: '1234-5678'},
            options: {meetingId: meeting.id},
          });
        });
      });

      describe('#sendDTMF', () => {
        it('should have #sendDTMF', () => {
          assert.exists(meeting.sendDTMF);
        });

        it('should call the meetingRequest sendDTMF method', async () => {
          const tones = '123';

          meeting.meetingRequest.sendDTMF = sinon.stub().returns(Promise.resolve());

          meeting.locusInfo.self = {
            enableDTMF: true,
            url: url2,
          };

          await meeting.sendDTMF(tones);

          assert.calledWith(meeting.meetingRequest.sendDTMF, {
            locusUrl: meeting.locusInfo.self.url,
            deviceUrl: meeting.deviceUrl,
            tones,
          });
        });

        describe('when meeting does not have a locus', () => {
          it('should throw an error', () => {
            assert.isRejected(meeting.sendDTMF('123'));
          });
        });

        describe('when meeting does not have DTMF enabled', () => {
          it('should throw an error', () => {
            meeting.locusInfo.self = {
              enableDTMF: false,
              url: url2,
            };

            assert.isRejected(meeting.sendDTMF('123'));
          });
        });
      });

      describe('#updateMedia', () => {
        let sandbox;

        const createFakeLocalStream = () => ({
          outputStream: {
            getTracks: () => {
              return [{id: 'fake underlying track'}];
            },
          },
        });
        beforeEach(() => {
          sandbox = sinon.createSandbox();
          meeting.audio = {enable: sinon.stub()};
          meeting.video = {enable: sinon.stub()};
          meeting.mediaProperties.audioStream = createFakeLocalStream();
          meeting.mediaProperties.videoStream = createFakeLocalStream();
          meeting.mediaProperties.shareVideoStream = createFakeLocalStream();
          meeting.mediaProperties.shareAudioStream = createFakeLocalStream();
          meeting.mediaProperties.mediaDirection = {
            sendAudio: true,
            sendVideo: true,
            sendShare: true,
            receiveAudio: true,
            receiveVideo: true,
            receiveShare: true,
          };
          const fakeMultistreamRoapMediaConnection = {
            createSendSlot: () => {},
          };
          sinon.stub(fakeMultistreamRoapMediaConnection, 'createSendSlot').returns({active: true});
          meeting.sendSlotManager.createSlot(
            fakeMultistreamRoapMediaConnection,
            MediaType.AudioMain
          );
        });

        afterEach(() => {
          sandbox.restore();
          sandbox = null;
          sinon.restore();
        });

        forEach(
          [
            {audioEnabled: true, enableMultistreamAudio: true},
            {audioEnabled: false, enableMultistreamAudio: false},
          ],
          ({audioEnabled, enableMultistreamAudio}) => {
            it(`should call enableMultistreamAudio with ${enableMultistreamAudio} if it is a multistream connection and audioEnabled: ${audioEnabled}`, async () => {
              meeting.mediaProperties.webrtcMediaConnection = {
                enableMultistreamAudio: sinon.stub().resolves({}),
              };
              meeting.isMultistream = true;

              await meeting.updateMedia({audioEnabled});

              assert.equal(
                meeting.sendSlotManager.getSlot(MediaType.AudioMain).active,
                enableMultistreamAudio
              );
              assert.calledOnceWithExactly(meeting.audio.enable, meeting, enableMultistreamAudio);
            });
          }
        );

        it('should use a queue if currently busy', async () => {
          sandbox.stub(meeting, 'canUpdateMedia').returns(false);
          meeting.mediaProperties.webrtcMediaConnection = {
            update: sinon.stub().resolves({}),
          };

          let myPromiseResolved = false;

          meeting.updateMedia({audioEnabled: false, videoEnabled: false}).then(() => {
            myPromiseResolved = true;
          });

          // verify that nothing was done
          assert.notCalled(meeting.mediaProperties.webrtcMediaConnection.update);

          // now trigger processing of the queue
          meeting.canUpdateMedia.restore();
          sandbox.stub(meeting, 'canUpdateMedia').returns(true);

          meeting.processNextQueuedMediaUpdate();
          await testUtils.flushPromises();

          // and check that update is called with the original args
          assert.calledOnce(meeting.mediaProperties.webrtcMediaConnection.update);

          assert.calledWith(meeting.mediaProperties.webrtcMediaConnection.update, {
            localTracks: {
              audio: meeting.mediaProperties.audioStream.outputStream.getTracks()[0],
              video: meeting.mediaProperties.videoStream.outputStream.getTracks()[0],
              screenShareVideo:
                meeting.mediaProperties.shareVideoStream.outputStream.getTracks()[0],
              screenShareAudio:
                meeting.mediaProperties.shareVideoStream.outputStream.getTracks()[0],
            },
            direction: {
              audio: 'inactive',
              video: 'inactive',
              screenShareVideo: 'sendrecv',
            },
            remoteQualityLevel: 'HIGH',
          });
          assert.isTrue(myPromiseResolved);
        });
      });

      describe('#changeVideoLayout', () => {
        describe('when media direction has recieve video and there is remoteStream', () => {
          let mediaDirection;
          const layoutTypeSingle = 'Single';

          beforeEach(() => {
            mediaDirection = {
              sendAudio: true,
              sendVideo: true,
              sendShare: false,
              receiveVideo: true,
            };
            meeting.mediaProperties.mediaDirection = mediaDirection;
            meeting.mediaProperties.remoteVideoStream = sinon.stub().returns({
              outputStream: {
                getTracks: () => {
                  id: 'some mock id';
                },
              },
            });

            meeting.meetingRequest.changeVideoLayoutDebounced = sinon
              .stub()
              .returns(Promise.resolve());

            meeting.locusInfo.self = {
              url: url2,
            };
          });

          it('should listen once for CONTROLS_MEETING_LAYOUT_UPDATED', async () => {
            // const spy = sinon.spy(TriggerProxy, 'trigger');
            const spy = sinon.spy(meeting.locusInfo, 'once');

            await meeting.changeVideoLayout('Equal');

            assert.calledWith(spy, LOCUSINFO.EVENTS.CONTROLS_MEETING_LAYOUT_UPDATED);
          });

          it('should have receiveVideo true and remote video track should exist', () => {
            assert.equal(meeting.mediaProperties.mediaDirection.receiveVideo, true);
            assert.exists(meeting.mediaProperties.remoteVideoStream);
          });

          it('has layoutType which exists in the list of allowed layoutTypes and should call meetingRequest changeVideoLayoutDebounced method', async () => {
            const layoutType = 'Equal';

            await meeting.changeVideoLayout(layoutType);

            assert(CONSTANTS.LAYOUT_TYPES.includes(layoutType));
            assert.calledWith(meeting.meetingRequest.changeVideoLayoutDebounced, {
              locusUrl: meeting.locusInfo.self.url,
              deviceUrl: meeting.deviceUrl,
              layoutType,
              main: undefined,
              content: undefined,
            });
          });

          it("doesn't have layoutType which exists in the list of allowed layoutTypes should throw an error", async () => {
            const layoutType = 'Invalid Layout';

            assert.isRejected(meeting.changeVideoLayout(layoutType));
          });

          it('should send no layoutType when layoutType is not provided', async () => {
            await meeting.changeVideoLayout(undefined, {main: {width: 100, height: 200}});

            assert.calledWith(meeting.meetingRequest.changeVideoLayoutDebounced, {
              locusUrl: meeting.locusInfo.self.url,
              deviceUrl: meeting.deviceUrl,
              layoutType: undefined,
              main: {width: 100, height: 200},
              content: undefined,
            });
          });

          it('throws if trying to send renderInfo for content when not receiving content', async () => {
            assert.isRejected(
              meeting.changeVideoLayout(layoutTypeSingle, {content: {width: 1280, height: 720}})
            );
          });

          it('calls changeVideoLayoutDebounced with renderInfo for main and content', async () => {
            // first set only the main renderInfo
            await meeting.changeVideoLayout(layoutTypeSingle, {main: {width: 100, height: 200}});

            assert.calledWith(meeting.meetingRequest.changeVideoLayoutDebounced, {
              locusUrl: meeting.locusInfo.self.url,
              deviceUrl: meeting.deviceUrl,
              layoutType: layoutTypeSingle,
              main: {width: 100, height: 200},
              content: undefined,
            });

            meeting.mediaProperties.mediaDirection.receiveShare = true;
            meeting.mediaProperties.remoteShareStream = sinon
              .stub()
              .returns({mockTrack: 'mockTrack'});

            // now call it again with just content
            await meeting.changeVideoLayout(layoutTypeSingle, {content: {width: 500, height: 600}});
            // it should call changeVideoLayoutDebounced with content and previous main value
            assert.calledWith(meeting.meetingRequest.changeVideoLayoutDebounced, {
              locusUrl: meeting.locusInfo.self.url,
              deviceUrl: meeting.deviceUrl,
              layoutType: layoutTypeSingle,
              main: {width: 100, height: 200},
              content: {width: 500, height: 600},
            });

            // and now call with both
            await meeting.changeVideoLayout(layoutTypeSingle, {
              main: {width: 300, height: 400},
              content: {width: 700, height: 800},
            });

            assert.calledWith(meeting.meetingRequest.changeVideoLayoutDebounced, {
              locusUrl: meeting.locusInfo.self.url,
              deviceUrl: meeting.deviceUrl,
              layoutType: layoutTypeSingle,
              main: {width: 300, height: 400},
              content: {width: 700, height: 800},
            });

            // and now set just the layoutType, the previous main and content values should be used
            const layoutType = 'Equal';

            await meeting.changeVideoLayout(layoutType);

            assert.calledWith(meeting.meetingRequest.changeVideoLayoutDebounced, {
              locusUrl: meeting.locusInfo.self.url,
              deviceUrl: meeting.deviceUrl,
              layoutType,
              main: {width: 300, height: 400},
              content: {width: 700, height: 800},
            });
          });

          it('does not call changeVideoLayoutDebounced if renderInfo main changes only very slightly', async () => {
            await meeting.changeVideoLayout(layoutTypeSingle, {main: {width: 1024, height: 768}});

            assert.calledWith(meeting.meetingRequest.changeVideoLayoutDebounced, {
              locusUrl: meeting.locusInfo.self.url,
              deviceUrl: meeting.deviceUrl,
              layoutType: layoutTypeSingle,
              main: {width: 1024, height: 768},
              content: undefined,
            });
            meeting.meetingRequest.changeVideoLayoutDebounced.resetHistory();

            // now send main with width/height different by just 2px - it should be ignored
            await meeting.changeVideoLayout(layoutTypeSingle, {main: {width: 1026, height: 768}});
            assert.notCalled(meeting.meetingRequest.changeVideoLayoutDebounced);

            await meeting.changeVideoLayout(layoutTypeSingle, {main: {width: 1022, height: 768}});
            assert.notCalled(meeting.meetingRequest.changeVideoLayoutDebounced);

            await meeting.changeVideoLayout(layoutTypeSingle, {main: {width: 1024, height: 770}});
            assert.notCalled(meeting.meetingRequest.changeVideoLayoutDebounced);

            await meeting.changeVideoLayout(layoutTypeSingle, {main: {width: 1024, height: 766}});
            assert.notCalled(meeting.meetingRequest.changeVideoLayoutDebounced);
          });

          it('does not call changeVideoLayoutDebounced if renderInfo content changes only very slightly', async () => {
            meeting.mediaProperties.mediaDirection.receiveShare = true;
            meeting.mediaProperties.remoteShareStream = sinon
              .stub()
              .returns({mockTrack: 'mockTrack'});

            await meeting.changeVideoLayout(layoutTypeSingle, {
              main: {width: 500, height: 510},
              content: {width: 1024, height: 768},
            });

            assert.calledWith(meeting.meetingRequest.changeVideoLayoutDebounced, {
              locusUrl: meeting.locusInfo.self.url,
              deviceUrl: meeting.deviceUrl,
              layoutType: layoutTypeSingle,
              main: {width: 500, height: 510},
              content: {width: 1024, height: 768},
            });
            meeting.meetingRequest.changeVideoLayoutDebounced.resetHistory();

            // now send main with width/height different by just 2px - it should be ignored
            await meeting.changeVideoLayout(layoutTypeSingle, {
              content: {width: 1026, height: 768},
            });
            assert.notCalled(meeting.meetingRequest.changeVideoLayoutDebounced);

            await meeting.changeVideoLayout(layoutTypeSingle, {
              content: {width: 1022, height: 768},
            });
            assert.notCalled(meeting.meetingRequest.changeVideoLayoutDebounced);

            await meeting.changeVideoLayout(layoutTypeSingle, {
              content: {width: 1024, height: 770},
            });
            assert.notCalled(meeting.meetingRequest.changeVideoLayoutDebounced);

            await meeting.changeVideoLayout(layoutTypeSingle, {
              content: {width: 1024, height: 766},
            });
            assert.notCalled(meeting.meetingRequest.changeVideoLayoutDebounced);
          });

          it('rounds the width and height values to nearest integers', async () => {
            meeting.mediaProperties.mediaDirection.receiveShare = true;
            meeting.mediaProperties.remoteShareStream = sinon
              .stub()
              .returns({mockTrack: 'mockTrack'});

            await meeting.changeVideoLayout(layoutTypeSingle, {
              main: {width: 500.5, height: 510.09},
              content: {width: 1024.2, height: 768.85},
            });

            assert.calledWith(meeting.meetingRequest.changeVideoLayoutDebounced, {
              locusUrl: meeting.locusInfo.self.url,
              deviceUrl: meeting.deviceUrl,
              layoutType: layoutTypeSingle,
              main: {width: 501, height: 510},
              content: {width: 1024, height: 769},
            });
          });
        });

        it('should throw error when there is no remote stream', () => {
          const layoutType = 'Equal';

          const mediaDirection = {
            sendAudio: true,
            sendVideo: true,
            sendShare: false,
            receiveVideo: true,
          };

          meeting.mediaProperties.mediaDirection = mediaDirection;
          assert.isRejected(meeting.changeVideoLayout(layoutType));
        });

        it('should throw error when mediaDirection.receiveVideo is false', () => {
          const layoutType = 'Equal';

          const mediaDirection = {
            sendAudio: true,
            sendVideo: true,
            sendShare: false,
            receiveVideo: false,
          };

          meeting.mediaProperties.mediaDirection = mediaDirection;
          meeting.mediaProperties.remoteVideoTrack = sinon.stub().returns({mockTrack: 'mockTrack'});
          assert.isRejected(meeting.changeVideoLayout(layoutType));
        });
      });

      describe('#setRemoteQualityLevel', () => {
        let mediaDirection;

        beforeEach(() => {
          mediaDirection = {receiveAudio: true, receiveVideo: true, receiveShare: false};
          meeting.updateTranscodedMediaConnection = sinon.stub().returns(Promise.resolve());
          meeting.mediaProperties.mediaDirection = mediaDirection;
        });

        it('should have #setRemoteQualityLevel', () => {
          assert.exists(meeting.setRemoteQualityLevel);
        });

        it('should set mediaProperty with the proper level', () =>
          meeting.setRemoteQualityLevel(CONSTANTS.QUALITY_LEVELS.LOW).then(() => {
            assert.equal(meeting.mediaProperties.remoteQualityLevel, CONSTANTS.QUALITY_LEVELS.LOW);
          }));

        it('should call Meeting.updateTranscodedMediaConnection()', () =>
          meeting.setRemoteQualityLevel(CONSTANTS.QUALITY_LEVELS.LOW).then(() => {
            assert.calledOnce(meeting.updateTranscodedMediaConnection);
          }));

        it('should error if set to a invalid level', () => {
          assert.isRejected(meeting.setRemoteQualityLevel('invalid'));
        });

        it('should error if receiveVideo is set to false', () => {
          meeting.mediaProperties.mediaDirection = {receiveVideo: false};
          assert.isRejected(meeting.setRemoteQualityLevel('LOW'));
        });
      });

      describe('#usePhoneAudio', () => {
        beforeEach(() => {
          meeting.meetingRequest.dialIn = sinon
            .stub()
            .returns(Promise.resolve({body: {locus: 'testData'}}));
          meeting.meetingRequest.dialOut = sinon
            .stub()
            .returns(Promise.resolve({body: {locus: 'testData'}}));
        });

        it('with no parameters triggers dial-in, delegating request to meetingRequest correctly', async () => {
          await meeting.usePhoneAudio();
          const DIAL_IN_URL = meeting.dialInUrl;

          assert.calledWith(meeting.meetingRequest.dialIn, {
            correlationId: meeting.pstnCorrelationId,
            dialInUrl: DIAL_IN_URL,
            locusUrl: meeting.locusUrl,
            clientUrl: meeting.deviceUrl,
          });
          assert.notCalled(meeting.meetingRequest.dialOut);

          // Verify pstnCorrelationId was set
          assert.exists(meeting.pstnCorrelationId);
          assert.notEqual(meeting.pstnCorrelationId, meeting.correlationId);
          const firstPstnCorrelationId = meeting.pstnCorrelationId;

          meeting.meetingRequest.dialIn.resetHistory();

          // try again. the dial in urls should match
          await meeting.usePhoneAudio();

          assert.calledWith(meeting.meetingRequest.dialIn, {
            correlationId: meeting.pstnCorrelationId,
            dialInUrl: DIAL_IN_URL,
            locusUrl: meeting.locusUrl,
            clientUrl: meeting.deviceUrl,
          });
          assert.notCalled(meeting.meetingRequest.dialOut);
          // A new PSTN correlationId should be generated for the second attempt
          assert.notEqual(
            meeting.pstnCorrelationId,
            firstPstnCorrelationId,
            'pstnCorrelationId should be regenerated on each dial-in attempt'
          );
        });

        it('given a phone number, triggers dial-out, delegating request to meetingRequest correctly', async () => {
          const phoneNumber = '+442088241000';

          await meeting.usePhoneAudio(phoneNumber);
          const DIAL_OUT_URL = meeting.dialOutUrl;

          assert.calledWith(meeting.meetingRequest.dialOut, {
            correlationId: meeting.pstnCorrelationId,
            dialOutUrl: DIAL_OUT_URL,
            locusUrl: meeting.locusUrl,
            clientUrl: meeting.deviceUrl,
            phoneNumber,
          });
          assert.notCalled(meeting.meetingRequest.dialIn);

          // Verify pstnCorrelationId was set
          assert.exists(meeting.pstnCorrelationId);
          assert.notEqual(meeting.pstnCorrelationId, meeting.correlationId);
          const firstPstnCorrelationId = meeting.pstnCorrelationId;

          meeting.meetingRequest.dialOut.resetHistory();

          // try again. the dial out urls should match
          await meeting.usePhoneAudio(phoneNumber);

          assert.calledWith(meeting.meetingRequest.dialOut, {
            correlationId: meeting.pstnCorrelationId,
            dialOutUrl: DIAL_OUT_URL,
            locusUrl: meeting.locusUrl,
            clientUrl: meeting.deviceUrl,
            phoneNumber,
          });
          assert.notCalled(meeting.meetingRequest.dialIn);
          // A new PSTN correlationId should be generated for the second attempt
          assert.notEqual(
            meeting.pstnCorrelationId,
            firstPstnCorrelationId,
            'pstnCorrelationId should be regenerated on each dial-out attempt'
          );
        });

        it('rejects if the request failed (dial in)', async () => {
          const error = {error: {message: 'dial in failed'}, stack: 'error stack'};

          meeting.meetingRequest.dialIn = sinon.stub().returns(Promise.reject(error));

          try {
            await meeting.usePhoneAudio();
            throw new Error('Promise resolved when it should have rejected');
          } catch (e) {
            assert.equal(e, error);

            // Verify behavioral metric was sent with dial_in_correlation_id
            assert.calledWith(
              Metrics.sendBehavioralMetric,
              BEHAVIORAL_METRICS.ADD_DIAL_IN_FAILURE,
              {
                correlation_id: meeting.correlationId,
                dial_in_url: meeting.dialInUrl,
                dial_in_correlation_id: sinon.match.string,
                locus_id: meeting.locusUrl.split('/').pop(),
                client_url: meeting.deviceUrl,
                reason: error.error.message,
                stack: error.stack,
              }
            );

            // Verify pstnCorrelationId was cleared after error
            assert.equal(meeting.pstnCorrelationId, undefined);
          }
        });

        it('rejects if the request failed (dial out)', async () => {
          const error = {error: {message: 'dial out failed'}, stack: 'error stack'};

          meeting.meetingRequest.dialOut = sinon.stub().returns(Promise.reject(error));

          try {
            await meeting.usePhoneAudio('+441234567890');
            throw new Error('Promise resolved when it should have rejected');
          } catch (e) {
            assert.equal(e, error);

            // Verify behavioral metric was sent with dial_out_correlation_id
            assert.calledWith(
              Metrics.sendBehavioralMetric,
              BEHAVIORAL_METRICS.ADD_DIAL_OUT_FAILURE,
              {
                correlation_id: meeting.correlationId,
                dial_out_url: meeting.dialOutUrl,
                dial_out_correlation_id: sinon.match.string,
                locus_id: meeting.locusUrl.split('/').pop(),
                client_url: meeting.deviceUrl,
                reason: error.error.message,
                stack: error.stack,
              }
            );

            // Verify pstnCorrelationId was cleared after error
            assert.equal(meeting.pstnCorrelationId, undefined);
          }
        });
      });

      describe('#disconnectPhoneAudio', () => {
        beforeEach(() => {
          // Mock the MeetingUtil.disconnectPhoneAudio method
          sinon.stub(MeetingUtil, 'disconnectPhoneAudio').resolves();
          meeting.dialInUrl = 'dialin:///test-dial-in-url';
          meeting.dialOutUrl = 'dialout:///test-dial-out-url';
          meeting.dialInDeviceStatus = 'JOINED';
          meeting.dialOutDeviceStatus = 'JOINED';
        });

        afterEach(() => {
          MeetingUtil.disconnectPhoneAudio.restore();
        });

        it('should disconnect phone audio and clear pstnCorrelationId', async () => {
          meeting.pstnCorrelationId = 'test-pstn-correlation-id';

          await meeting.disconnectPhoneAudio();

          // Verify that pstnCorrelationId is cleared
          assert.equal(meeting.pstnCorrelationId, undefined);

          // Verify that MeetingUtil.disconnectPhoneAudio was called for both dial-in and dial-out
          assert.calledTwice(MeetingUtil.disconnectPhoneAudio);
          assert.calledWith(MeetingUtil.disconnectPhoneAudio, meeting, meeting.dialInUrl);
          assert.calledWith(MeetingUtil.disconnectPhoneAudio, meeting, meeting.dialOutUrl);
        });

        it('should handle case when no PSTN connection is active', async () => {
          meeting.dialInDeviceStatus = 'IDLE';
          meeting.dialOutDeviceStatus = 'IDLE';
          meeting.pstnCorrelationId = 'test-pstn-correlation-id';

          await meeting.disconnectPhoneAudio();

          // Verify that pstnCorrelationId is still cleared even when no phone connection is active
          assert.equal(meeting.pstnCorrelationId, undefined);
          // And verify no disconnect was attempted
          assert.notCalled(MeetingUtil.disconnectPhoneAudio);
        });
      });

      describe('#isJoined', () => {
        it('should returns isJoined correctly', () => {
          meeting.joinedWith = undefined;
          assert.equal(meeting.isJoined(), false);

          meeting.joinedWith = {state: 'NOT_JOINED'};
          assert.equal(meeting.isJoined(), false);

          meeting.joinedWith = {state: 'JOINED'};
          assert.equal(meeting.isJoined(), true);
        });
      });

      describe('#fetchMeetingInfo', () => {
        const FAKE_DESTINATION = 'something@somecompany.com';
        const FAKE_TYPE = DESTINATION_TYPE.SIP_URI;
        const FAKE_TIMEOUT_FETCHMEETINGINFO_ID = '123456';
        const FAKE_PASSWORD = '123abc';
        const FAKE_CAPTCHA_CODE = 'a1b2c3XYZ';
        const FAKE_CAPTCHA_ID = '987654321';
        const FAKE_CAPTCHA_IMAGE_URL = 'http://captchaimage';
        const FAKE_CAPTCHA_AUDIO_URL = 'http://captchaaudio';
        const FAKE_CAPTCHA_REFRESH_URL = 'http://captcharefresh';
        const FAKE_INSTALLED_ORG_ID = '123456';
        const FAKE_EXTRA_PARAMS = {
          mtid: 'm9fe0afd8c435e892afcce9ea25b97046',
          joinTXId: 'TSmrX61wNF',
        };
        let FAKE_OPTIONS;
        const FAKE_MEETING_INFO = {
          conversationUrl: 'some_convo_url',
          locusUrl: 'some_locus_url',
          sipUrl: 'some_sip_url', // or sipMeetingUri
          meetingNumber: '123456', // this.config.experimental.enableUnifiedMeetings
          hostId: 'some_host_id', // this.owner;
          permissionToken:
            'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJtb2NrUGFzc3dvcmQiOiJ0aGlzSXNNb2NrUGFzc3dvcmQifQ.3-WXiR8vhGUH3VXO0DTpsTwnnkVQ3vhGQcktwIarj3I',
        };
        const FAKE_MEETING_INFO_LOOKUP_URL = 'meetingLookupUrl';

        const FAKE_SDK_CAPTCHA_INFO = {
          captchaId: FAKE_CAPTCHA_ID,
          verificationImageURL: FAKE_CAPTCHA_IMAGE_URL,
          verificationAudioURL: FAKE_CAPTCHA_AUDIO_URL,
          refreshURL: FAKE_CAPTCHA_REFRESH_URL,
        };
        const FAKE_WBXAPPAPI_CAPTCHA_INFO = {
          captchaID: `${FAKE_CAPTCHA_ID}-2`,
          verificationImageURL: `${FAKE_CAPTCHA_IMAGE_URL}-2`,
          verificationAudioURL: `${FAKE_CAPTCHA_AUDIO_URL}-2`,
          refreshURL: `${FAKE_CAPTCHA_REFRESH_URL}-2`,
        };

        beforeEach(() => {
          meeting.locusId = 'locus-id';
          meeting.id = 'meeting-id';
          FAKE_OPTIONS = {
            meetingId: meeting.id,
            sendCAevents: true,
            correlationId: meeting.correlationId,
          };
        });

        it('calls meetingInfoProvider with all the right parameters and parses the result', async () => {
          meeting.attrs.meetingInfoProvider = {
            fetchMeetingInfo: sinon
              .stub()
              .resolves({body: FAKE_MEETING_INFO, url: FAKE_MEETING_INFO_LOOKUP_URL}),
          };
          meeting.requiredCaptcha = FAKE_SDK_CAPTCHA_INFO;
          meeting.destination = FAKE_DESTINATION;
          meeting.destinationType = FAKE_TYPE;
          meeting.config.installedOrgID = FAKE_INSTALLED_ORG_ID;
          meeting.parseMeetingInfo = sinon.stub().returns(undefined);
          meeting.updateMeetingActions = sinon.stub().returns(undefined);

          await meeting.fetchMeetingInfo({
            password: FAKE_PASSWORD,
            captchaCode: FAKE_CAPTCHA_CODE,
            extraParams: FAKE_EXTRA_PARAMS,
            sendCAevents: true,
          });

          assert.calledWith(
            meeting.attrs.meetingInfoProvider.fetchMeetingInfo,
            FAKE_DESTINATION,
            FAKE_TYPE,
            FAKE_PASSWORD,
            {code: FAKE_CAPTCHA_CODE, id: FAKE_CAPTCHA_ID},
            FAKE_INSTALLED_ORG_ID,
            meeting.locusId,
            FAKE_EXTRA_PARAMS,
            FAKE_OPTIONS
          );

          assert.calledWith(meeting.parseMeetingInfo, FAKE_MEETING_INFO, FAKE_DESTINATION);
          assert.deepEqual(meeting.meetingInfo, {
            ...FAKE_MEETING_INFO,
            meetingLookupUrl: FAKE_MEETING_INFO_LOOKUP_URL,
          });
          assert.equal(meeting.passwordStatus, PASSWORD_STATUS.NOT_REQUIRED);
          assert.equal(meeting.meetingInfoFailureReason, MEETING_INFO_FAILURE_REASON.NONE);
          assert.equal(meeting.requiredCaptcha, null);
          assert.calledThrice(TriggerProxy.trigger);
          assert.calledWith(
            TriggerProxy.trigger,
            meeting,
            {file: 'meetings', function: 'fetchMeetingInfo'},
            'meeting:meetingInfoAvailable'
          );
          assert.calledWith(meeting.updateMeetingActions);
        });

        it('calls meetingInfoProvider with all the right parameters and parses the result when random delay is applied', async () => {
          meeting.attrs.meetingInfoProvider = {
            fetchMeetingInfo: sinon
              .stub()
              .resolves({body: FAKE_MEETING_INFO, url: FAKE_MEETING_INFO_LOOKUP_URL}),
          };
          meeting.destination = FAKE_DESTINATION;
          meeting.destinationType = FAKE_TYPE;
          meeting.parseMeetingInfo = sinon.stub().returns(undefined);
          meeting.updateMeetingActions = sinon.stub().returns(undefined);
          meeting.fetchMeetingInfoTimeoutId = FAKE_TIMEOUT_FETCHMEETINGINFO_ID;

          const clock = sinon.useFakeTimers();
          const clearTimeoutSpy = sinon.spy(clock, 'clearTimeout');

          await meeting.fetchMeetingInfo({sendCAevents: false});

          // clear timer
          assert.calledWith(clearTimeoutSpy, FAKE_TIMEOUT_FETCHMEETINGINFO_ID);
          clock.restore();
          assert.isUndefined(meeting.fetchMeetingInfoTimeoutId);

          // meeting info provider
          assert.calledWith(
            meeting.attrs.meetingInfoProvider.fetchMeetingInfo,
            FAKE_DESTINATION,
            FAKE_TYPE,
            null,
            null,
            undefined,
            meeting.locusId,
            {},
            {
              meetingId: meeting.id,
              sendCAevents: false,
              correlationId: meeting.correlationId,
            }
          );

          // parseMeeting info
          assert.calledWith(meeting.parseMeetingInfo, FAKE_MEETING_INFO, FAKE_DESTINATION);

          assert.deepEqual(meeting.meetingInfo, {
            ...FAKE_MEETING_INFO,
            meetingLookupUrl: FAKE_MEETING_INFO_LOOKUP_URL,
          });
          assert.equal(meeting.meetingInfoFailureReason, MEETING_INFO_FAILURE_REASON.NONE);
          assert.equal(meeting.requiredCaptcha, null);
          assert.equal(meeting.passwordStatus, PASSWORD_STATUS.NOT_REQUIRED);

          assert.calledThrice(TriggerProxy.trigger);
          assert.calledWith(
            TriggerProxy.trigger,
            meeting,
            {file: 'meetings', function: 'fetchMeetingInfo'},
            'meeting:meetingInfoAvailable'
          );
          assert.calledWith(meeting.updateMeetingActions);
        });

        it('fails if captchaCode is provided when captcha not needed', async () => {
          meeting.attrs.meetingInfoProvider = {
            fetchMeetingInfo: sinon
              .stub()
              .resolves({body: FAKE_MEETING_INFO, url: FAKE_MEETING_INFO_LOOKUP_URL}),
          };
          meeting.requiredCaptcha = null;
          meeting.destination = FAKE_DESTINATION;
          meeting.destinationType = FAKE_TYPE;

          await assert.isRejected(
            meeting.fetchMeetingInfo({
              captchaCode: FAKE_CAPTCHA_CODE,
            }),
            Error,
            'fetchMeetingInfo() called with captchaCode when captcha was not required'
          );

          assert.notCalled(meeting.attrs.meetingInfoProvider.fetchMeetingInfo);
        });

        it('fails if password is provided when not required', async () => {
          meeting.attrs.meetingInfoProvider = {
            fetchMeetingInfo: sinon
              .stub()
              .resolves({body: FAKE_MEETING_INFO, url: FAKE_MEETING_INFO_LOOKUP_URL}),
          };
          meeting.passwordStatus = PASSWORD_STATUS.NOT_REQUIRED;
          meeting.destination = FAKE_DESTINATION;
          meeting.destinationType = FAKE_TYPE;

          await assert.isRejected(
            meeting.fetchMeetingInfo({
              password: FAKE_PASSWORD,
            }),
            Error,
            'fetchMeetingInfo() called with password when password was not required'
          );

          assert.notCalled(meeting.attrs.meetingInfoProvider.fetchMeetingInfo);
        });

        it('handles meetingInfoProvider requiring password', async () => {
          meeting.destination = FAKE_DESTINATION;
          meeting.destinationType = FAKE_TYPE;
          meeting.attrs.meetingInfoProvider = {
            fetchMeetingInfo: sinon
              .stub()
              .throws(new MeetingInfoV2PasswordError(403004, FAKE_MEETING_INFO)),
          };

          await assert.isRejected(meeting.fetchMeetingInfo({sendCAevents: true}), PasswordError);

          assert.calledWith(
            meeting.attrs.meetingInfoProvider.fetchMeetingInfo,
            FAKE_DESTINATION,
            FAKE_TYPE,
            null,
            null,
            undefined,
            'locus-id',
            {},
            {
              meetingId: meeting.id,
              sendCAevents: true,
              correlationId: meeting.correlationId,
            }
          );

          assert.deepEqual(meeting.meetingInfo, FAKE_MEETING_INFO);
          assert.equal(meeting.meetingInfoFailureCode, 403004);
          assert.equal(
            meeting.meetingInfoFailureReason,
            MEETING_INFO_FAILURE_REASON.WRONG_PASSWORD
          );
          assert.equal(meeting.requiredCaptcha, null);
          assert.equal(meeting.passwordStatus, PASSWORD_STATUS.REQUIRED);
        });

        it('handles meetingInfoProvider not reach JBH', async () => {
          meeting.destination = FAKE_DESTINATION;
          meeting.destinationType = FAKE_TYPE;
          meeting.attrs.meetingInfoProvider = {
            fetchMeetingInfo: sinon
              .stub()
              .throws(new MeetingInfoV2JoinForbiddenError(403003, FAKE_MEETING_INFO)),
          };

          await assert.isRejected(
            meeting.fetchMeetingInfo({sendCAevents: true}),
            JoinForbiddenError
          );

          assert.calledWith(
            meeting.attrs.meetingInfoProvider.fetchMeetingInfo,
            FAKE_DESTINATION,
            FAKE_TYPE,
            null,
            null,
            undefined,
            'locus-id',
            {},
            {
              meetingId: meeting.id,
              sendCAevents: true,
              correlationId: meeting.correlationId,
            }
          );

          assert.deepEqual(meeting.meetingInfo, FAKE_MEETING_INFO);
          assert.equal(meeting.meetingInfoFailureCode, 403003);
          assert.equal(meeting.meetingInfoFailureReason, MEETING_INFO_FAILURE_REASON.NOT_REACH_JBH);
          assert.equal(meeting.requiredCaptcha, null);
        });

        it('handles meetingInfoProvider policy error', async () => {
          meeting.destination = FAKE_DESTINATION;
          meeting.destinationType = FAKE_TYPE;
          meeting.attrs.meetingInfoProvider = {
            fetchMeetingInfo: sinon
              .stub()
              .throws(new MeetingInfoV2PolicyError(123456, FAKE_MEETING_INFO, 'a message')),
          };

          await assert.isRejected(meeting.fetchMeetingInfo({sendCAevents: true}), PermissionError);

          assert.calledWith(
            meeting.attrs.meetingInfoProvider.fetchMeetingInfo,
            FAKE_DESTINATION,
            FAKE_TYPE,
            null,
            null,
            undefined,
            'locus-id',
            {},
            {
              meetingId: meeting.id,
              sendCAevents: true,
              correlationId: meeting.correlationId,
            }
          );

          assert.deepEqual(meeting.meetingInfo, FAKE_MEETING_INFO);
          assert.equal(meeting.meetingInfoFailureCode, 123456);
          assert.equal(meeting.meetingInfoFailureReason, MEETING_INFO_FAILURE_REASON.POLICY);
        });

        it('handles meetingInfoProvider requiring captcha because of wrong password', async () => {
          meeting.destination = FAKE_DESTINATION;
          meeting.destinationType = FAKE_TYPE;
          meeting.attrs.meetingInfoProvider = {
            fetchMeetingInfo: sinon
              .stub()
              .throws(new MeetingInfoV2CaptchaError(423005, FAKE_SDK_CAPTCHA_INFO)),
          };
          meeting.requiredCaptcha = null;

          await assert.isRejected(
            meeting.fetchMeetingInfo({
              password: 'aaa',
              sendCAevents: true,
            }),
            CaptchaError
          );

          assert.calledWith(
            meeting.attrs.meetingInfoProvider.fetchMeetingInfo,
            FAKE_DESTINATION,
            FAKE_TYPE,
            'aaa',
            null,
            undefined,
            'locus-id',
            {},
            {
              meetingId: meeting.id,
              sendCAevents: true,
              correlationId: meeting.correlationId,
            }
          );

          assert.deepEqual(meeting.meetingInfo, {});
          assert.equal(
            meeting.meetingInfoFailureReason,
            MEETING_INFO_FAILURE_REASON.WRONG_PASSWORD
          );
          assert.equal(meeting.meetingInfoFailureCode, 423005);
          assert.equal(meeting.passwordStatus, PASSWORD_STATUS.REQUIRED);
          assert.deepEqual(meeting.requiredCaptcha, {
            captchaId: FAKE_CAPTCHA_ID,
            verificationImageURL: FAKE_CAPTCHA_IMAGE_URL,
            verificationAudioURL: FAKE_CAPTCHA_AUDIO_URL,
            refreshURL: FAKE_CAPTCHA_REFRESH_URL,
          });
        });

        it('handles meetingInfoProvider requiring captcha because of wrong captcha', async () => {
          meeting.destination = FAKE_DESTINATION;
          meeting.destinationType = FAKE_TYPE;
          meeting.attrs.meetingInfoProvider = {
            fetchMeetingInfo: sinon
              .stub()
              .throws(new MeetingInfoV2CaptchaError(423005, FAKE_SDK_CAPTCHA_INFO)),
          };
          meeting.requiredCaptcha = FAKE_SDK_CAPTCHA_INFO;

          await assert.isRejected(
            meeting.fetchMeetingInfo({
              password: 'aaa',
              captchaCode: 'bbb',
              sendCAevents: true,
            }),
            CaptchaError
          );

          assert.calledWith(
            meeting.attrs.meetingInfoProvider.fetchMeetingInfo,
            FAKE_DESTINATION,
            FAKE_TYPE,
            'aaa',
            {code: 'bbb', id: FAKE_CAPTCHA_ID},
            undefined,
            'locus-id',
            {},
            {
              meetingId: meeting.id,
              sendCAevents: true,
              correlationId: meeting.correlationId,
            }
          );

          assert.deepEqual(meeting.meetingInfo, {});
          assert.equal(meeting.meetingInfoFailureReason, MEETING_INFO_FAILURE_REASON.WRONG_CAPTCHA);
          assert.equal(meeting.passwordStatus, PASSWORD_STATUS.REQUIRED);
          assert.deepEqual(meeting.requiredCaptcha, FAKE_SDK_CAPTCHA_INFO);
        });

        it('handles successful response when good password is passed', async () => {
          meeting.destination = FAKE_DESTINATION;
          meeting.destinationType = FAKE_TYPE;
          meeting.attrs.meetingInfoProvider = {
            fetchMeetingInfo: sinon.stub().resolves({
              statusCode: 200,
              body: FAKE_MEETING_INFO,
            }),
          };
          meeting.passwordStatus = PASSWORD_STATUS.REQUIRED;

          await meeting.fetchMeetingInfo({
            password: 'aaa',
            sendCAevents: true,
          });

          assert.calledWith(
            meeting.attrs.meetingInfoProvider.fetchMeetingInfo,
            FAKE_DESTINATION,
            FAKE_TYPE,
            'aaa',
            null,
            undefined,
            'locus-id',
            {},
            {
              meetingId: meeting.id,
              sendCAevents: true,
              correlationId: meeting.correlationId,
            }
          );

          assert.deepEqual(meeting.meetingInfo, {
            ...FAKE_MEETING_INFO,
            meetingLookupUrl: undefined,
          });
          assert.equal(meeting.meetingInfoFailureReason, MEETING_INFO_FAILURE_REASON.NONE);
          assert.equal(meeting.passwordStatus, PASSWORD_STATUS.VERIFIED);
          assert.equal(meeting.requiredCaptcha, null);
        });

        it('refreshes captcha when captcha was required and we received 403 error code', async () => {
          meeting.destination = FAKE_DESTINATION;
          meeting.destinationType = FAKE_TYPE;
          const refreshedCaptcha = {
            captchaID: FAKE_WBXAPPAPI_CAPTCHA_INFO.captchaID,
            verificationImageURL: FAKE_WBXAPPAPI_CAPTCHA_INFO.verificationImageURL,
            verificationAudioURL: FAKE_WBXAPPAPI_CAPTCHA_INFO.verificationAudioURL,
          };

          meeting.attrs.meetingInfoProvider = {
            fetchMeetingInfo: sinon
              .stub()
              .throws(new MeetingInfoV2PasswordError(403004, FAKE_MEETING_INFO)),
          };
          meeting.meetingRequest.refreshCaptcha = sinon.stub().returns(
            Promise.resolve({
              body: refreshedCaptcha,
            })
          );
          meeting.passwordStatus = PASSWORD_STATUS.REQUIRED;
          meeting.requiredCaptcha = FAKE_SDK_CAPTCHA_INFO;
          meeting.destination = FAKE_DESTINATION;
          meeting.destinationType = FAKE_TYPE;

          await assert.isRejected(
            meeting.fetchMeetingInfo({
              password: 'aaa',
              captchaCode: 'bbb',
              sendCAevents: true,
            })
          );

          assert.calledWith(
            meeting.attrs.meetingInfoProvider.fetchMeetingInfo,
            FAKE_DESTINATION,
            FAKE_TYPE,
            'aaa',
            {code: 'bbb', id: FAKE_CAPTCHA_ID},
            undefined,
            'locus-id',
            {},
            {
              meetingId: meeting.id,
              sendCAevents: true,
              correlationId: meeting.correlationId,
            }
          );

          assert.deepEqual(meeting.meetingInfo, FAKE_MEETING_INFO);
          assert.equal(
            meeting.meetingInfoFailureReason,
            MEETING_INFO_FAILURE_REASON.WRONG_PASSWORD
          );
          assert.equal(meeting.passwordStatus, PASSWORD_STATUS.REQUIRED);
          assert.deepEqual(meeting.requiredCaptcha, {
            captchaId: refreshedCaptcha.captchaID,
            verificationImageURL: refreshedCaptcha.verificationImageURL,
            verificationAudioURL: refreshedCaptcha.verificationAudioURL,
            refreshURL: FAKE_SDK_CAPTCHA_INFO.refreshURL, // refresh url doesn't change
          });
        });
      });

      describe('#injectMeetingInfo', () => {
        const FAKE_PASSWORD = '123456';
        const FAKE_CAPTCHA_CODE = '654321';
        const FAKE_DESTINATION = 'something@somecompany.com';
        const FAKE_TYPE = DESTINATION_TYPE.SIP_URI;
        const FAKE_INSTALLED_ORG_ID = '123456';
        const FAKE_MEETING_INFO_LOOKUP_URL = 'meetingLookupUrl';

        const FAKE_SDK_CAPTCHA_INFO = {};
        const FAKE_MEETING_INFO = {
          conversationUrl: 'some_convo_url',
          locusUrl: 'some_locus_url',
          sipUrl: 'some_sip_url', // or sipMeetingUri
          meetingNumber: '123456', // this.config.experimental.enableUnifiedMeetings
          hostId: 'some_host_id', // this.owner;
          permissionToken:
            'eyJhbGciOiJIUzI1NiJ9.eyJleHAiOiIxMjM0NTYiLCJwZXJtaXNzaW9uIjp7InVzZXJQb2xpY2llcyI6eyJhIjp0cnVlfX19.wkTk0Hp8sUlq2wi2nP4-Ym4Xb7aEUHzyXA1kzk6f0V0',
        };

        [
          {
            input: {
              meetingInfo: FAKE_MEETING_INFO,
              meetingLookupUrl: FAKE_MEETING_INFO_LOOKUP_URL,
            },
            expected: {
              meetingInfo: {
                ...FAKE_MEETING_INFO,
                meetingLookupUrl: FAKE_MEETING_INFO_LOOKUP_URL,
              },
            },
          },
          {
            input: {
              meetingInfo: undefined,
              meetingLookupUrl: FAKE_MEETING_INFO_LOOKUP_URL,
            },
            expected: {meetingInfo: null},
          },
          ,
          {
            input: {
              meetingInfo: FAKE_MEETING_INFO,
              meetingLookupUrl: undefined,
            },
            expected: {
              meetingInfo: {
                ...FAKE_MEETING_INFO,
                meetingLookupUrl: undefined,
              },
            },
          },
          ,
          {
            input: {
              meetingInfo: undefined,
              meetingLookupUrl: undefined,
            },
            expected: {meetingInfo: null},
          },
        ].forEach(({input, expected}) => {
          it(`calls meetingInfoProvider with all the right parameters and parses the result when ${JSON.stringify(
            input
          )}`, async () => {
            meeting.requiredCaptcha = FAKE_SDK_CAPTCHA_INFO;
            meeting.destination = FAKE_DESTINATION;
            meeting.destinationType = FAKE_TYPE;
            meeting.config.installedOrgID = FAKE_INSTALLED_ORG_ID;
            meeting.parseMeetingInfo = sinon.stub().returns(undefined);
            meeting.updateMeetingActions = sinon.stub().returns(undefined);

            await meeting.injectMeetingInfo(
              input.meetingInfo,
              {sendCAevents: true},
              input.meetingLookupUrl
            );

            assert.calledWith(meeting.parseMeetingInfo, input.meetingInfo, FAKE_DESTINATION);
            assert.deepEqual(meeting.meetingInfo, expected.meetingInfo);
            assert.equal(meeting.passwordStatus, PASSWORD_STATUS.NOT_REQUIRED);
            assert.equal(meeting.meetingInfoFailureReason, MEETING_INFO_FAILURE_REASON.NONE);
            assert.equal(meeting.requiredCaptcha, null);
            assert.calledThrice(TriggerProxy.trigger);
            assert.calledWith(
              TriggerProxy.trigger,
              meeting,
              {file: 'meetings', function: 'fetchMeetingInfo'},
              'meeting:meetingInfoAvailable'
            );
            assert.calledWith(meeting.updateMeetingActions);
          });
        });

        it('fails if captchaCode is provided when captcha not needed', async () => {
          meeting.attrs.meetingInfoProvider = {
            fetchMeetingInfo: sinon.stub().resolves(),
          };
          meeting.requiredCaptcha = null;
          meeting.destination = FAKE_DESTINATION;
          meeting.destinationType = FAKE_TYPE;

          await assert.isRejected(
            meeting.injectMeetingInfo(
              {},
              {
                captchaCode: FAKE_CAPTCHA_CODE,
              }
            ),
            Error,
            'injectMeetingInfo() called with captchaCode when captcha was not required'
          );

          assert.notCalled(meeting.attrs.meetingInfoProvider.fetchMeetingInfo);
          assert.calledTwice(TriggerProxy.trigger); //meetingInfoAvailable event not triggered
          assert.neverCalledWith(
            TriggerProxy.trigger,
            meeting,
            {file: 'meetings', function: 'fetchMeetingInfo'},
            'meeting:meetingInfoAvailable'
          );
        });

        it('fails if password is provided when not required', async () => {
          meeting.attrs.meetingInfoProvider = {
            fetchMeetingInfo: sinon.stub().resolves(),
          };
          meeting.passwordStatus = PASSWORD_STATUS.NOT_REQUIRED;
          meeting.destination = FAKE_DESTINATION;
          meeting.destinationType = FAKE_TYPE;

          await assert.isRejected(
            meeting.injectMeetingInfo(
              {},
              {
                password: FAKE_PASSWORD,
              }
            ),
            Error,
            'injectMeetingInfo() called with password when password was not required'
          );

          assert.notCalled(meeting.attrs.meetingInfoProvider.fetchMeetingInfo);
          assert.calledTwice(TriggerProxy.trigger); //meetingInfoAvailable event not triggered
          assert.neverCalledWith(
            TriggerProxy.trigger,
            meeting,
            {file: 'meetings', function: 'fetchMeetingInfo'},
            'meeting:meetingInfoAvailable'
          );
        });

        it('should clean the fetch meeting info timeout', async () => {
          meeting.fetchMeetingInfoTimeoutId = 42; // pending delayed request

          await meeting.injectMeetingInfo(FAKE_MEETING_INFO, {
            sendCAevents: true,
          });

          assert.equal(meeting.fetchMeetingInfoTimeoutId, undefined);
        });

        it('handles MeetingInfoV2JoinWebinarError webinar need registration', async () => {
          meeting.destination = FAKE_DESTINATION;
          meeting.destinationType = FAKE_TYPE;
          meeting.attrs.meetingInfoProvider = {
            fetchMeetingInfo: sinon
              .stub()
              .throws(new MeetingInfoV2JoinWebinarError(403021, FAKE_MEETING_INFO, 'a message')),
          };

          await assert.isRejected(meeting.fetchMeetingInfo({sendCAevents: true}), JoinWebinarError);

          assert.deepEqual(meeting.meetingInfo, FAKE_MEETING_INFO);
          assert.equal(
            meeting.meetingInfoFailureReason,
            MEETING_INFO_FAILURE_REASON.WEBINAR_REGISTRATION
          );
        });

        it('handles MeetingInfoV2JoinWebinarError webinar need join with webcast', async () => {
          meeting.destination = FAKE_DESTINATION;
          meeting.destinationType = FAKE_TYPE;
          meeting.attrs.meetingInfoProvider = {
            fetchMeetingInfo: sinon
              .stub()
              .throws(new MeetingInfoV2JoinWebinarError(403026, FAKE_MEETING_INFO, 'a message')),
          };

          await assert.isRejected(meeting.fetchMeetingInfo({sendCAevents: true}), JoinWebinarError);

          assert.deepEqual(meeting.meetingInfo, FAKE_MEETING_INFO);
          assert.equal(
            meeting.meetingInfoFailureReason,
            MEETING_INFO_FAILURE_REASON.NEED_JOIN_WITH_WEBCAST
          );
        });

        it('handles MeetingInfoV2JoinWebinarError webinar need registrationId', async () => {
          meeting.destination = FAKE_DESTINATION;
          meeting.destinationType = FAKE_TYPE;
          meeting.attrs.meetingInfoProvider = {
            fetchMeetingInfo: sinon
              .stub()
              .throws(new MeetingInfoV2JoinWebinarError(403037, FAKE_MEETING_INFO, 'a message')),
          };

          await assert.isRejected(meeting.fetchMeetingInfo({sendCAevents: true}), JoinWebinarError);

          assert.deepEqual(meeting.meetingInfo, FAKE_MEETING_INFO);
          assert.equal(
            meeting.meetingInfoFailureReason,
            MEETING_INFO_FAILURE_REASON.WEBINAR_NEED_REGISTRATION_ID
          );
        });
      });

      describe('#refreshPermissionToken', () => {
        const FAKE_MEETING_INFO = {
          conversationUrl: 'some_convo_url',
          locusUrl: 'some_locus_url',
          sipUrl: 'some_sip_url',
          meetingNumber: '123456',
          hostId: 'some_host_id',
          permissionToken:
            'eyJhbGciOiJIUzI1NiJ9.eyJleHAiOiIxMjM0NTYiLCJwZXJtaXNzaW9uIjp7InVzZXJQb2xpY2llcyI6eyJhIjp0cnVlfX19.wkTk0Hp8sUlq2wi2nP4-Ym4Xb7aEUHzyXA1kzk6f0V0',
        };
        const FAKE_MEETING_INFO_LOOKUP_URL = 'meetingLookupUrl';
        const FAKE_PERMISSION_TOKEN = {someField: 'some value'};
        const FAKE_TIMESTAMPS = {timeLeft: 13, expiryTime: 123456, currentTime: 123478};

        beforeEach(() => {
          meeting.locusId = 'locus-id';
          meeting.id = 'meeting-id';
          meeting.config.installedOrgID = 'fake-installed-org-id';
          meeting.meetingInfo.permissionToken = FAKE_PERMISSION_TOKEN;
          meeting.destination = 'meeting-destination';
          meeting.destinationType = 'meeting-destination-type';
          meeting.updateMeetingActions = sinon.stub().returns(undefined);

          meeting.meetingInfoExtraParams = {
            extraParam1: 'value1',
          };
          meeting.attrs.meetingInfoProvider = {
            fetchMeetingInfo: sinon
              .stub()
              .resolves({body: FAKE_MEETING_INFO, url: FAKE_MEETING_INFO_LOOKUP_URL}),
          };
        });

        it('resolves without doing anything if there is no permission token', async () => {
          meeting.meetingInfo.permissionToken = undefined;

          await meeting.refreshPermissionToken();

          assert.notCalled(meeting.attrs.meetingInfoProvider.fetchMeetingInfo);
          assert.notCalled(Metrics.sendBehavioralMetric);
        });

        it('calls meetingInfoProvider.fetchMeetingInfo() with the right params', async () => {
          meeting.getPermissionTokenExpiryInfo = sinon.stub().returns(FAKE_TIMESTAMPS);
          await meeting.refreshPermissionToken('fake reason');

          assert.calledOnceWithExactly(
            meeting.attrs.meetingInfoProvider.fetchMeetingInfo,
            'meeting-destination',
            'meeting-destination-type',
            null,
            null,
            'fake-installed-org-id',
            'locus-id',
            {extraParam1: 'value1', permissionToken: FAKE_PERMISSION_TOKEN},
            {
              meetingId: meeting.id,
              sendCAevents: true,
              correlationId: meeting.correlationId,
            },
            null,
            null,
            null
          );
          assert.deepEqual(meeting.meetingInfo, {
            ...FAKE_MEETING_INFO,
            meetingLookupUrl: FAKE_MEETING_INFO_LOOKUP_URL,
          });
          assert.equal(meeting.meetingInfoFailureReason, MEETING_INFO_FAILURE_REASON.NONE);
          assert.equal(meeting.requiredCaptcha, null);
          assert.equal(meeting.passwordStatus, PASSWORD_STATUS.NOT_REQUIRED);

          assert.calledWith(
            TriggerProxy.trigger,
            meeting,
            {file: 'meetings', function: 'fetchMeetingInfo'},
            'meeting:meetingInfoAvailable'
          );
          assert.calledWith(meeting.updateMeetingActions);

          assert.calledWith(
            Metrics.sendBehavioralMetric,
            BEHAVIORAL_METRICS.PERMISSION_TOKEN_REFRESH,
            {
              correlationId: meeting.correlationId,
              timeLeft: FAKE_TIMESTAMPS.timeLeft,
              expiryTime: FAKE_TIMESTAMPS.expiryTime,
              currentTime: FAKE_TIMESTAMPS.currentTime,
              reason: 'fake reason',
              destinationType: 'meeting-destination-type',
            }
          );
        });

        it('calls meetingInfoProvider.fetchMeetingInfo() with the right params when getPermissionTokenExpiryInfo returns undefined', async () => {
          meeting.getPermissionTokenExpiryInfo = sinon.stub().returns(undefined);
          await meeting.refreshPermissionToken('fake reason');

          assert.calledOnceWithExactly(
            meeting.attrs.meetingInfoProvider.fetchMeetingInfo,
            'meeting-destination',
            'meeting-destination-type',
            null,
            null,
            'fake-installed-org-id',
            'locus-id',
            {extraParam1: 'value1', permissionToken: FAKE_PERMISSION_TOKEN},
            {
              meetingId: meeting.id,
              sendCAevents: true,
              correlationId: meeting.correlationId,
            },
            null,
            null,
            null
          );
          assert.deepEqual(meeting.meetingInfo, {
            ...FAKE_MEETING_INFO,
            meetingLookupUrl: FAKE_MEETING_INFO_LOOKUP_URL,
          });
          assert.equal(meeting.meetingInfoFailureReason, MEETING_INFO_FAILURE_REASON.NONE);
          assert.equal(meeting.requiredCaptcha, null);
          assert.equal(meeting.passwordStatus, PASSWORD_STATUS.NOT_REQUIRED);

          assert.calledWith(
            TriggerProxy.trigger,
            meeting,
            {file: 'meetings', function: 'fetchMeetingInfo'},
            'meeting:meetingInfoAvailable'
          );
          assert.calledWith(meeting.updateMeetingActions);

          assert.calledWith(
            Metrics.sendBehavioralMetric,
            BEHAVIORAL_METRICS.PERMISSION_TOKEN_REFRESH,
            {
              correlationId: meeting.correlationId,
              timeLeft: undefined,
              expiryTime: undefined,
              currentTime: undefined,
              reason: 'fake reason',
              destinationType: 'meeting-destination-type',
            }
          );
        });

        it('calls meetingInfoProvider.fetchMeetingInfo() with the right params when we are starting an instant space meeting', async () => {
          meeting.getPermissionTokenExpiryInfo = sinon.stub().returns(FAKE_TIMESTAMPS);
          meeting.destination = 'some-convo-url';
          meeting.destinationType = 'CONVERSATION_URL';
          meeting.config.experimental = {enableAdhocMeetings: true};
          meeting.meetingInfo.meetingJoinUrl = 'meeting-join-url';
          meeting.webex.meetings.preferredWebexSite = 'preferredWebexSite';

          await meeting.refreshPermissionToken('some reason');

          assert.calledOnceWithExactly(
            meeting.attrs.meetingInfoProvider.fetchMeetingInfo,
            'meeting-join-url',
            'MEETING_LINK',
            null,
            null,
            'fake-installed-org-id',
            'locus-id',
            {
              extraParam1: 'value1',
              permissionToken: FAKE_PERMISSION_TOKEN,
            },
            {
              meetingId: meeting.id,
              sendCAevents: true,
              correlationId: meeting.correlationId,
            },
            null,
            null,
            null
          );
          assert.deepEqual(meeting.meetingInfo, {
            ...FAKE_MEETING_INFO,
            meetingLookupUrl: FAKE_MEETING_INFO_LOOKUP_URL,
          });
          assert.equal(meeting.meetingInfoFailureReason, MEETING_INFO_FAILURE_REASON.NONE);
          assert.equal(meeting.requiredCaptcha, null);
          assert.equal(meeting.passwordStatus, PASSWORD_STATUS.NOT_REQUIRED);

          assert.calledWith(
            TriggerProxy.trigger,
            meeting,
            {file: 'meetings', function: 'fetchMeetingInfo'},
            'meeting:meetingInfoAvailable'
          );
          assert.calledWith(meeting.updateMeetingActions);

          assert.calledWith(
            Metrics.sendBehavioralMetric,
            BEHAVIORAL_METRICS.PERMISSION_TOKEN_REFRESH,
            {
              correlationId: meeting.correlationId,
              timeLeft: FAKE_TIMESTAMPS.timeLeft,
              expiryTime: FAKE_TIMESTAMPS.expiryTime,
              currentTime: FAKE_TIMESTAMPS.currentTime,
              reason: 'some reason',
              destinationType: 'MEETING_LINK',
            }
          );
        });

        it('throws PermissionError if policy error is encountered', async () => {
          meeting.attrs.meetingInfoProvider = {
            fetchMeetingInfo: sinon
              .stub()
              .throws(new MeetingInfoV2PolicyError(123456, FAKE_MEETING_INFO, 'a message')),
          };

          await assert.isRejected(meeting.refreshPermissionToken());

          assert.calledOnce(meeting.attrs.meetingInfoProvider.fetchMeetingInfo);
          assert.deepEqual(meeting.meetingInfo, {
            ...FAKE_MEETING_INFO,
          });
          assert.equal(meeting.meetingInfoFailureCode, 123456);
          assert.equal(meeting.meetingInfoFailureReason, MEETING_INFO_FAILURE_REASON.POLICY);
          assert.calledWith(meeting.updateMeetingActions);

          assert.calledWith(
            Metrics.sendBehavioralMetric,
            BEHAVIORAL_METRICS.PERMISSION_TOKEN_REFRESH_ERROR,
            {
              correlationId: meeting.correlationId,
              reason:
                'Not allowed to execute the function, some properties on server, or local client state do not allow you to complete this action.',
              stack: sinon.match.any,
            }
          );
        });

        it('throws PasswordError if password is required', async () => {
          meeting.attrs.meetingInfoProvider = {
            fetchMeetingInfo: sinon
              .stub()
              .throws(new MeetingInfoV2PasswordError(403004, FAKE_MEETING_INFO)),
          };

          await assert.isRejected(meeting.refreshPermissionToken());

          assert.calledOnce(meeting.attrs.meetingInfoProvider.fetchMeetingInfo);
          assert.deepEqual(meeting.meetingInfo, {
            ...FAKE_MEETING_INFO,
          });
          assert.equal(
            meeting.meetingInfoFailureReason,
            MEETING_INFO_FAILURE_REASON.WRONG_PASSWORD
          );
          assert.equal(meeting.requiredCaptcha, null);
          assert.equal(meeting.passwordStatus, PASSWORD_STATUS.REQUIRED);
          assert.calledWith(meeting.updateMeetingActions);

          assert.calledWith(
            Metrics.sendBehavioralMetric,
            BEHAVIORAL_METRICS.PERMISSION_TOKEN_REFRESH_ERROR,
            {
              correlationId: meeting.correlationId,
              reason: 'Password is required, please use verifyPassword()',
              stack: sinon.match.any,
            }
          );
        });

        it('throws CaptchaError if captcha is required', async () => {
          const FAKE_SDK_CAPTCHA_INFO = {
            captchaId: 'FAKE_CAPTCHA_ID',
            verificationImageURL: 'FAKE_CAPTCHA_IMAGE_URL',
            verificationAudioURL: 'FAKE_CAPTCHA_AUDIO_URL',
            refreshURL: 'FAKE_CAPTCHA_REFRESH_URL',
          };
          meeting.attrs.meetingInfoProvider = {
            fetchMeetingInfo: sinon
              .stub()
              .throws(new MeetingInfoV2CaptchaError(423005, FAKE_SDK_CAPTCHA_INFO)),
          };

          await assert.isRejected(meeting.refreshPermissionToken());

          assert.calledOnce(meeting.attrs.meetingInfoProvider.fetchMeetingInfo);
          assert.equal(
            meeting.meetingInfoFailureReason,
            MEETING_INFO_FAILURE_REASON.WRONG_PASSWORD
          );
          assert.equal(meeting.requiredCaptcha, FAKE_SDK_CAPTCHA_INFO);
          assert.equal(meeting.passwordStatus, PASSWORD_STATUS.REQUIRED);
          assert.calledWith(meeting.updateMeetingActions);

          assert.calledWith(
            Metrics.sendBehavioralMetric,
            BEHAVIORAL_METRICS.PERMISSION_TOKEN_REFRESH_ERROR,
            {
              correlationId: meeting.correlationId,
              reason: 'Captcha is required.',
              stack: sinon.match.any,
            }
          );
        });
      });

      describe('#refreshCaptcha', () => {
        it('fails if no captcha required', async () => {
          assert.isRejected(meeting.refreshCaptcha(), Error);
        });
        it('sends correct request to captcha service refresh url', async () => {
          const REFRESH_URL =
            'https://something.webex.com/captchaservice/v1/captchas/refresh?blablabla=something&captchaID=xxx';
          const EXPECTED_REFRESH_URL =
            'https://something.webex.com/captchaservice/v1/captchas/refresh?blablabla=something&captchaID=xxx&siteFullName=something.webex.com';

          const FAKE_SDK_CAPTCHA_INFO = {
            captchaId: 'some id',
            verificationImageURL: 'some image url',
            verificationAudioURL: 'some audio url',
            refreshURL: REFRESH_URL,
          };

          const FAKE_REFRESHED_CAPTCHA = {
            captchaID: 'some id',
            verificationImageURL: 'some image url',
            verificationAudioURL: 'some audio url',
          };

          // setup the meeting so that a captcha is required
          meeting.attrs.meetingInfoProvider = {
            fetchMeetingInfo: sinon
              .stub()
              .throws(new MeetingInfoV2CaptchaError(423005, FAKE_SDK_CAPTCHA_INFO)),
          };

          await assert.isRejected(
            meeting.fetchMeetingInfo({
              password: '',
            }),
            CaptchaError
          );

          assert.deepEqual(meeting.requiredCaptcha, FAKE_SDK_CAPTCHA_INFO);
          meeting.meetingRequest.refreshCaptcha = sinon
            .stub()
            .returns(Promise.resolve({body: FAKE_REFRESHED_CAPTCHA}));

          // test the captcha refresh
          await meeting.refreshCaptcha();

          assert.calledWith(meeting.meetingRequest.refreshCaptcha, {
            captchaRefreshUrl: EXPECTED_REFRESH_URL,
            captchaId: FAKE_SDK_CAPTCHA_INFO.captchaId,
          });

          assert.deepEqual(meeting.requiredCaptcha, {
            captchaId: FAKE_REFRESHED_CAPTCHA.captchaID,
            verificationImageURL: FAKE_REFRESHED_CAPTCHA.verificationImageURL,
            verificationAudioURL: FAKE_REFRESHED_CAPTCHA.verificationAudioURL,
            refreshURL: FAKE_SDK_CAPTCHA_INFO.refreshURL, // refresh url doesn't change
          });
        });
      });

      describe('#verifyPassword', () => {
        it('calls fetchMeetingInfo() with the passed password and captcha code', async () => {
          // simulate successful case
          meeting.fetchMeetingInfo = sinon.stub().resolves();
          const result = await meeting.verifyPassword('password', 'captcha id');

          assert(Metrics.sendBehavioralMetric.calledOnce);
          assert.calledWith(
            Metrics.sendBehavioralMetric,
            BEHAVIORAL_METRICS.VERIFY_PASSWORD_SUCCESS
          );
          assert.equal(result.isPasswordValid, true);
          assert.equal(result.requiredCaptcha, null);
          assert.equal(result.failureReason, MEETING_INFO_FAILURE_REASON.NONE);
          assert.calledWith(meeting.fetchMeetingInfo, {
            password: 'password',
            captchaCode: 'captcha id',
            sendCAevents: false,
          });
        });
        it('handles PasswordError returned by fetchMeetingInfo', async () => {
          meeting.fetchMeetingInfo = sinon.stub().callsFake(() => {
            meeting.meetingInfoFailureReason = MEETING_INFO_FAILURE_REASON.WRONG_PASSWORD;

            return Promise.reject(new PasswordError());
          });
          const result = await meeting.verifyPassword('password', 'captcha id');

          assert.equal(result.isPasswordValid, false);
          assert.equal(result.requiredCaptcha, null);
          assert.equal(result.failureReason, MEETING_INFO_FAILURE_REASON.WRONG_PASSWORD);
        });
        it('handles CaptchaError returned by fetchMeetingInfo', async () => {
          const FAKE_CAPTCHA = {captchaId: 'some catcha id...'};

          meeting.fetchMeetingInfo = sinon.stub().callsFake(() => {
            meeting.meetingInfoFailureReason = MEETING_INFO_FAILURE_REASON.WRONG_CAPTCHA;
            meeting.requiredCaptcha = FAKE_CAPTCHA;

            return Promise.reject(new CaptchaError());
          });
          const result = await meeting.verifyPassword('password', 'captcha id');

          assert.equal(result.isPasswordValid, false);
          assert.deepEqual(result.requiredCaptcha, FAKE_CAPTCHA);
          assert.equal(result.failureReason, MEETING_INFO_FAILURE_REASON.WRONG_CAPTCHA);
        });
      });

      describe('#mediaNegotiatedEvent', () => {
        it('should have #mediaNegotiatedEvent', () => {
          assert.exists(meeting.mediaNegotiatedEvent);
        });
        beforeEach(() => {
          meeting.config.experimental = {enableMediaNegotiatedEvent: true};
        });

        it('should trigger `MEDIA_NEGOTIATED`', () => {
          meeting.mediaNegotiatedEvent();

          assert.calledWith(
            TriggerProxy.trigger,
            sinon.match.instanceOf(Meeting),
            {file: 'meeting/index', function: 'mediaNegotiatedEvent'},
            'media:negotiated'
          );
        });
      });

      describe('#postMetrics', () => {
        it('should have #postMetrics', () => {
          assert.exists(meeting.postMetrics);
        });

        it('should trigger `submitClientEvent`', async () => {
          await meeting.postMetrics('client.call.leave');
          console.log({s: webex.internal.newMetrics.submitClientEvent.getCall(0).args[0]});
          assert.calledWithMatch(webex.internal.newMetrics.submitClientEvent, {
            name: 'client.call.leave',
            options: {meetingId: meeting.id},
          });
        });
      });

      describe('#endMeeting for all', () => {
        let sandbox;

        it('should have #endMeetingForAll', () => {
          assert.exists(meeting.endMeetingForAll);
        });

        it('should reject if meeting is already ended', async () => {
          await meeting.endMeetingForAll().catch((err) => {
            assert.instanceOf(err, MeetingNotActiveError);
          });
        });
        beforeEach(() => {
          sandbox = sinon.createSandbox();
          meeting.meetingFiniteStateMachine.ring();
          meeting.meetingFiniteStateMachine.join();
          meeting.meetingRequest.endMeetingForAll = sinon
            .stub()
            .returns(Promise.resolve({body: 'test'}));
          meeting.locusInfo.onFullLocus = sinon.stub().returns(true);
          meeting.cleanupLocalStreams = sinon.stub().returns(Promise.resolve());
          meeting.closeRemoteStream = sinon.stub().returns(Promise.resolve());
          sandbox.stub(meeting, 'closeRemoteStreams').returns(Promise.resolve());
          meeting.closePeerConnections = sinon.stub().returns(Promise.resolve());
          meeting.unsetRemoteStreams = sinon.stub();
          meeting.statsAnalyzer = {stopAnalyzer: sinon.stub().resolves()};
          meeting.unsetPeerConnections = sinon.stub().returns(true);
          meeting.logger.error = sinon.stub().returns(true);
          meeting.clearMeetingData = sinon.stub().callsFake(async () => {
            meeting.audio = null;
            meeting.video = null;
          });
          meeting.transcription = {};
          meeting.stopTranscription = sinon.stub();

          meeting.annotation.deregisterEvents = sinon.stub();
          webex.internal.llm.off = sinon.stub();
          webex.internal.mercury.off = sinon.stub();
          meeting.mercuryOnlineHandler = sinon.stub();
          meeting.mercuryOfflineHandler = sinon.stub();

          // A meeting needs to be joined to end
          meeting.meetingState = 'ACTIVE';
          meeting.state = 'JOINED';
        });
        afterEach(() => {
          sandbox.restore();
          sandbox = null;
        });
        it('should end the meeting for all and return promise', async () => {
          const endMeetingForAll = meeting.endMeetingForAll();

          assert.exists(endMeetingForAll.then);
          await endMeetingForAll;
          assert.calledOnce(meeting?.meetingRequest?.endMeetingForAll);
          assert.calledOnce(meeting?.cleanupLocalStreams);
          assert.calledOnce(meeting?.closeRemoteStreams);
          assert.calledOnce(meeting?.closePeerConnections);
          assert.calledOnce(meeting?.unsetRemoteStreams);
          assert.calledOnce(meeting?.unsetPeerConnections);
          assert.calledOnce(meeting?.clearMeetingData);
        });

        it('stops listening for LLM/Mercury and tears down transcription and annotation before calling Locus /end', async () => {
          const onlineHandler = meeting.mercuryOnlineHandler;
          const offlineHandler = meeting.mercuryOfflineHandler;
          meeting.areVoiceaEventsSetup = true;

          const llmChannel = createMockLLMChannel();

          meeting.llmChannel = llmChannel;

          await meeting.endMeetingForAll();

          // All llm/mercury consumers (direct listeners, voicea transcription,
          // annotation) must be detached before the /end request so that
          // in-flight events do not trigger unnecessary Locus syncs
          // (per Locus team recommendation).
          assert.callOrder(
            llmChannel.off,
            webex.internal.mercury.off,
            meeting.stopTranscription,
            meeting.annotation.deregisterEvents,
            meeting.meetingRequest.endMeetingForAll
          );
          assert.calledWithExactly(
            llmChannel.off,
            'event:relay.event',
            meeting.processRelayEvent
          );
          assert.calledWithExactly(
            llmChannel.off,
            LOCUS_LLM_EVENT,
            meeting.processLocusLLMEvent
          );
          assert.calledWithExactly(webex.internal.mercury.off, ONLINE, onlineHandler);
          assert.calledWithExactly(webex.internal.mercury.off, OFFLINE, offlineHandler);
          assert.isUndefined(meeting.mercuryOnlineHandler);
          assert.isUndefined(meeting.mercuryOfflineHandler);
          assert.calledOnceWithExactly(meeting.stopTranscription);
          assert.calledOnceWithExactly(meeting.annotation.deregisterEvents);
        });

        it('tears down llm/mercury/transcription/annotation even when /end rejects', async () => {
          const onlineHandler = meeting.mercuryOnlineHandler;
          const offlineHandler = meeting.mercuryOfflineHandler;
          meeting.areVoiceaEventsSetup = true;
          meeting.meetingRequest.endMeetingForAll = sinon
            .stub()
            .returns(Promise.reject(new Error('end failed')));

          const llmChannel = createMockLLMChannel();

          meeting.llmChannel = llmChannel;

          await meeting.endMeetingForAll().catch(() => {});

          assert.calledWithExactly(
            llmChannel.off,
            'event:relay.event',
            meeting.processRelayEvent
          );
          assert.calledWithExactly(
            llmChannel.off,
            LOCUS_LLM_EVENT,
            meeting.processLocusLLMEvent
          );
          assert.calledWithExactly(webex.internal.mercury.off, ONLINE, onlineHandler);
          assert.calledWithExactly(webex.internal.mercury.off, OFFLINE, offlineHandler);
          assert.calledOnceWithExactly(meeting.stopTranscription);
          assert.calledOnceWithExactly(meeting.annotation.deregisterEvents);
        });
      });

      describe('LLM recovery during departure', () => {
        const locusUrl = 'https://locus.example.com/meetings/meeting';
        const mainUrl = 'https://llm.example.com/datachannels/main';
        const practiceUrl = 'https://llm.example.com/datachannels/practice';
        const departureActions = [
          {action: 'leave', request: 'leaveMeeting'},
          {action: 'endMeetingForAll', request: 'endMeetingForAll'},
        ];

        const setupJoinedPracticeSession = ({main, practice}) => {
          meeting.meetingState = 'ACTIVE';
          meeting.joinedWith = {state: 'JOINED'};
          meeting.meetingFiniteStateMachine.ring();
          meeting.meetingFiniteStateMachine.join();
          meeting.config.enableAutomaticLLM = true;
          meeting.locusUrl = locusUrl;
          meeting.locusInfo = {
            url: locusUrl,
            info: {datachannelUrl: mainUrl, practiceSessionDatachannelUrl: practiceUrl},
            syncAllHashTreeDatasets: sinon.stub(),
          };
          meeting.llmChannel = main;
          meeting.webinar._practiceSessionLLMChannel = practice;
          meeting.webinar._practiceSessionLLMChannelSelected = true;
          meeting.webinar._practiceSessionRegistrationRecoveries = new Map();
          meeting.webinar.selfIsPanelist = true;
          meeting.webinar.practiceSessionEnabled = true;
          sinon.stub(meeting.webinar, 'getValidatedWebinarMeeting').returns(meeting);
        };

        const stubLLMTransport = () => {
          webex.config.llm = {
            ...webex.config.llm,
            backoffTimeReset: 1,
            backoffTimeMax: 4,
            maxRetries: 10,
          };
          webex.internal.device.registered = true;
          webex.internal.services.isValidHost = sinon.stub().returns(true);
          webex.credentials.getUserToken = sinon.stub().resolves('synthetic-socket-token');
          const open = sinon.stub(Socket.prototype, 'open').callsFake(function openSocket(url) {
            Object.defineProperty(this, 'url', {value: url, configurable: true});

            return Promise.resolve();
          });
          sinon.stub(Socket.prototype, 'close').callsFake(function closeSocket(event) {
            this.emit('close', event);

            return Promise.resolve();
          });

          return open;
        };

        const createChannel = (registrationRecovery) => {
          const assignment = {
            body: {
              webSocketUrl: 'wss://llm.example.com/registrations/assignment-a',
              binding: 'original-binding',
            },
          };
          const channel = new LLM({parent: webex}, {enableFailover: true, registrationRecovery});
          const post = sinon.stub().resolves(assignment);

          sinon.stub(channel, '_prepareUrl').callsFake(async (url) => url);
          sinon.stub(channel, 'isDataChannelTokenEnabled').resolves(false);
          sinon.stub(channel, 'request').callsFake((options) => {
            options.onRequestDispatch?.();

            return post();
          });

          return {channel, registrationRecovery, post};
        };

        const registrationState = (datachannelUrl, overrides = {}) => ({
          datachannelUrl,
          lookupNotBefore: 0,
          registrationRetry: 'available',
          ...overrides,
        });

        departureActions.forEach(({action, request}) => {
          it(`cancels queued and in-flight recovery while ${action} waits for Locus`, async () => {
            const open = stubLLMTransport();
            const locusReply = new Defer();
            const practiceToken = new Defer();
            const mainDisconnect = new Defer();
            const close = {code: 4404, reason: 'Registration not found'};
            const main = createChannel(registrationState(mainUrl));
            const practice = createChannel(registrationState(practiceUrl));
            const initial = Promise.all([
              main.channel.registerAndConnect(locusUrl, mainUrl),
              practice.channel.registerAndConnect(locusUrl, practiceUrl),
            ]);

            await fakeClock.tickAsync(20);
            assert.calledTwice(open);
            await initial;

            let practiceSignal;

            practice.channel.request.onSecondCall().callsFake(async (options) => {
              practiceSignal = options.signal;
              await practiceToken.promise;
              options.onRequestDispatch();

              return practice.post();
            });

            main.registrationRecovery.lookupNotBefore = Date.now() + 60_000;
            main.channel.getSocket().emit('close', close);
            practice.channel.getSocket().emit('close', close);
            await fakeClock.tickAsync(20);
            assert.calledOnce(main.post);
            assert.calledTwice(practice.channel.request);
            assert.exists(practiceSignal);

            setupJoinedPracticeSession({main: main.channel, practice: practice.channel});
            webex.internal.llm.createChannel = sinon.stub();
            meeting.meetingRequest[request] = sinon.stub().returns(locusReply.promise);
            sinon.stub(MeetingUtil, 'cleanUp').resolves();

            const disconnectMain = main.channel.disconnect.bind(main.channel);

            sinon.stub(main.channel, 'disconnect').callsFake(async (options) => {
              await disconnectMain(options);
              await mainDisconnect.promise;
            });
            const complete = meeting[action]();

            try {
              assert.calledOnce(main.channel.disconnect);
              assert.calledOnce(meeting.meetingRequest[request]);
              assert.isTrue(practiceSignal.aborted);

              practiceToken.resolve();
              await fakeClock.tickAsync(120_000);
              await meeting.updateLLMConnection();
              await meeting.webinar.updatePSDataChannel();

              assert.calledOnce(main.post);
              assert.calledOnce(practice.post);
              assert.calledTwice(open);
              assert.notCalled(webex.internal.llm.createChannel);
            } finally {
              mainDisconnect.resolve();
              practiceToken.resolve();
              locusReply.resolve();
              await complete;
            }

            assert.calledOnce(main.channel.disconnect);
            await meeting.updateLLMConnection();
            await meeting.webinar.updatePSDataChannel();
            assert.notCalled(webex.internal.llm.createChannel);
          });

          it(`resumes both channels after a rejected ${action} without restarting the main cooldown`, async () => {
            const open = stubLLMTransport();
            const locusReply = new Defer();
            const mainDisconnect = new Defer();
            const oldMain = createMockLLMChannel({
              disconnect: sinon.stub().returns(mainDisconnect.promise),
            });
            const oldPractice = createMockLLMChannel();
            const deadline = Date.now() + 60_000;
            const main = createChannel(registrationState(mainUrl, {lookupNotBefore: deadline}));
            const practice = createChannel(registrationState(practiceUrl));
            const error = new Error('Locus denied departure');

            setupJoinedPracticeSession({main: oldMain, practice: oldPractice});
            meeting.llmRegistrationRecoveries.set(mainUrl, main.registrationRecovery);
            meeting.webinar._practiceSessionRegistrationRecoveries.set(
              practiceUrl,
              practice.registrationRecovery
            );
            webex.internal.llm.createChannel.onFirstCall().returns(main.channel);
            webex.internal.llm.createChannel.onSecondCall().returns(practice.channel);
            meeting.meetingRequest[request] = sinon.stub().returns(locusReply.promise);

            const departure = meeting[action]().catch((departureError) => departureError);

            assert.calledOnce(oldMain.disconnect);
            assert.calledOnce(oldPractice.disconnect);
            locusReply.reject(error);
            await fakeClock.tickAsync(20_000);
            assert.isTrue(meeting.isLLMRecoveryStopped);
            assert.notCalled(webex.internal.llm.createChannel);

            mainDisconnect.resolve();
            await fakeClock.tickAsync(20);

            assert.isFalse(meeting.isLLMRecoveryStopped);
            const [mainCreation, practiceCreation] = webex.internal.llm.createChannel.args;

            assert.strictEqual(mainCreation[0].registrationRecovery, main.registrationRecovery);
            assert.strictEqual(
              practiceCreation[0].registrationRecovery,
              practice.registrationRecovery
            );
            assert.notCalled(main.post);
            assert.calledOnce(practice.post);
            assert.calledOnce(open);

            await fakeClock.tickAsync(30_000);
            assert.notCalled(main.post);
            assert.strictEqual(main.registrationRecovery.lookupNotBefore, deadline);
            assert.strictEqual(await departure, error);
          });

          it(`keeps stopped registrations stopped after a rejected ${action}`, async () => {
            setupJoinedPracticeSession({
              main: createMockLLMChannel(),
              practice: createMockLLMChannel(),
            });
            const main = createChannel(registrationState(mainUrl, {registrationRetry: 'stopped'}));
            const practice = createChannel(
              registrationState(practiceUrl, {registrationRetry: 'stopped'})
            );
            const error = new Error('Locus denied departure');

            meeting.llmRegistrationRecoveries.set(mainUrl, main.registrationRecovery);
            meeting.webinar._practiceSessionRegistrationRecoveries.set(
              practiceUrl,
              practice.registrationRecovery
            );
            webex.internal.llm.createChannel.onFirstCall().returns(main.channel);
            webex.internal.llm.createChannel.onSecondCall().returns(practice.channel);
            meeting.meetingRequest[request] = sinon.stub().rejects(error);

            const departure = meeting[action]().catch((departureError) => departureError);

            await fakeClock.tickAsync(60_001);
            assert.strictEqual(await departure, error);
            assert.isFalse(meeting.isLLMRecoveryStopped);
            assert.calledTwice(webex.internal.llm.createChannel);
            assert.isTrue(main.channel.isRegistrationRetryStopped());
            assert.isTrue(practice.channel.isRegistrationRetryStopped());
            assert.notCalled(main.post);
            assert.notCalled(practice.post);
          });

          it(`does not resume after Locus accepts ${action} but local cleanup fails`, async () => {
            setupJoinedPracticeSession({
              main: createMockLLMChannel(),
              practice: createMockLLMChannel(),
            });
            meeting.llmRegistrationRecoveries.set(mainUrl, registrationState(mainUrl));
            meeting.webinar._practiceSessionRegistrationRecoveries.set(
              practiceUrl,
              registrationState(practiceUrl)
            );
            const error = new Error('Local cleanup failed');

            meeting.meetingRequest[request] = sinon.stub().resolves();
            sinon.stub(meeting, 'closeRemoteStreams').rejects(error);

            const departure = meeting[action]().catch((departureError) => departureError);

            await fakeClock.tickAsync(0);
            assert.strictEqual(await departure, error);
            assert.calledOnce(meeting.closeRemoteStreams);
            assert.isTrue(meeting.isLLMRecoveryStopped);
            assert.isFalse(meeting.llmRegistrationRecoveries.has(mainUrl));
            assert.isFalse(meeting.webinar._practiceSessionRegistrationRecoveries.has(practiceUrl));
            assert.notCalled(webex.internal.llm.createChannel);
          });
        });

        [false, true].forEach((urlChanges) => {
          it(`restores captions and listeners after leave rejects with ${
            urlChanges ? 'a new' : 'the same'
          } Data Channel URL`, async () => {
            const locusReply = new Defer();
            const error = new Error('Locus denied departure');
            const oldToken = 'original-synthetic-token';
            const currentMainUrl = urlChanges ? `${mainUrl}-replacement` : mainUrl;
            const newMain = createMockLLMChannel();
            const newPractice = createMockLLMChannel();
            const voicea = webex.internal.voicea.createChannel();

            setupJoinedPracticeSession({
              main: createMockLLMChannel({
                getDatachannelUrl: sinon.stub().returns(mainUrl),
                getDatachannelToken: sinon.stub().returns(oldToken),
              }),
              practice: createMockLLMChannel(),
            });
            meeting.setMercuryListener();
            meeting.annotation.locusUrlUpdate(locusUrl);
            sinon.spy(meeting, 'setMercuryListener');
            sinon.spy(meeting.annotation, 'locusUrlUpdate');
            meeting.areVoiceaEventsSetup = true;
            meeting.transcription.languageOptions.currentSpokenLanguage = 'fr';
            meeting.voiceaChannel = voicea;
            voicea.getCaptionRestoreOptions = sinon.stub().returns({languageCode: 'fr'});
            voicea.isLLMConnected = sinon.stub().returns(true);
            meeting.meetingRequest.leaveMeeting = sinon.stub().returns(locusReply.promise);
            webex.internal.llm.createChannel.onFirstCall().returns(newMain);
            webex.internal.llm.createChannel.onSecondCall().returns(newPractice);

            const departure = meeting.leave().catch((departureError) => departureError);

            assert.notCalled(voicea.turnOnCaptions);
            meeting.locusInfo.info.datachannelUrl = currentMainUrl;
            locusReply.reject(error);
            await fakeClock.tickAsync(0);

            assert.strictEqual(await departure, error);
            assert.calledOnceWithExactly(meeting.setMercuryListener);
            assert.calledOnceWithExactly(meeting.annotation.locusUrlUpdate, locusUrl);
            assert.calledOnceWithExactly(voicea.getCaptionRestoreOptions, 'fr');
            assert.calledOnceWithExactly(
              newMain.registerAndConnect,
              locusUrl,
              currentMainUrl,
              urlChanges ? undefined : oldToken
            );
            assert.calledOnceWithExactly(voicea.switchLLMChannel, newPractice);
            assert.calledOnceWithExactly(voicea.turnOnCaptions, 'fr');
          });
        });

        it('restores the acknowledged spoken language after a late Voicea announcement and repeated rejected leaves', async () => {
          const error = new Error('Locus denied departure');
          const relay = new EventEmitter();
          const firstReplacementRelay = new EventEmitter();
          const createPractice = (binding, emitter = new EventEmitter()) =>
            createMockLLMChannel({
              isConnected: sinon.stub().returns(true),
              getLocusUrl: sinon.stub().returns(locusUrl),
              getBinding: sinon.stub().returns(binding),
              getSocket: sinon.stub().returns({send: sinon.stub()}),
              isDataChannelTokenEnabled: sinon.stub().resolves(true),
              on: emitter.on.bind(emitter),
              off: emitter.off.bind(emitter),
            });
          const originalPractice = createPractice('original-binding', relay);
          const request = sinon.stub().resolves();
          const voicea = new VoiceaChannel(originalPractice, request);

          setupJoinedPracticeSession({main: createMockLLMChannel(), practice: originalPractice});
          meeting.voiceaChannel = voicea;
          sinon.stub(meeting, 'isTranscriptionSupported').returns(true);
          sinon.stub(meeting, 'getCurUserType').returns('host');
          meeting.meetingRequest.leaveMeeting = sinon.stub().rejects(error);
          webex.internal.llm.createChannel.onFirstCall().returns(createMockLLMChannel());
          webex.internal.llm.createChannel
            .onSecondCall()
            .returns(createPractice('first-replacement-binding', firstReplacementRelay));
          webex.internal.llm.createChannel.onThirdCall().returns(createMockLLMChannel());
          webex.internal.llm.createChannel
            .onCall(3)
            .returns(createPractice('second-replacement-binding'));

          await meeting.startTranscription({spokenLanguage: 'en'});
          assert.strictEqual(await meeting.setSpokenLanguage('fr'), 'fr');
          const announcement = {
            sequenceNumber: 4,
            headers: {from: 'voicea-service'},
            data: {
              relayType: 'voicea.annc',
              voiceaPayload: {ASR: {spoken_languages: ['en', 'fr']}},
            },
          };
          relay.emit('event:relay.event', announcement);

          const expectedCaptionRequest = {
            method: 'PUT',
            url: `${locusUrl}/controls/`,
            body: {transcribe: {caption: true}, languageCode: 'fr'},
          };
          const verifyRejectedLeave = async () => {
            const departure = meeting.leave().catch((departureError) => departureError);

            await fakeClock.tickAsync(0);

            assert.strictEqual(await departure, error);
            assert.calledWithExactly(request.lastCall, expectedCaptionRequest);
          };

          await verifyRejectedLeave();
          assert.calledThrice(request);
          firstReplacementRelay.emit('event:relay.event', announcement);
          assert.strictEqual(meeting.transcription.languageOptions.currentSpokenLanguage, 'fr');

          await verifyRejectedLeave();
          assert.callCount(request, 4);
        });

        it('restores an in-flight caption enable on the replacement channel after leave rejects', async () => {
          const captionReply = new Defer();
          const leaveReply = new Defer();
          const error = new Error('Locus denied departure');
          const originalSocket = {send: sinon.stub()};
          const replacementSocket = {send: sinon.stub()};
          const originalPractice = createMockLLMChannel({
            isConnected: sinon.stub().returns(true),
            getLocusUrl: sinon.stub().returns(locusUrl),
            getBinding: sinon.stub().returns('original-binding'),
            getSocket: sinon.stub().returns(originalSocket),
          });
          const replacementPractice = createMockLLMChannel({
            isConnected: sinon.stub().returns(true),
            getLocusUrl: sinon.stub().returns(locusUrl),
            getBinding: sinon.stub().returns('replacement-binding'),
            getSocket: sinon.stub().returns(replacementSocket),
            isDataChannelTokenEnabled: sinon.stub().resolves(true),
          });
          const requestCaption = sinon.stub().resolves();
          requestCaption.onFirstCall().returns(captionReply.promise);
          const voicea = new VoiceaChannel(originalPractice, requestCaption);
          const request = {
            method: 'PUT',
            url: `${locusUrl}/controls/`,
            body: {transcribe: {caption: true}, languageCode: 'fr'},
          };

          setupJoinedPracticeSession({main: createMockLLMChannel(), practice: originalPractice});
          meeting.locusInfo.controls = {transcribe: {transcribing: false}};
          meeting.voiceaChannel = voicea;
          meeting.meetingRequest.leaveMeeting = sinon.stub().returns(leaveReply.promise);
          webex.internal.llm.createChannel.onFirstCall().returns(createMockLLMChannel());
          webex.internal.llm.createChannel.onSecondCall().returns(replacementPractice);

          const startingCaptions = meeting.startTranscription({spokenLanguage: 'fr'});
          assert.calledOnceWithExactly(requestCaption, request);
          assert.isFalse(voicea.getKeepTranscriptionSubscribed());

          const departure = meeting.leave().catch((departureError) => departureError);
          captionReply.resolve();
          await startingCaptions;
          assert.notCalled(originalSocket.send);

          leaveReply.reject(error);
          await fakeClock.tickAsync(0);

          assert.strictEqual(await departure, error);
          assert.calledTwice(requestCaption);
          assert.alwaysCalledWithExactly(requestCaption, request);
          assert.isTrue(meeting.areVoiceaEventsSetup);
          assert.isTrue(voicea.getKeepTranscriptionSubscribed());
          assert.calledTwice(replacementSocket.send);
          assert.calledWithMatch(replacementSocket.send, {
            type: 'subchannelSubscriptionRequest',
            data: {subscribe: ['transcription']},
          });
        });

        it('keeps captions detached while leave waits for the native socket close', async () => {
          stubLLMTransport();
          const {channel: practice} = createChannel(registrationState(practiceUrl));
          const connecting = practice.registerAndConnect(locusUrl, practiceUrl);

          await fakeClock.tickAsync(20);
          await connecting;

          const nativeClose = new Defer();
          const locusReply = new Defer();
          const captionRequest = sinon.stub().resolves();
          const voicea = new VoiceaChannel(practice, captionRequest);
          const locusEvents = new EventEmitter();

          Socket.prototype.close.callsFake(async function closeSocket(event) {
            await nativeClose.promise;
            this.emit('close', event);
          });
          setupJoinedPracticeSession({main: createMockLLMChannel(), practice});
          meeting.locusInfo = Object.assign(locusEvents, meeting.locusInfo);
          meeting.setupLocusControlsListener();
          meeting.voiceaChannel = voicea;
          meeting.setUpVoiceaListeners();
          meeting.transcription.languageOptions.currentSpokenLanguage = 'fr';
          meeting.meetingRequest.leaveMeeting = sinon.stub().returns(locusReply.promise);
          sinon.stub(MeetingUtil, 'cleanUp').resolves();

          const departure = meeting.leave();

          try {
            assert.isTrue(practice.isConnected());
            assert.isUndefined(practice.getLocusUrl());
            assert.isFalse(meeting.areVoiceaEventsSetup);
            assert.strictEqual(meeting.transcription.languageOptions.currentSpokenLanguage, 'fr');
            locusEvents.emit(LOCUSINFO.EVENTS.CONTROLS_MEETING_TRANSCRIBE_UPDATED, {
              transcribing: true,
            });
            await meeting.startTranscription();

            assert.notCalled(captionRequest);
            assert.strictEqual(voicea.listenerCount(VOICEAEVENTS.CAPTIONS_TURNED_ON), 0);
            assert.isFalse(meeting.areVoiceaEventsSetup);
          } finally {
            locusReply.resolve();
            nativeClose.resolve();
            await departure;
          }

          assert.isUndefined(meeting.voiceaChannel);
          assert.isFalse(meeting.areVoiceaEventsSetup);
          assert.strictEqual(meeting.transcription.languageOptions.currentSpokenLanguage, 'en');
        });

        it('does not resume after every departure rejects if Locus shows the participant left', async () => {
          const locusReply = new Defer();
          const error = new Error('Leave request failed after Locus removed the participant');

          setupJoinedPracticeSession({
            main: createMockLLMChannel(),
            practice: createMockLLMChannel(),
          });
          meeting.meetingRequest.leaveMeeting = sinon.stub().returns(locusReply.promise);

          const departure = meeting.leave().catch((departureError) => departureError);

          meeting.joinedWith = {state: 'LEFT'};
          locusReply.reject(error);
          await fakeClock.tickAsync(0);

          assert.strictEqual(await departure, error);
          assert.notCalled(webex.internal.llm.createChannel);
        });

        [true, false].forEach((acceptsFirst) => {
          it(`keeps recovery stopped when overlapping departure ${
            acceptsFirst ? 'accepts' : 'rejects'
          } first`, async () => {
            const locusLeave = new Defer();
            const locusEnd = new Defer();
            const error = new Error('Locus rejected end request');
            const main = createMockLLMChannel();
            const practice = createMockLLMChannel();

            setupJoinedPracticeSession({main, practice});
            meeting.meetingRequest.leaveMeeting = sinon.stub().returns(locusLeave.promise);
            meeting.meetingRequest.endMeetingForAll = sinon.stub().returns(locusEnd.promise);
            sinon.stub(MeetingUtil, 'cleanUp').resolves();

            const leave = meeting.leave();
            const end = meeting.endMeetingForAll().catch((departureError) => departureError);

            if (acceptsFirst) locusLeave.resolve();
            else locusEnd.reject(error);
            await fakeClock.tickAsync(0);
            assert.isTrue(meeting.isLLMRecoveryStopped);
            assert.notCalled(webex.internal.llm.createChannel);

            if (acceptsFirst) locusEnd.reject(error);
            else locusLeave.resolve();
            await fakeClock.tickAsync(0);
            await leave;
            assert.strictEqual(await end, error);
            assert.calledOnce(main.disconnect);
            assert.calledOnce(practice.disconnect);
            assert.isTrue(meeting.isLLMRecoveryStopped);
            assert.notCalled(webex.internal.llm.createChannel);
          });
        });

        [
          {acceptsEnd: true, endCompletesFirst: true},
          {acceptsEnd: true, endCompletesFirst: false},
          {acceptsEnd: false, endCompletesFirst: true},
          {acceptsEnd: false, endCompletesFirst: false},
        ].forEach(({acceptsEnd, endCompletesFirst}) => {
          it(`reconciles rejoin when a newer end ${acceptsEnd ? 'succeeds' : 'fails'} ${
            endCompletesFirst ? 'before' : 'after'
          } the join response`, async () => {
            const main = createMockLLMChannel();
            const practice = createMockLLMChannel();
            const newMain = createMockLLMChannel({isConnected: sinon.stub().returns(true)});
            const newPractice = createMockLLMChannel();
            const joinRequestStarted = new Defer();
            const locusJoin = new Defer();
            const locusEnd = new Defer();
            const endError = new Error('Locus rejected end request');
            const joinSettled = sinon.spy();

            setupJoinedPracticeSession({main, practice});
            meeting.meetingRequest.leaveMeeting = sinon.stub().resolves();
            meeting.meetingRequest.endMeetingForAll = sinon.stub().returns(locusEnd.promise);
            sinon.stub(MeetingUtil, 'cleanUp').resolves();
            await meeting.leave();

            // Other participants can keep the meeting active after this device leaves.
            meeting.locusInfo.parsedLocus = {self: {state: 'LEFT'}};
            meeting.joinedWith = {state: 'LEFT'};
            webex.meetings.registered = true;
            sinon.stub(meeting, 'checkAndRefreshPermissionToken').resolves();
            sinon.spy(meeting, 'setLocus');
            sinon.stub(meeting, 'setupLocusMediaRequest');
            meeting.locusInfo.initialSetup = sinon.stub().callsFake(({locus}) => {
              meeting.locusInfo.parsedLocus = {self: {state: locus.self.state}};
              meeting.joinedWith = {state: locus.self.state};
            });
            webex.meetings.reachability.getClientMediaPreferences = sinon.stub().resolves({});
            meeting.meetingRequest.joinMeeting = sinon.stub().callsFake(() => {
              joinRequestStarted.resolve();

              return locusJoin.promise;
            });
            webex.internal.llm.createChannel.onFirstCall().returns(newMain);
            webex.internal.llm.createChannel.onSecondCall().returns(newPractice);

            const rejoin = meeting
              .join()
              .catch((error) => error)
              .then((result) => {
                joinSettled();

                return result;
              });

            await joinRequestStarted.promise;
            const newerEnd = meeting.endMeetingForAll().catch((error) => error);
            const settleEnd = async () => {
              if (acceptsEnd) locusEnd.resolve();
              else locusEnd.reject(endError);

              assert.strictEqual(await newerEnd, acceptsEnd ? undefined : endError);
            };
            const joinLocus = {
              url: locusUrl,
              self: {
                id: 'self',
                state: 'JOINED',
                datachannelToken: 'new-main-token',
                practiceSessionDatachannelToken: 'new-practice-token',
              },
            };

            assert.calledOnce(meeting.meetingRequest.endMeetingForAll);
            if (endCompletesFirst) await settleEnd();
            locusJoin.resolve({headers: {}, body: {locus: joinLocus, mediaConnections: []}});
            await fakeClock.tickAsync(0);

            if (!endCompletesFirst) {
              assert.notCalled(joinSettled);
              assert.notCalled(meeting.setLocus);
              assert.isTrue(meeting.isLLMRecoveryStopped);
              assert.notCalled(webex.internal.llm.createChannel);
              await settleEnd();
            }
            const rejoinOutcome = await rejoin;
            await fakeClock.tickAsync(0);

            assert.calledOnce(main.disconnect);
            assert.calledOnce(practice.disconnect);
            if (acceptsEnd) {
              assert.instanceOf(rejoinOutcome, Error);
              assert.equal(rejoinOutcome.name, 'JoinSupersededError');
              assert.strictEqual(meeting.meetingFiniteStateMachine.state, 'ENDED');
              assert.isTrue(meeting.isLLMRecoveryStopped);
              assert.notCalled(meeting.setLocus);
              assert.notCalled(meeting.setupLocusMediaRequest);
              assert.notCalled(webex.internal.llm.createChannel);
            } else {
              assert.strictEqual(rejoinOutcome.locus, joinLocus);
              assert.strictEqual(meeting.meetingFiniteStateMachine.state, 'JOINED');
              assert.isFalse(meeting.isLLMRecoveryStopped);
              assert.calledOnce(meeting.setLocus);
              assert.calledOnceWithExactly(meeting.setupLocusMediaRequest);
              assert.calledOnceWithExactly(
                newMain.registerAndConnect,
                locusUrl,
                mainUrl,
                'new-main-token'
              );
              assert.calledOnceWithExactly(
                newPractice.registerAndConnect,
                locusUrl,
                practiceUrl,
                'new-practice-token'
              );
            }
          });
        });

        const verifyJoinWithMediaCancellation = async (joinFailsBeforeEnd) => {
          const joinRequestStarted = new Defer();
          const locusJoin = new Defer();
          const locusEnd = new Defer();
          const main = createMockLLMChannel();
          const practice = createMockLLMChannel();
          const joinSettled = sinon.spy();

          setupJoinedPracticeSession({main, practice});
          // The end response can precede the Locus event that marks this participant as LEFT.
          meeting.locusInfo.parsedLocus = {self: {state: 'JOINED'}};
          meeting.locusInfo.suspendDestroyMeeting = sinon.stub();
          webex.meetings.registered = true;
          webex.meetings.reachability.getClientMediaPreferences = sinon.stub().resolves({});
          webex.meetings.reachability.getReachabilityReportToAttachToRoap = sinon
            .stub()
            .resolves({});
          sinon.stub(WebCapabilities, 'supportsRTCPeerConnection').returns(CapabilityState.CAPABLE);
          sinon.stub(meeting, 'checkAndRefreshPermissionToken').resolves();
          sinon.stub(meeting.roap, 'generateTurnDiscoveryRequestMessage').resolves({
            roapMessage: {id: 'turn-discovery'},
          });
          sinon.stub(meeting.roap, 'handleTurnDiscoveryHttpResponse').resolves({});
          sinon.stub(meeting.roap, 'abortTurnDiscovery');
          sinon.stub(meeting, 'addMediaInternal').resolves();
          sinon.spy(meeting, 'setLocus');
          sinon.stub(meeting, 'setupLocusMediaRequest');
          sinon.stub(MeetingUtil, 'cleanUp').resolves();
          meeting.meetingRequest.endMeetingForAll = sinon.stub().returns(locusEnd.promise);
          meeting.meetingRequest.joinMeeting = sinon.stub().callsFake(() => {
            joinRequestStarted.resolve();

            return locusJoin.promise;
          });

          const joinWithMedia = meeting
            .joinWithMedia({mediaOptions: {allowMediaInLobby: true}})
            .catch((error) => error)
            .then((result) => {
              joinSettled();

              return result;
            });
          await joinRequestStarted.promise;
          const deduplicatedJoin = meeting.join().catch((error) => error);
          const ending = meeting.endMeetingForAll();

          if (joinFailsBeforeEnd) {
            locusJoin.reject(new Error('Locus rejected the stale join'));
            await fakeClock.tickAsync(0);
            assert.calledOnce(meeting.meetingRequest.joinMeeting);
            assert.notCalled(joinSettled);
          }
          locusEnd.resolve();
          await ending;
          if (!joinFailsBeforeEnd) {
            locusJoin.resolve({
              headers: {},
              body: {locus: {url: locusUrl, self: {state: 'JOINED'}}, mediaConnections: []},
            });
          }

          const [mediaOutcome, deduplicatedOutcome] = await Promise.all([
            joinWithMedia,
            deduplicatedJoin,
          ]);

          assert.instanceOf(mediaOutcome, Error);
          assert.equal(mediaOutcome.name, 'JoinSupersededError');
          assert.strictEqual(mediaOutcome, deduplicatedOutcome);
          assert.strictEqual(meeting.meetingFiniteStateMachine.state, 'ENDED');
          assert.isTrue(meeting.isLLMRecoveryStopped);
          assert.calledOnce(meeting.meetingRequest.joinMeeting);
          assert.notCalled(meeting.setLocus);
          assert.notCalled(meeting.setupLocusMediaRequest);
          assert.notCalled(meeting.roap.handleTurnDiscoveryHttpResponse);
          assert.notCalled(meeting.addMediaInternal);
          assert.notCalled(webex.internal.llm.createChannel);
          assert.calledOnce(meeting.roap.abortTurnDiscovery);
          assert.deepEqual(meeting.locusInfo.suspendDestroyMeeting.args, [[true], [false]]);
          assert.isUndefined(meeting.deferJoin);
        };

        it('cancels joinWithMedia and deduplicated join callers after a newer end succeeds', async () => {
          await verifyJoinWithMediaCancellation(false);
        });

        it('waits for a newer end before handling an earlier joinWithMedia request failure', async () => {
          await verifyJoinWithMediaCancellation(true);
        });

        const verifyRejoinWithSharedDepartureCleanup = async (acceptsEnd) => {
          const leaveCleaning = new Defer();
          const leaveCleanup = new Defer();
          const joinStarted = new Defer();
          const joinReply = new Defer();
          const endReply = new Defer();
          const main = createMockLLMChannel();
          const practice = createMockLLMChannel();
          const newMain = createMockLLMChannel({isConnected: sinon.stub().returns(true)});
          const newPractice = createMockLLMChannel();
          const endError = new Error('Locus rejected the newer end');
          const joinLocus = {
            url: locusUrl,
            self: {
              state: 'JOINED',
              datachannelToken: 'new-main-token',
              practiceSessionDatachannelToken: 'new-practice-token',
            },
          };

          setupJoinedPracticeSession({main, practice});
          meeting.locusInfo.parsedLocus = {self: {state: 'JOINED'}};
          meeting.locusInfo.initialSetup = sinon.stub();
          meeting.locusInfo.suspendDestroyMeeting = sinon.stub();
          webex.meetings.registered = true;
          webex.meetings.reachability.getClientMediaPreferences = sinon.stub().resolves({});
          sinon.stub(WebCapabilities, 'supportsRTCPeerConnection').returns(CapabilityState.CAPABLE);
          const closeRemoteStreams = sinon.stub(meeting, 'closeRemoteStreams').resolves();
          closeRemoteStreams.onFirstCall().callsFake(() => {
            leaveCleaning.resolve();

            return leaveCleanup.promise;
          });
          sinon.stub(meeting, 'closePeerConnections').resolves();
          sinon.stub(meeting, 'checkAndRefreshPermissionToken').resolves();
          sinon.stub(meeting.roap, 'generateTurnDiscoveryRequestMessage').resolves({});
          sinon.stub(meeting.roap, 'abortTurnDiscovery');
          sinon.stub(meeting, 'addMediaInternal').resolves();
          sinon.spy(meeting, 'setLocus');
          sinon.stub(meeting, 'setupLocusMediaRequest');
          meeting.meetingRequest.leaveMeeting = sinon.stub().resolves();
          meeting.meetingRequest.endMeetingForAll = sinon.stub().returns(endReply.promise);
          meeting.meetingRequest.joinMeeting = sinon.stub().callsFake(() => {
            joinStarted.resolve();

            return joinReply.promise;
          });
          webex.internal.llm.createChannel.onFirstCall().returns(newMain);
          webex.internal.llm.createChannel.onSecondCall().returns(newPractice);

          const leaving = meeting.leave();
          await Promise.race([leaveCleaning.promise, leaving]);

          try {
            const rejoin = meeting
              .joinWithMedia({mediaOptions: {allowMediaInLobby: true}})
              .catch((error) => error);
            await joinStarted.promise;
            const ending = meeting.endMeetingForAll().catch((error) => error);

            joinReply.resolve({
              headers: {},
              body: {locus: joinLocus, mediaConnections: []},
            });
            await fakeClock.tickAsync(0);
            assert.notCalled(meeting.setLocus);
            assert.notCalled(meeting.addMediaInternal);

            if (acceptsEnd) {
              endReply.resolve();
              await ending;
            } else {
              leaveCleanup.resolve();
              await leaving;
              endReply.reject(endError);
              assert.strictEqual(await ending, endError);
            }
            const outcome = await rejoin;
            await fakeClock.tickAsync(0);

            if (acceptsEnd) {
              assert.instanceOf(outcome, Error);
              assert.equal(outcome.name, 'JoinSupersededError');
              assert.notCalled(meeting.setLocus);
              assert.notCalled(meeting.setupLocusMediaRequest);
              assert.notCalled(meeting.addMediaInternal);
              assert.notCalled(webex.internal.llm.createChannel);
            } else {
              assert.strictEqual(outcome.join.locus, joinLocus);
              assert.calledOnce(meeting.setLocus);
              assert.calledOnce(meeting.setupLocusMediaRequest);
              assert.calledOnce(meeting.addMediaInternal);
              assert.calledOnceWithExactly(
                newMain.registerAndConnect,
                locusUrl,
                mainUrl,
                'new-main-token'
              );
              assert.calledOnceWithExactly(
                newPractice.registerAndConnect,
                locusUrl,
                practiceUrl,
                'new-practice-token'
              );
            }

            assert.calledOnce(meeting.meetingRequest.joinMeeting);
            assert.calledOnce(main.disconnect);
            assert.calledOnce(practice.disconnect);
          } finally {
            endReply.resolve();
            leaveCleanup.resolve();
            await leaving;
          }

          assert.strictEqual(meeting.meetingFiniteStateMachine.state, acceptsEnd ? 'ENDED' : 'JOINED');
        };

        it('cancels a rejoin for a newer accepted end while previous leave cleanup is pending', async () => {
          await verifyRejoinWithSharedDepartureCleanup(true);
        });

        it('resumes a rejoin when a newer end rejects after previous leave cleanup finishes', async () => {
          await verifyRejoinWithSharedDepartureCleanup(false);
        });

        it('does not send a join after TURN discovery when a newer end succeeds', async () => {
          const turnStarted = new Defer();
          const turnDiscovery = new Defer();
          const locusEnd = new Defer();

          setupJoinedPracticeSession({
            main: createMockLLMChannel(),
            practice: createMockLLMChannel(),
          });
          meeting.locusInfo.parsedLocus = {self: {state: 'JOINED'}};
          meeting.locusInfo.suspendDestroyMeeting = sinon.stub();
          webex.meetings.registered = true;
          sinon.stub(WebCapabilities, 'supportsRTCPeerConnection').returns(CapabilityState.CAPABLE);
          sinon.stub(meeting.roap, 'generateTurnDiscoveryRequestMessage').callsFake(() => {
            turnStarted.resolve();

            return turnDiscovery.promise;
          });
          sinon.stub(meeting.roap, 'abortTurnDiscovery');
          sinon.stub(meeting, 'addMediaInternal').resolves();
          sinon.stub(MeetingUtil, 'cleanUp').resolves();
          meeting.meetingRequest.endMeetingForAll = sinon.stub().returns(locusEnd.promise);
          meeting.meetingRequest.joinMeeting = sinon.stub().resolves({
            headers: {},
            body: {locus: {url: locusUrl, self: {state: 'JOINED'}}, mediaConnections: []},
          });

          const joinWithMedia = meeting
            .joinWithMedia({mediaOptions: {allowMediaInLobby: true}})
            .catch((error) => error);
          await turnStarted.promise;
          const ending = meeting.endMeetingForAll();
          turnDiscovery.resolve({});
          await fakeClock.tickAsync(0);
          assert.notCalled(meeting.meetingRequest.joinMeeting);

          locusEnd.resolve();
          await ending;

          const outcome = await joinWithMedia;

          assert.instanceOf(outcome, Error);
          assert.equal(outcome.name, 'JoinSupersededError');
          assert.strictEqual(meeting.meetingFiniteStateMachine.state, 'ENDED');
          assert.isTrue(meeting.isLLMRecoveryStopped);
          assert.notCalled(meeting.meetingRequest.joinMeeting);
          assert.notCalled(meeting.addMediaInternal);
          assert.calledOnce(meeting.roap.abortTurnDiscovery);
          assert.deepEqual(meeting.locusInfo.suspendDestroyMeeting.args, [[true], [false]]);
        });

        it('allows new main and practice registrations after a subsequent successful join', async () => {
          const oldChannel = createMockLLMChannel();
          const newMainChannel = createMockLLMChannel({isConnected: sinon.stub().returns(true)});
          const newPracticeChannel = createMockLLMChannel();

          meeting.joinedWith = {state: 'JOINED'};
          meeting.llmChannel = oldChannel;
          meeting.locusInfo = {
            url: 'locus-url',
            info: {
              datachannelUrl: 'new-main-url',
              practiceSessionDatachannelUrl: 'new-practice-url',
            },
            syncAllHashTreeDatasets: sinon.stub(),
          };
          sinon.stub(MeetingUtil, 'leaveMeeting').resolves();
          await meeting.leave();

          assert.isTrue(meeting.isLLMRecoveryStopped);
          assert.calledOnce(oldChannel.disconnect);

          const join = {
            locus: {
              self: {
                datachannelToken: 'new-main-token',
                practiceSessionDatachannelToken: 'new-practice-token',
              },
            },
          };

          webex.meetings.registered = true;
          meeting.config.enableAutomaticLLM = true;
          meeting.webinar.selfIsPanelist = true;
          meeting.webinar.practiceSessionEnabled = true;
          sinon.stub(meeting.webinar, 'getValidatedWebinarMeeting').returns(meeting);
          sinon.stub(MeetingUtil, 'joinMeetingOptions').resolves(join);
          sinon.stub(meeting, 'checkAndRefreshPermissionToken').resolves();
          sinon.stub(meeting, 'setupLocusMediaRequest');
          webex.internal.llm.createChannel.onFirstCall().returns(newMainChannel);
          webex.internal.llm.createChannel.onSecondCall().returns(newPracticeChannel);

          assert.strictEqual(await meeting.join(), join);
          await fakeClock.tickAsync(0);

          assert.isFalse(meeting.isLLMRecoveryStopped);
          assert.calledOnceWithExactly(
            newMainChannel.registerAndConnect,
            'locus-url',
            'new-main-url',
            'new-main-token'
          );
          assert.calledOnceWithExactly(
            newPracticeChannel.registerAndConnect,
            'locus-url',
            'new-practice-url',
            'new-practice-token'
          );
        });
      });

      describe('#moveTo', () => {
        let sandbox;

        beforeEach(() => {
          sandbox = sinon.createSandbox();
          meeting.statsAnalyzer = {
            stopAnalyzer: sinon.stub().returns(Promise.resolve()),
          };

          meeting.reconnectionManager = {
            cleanUp: sinon.stub(),
          };

          meeting.cleanupLocalStreams = sinon.stub();
          meeting.closeRemoteStreams = sinon.stub().returns(Promise.resolve());
          meeting.closePeerConnections = sinon.stub().returns(Promise.resolve());
          meeting.unsetRemoteStreams = sinon.stub();
          meeting.unsetPeerConnections = sinon.stub();
          meeting.addMedia = sinon.stub().returns(Promise.resolve());
          meeting.mediaProperties.setMediaDirection = sinon.stub();

          sandbox
            .stub(MeetingUtil, 'joinMeeting')
            .returns(
              Promise.resolve(MeetingUtil.parseLocusJoin({body: {locus, mediaConnections: []}}))
            );
        });

        afterEach(() => {
          sandbox.restore();
          sandbox = null;
        });

        it('should throw an error if resourceId not passed', async () => {
          try {
            await meeting.moveTo();
          } catch (err) {
            assert.instanceOf(err, ParameterError);
            assert.equal(err.sdkMessage, 'Cannot move call without a resourceId.');
          }
        });

        it('should submitClientEvent on moveTo ', async () => {
          await meeting.moveTo('resourceId');
          assert.calledWithMatch(webex.internal.newMetrics.submitClientEvent, {
            name: 'client.media.capabilities',
            payload: {
              mediaCapabilities: {
                rx: {
                  audio: false,
                  share: true,
                  share_audio: false,
                  video: false,
                  whiteboard: false,
                },
                tx: {
                  audio: false,
                  share: false,
                  share_audio: false,
                  video: false,
                  whiteboard: false,
                },
              },
            },
            options: {meetingId: meeting.id},
          });
          assert.calledWithMatch(webex.internal.newMetrics.submitClientEvent, {
            name: 'client.call.move-media',
            options: {meetingId: meeting.id},
          });
        });

        it('should call `MeetingUtil.joinMeetingOptions` with resourceId', async () => {
          sinon.spy(MeetingUtil, 'joinMeetingOptions');
          await meeting.moveTo('resourceId');

          assert.calledWith(MeetingUtil.joinMeetingOptions, meeting, {
            resourceId: 'resourceId',
            moveToResource: true,
          });
        });

        it('should cleanup on moveTo & addMedia after', async () => {
          await meeting.moveTo('resourceId');

          assert.equal(meeting.isMoveToInProgress, true);

          await meeting.locusInfo.emitScoped(
            {
              file: 'locus-info',
              function: 'updateSelf',
            },
            'SELF_OBSERVING'
          );

          // Verify that the event handler behaves as expected
          expect(meeting.statsAnalyzer.stopAnalyzer.calledOnce).to.be.true;
          expect(meeting.closeRemoteStreams.calledOnce).to.be.true;
          await testUtils.flushPromises();
          expect(meeting.closePeerConnections.calledOnce).to.be.true;
          await testUtils.flushPromises();
          expect(meeting.cleanupLocalStreams.calledOnce).to.be.true;
          expect(meeting.unsetRemoteStreams.calledOnce).to.be.true;
          expect(meeting.unsetPeerConnections.calledOnce).to.be.true;
          expect(meeting.reconnectionManager.cleanUp.calledOnce).to.be.true;
          expect(meeting.mediaProperties.setMediaDirection.calledOnce).to.be.true;
          expect(
            meeting.addMedia.calledOnceWithExactly({
              audioEnabled: false,
              videoEnabled: false,
              shareVideoEnabled: true,
            })
          ).to.be.true;
          await testUtils.flushPromises();
          assert.equal(meeting.isMoveToInProgress, false);
        });

        it('should throw an error if moveTo call fails', async () => {
          MeetingUtil.joinMeeting = sinon.stub().returns(Promise.reject());
          try {
            await meeting.moveTo('resourceId');
          } catch {
            assert.equal(meeting.isMoveToInProgress, false);
            assert.calledOnce(Metrics.sendBehavioralMetric);
            assert.calledWith(Metrics.sendBehavioralMetric, BEHAVIORAL_METRICS.MOVE_TO_FAILURE, {
              correlation_id: meeting.correlationId,
              locus_id: meeting.locusUrl.split('/').pop(),
              reason: sinon.match.any,
              stack: sinon.match.any,
            });
          }
          Metrics.sendBehavioralMetric.reset();
          meeting.reconnectionManager.reconnectMedia = sinon.stub().returns(Promise.reject());
          try {
            await meeting.moveTo('resourceId');

            await meeting.locusInfo.emitScoped(
              {
                file: 'locus-info',
                function: 'updateSelf',
              },
              'SELF_OBSERVING'
            );
          } catch {
            assert.equal(meeting.isMoveToInProgress, false);
            assert.calledOnce(Metrics.sendBehavioralMetric);
            assert.calledWith(Metrics.sendBehavioralMetric, BEHAVIORAL_METRICS.MOVE_TO_FAILURE, {
              correlation_id: meeting.correlationId,
              locus_id: meeting.locusUrl.split('/').pop(),
              reason: sinon.match.any,
              stack: sinon.match.any,
            });
          }
        });
      });

      describe('#moveFrom', () => {
        let sandbox;

        beforeEach(() => {
          sandbox = sinon.createSandbox();
          sandbox
            .stub(MeetingUtil, 'joinMeeting')
            .returns(
              Promise.resolve(MeetingUtil.parseLocusJoin({body: {locus, mediaConnections: []}}))
            );
          sandbox.stub(MeetingUtil, 'leaveMeeting').returns(Promise.resolve());
        });

        afterEach(() => {
          sandbox.restore();
          sandbox = null;
        });

        it('should throw an error if resourceId not passed', async () => {
          try {
            await meeting.moveFrom();
          } catch (err) {
            assert.instanceOf(err, ParameterError);

            assert.equal(err.sdkMessage, 'Cannot move call without a resourceId.');
          }
        });

        it('should submitClientEvent on moveFrom ', async () => {
          await meeting.moveFrom('resourceId');

          assert.calledWithMatch(webex.internal.newMetrics.submitClientEvent, {
            name: 'client.call.move-media',
            options: {meetingId: meeting.id},
          });
        });

        it('should call `MeetingUtil.joinMeetingOptions` with resourceId', async () => {
          sinon.spy(MeetingUtil, 'joinMeetingOptions');
          await meeting.moveFrom('resourceId');

          assert.calledWith(MeetingUtil.joinMeetingOptions, meeting);
          assert.calledWith(MeetingUtil.leaveMeeting, meeting, {
            resourceId: 'resourceId',
            correlationId: meeting.correlationId,
            moveMeeting: true,
          });

          assert.calledOnce(Metrics.sendBehavioralMetric);
          assert.calledWith(Metrics.sendBehavioralMetric, BEHAVIORAL_METRICS.MOVE_FROM_SUCCESS);
        });

        it('should throw an error if moveFrom call fails', async () => {
          MeetingUtil.joinMeeting = sinon.stub().returns(Promise.reject());
          try {
            await meeting.moveFrom('resourceId');
          } catch {
            assert.calledOnce(Metrics.sendBehavioralMetric);
            assert.calledWith(Metrics.sendBehavioralMetric, BEHAVIORAL_METRICS.MOVE_FROM_FAILURE, {
              correlation_id: meeting.correlationId,
              locus_id: meeting.locusUrl.split('/').pop(),
              reason: sinon.match.any,
              stack: sinon.match.any,
            });
          }
        });
      });

      describe('#setCorrelationId', () => {
        it('should set the correlationId and return undefined', () => {
          assert.equal(meeting.correlationId, correlationId);
          assert.deepEqual(meeting.callStateForMetrics, {correlationId, sessionCorrelationId: ''});
          meeting.setCorrelationId(uuid1);
          assert.equal(meeting.correlationId, uuid1);
          assert.deepEqual(meeting.callStateForMetrics, {
            correlationId: uuid1,
            sessionCorrelationId: '',
          });
        });
      });

      describe('#setIsoLocalClientMeetingJoinTime', () => {
        it('should fallback to system clock ISO string when given an undefined value', () => {
          const currentSystemTime = new Date().toISOString();
          meeting.isoLocalClientMeetingJoinTime = undefined;
          assert.equal(meeting.isoLocalClientMeetingJoinTime, currentSystemTime);
        });

        it('should fallback to system clock ISO string when given an invalid value', () => {
          const currentSystemTime = new Date().toISOString();
          meeting.isoLocalClientMeetingJoinTime = 'invalid-date';
          assert.equal(meeting.isoLocalClientMeetingJoinTime, currentSystemTime);
        });

        it('should set the isoLocalClientMeetingJoinTime correctly for a valid date string', () => {
          const validDateString = 'Tue, 01 Apr 2025 13:00:36 GMT';
          const expectedISOString = new Date(validDateString).toISOString();
          meeting.isoLocalClientMeetingJoinTime = validDateString;
          assert.equal(meeting.isoLocalClientMeetingJoinTime, expectedISOString);
        });
      });

      describe('#updateCallStateForMetrics', () => {
        it('should update the callState, overriding existing values', () => {
          assert.deepEqual(meeting.callStateForMetrics, {correlationId, sessionCorrelationId: ''});
          meeting.updateCallStateForMetrics({
            correlationId: uuid1,
            sessionCorrelationId: uuid3,
            joinTrigger: 'jt',
            loginType: 'lt',
          });
          assert.deepEqual(meeting.callStateForMetrics, {
            correlationId: uuid1,
            sessionCorrelationId: uuid3,
            joinTrigger: 'jt',
            loginType: 'lt',
          });
        });

        it('should update the callState, keeping non-supplied values', () => {
          assert.deepEqual(meeting.callStateForMetrics, {correlationId, sessionCorrelationId: ''});
          meeting.updateCallStateForMetrics({joinTrigger: 'jt', loginType: 'lt'});
          assert.deepEqual(meeting.callStateForMetrics, {
            correlationId,
            sessionCorrelationId: '',
            joinTrigger: 'jt',
            loginType: 'lt',
          });
        });
      });

      describe('Local tracks publishing', () => {
        let audioStream;
        let videoStream;
        let audioShareStream;
        let videoShareStream;
        let fakeMultistreamRoapMediaConnection;

        beforeEach(() => {
          audioStream = {
            getSettings: sinon.stub().returns({
              deviceId: 'some device id',
            }),
            on: sinon.stub(),
            off: sinon.stub(),
          };

          videoStream = {
            getSettings: sinon.stub().returns({
              deviceId: 'some device id',
            }),
            on: sinon.stub(),
            off: sinon.stub(),
          };

          audioShareStream = {
            on: sinon.stub(),
            off: sinon.stub(),
            getSettings: sinon.stub().returns({
              deviceId: 'some device id',
            }),
          };

          videoShareStream = {
            on: sinon.stub(),
            off: sinon.stub(),
            getSettings: sinon.stub().returns({
              deviceId: 'some device id',
            }),
          };

          meeting.requestScreenShareFloor = sinon.stub().resolves({});
          meeting.releaseScreenShareFloor = sinon.stub().resolves({});
          webex.internal.newMetrics.callDiagnosticLatencies.saveTimestamp = sinon.stub();
          meeting.mediaProperties.mediaDirection = {
            sendAudio: 'fake value', // using non-boolean here so that we can check that these values are untouched in tests
            sendVideo: 'fake value',
            sendShare: false,
          };
          meeting.isMultistream = true;
          meeting.mediaProperties.webrtcMediaConnection = {};
          meeting.audio = {handleLocalStreamChange: sinon.stub()};
          meeting.video = {handleLocalStreamChange: sinon.stub()};
          meeting.statsAnalyzer = {updateMediaStatus: sinon.stub()};
          meeting.shareCAEventSentStatus = {
            transmitStart: false,
            transmitStop: false,
            receiveStart: false,
            receiveStop: false,
          };
          fakeMultistreamRoapMediaConnection = {
            createSendSlot: () => {
              return {
                publishStream: sinon.stub(),
                unpublishStream: sinon.stub(),
              };
            },
          };
          meeting.sendSlotManager.createSlot(
            fakeMultistreamRoapMediaConnection,
            MediaType.VideoSlides
          );
          meeting.sendSlotManager.createSlot(
            fakeMultistreamRoapMediaConnection,
            MediaType.AudioSlides
          );
          meeting.sendSlotManager.createSlot(
            fakeMultistreamRoapMediaConnection,
            MediaType.AudioMain
          );
          meeting.sendSlotManager.createSlot(
            fakeMultistreamRoapMediaConnection,
            MediaType.VideoMain
          );
        });
        afterEach(() => {
          sinon.restore();
        });
        describe('#publishStreams', () => {
          it('fails if there is no media connection', async () => {
            meeting.mediaProperties.webrtcMediaConnection = undefined;
            await assert.isRejected(meeting.publishStreams({audio: {id: 'some audio track'}}));
          });

          const checkAudioPublished = (stream) => {
            assert.calledOnceWithExactly(meeting.audio.handleLocalStreamChange, meeting);
            assert.calledWith(
              meeting.sendSlotManager.getSlot(MediaType.AudioMain).publishStream,
              stream
            );
            assert.equal(meeting.mediaProperties.audioStream, stream);
            // check that sendAudio hasn't been touched
            assert.equal(meeting.mediaProperties.mediaDirection.sendAudio, 'fake value');
          };

          const checkVideoPublished = (stream) => {
            assert.calledOnceWithExactly(meeting.video.handleLocalStreamChange, meeting);
            assert.calledWith(
              meeting.sendSlotManager.getSlot(MediaType.VideoMain).publishStream,
              stream
            );
            assert.equal(meeting.mediaProperties.videoStream, stream);
            // check that sendVideo hasn't been touched
            assert.equal(meeting.mediaProperties.mediaDirection.sendVideo, 'fake value');
          };

          const checkScreenShareVideoPublished = (stream) => {
            assert.calledOnce(meeting.requestScreenShareFloor);

            // ensure the CA share metrics are submitted
            assert.calledWith(webex.internal.newMetrics.submitClientEvent, {
              name: 'client.share.initiated',
              payload: {mediaType: 'share', shareInstanceId: meeting.localShareInstanceId},
              options: {meetingId: meeting.id},
            });

            // ensure the share start timestamp is saved
            assert.calledWith(webex.internal.newMetrics.callDiagnosticLatencies.saveTimestamp, {
              key: 'internal.client.share.initiated',
            });

            assert.equal(meeting.mediaProperties.mediaDirection.sendShare, true);

            assert.equal(meeting.shareCAEventSentStatus.transmitStart, false);
            assert.equal(meeting.shareCAEventSentStatus.transmitStop, false);

            assert.calledWith(meeting.statsAnalyzer.updateMediaStatus, {
              expected: {sendShare: true},
            });
          };

          const checkScreenShareAudioPublished = (stream) => {
            // ensure the CA share metrics are submitted
            assert.calledWith(webex.internal.newMetrics.submitClientEvent, {
              name: 'client.share.initiated',
              payload: {mediaType: 'share', shareInstanceId: meeting.localShareInstanceId},
              options: {meetingId: meeting.id},
            });

            // ensure the share start timestamp is saved
            assert.calledWith(webex.internal.newMetrics.callDiagnosticLatencies.saveTimestamp, {
              key: 'internal.client.share.initiated',
            });

            assert.calledWith(
              meeting.sendSlotManager.getSlot(MediaType.AudioSlides).publishStream,
              stream
            );
            assert.equal(meeting.mediaProperties.shareAudioStream, stream);
            assert.equal(meeting.mediaProperties.mediaDirection.sendShare, true);

            assert.equal(meeting.shareCAEventSentStatus.transmitStart, false);
            assert.equal(meeting.shareCAEventSentStatus.transmitStop, false);

            assert.calledWith(meeting.statsAnalyzer.updateMediaStatus, {
              expected: {sendShare: true},
            });
          };

          it('requests screen share floor and publishes the screen share video stream', async () => {
            meeting.shareCAEventSentStatus.transmitStart = true;
            await meeting.publishStreams({screenShare: {video: videoShareStream}});

            checkScreenShareVideoPublished(videoShareStream);
          });

          it('requests screen share floor and publishes the screen share audio stream', async () => {
            meeting.shareCAEventSentStatus.transmitStart = true;
            await meeting.publishStreams({screenShare: {audio: audioShareStream}});

            checkScreenShareAudioPublished(audioShareStream);
          });

          it('does not request screen share floor when publishing video share stream if already sharing audio', async () => {
            await meeting.publishStreams({screenShare: {audio: audioShareStream}});
            assert.calledOnce(meeting.requestScreenShareFloor);

            meeting.requestScreenShareFloor.reset();
            await meeting.publishStreams({screenShare: {video: videoShareStream}});
            assert.notCalled(meeting.requestScreenShareFloor);
          });

          it('does not request screen share floor when publishing audio share stream if already sharing video', async () => {
            await meeting.publishStreams({screenShare: {video: videoShareStream}});
            assert.calledOnce(meeting.requestScreenShareFloor);

            meeting.requestScreenShareFloor.reset();
            await meeting.publishStreams({screenShare: {audio: audioShareStream}});
            assert.notCalled(meeting.requestScreenShareFloor);
          });

          it('updates MuteState instance and publishes the stream for main audio', async () => {
            await meeting.publishStreams({microphone: audioStream});

            checkAudioPublished(audioStream);
          });

          it('updates MuteState instance and publishes the stream for main video', async () => {
            await meeting.publishStreams({camera: videoStream});

            checkVideoPublished(videoStream);
          });

          it('publishes audio, video and screen share together', async () => {
            await meeting.publishStreams({
              microphone: audioStream,
              camera: videoStream,
              screenShare: {
                video: videoShareStream,
                audio: audioShareStream,
              },
            });

            checkAudioPublished(audioStream);
            checkVideoPublished(videoStream);
            checkScreenShareVideoPublished(videoShareStream);
            checkScreenShareAudioPublished(audioShareStream);
          });

          [
            {
              endedStream: 'microphone',
              streams: {
                microphone: {
                  readyState: 'ended',
                },
                camera: undefined,
                screenShare: {
                  audio: undefined,
                  video: undefined,
                },
              },
            },
            {
              endedStream: 'camera',
              streams: {
                microphone: undefined,
                camera: {
                  readyState: 'ended',
                },
                screenShare: {
                  audio: undefined,
                  video: undefined,
                },
              },
            },
            {
              endedStream: 'screenShare audio',
              streams: {
                microphone: undefined,
                camera: undefined,
                screenShare: {
                  audio: {
                    readyState: 'ended',
                  },
                  video: undefined,
                },
              },
            },
            {
              endedStream: 'screenShare video',
              streams: {
                microphone: undefined,
                camera: undefined,
                screenShare: {
                  audio: undefined,
                  video: {
                    readyState: 'ended',
                  },
                },
              },
            },
          ].forEach(({endedStream, streams}) => {
            it(`throws error if readyState of ${endedStream} is ended`, async () => {
              assert.isRejected(meeting.publishStreams(streams));
            });
          });
        });

        describe('unpublishStreams', () => {
          beforeEach(async () => {
            await meeting.publishStreams({
              microphone: audioStream,
              camera: videoStream,
              screenShare: {video: videoShareStream, audio: audioShareStream},
            });
          });

          const checkAudioUnpublished = () => {
            assert.calledOnce(meeting.sendSlotManager.getSlot(MediaType.AudioMain).unpublishStream);

            assert.equal(meeting.mediaProperties.audioStream, null);
            assert.equal(meeting.mediaProperties.mediaDirection.sendAudio, 'fake value');
          };

          const checkVideoUnpublished = () => {
            assert.calledOnce(meeting.sendSlotManager.getSlot(MediaType.VideoMain).unpublishStream);

            assert.equal(meeting.mediaProperties.videoStream, null);
            assert.equal(meeting.mediaProperties.mediaDirection.sendVideo, 'fake value');
          };

          // share direction will remain true if only one of the two share streams are unpublished
          const checkScreenShareVideoUnpublished = (shareDirection = true) => {
            assert.calledOnce(
              meeting.sendSlotManager.getSlot(MediaType.VideoSlides).unpublishStream
            );

            assert.calledOnce(meeting.requestScreenShareFloor);

            assert.equal(meeting.mediaProperties.shareVideoStream, null);
            assert.equal(meeting.mediaProperties.mediaDirection.sendShare, shareDirection);
            if (!shareDirection) {
              assert.calledWith(meeting.statsAnalyzer.updateMediaStatus, {
                expected: {sendShare: false},
              });
            }
          };

          // share direction will remain true if only one of the two share streams are unpublished
          const checkScreenShareAudioUnpublished = (shareDirection = true) => {
            assert.calledOnce(
              meeting.sendSlotManager.getSlot(MediaType.AudioSlides).unpublishStream
            );

            assert.calledOnce(meeting.requestScreenShareFloor);

            assert.equal(meeting.mediaProperties.shareAudioStream, null);
            assert.equal(meeting.mediaProperties.mediaDirection.sendShare, shareDirection);
            if (!shareDirection) {
              assert.calledWith(meeting.statsAnalyzer.updateMediaStatus, {
                expected: {sendShare: false},
              });
            }
          };

          it('fails if there is no media connection', async () => {
            meeting.mediaProperties.webrtcMediaConnection = undefined;
            await assert.isRejected(
              meeting.unpublishStreams([
                audioStream,
                videoStream,
                videoShareStream,
                audioShareStream,
              ])
            );
          });

          it('un-publishes the streams correctly (all 4 together)', async () => {
            await meeting.unpublishStreams([
              audioStream,
              videoStream,
              videoShareStream,
              audioShareStream,
            ]);

            checkAudioUnpublished();
            checkVideoUnpublished();
            checkScreenShareVideoUnpublished(false);
            checkScreenShareAudioUnpublished(false);
          });

          it('un-publishes the audio stream correctly', async () => {
            await meeting.unpublishStreams([audioStream]);

            checkAudioUnpublished();
          });

          it('un-publishes the video stream correctly', async () => {
            await meeting.unpublishStreams([videoStream]);

            checkVideoUnpublished();
          });

          it('un-publishes the screen share video stream correctly', async () => {
            await meeting.unpublishStreams([videoShareStream]);

            checkScreenShareVideoUnpublished();
          });

          it('un-publishes the screen share audio stream correctly', async () => {
            await meeting.unpublishStreams([audioShareStream]);

            checkScreenShareAudioUnpublished();
          });

          it('releases share floor and sets send direction to false when both screen share streams are undefined', async () => {
            await meeting.unpublishStreams([videoShareStream, audioShareStream]);

            assert.calledOnce(meeting.releaseScreenShareFloor);
            assert.equal(meeting.mediaProperties.mediaDirection.sendShare, false);
          });

          it('does not release share floor when audio is released and video still exists', async () => {
            await meeting.unpublishStreams([audioShareStream]);
            assert.notCalled(meeting.releaseScreenShareFloor);
          });

          it('does not release share floor when video is released and audio still exists', async () => {
            await meeting.unpublishStreams([videoShareStream]);
            assert.notCalled(meeting.releaseScreenShareFloor);
          });
        });
      });
    });

    describe('#setSendNamedMediaGroup', () => {
      beforeEach(() => {
        meeting.sendSlotManager.setNamedMediaGroups = sinon.stub().returns(undefined);
      });
      it('should throw error if not audio type', () => {
        expect(() => meeting.setSendNamedMediaGroup(MediaType.VideoMain, 20)).to.throw(
          `cannot set send named media group which media type is ${MediaType.VideoMain}`
        );
      });
      it('fails if there is no media connection', () => {
        meeting.mediaProperties.webrtcMediaConnection = undefined;
        meeting.setSendNamedMediaGroup('AUDIO-MAIN', 20);
        assert.notCalled(meeting.sendSlotManager.setNamedMediaGroups);
      });

      it('success if there is media connection', () => {
        meeting.isMultistream = true;
        meeting.mediaProperties.webrtcMediaConnection = true;
        meeting.setSendNamedMediaGroup('AUDIO-MAIN', 20);
        assert.calledOnceWithExactly(meeting.sendSlotManager.setNamedMediaGroups, 'AUDIO-MAIN', [
          {type: 1, value: 20},
        ]);
      });
    });

    describe('#enableMusicMode', () => {
      beforeEach(() => {
        meeting.isMultistream = true;
        const fakeMultistreamRoapMediaConnection = {
          createSendSlot: () => {
            return {
              setCustomCodecParameters: sinon.stub().resolves(),
              markCustomCodecParametersForDeletion: sinon.stub().resolves(),
            };
          },
        };
        meeting.sendSlotManager.createSlot(
          fakeMultistreamRoapMediaConnection,
          MediaType.AudioMain,
          false
        );
        meeting.mediaProperties.webrtcMediaConnection = {};
      });
      afterEach(() => {
        sinon.restore();
      });
      [{shouldEnableMusicMode: true}, {shouldEnableMusicMode: false}].forEach(
        ({shouldEnableMusicMode}) => {
          it(`fails if there is no media connection for shouldEnableMusicMode: ${shouldEnableMusicMode}`, async () => {
            meeting.mediaProperties.webrtcMediaConnection = undefined;
            await assert.isRejected(meeting.enableMusicMode(shouldEnableMusicMode));
          });
        }
      );

      it('should set custom codec parameters when shouldEnableMusicMode is true', async () => {
        await meeting.enableMusicMode(true);
        assert.calledOnceWithExactly(
          meeting.sendSlotManager.getSlot(MediaType.AudioMain).setCustomCodecParameters,
          MediaCodecMimeType.OPUS,
          {
            maxaveragebitrate: '64000',
            maxplaybackrate: '48000',
          }
        );
        assert.notCalled(
          meeting.sendSlotManager.getSlot(MediaType.AudioMain).markCustomCodecParametersForDeletion
        );
      });

      it('should mark custom codec parameters for deletion when shouldEnableMusicMode is false', async () => {
        await meeting.enableMusicMode(false);
        assert.calledOnceWithExactly(
          meeting.sendSlotManager.getSlot(MediaType.AudioMain).markCustomCodecParametersForDeletion,
          MediaCodecMimeType.OPUS,
          ['maxaveragebitrate', 'maxplaybackrate']
        );
        assert.notCalled(
          meeting.sendSlotManager.getSlot(MediaType.AudioMain).setCustomCodecParameters
        );
      });
    });

    describe('Public Event Triggers', () => {
      let sandbox;

      beforeEach(() => {
        const fakeMediaStream = () => {
          return {
            id: 'fake stream',
          };
        };

        sandbox = sinon.createSandbox();
        sandbox.stub(Media, 'stopStream').returns(Promise.resolve());
        sandbox.stub(meeting.mediaProperties, 'audioStream').value(fakeMediaStream());
        sandbox.stub(meeting.mediaProperties, 'videoStream').value(fakeMediaStream());
        sandbox.stub(meeting.mediaProperties, 'shareVideoStream').value(fakeMediaStream());
        sandbox.stub(meeting.mediaProperties, 'shareAudioStream').value(fakeMediaStream());
        sandbox.stub(meeting.mediaProperties, 'remoteAudioStream').value(fakeMediaStream());
        sandbox.stub(meeting.mediaProperties, 'remoteVideoStream').value(fakeMediaStream());
        sandbox.stub(meeting.mediaProperties, 'remoteShareStream').value(fakeMediaStream());
      });
      afterEach(() => {
        sandbox.restore();
        sandbox = null;
      });

      describe('#reconnect', () => {
        it('should have #reconnect', () => {
          assert.exists(meeting.reconnect);
        });

        describe('successful reconnect', () => {
          let eventListeners;

          beforeEach(() => {
            eventListeners = {};
            meeting.mediaProperties.webrtcMediaConnection = {
              // mock the on() method and store all the listeners
              on: sinon.stub().callsFake((event, listener) => {
                eventListeners[event] = listener;
              }),
            };
            meeting.setupMediaConnectionListeners();
            meeting.sdpResponseTimer = '1234';
            sinon.stub(meeting.mediaProperties, 'waitForMediaConnectionConnected').resolves();

            meeting.config.reconnection.enabled = true;
            meeting.currentMediaStatus = {audio: true};
            meeting.reconnectionManager = new ReconnectionManager(meeting);
            sinon.stub(meeting.reconnectionManager, 'reconnect').returns(Promise.resolve());
          });

          it('should throw error if media not established before trying reconnect', async () => {
            meeting.currentMediaStatus = null;
            await meeting.reconnect().catch((err) => {
              assert.instanceOf(err, ParameterError);
            });
          });

          it('should reconnect successfully if reconnectionManager.cleanUp is called before reconnection attempt', async () => {
            meeting.reconnectionManager.cleanUp();

            try {
              await meeting.reconnect();
            } catch (err) {
              assert.fail('reconnect should not error after clean up');
            }
          });

          it('should call the right functions', async () => {
            const options = {id: 'fake options'};
            await meeting.reconnect(options);

            sinon.stub(meeting, 'waitForRemoteSDPAnswer').resolves();

            assert.calledOnceWithExactly(
              meeting.reconnectionManager.reconnect,
              options,
              sinon.match.any
            );
            const callback = meeting.reconnectionManager.reconnect.getCalls()[0].args[1];

            // call the completion callback
            assert.isFunction(callback);
            await callback();

            // check that the right things were called by the callback
            assert.calledOnceWithExactly(meeting.waitForRemoteSDPAnswer);
            assert.calledOnceWithExactly(
              meeting.mediaProperties.waitForMediaConnectionConnected,
              meeting.correlationId
            );
          });
        });

        describe('unsuccessful reconnect', () => {
          let logUploadSpy;

          beforeEach(() => {
            logUploadSpy = sinon.spy(meeting, 'uploadLogs');
            meeting.currentMediaStatus = {audio: true};
            meeting.reconnectionManager = new ReconnectionManager(meeting);
            meeting.reconnectionManager.reconnect = sinon
              .stub()
              .returns(Promise.reject(new Error()));
          });

          it('should upload logs on reconnect failure', async () => {
            await assert.isRejected(meeting.reconnect());
            assert.calledWith(
              TriggerProxy.trigger,
              sinon.match.instanceOf(Meeting),
              {file: 'meeting/index', function: 'reconnect'},
              EVENTS.REQUEST_UPLOAD_LOGS,
              sinon.match.instanceOf(Meeting)
            );
          });

          it('should fail without uploading logs if there is no reconnectionManager', async () => {
            meeting.reconnectionManager = null;
            await assert.isRejected(meeting.reconnect());
            assert.notCalled(logUploadSpy);
          });

          it('should fail without uploading logs if there is no media established', async () => {
            meeting.currentMediaStatus = null;
            await assert.isRejected(meeting.reconnect());
            assert.notCalled(logUploadSpy);
          });

          it('should resolve if the error is ReconnectionNotStartedError', async () => {
            meeting.reconnectionManager.reconnect.returns(
              Promise.reject(new ReconnectionNotStartedError())
            );
            await meeting.reconnect();

            // logs shouldn't be uploaded
            assert.notCalled(logUploadSpy);
          });
        });
      });
      describe('#closeRemoteStream', () => {
        it('should stop remote tracks, and trigger a media:stopped event when the remote tracks are stopped', async () => {
          await meeting.closeRemoteStreams();

          assert.equal(TriggerProxy.trigger.callCount, 5);
          assert.calledWith(
            TriggerProxy.trigger,
            sinon.match.instanceOf(Meeting),
            {file: 'meeting/index', function: 'closeRemoteStreams'},
            'media:stopped',
            {type: 'remoteAudio'}
          );
          assert.calledWith(
            TriggerProxy.trigger,
            sinon.match.instanceOf(Meeting),
            {file: 'meeting/index', function: 'closeRemoteStreams'},
            'media:stopped',
            {type: 'remoteVideo'}
          );
          assert.calledWith(
            TriggerProxy.trigger,
            sinon.match.instanceOf(Meeting),
            {file: 'meeting/index', function: 'closeRemoteStreams'},
            'media:stopped',
            {type: 'remoteShare'}
          );
        });
      });
      describe('#setupMediaConnectionListeners', () => {
        let eventListeners;
        const fakeStream = {
          id: 'stream',
          getTracks: () => [{id: 'track', addEventListener: sinon.stub()}],
        };
        const simulateConnectionStateChange = async (newState) => {
          meeting.mediaProperties.webrtcMediaConnection.getConnectionState = sinon
            .stub()
            .returns(newState);
          await eventListeners[MediaConnectionEventNames.PEER_CONNECTION_STATE_CHANGED]();
        };

        beforeEach(() => {
          eventListeners = {};
          meeting.statsAnalyzer = {startAnalyzer: sinon.stub()};
          meeting.mediaProperties.webrtcMediaConnection = {
            // mock the on() method and store all the listeners
            on: sinon.stub().callsFake((event, listener) => {
              eventListeners[event] = listener;
            }),
            getConnectionState: sinon.stub().returns(ConnectionState.New),
          };
          MediaUtil.createMediaStream.returns(fakeStream);
        });

        it('should register for all the correct RoapMediaConnection events', () => {
          meeting.setupMediaConnectionListeners();
          assert.isFunction(eventListeners[MediaConnectionEventNames.ROAP_STARTED]);
          assert.isFunction(eventListeners[MediaConnectionEventNames.ROAP_DONE]);
          assert.isFunction(eventListeners[MediaConnectionEventNames.ROAP_FAILURE]);
          assert.isFunction(eventListeners[MediaConnectionEventNames.ROAP_MESSAGE_TO_SEND]);
          assert.isFunction(eventListeners[MediaConnectionEventNames.REMOTE_TRACK_ADDED]);
          assert.isFunction(
            eventListeners[MediaConnectionEventNames.PEER_CONNECTION_STATE_CHANGED]
          );
          assert.isFunction(eventListeners[MediaConnectionEventNames.ICE_CONNECTION_STATE_CHANGED]);
          assert.isFunction(eventListeners[MediaConnectionEventNames.ICE_CANDIDATE]);
          assert.isFunction(eventListeners[MediaConnectionEventNames.ICE_CANDIDATE_ERROR]);
        });

        it('should trigger a media:ready event when REMOTE_TRACK_ADDED is fired', () => {
          meeting.setupMediaConnectionListeners();
          eventListeners[MediaConnectionEventNames.REMOTE_TRACK_ADDED]({
            track: 'track',
            type: RemoteTrackType.AUDIO,
          });
          assert.equal(TriggerProxy.trigger.getCall(2).args[2], 'media:ready');
          assert.deepEqual(TriggerProxy.trigger.getCall(2).args[3], {
            type: 'remoteAudio',
            stream: fakeStream,
          });

          eventListeners[MediaConnectionEventNames.REMOTE_TRACK_ADDED]({
            track: 'track',
            type: RemoteTrackType.VIDEO,
          });
          assert.equal(TriggerProxy.trigger.getCall(3).args[2], 'media:ready');
          assert.deepEqual(TriggerProxy.trigger.getCall(3).args[3], {
            type: 'remoteVideo',
            stream: fakeStream,
          });

          eventListeners[MediaConnectionEventNames.REMOTE_TRACK_ADDED]({
            track: 'track',
            type: RemoteTrackType.SCREENSHARE_VIDEO,
          });
          assert.equal(TriggerProxy.trigger.getCall(4).args[2], 'media:ready');
          assert.deepEqual(TriggerProxy.trigger.getCall(4).args[3], {
            type: 'remoteShare',
            stream: fakeStream,
          });
        });

        describe('should react on a ICE_CANDIDATE event', () => {
          beforeEach(() => {
            meeting.setupMediaConnectionListeners();
          });

          it('should collect ice candidates', () => {
            eventListeners[MediaConnectionEventNames.ICE_CANDIDATE]({
              candidate: {candidate: 'candidate'},
            });

            assert.equal(meeting.iceCandidatesCount, 1);
          });

          it('should not collect empty ice candidates', () => {
            eventListeners[MediaConnectionEventNames.ICE_CANDIDATE]({candidate: {candidate: ''}});

            assert.equal(meeting.iceCandidatesCount, 0);
          });

          it('should not collect null ice candidates', () => {
            eventListeners[MediaConnectionEventNames.ICE_CANDIDATE]({candidate: null});

            assert.equal(meeting.iceCandidatesCount, 0);
          });
        });

        describe('should react on a ICE_CANDIDATE_ERROR event', () => {
          beforeEach(() => {
            meeting.setupMediaConnectionListeners();
          });

          it('should not collect skipped ice candidates error', () => {
            eventListeners[MediaConnectionEventNames.ICE_CANDIDATE_ERROR]({
              error: {
                errorCode: 600,
                errorText: 'Address not associated with the desired network interface.',
              },
            });

            assert.equal(meeting.iceCandidateErrors.size, 0);
          });

          it('should collect valid ice candidates error', () => {
            eventListeners[MediaConnectionEventNames.ICE_CANDIDATE_ERROR]({
              error: {errorCode: 701, errorText: ''},
            });

            assert.equal(meeting.iceCandidateErrors.size, 1);
            assert.equal(meeting.iceCandidateErrors.has('701_'), true);
          });

          it('should increment counter if same valid ice candidates error collected', () => {
            eventListeners[MediaConnectionEventNames.ICE_CANDIDATE_ERROR]({
              error: {errorCode: 701, errorText: ''},
            });

            eventListeners[MediaConnectionEventNames.ICE_CANDIDATE_ERROR]({
              error: {errorCode: 701, errorText: 'STUN host lookup received error.'},
            });
            eventListeners[MediaConnectionEventNames.ICE_CANDIDATE_ERROR]({
              error: {errorCode: 701, errorText: 'STUN host lookup received error.'},
            });

            assert.equal(meeting.iceCandidateErrors.size, 2);
            assert.equal(meeting.iceCandidateErrors.has('701_'), true);
            assert.equal(meeting.iceCandidateErrors.get('701_'), 1);
            assert.equal(
              meeting.iceCandidateErrors.has('701_stun_host_lookup_received_error'),
              true
            );
            assert.equal(meeting.iceCandidateErrors.get('701_stun_host_lookup_received_error'), 2);
          });
        });

        describe('CONNECTION_STATE_CHANGED event when state = "Connecting"', () => {
          it('sends client.ice.start correctly when hasMediaConnectionConnectedAtLeastOnce = true', () => {
            meeting.hasMediaConnectionConnectedAtLeastOnce = true;
            meeting.setupMediaConnectionListeners();

            simulateConnectionStateChange(ConnectionState.Connecting);

            assert.notCalled(webex.internal.newMetrics.submitClientEvent);
          });

          it('sends client.ice.start correctly when hasMediaConnectionConnectedAtLeastOnce = false', () => {
            meeting.hasMediaConnectionConnectedAtLeastOnce = false;
            meeting.setupMediaConnectionListeners();

            sinon.stub(MeetingUtil, 'getCaEventLabelsForIpVersion').returns(['fake labels']);

            simulateConnectionStateChange(ConnectionState.Connecting);

            assert.calledOnce(webex.internal.newMetrics.submitClientEvent);
            assert.calledWithMatch(webex.internal.newMetrics.submitClientEvent, {
              name: 'client.ice.start',
              payload: {
                labels: ['fake labels'],
              },
              options: {
                meetingId: meeting.id,
              },
            });
          });
        });

        describe('submitClientEvent on connectionSuccess', () => {
          let setNetworkStatusSpy;

          const setupSpies = () => {
            setNetworkStatusSpy = sinon.spy(meeting, 'setNetworkStatus');

            meeting.reconnectionManager = new ReconnectionManager(meeting);
            meeting.reconnectionManager.iceReconnected = sinon.stub().returns(undefined);
            meeting.statsAnalyzer = {startAnalyzer: sinon.stub()};
            meeting.mediaProperties.webrtcMediaConnection = {
              // mock the on() method and store all the listeners
              on: sinon.stub().callsFake((event, listener) => {
                eventListeners[event] = listener;
              }),
              getConnectionState: sinon.stub().returns(ConnectionState.Connected),
            };
          };

          const checkExpectedSpies = (expected) => {
            if (expected.icePhase) {
              assert.calledOnce(webex.internal.newMetrics.submitClientEvent);
              assert.calledWithMatch(webex.internal.newMetrics.submitClientEvent, {
                name: 'client.ice.end',
                options: {
                  meetingId: meeting.id,
                },
                payload: {
                  canProceed: true,
                  icePhase: expected.icePhase,
                },
              });
            } else {
              assert.notCalled(webex.internal.newMetrics.submitClientEvent);
            }
            assert.calledOnce(Metrics.sendBehavioralMetric);
            assert.calledWith(Metrics.sendBehavioralMetric, BEHAVIORAL_METRICS.CONNECTION_SUCCESS, {
              correlation_id: meeting.correlationId,
              locus_id: meeting.locusId,
              latency: undefined,
            });
            assert.deepEqual(
              setNetworkStatusSpy.getCalls().map((call) => call.args[0]),
              expected.setNetworkStatusCallParams
            );
            assert.calledOnce(meeting.reconnectionManager.iceReconnected);
            assert.calledOnce(meeting.statsAnalyzer.startAnalyzer);
            assert.calledWith(
              meeting.statsAnalyzer.startAnalyzer,
              meeting.mediaProperties.webrtcMediaConnection
            );
          };

          const resetSpies = () => {
            setNetworkStatusSpy.resetHistory();
            webex.internal.newMetrics.submitClientEvent.resetHistory();
            Metrics.sendBehavioralMetric.resetHistory();
            meeting.reconnectionManager.iceReconnected.resetHistory();
            meeting.statsAnalyzer.startAnalyzer.resetHistory();
          };

          it('sends client.ice.end with the correct icePhase when we get ConnectionState.Connected on CONNECTION_STATE_CHANGED event', () => {
            setupSpies();

            meeting.setupMediaConnectionListeners();

            assert.equal(meeting.hasMediaConnectionConnectedAtLeastOnce, false);

            // simulate first connection success
            simulateConnectionStateChange(ConnectionState.Connected);
            checkExpectedSpies({
              icePhase: 'JOIN_MEETING_FINAL',
              setNetworkStatusCallParams: [NETWORK_STATUS.CONNECTED],
            });
            assert.equal(meeting.hasMediaConnectionConnectedAtLeastOnce, true);

            // now simulate short connection loss, client.ice.end is not sent a second time as hasMediaConnectionConnectedAtLeastOnce = true
            resetSpies();

            simulateConnectionStateChange(ConnectionState.Disconnected);

            simulateConnectionStateChange(ConnectionState.Connected);

            checkExpectedSpies({
              setNetworkStatusCallParams: [NETWORK_STATUS.DISCONNECTED, NETWORK_STATUS.CONNECTED],
            });

            resetSpies();

            simulateConnectionStateChange(ConnectionState.Disconnected);

            simulateConnectionStateChange(ConnectionState.Connected);
          });
        });

        describe('CONNECTION_STATE_CHANGED event when state = "Disconnected"', () => {
          beforeEach(() => {
            Metrics.sendBehavioralMetric = sinon.stub();
            meeting.reconnectionManager = new ReconnectionManager(meeting);
            meeting.reconnectionManager.iceReconnected = sinon.stub().returns(undefined);
            meeting.setNetworkStatus = sinon.stub().returns(undefined);
            meeting.statsAnalyzer = {startAnalyzer: sinon.stub(), stopAnalyzer: sinon.stub()};
            meeting.mediaProperties.webrtcMediaConnection = {
              // mock the on() method and store all the listeners
              on: sinon.stub().callsFake((event, listener) => {
                eventListeners[event] = listener;
              }),
            };
            meeting.reconnect = sinon.stub().resolves();
          });

          const mockDisconnectedEvent = () => {
            meeting.setupMediaConnectionListeners();

            simulateConnectionStateChange(ConnectionState.Disconnected);
          };

          const checkBehavioralMetricSent = (hasMediaConnectionConnectedAtLeastOnce = false) => {
            assert.calledOnce(Metrics.sendBehavioralMetric);
            assert.calledWith(Metrics.sendBehavioralMetric, BEHAVIORAL_METRICS.CONNECTION_FAILURE, {
              correlation_id: meeting.correlationId,
              locus_id: meeting.locusUrl.split('/').pop(),
              networkStatus: meeting.networkStatus,
              hasMediaConnectionConnectedAtLeastOnce,
            });
          };

          it('handles "Disconnected" state correctly when waitForIceReconnect resolves', async () => {
            meeting.reconnectionManager.waitForIceReconnect = sinon.stub().resolves();

            mockDisconnectedEvent();
            await testUtils.flushPromises();

            assert.calledOnce(meeting.setNetworkStatus);
            assert.calledWith(meeting.setNetworkStatus, NETWORK_STATUS.DISCONNECTED);
            assert.calledOnce(meeting.reconnectionManager.waitForIceReconnect);
            assert.notCalled(webex.internal.newMetrics.submitClientEvent);
            assert.notCalled(Metrics.sendBehavioralMetric);
          });

          it('handles "Disconnected" state correctly when waitForIceReconnect rejects and hasMediaConnectionConnectedAtLeastOnce = true', async () => {
            const FAKE_ERROR = {fatal: true};
            const getErrorPayloadForClientErrorCodeStub =
              (webex.internal.newMetrics.callDiagnosticMetrics.getErrorPayloadForClientErrorCode =
                sinon.stub().returns(FAKE_ERROR));
            meeting.waitForMediaConnectionConnected = sinon.stub().resolves();
            meeting.reconnectionManager.waitForIceReconnect = sinon.stub().rejects();
            meeting.hasMediaConnectionConnectedAtLeastOnce = true;

            mockDisconnectedEvent();

            await testUtils.flushPromises();

            assert.calledOnce(meeting.setNetworkStatus);
            assert.calledWith(meeting.setNetworkStatus, NETWORK_STATUS.DISCONNECTED);
            assert.calledOnce(meeting.reconnectionManager.waitForIceReconnect);
            assert.notCalled(webex.internal.newMetrics.submitClientEvent);
            checkBehavioralMetricSent(true);
          });

          it('handles "Disconnected" state correctly when waitForIceReconnect rejects and hasMediaConnectionConnectedAtLeastOnce = false', async () => {
            meeting.reconnectionManager.waitForIceReconnect = sinon.stub().rejects();

            mockDisconnectedEvent();

            await testUtils.flushPromises();

            assert.calledOnce(meeting.setNetworkStatus);
            assert.calledWith(meeting.setNetworkStatus, NETWORK_STATUS.DISCONNECTED);
            assert.calledOnce(meeting.reconnectionManager.waitForIceReconnect);
            assert.notCalled(webex.internal.newMetrics.submitClientEvent);
            checkBehavioralMetricSent();
          });
        });

        describe('CONNECTION_STATE_CHANGED event when state = "Failed"', () => {
          const mockFailedEvent = async () => {
            meeting.setupMediaConnectionListeners();

            await simulateConnectionStateChange(ConnectionState.Failed);
          };

          const checkBehavioralMetricSent = (hasMediaConnectionConnectedAtLeastOnce = false) => {
            assert.calledOnce(Metrics.sendBehavioralMetric);
            assert.calledWith(Metrics.sendBehavioralMetric, BEHAVIORAL_METRICS.CONNECTION_FAILURE, {
              correlation_id: meeting.correlationId,
              locus_id: meeting.locusUrl.split('/').pop(),
              networkStatus: meeting.networkStatus,
              hasMediaConnectionConnectedAtLeastOnce,
            });
          };

          it('handles "Failed" state correctly when hasMediaConnectionConnectedAtLeastOnce = false', async () => {
            meeting.waitForMediaConnectionConnected = sinon.stub().resolves();

            mockFailedEvent();

            assert.notCalled(webex.internal.newMetrics.submitClientEvent);
            checkBehavioralMetricSent();
          });

          it('handles "Failed" state correctly when hasMediaConnectionConnectedAtLeastOnce = true', async () => {
            meeting.hasMediaConnectionConnectedAtLeastOnce = true;

            mockFailedEvent();

            assert.notCalled(webex.internal.newMetrics.submitClientEvent);
            checkBehavioralMetricSent(true);
          });

          it('stop stats analyzer during reconnection ', async () => {
            meeting.hasMediaConnectionConnectedAtLeastOnce = true;
            meeting.statsAnalyzer.stopAnalyzer = sinon.stub().resolves();
            meeting.reconnectionManager = {
              reconnect: sinon.stub().resolves(),
              resetReconnectionTimer: () => {},
            };
            meeting.currentMediaStatus = {
              video: true,
            };

            await mockFailedEvent();

            assert.calledOnce(meeting.statsAnalyzer.stopAnalyzer);
          });
        });

        describe('should send correct metrics for ROAP_FAILURE event', () => {
          const fakeErrorMessage = 'test error';
          const fakeRootCauseName = 'root cause name';
          const fakeErrorName = 'test error name';
          let clock;

          beforeEach(() => {
            clock = sinon.useFakeTimers();
            meeting.setupMediaConnectionListeners();
            webex.internal.newMetrics.submitClientEvent.resetHistory();
            Metrics.sendBehavioralMetric.resetHistory();
          });

          afterEach(() => {
            clock.restore();
          });

          const checkMetricSent = (event, error) => {
            assert.calledOnce(webex.internal.newMetrics.submitClientEvent);
            assert.calledWithMatch(webex.internal.newMetrics.submitClientEvent, {
              name: event,
              payload: {
                canProceed: false,
              },
              options: {rawError: error, meetingId: meeting.id},
            });
          };

          const checkBehavioralMetricSent = (
            metricName,
            expectedCode,
            expectedReason,
            expectedMetadataType
          ) => {
            assert.calledOnce(Metrics.sendBehavioralMetric);
            assert.calledWith(
              Metrics.sendBehavioralMetric,
              metricName,
              {
                code: expectedCode,
                correlation_id: meeting.correlationId,
                reason: expectedReason,
                stack: sinon.match.any,
              },
              {
                type: expectedMetadataType,
              }
            );
          };

          it('should send metrics for SdpOfferCreationError error', () => {
            const fakeError = new Errors.SdpOfferCreationError(fakeErrorMessage, {
              name: fakeErrorName,
              cause: {name: fakeRootCauseName},
            });

            eventListeners[MediaConnectionEventNames.ROAP_FAILURE](fakeError);

            checkMetricSent('client.media-engine.local-sdp-generated', fakeError);
            checkBehavioralMetricSent(
              BEHAVIORAL_METRICS.PEERCONNECTION_FAILURE,
              Errors.ErrorCode.SdpOfferCreationError,
              fakeErrorMessage,
              fakeRootCauseName
            );
          });

          it('should send metrics for SdpOfferHandlingError error', () => {
            const fakeError = new Errors.SdpOfferHandlingError(fakeErrorMessage, {
              name: fakeErrorName,
              cause: {name: fakeRootCauseName},
            });

            eventListeners[MediaConnectionEventNames.ROAP_FAILURE](fakeError);

            checkMetricSent('client.media-engine.remote-sdp-received', fakeError);
            checkBehavioralMetricSent(
              BEHAVIORAL_METRICS.PEERCONNECTION_FAILURE,
              Errors.ErrorCode.SdpOfferHandlingError,
              fakeErrorMessage,
              fakeRootCauseName
            );
          });

          it('should send metrics for SdpAnswerHandlingError error', () => {
            meeting.sdpResponseTimer = '1234';
            meeting.deferSDPAnswer = {
              reject: sinon.stub(),
            };

            const clearTimeoutSpy = sinon.spy(clock, 'clearTimeout');

            const fakeError = new Errors.SdpAnswerHandlingError(fakeErrorMessage, {
              name: fakeErrorName,
              cause: {name: fakeRootCauseName},
            });

            eventListeners[MediaConnectionEventNames.ROAP_FAILURE](fakeError);

            checkMetricSent('client.media-engine.remote-sdp-received', fakeError);
            checkBehavioralMetricSent(
              BEHAVIORAL_METRICS.PEERCONNECTION_FAILURE,
              Errors.ErrorCode.SdpAnswerHandlingError,
              fakeErrorMessage,
              fakeRootCauseName
            );
            assert.calledOnce(meeting.deferSDPAnswer.reject);
            assert.calledOnce(clearTimeoutSpy);
          });

          it('should send metrics for SdpError error', () => {
            // SdpError is usually without a cause
            const fakeError = new Errors.SdpError(fakeErrorMessage, {name: fakeErrorName});

            eventListeners[MediaConnectionEventNames.ROAP_FAILURE](fakeError);

            checkMetricSent('client.media-engine.local-sdp-generated', fakeError);
            // expectedMetadataType is the error name in this case
            checkBehavioralMetricSent(
              BEHAVIORAL_METRICS.INVALID_ICE_CANDIDATE,
              Errors.ErrorCode.SdpError,
              fakeErrorMessage,
              fakeErrorName
            );
          });

          it('should send metrics for IceGatheringError error', () => {
            // IceGatheringError is usually without a cause
            const fakeError = new Errors.IceGatheringError(fakeErrorMessage, {
              name: fakeErrorName,
            });

            eventListeners[MediaConnectionEventNames.ROAP_FAILURE](fakeError);

            checkMetricSent('client.media-engine.local-sdp-generated', fakeError);
            // expectedMetadataType is the error name in this case
            checkBehavioralMetricSent(
              BEHAVIORAL_METRICS.INVALID_ICE_CANDIDATE,
              Errors.ErrorCode.IceGatheringError,
              fakeErrorMessage,
              fakeErrorName
            );
          });
        });

        describe('handles SDP events correctly', () => {
          beforeEach(() => {
            meeting.setupMediaConnectionListeners();
          });

          it('handles REMOTE_SDP_ANSWER_PROCESSED correctly', () => {
            // capture the start timestamp before any fake timers are installed
            const localSdpGeneratedTimestamp = Date.now() - 100;
            const clock = sinon.useFakeTimers();
            sinon.spy(clock, 'clearTimeout');
            meeting.deferSDPAnswer = {
              resolve: sinon.stub(),
            };
            meeting.sdpResponseTimer = '1234';

            // latency is computed as Date.now() - the stored local-sdp-generated timestamp,
            // so it is unaffected by any earlier remote-sdp-received timestamp saved on timeout
            webex.internal.newMetrics.callDiagnosticLatencies.latencyTimestamps = new Map([
              ['client.media-engine.local-sdp-generated', localSdpGeneratedTimestamp],
            ]);

            eventListeners[MediaConnectionEventNames.REMOTE_SDP_ANSWER_PROCESSED]();

            assert.calledOnce(webex.internal.newMetrics.submitClientEvent);
            assert.calledWithMatch(webex.internal.newMetrics.submitClientEvent, {
              name: 'client.media-engine.remote-sdp-received',
              payload: {
                eventData: {
                  localSDPGenRemoteSDPRecv: sinon.match(
                    (value) => typeof value === 'number' && value >= 100 && value < 5000
                  ),
                },
              },
              options: {meetingId: meeting.id},
            });

            // the high-volume ROAP_OFFER_TO_ANSWER_LATENCY behavioral metric is no longer sent
            assert.notCalled(Metrics.sendBehavioralMetric);

            assert.calledOnce(meeting.deferSDPAnswer.resolve);
            assert.calledOnce(clock.clearTimeout);
            assert.calledWith(clock.clearTimeout, '1234');
            assert.equal(meeting.sdpResponseTimer, undefined);
          });

          it('sends undefined localSDPGenRemoteSDPRecv when the local-sdp-generated timestamp is missing', () => {
            meeting.deferSDPAnswer = {
              resolve: sinon.stub(),
            };

            // no local-sdp-generated timestamp stored -> latency cannot be computed
            webex.internal.newMetrics.callDiagnosticLatencies.latencyTimestamps = new Map();

            eventListeners[MediaConnectionEventNames.REMOTE_SDP_ANSWER_PROCESSED]();

            assert.calledOnce(webex.internal.newMetrics.submitClientEvent);
            assert.calledWithMatch(webex.internal.newMetrics.submitClientEvent, {
              name: 'client.media-engine.remote-sdp-received',
              payload: {
                eventData: {
                  localSDPGenRemoteSDPRecv: undefined,
                },
              },
              options: {meetingId: meeting.id},
            });
          });

          it('handles LOCAL_SDP_OFFER_GENERATED correctly', () => {
            assert.equal(meeting.deferSDPAnswer, undefined);

            eventListeners[MediaConnectionEventNames.LOCAL_SDP_OFFER_GENERATED]();

            assert.calledOnce(webex.internal.newMetrics.submitClientEvent);
            assert.calledWithMatch(webex.internal.newMetrics.submitClientEvent, {
              name: 'client.media-engine.local-sdp-generated',
              options: {meetingId: meeting.id},
            });

            assert.notEqual(meeting.deferSDPAnswer, undefined);
          });

          it('handles LOCAL_SDP_ANSWER_GENERATED correctly', () => {
            eventListeners[MediaConnectionEventNames.LOCAL_SDP_ANSWER_GENERATED]();

            assert.calledOnce(webex.internal.newMetrics.submitClientEvent);
            assert.calledWithMatch(webex.internal.newMetrics.submitClientEvent, {
              name: 'client.media-engine.remote-sdp-received',
              options: {meetingId: meeting.id},
            });
          });
        });

        describe('handles MediaConnectionEventNames.ROAP_MESSAGE_TO_SEND correctly', () => {
          let sendRoapOKStub;
          let sendRoapMediaRequestStub;
          let sendRoapAnswerStub;
          let sendRoapErrorStub;

          beforeEach(() => {
            sendRoapOKStub = sinon.stub(meeting.roap, 'sendRoapOK').resolves({});
            sendRoapMediaRequestStub = sinon
              .stub(meeting.roap, 'sendRoapMediaRequest')
              .resolves({});
            sendRoapAnswerStub = sinon.stub(meeting.roap, 'sendRoapAnswer').resolves({});
            sendRoapErrorStub = sinon.stub(meeting.roap, 'sendRoapError').resolves({});

            meeting.setupMediaConnectionListeners();
          });

          it('handles OK message correctly', () => {
            eventListeners[MediaConnectionEventNames.ROAP_MESSAGE_TO_SEND]({
              roapMessage: {messageType: 'OK', seq: 1},
            });

            assert.calledOnce(sendRoapOKStub);
            assert.calledWith(sendRoapOKStub, {
              seq: 1,
              mediaId: meeting.mediaId,
              correlationId: meeting.correlationId,
            });
          });

          it('handles OFFER message correctly (no answer in the http response)', async () => {
            sinon.stub(meeting, 'roapMessageReceived');

            eventListeners[MediaConnectionEventNames.ROAP_MESSAGE_TO_SEND]({
              roapMessage: {
                messageType: 'OFFER',
                seq: 1,
                sdp: 'fake sdp',
                tieBreaker: 12345,
              },
            });

            await testUtils.flushPromises();

            assert.calledOnce(sendRoapMediaRequestStub);
            assert.calledWith(sendRoapMediaRequestStub, {
              seq: 1,
              sdp: 'fake sdp',
              tieBreaker: 12345,
              meeting,
            });
            assert.notCalled(meeting.roapMessageReceived);
          });

          it('handles OFFER message correctly (with an answer in the http response)', async () => {
            const fakeAnswer = {messageType: 'answer', sdp: 'sdp'};
            sendRoapMediaRequestStub.resolves({roapAnswer: fakeAnswer});
            sinon.stub(meeting, 'roapMessageReceived');

            eventListeners[MediaConnectionEventNames.ROAP_MESSAGE_TO_SEND]({
              roapMessage: {
                messageType: 'OFFER',
                seq: 1,
                sdp: 'fake sdp',
                tieBreaker: 12345,
              },
            });

            await testUtils.flushPromises();

            assert.calledOnce(sendRoapMediaRequestStub);
            assert.calledWith(sendRoapMediaRequestStub, {
              seq: 1,
              sdp: 'fake sdp',
              tieBreaker: 12345,
              meeting,
            });
            assert.calledWith(meeting.roapMessageReceived, fakeAnswer);
          });

          const runOfferSendingFailureTest = async (fakeError, canProceed, expectedErrorCode) => {
            const clock = sinon.useFakeTimers();
            sinon.spy(clock, 'clearTimeout');
            meeting.deferSDPAnswer = {reject: sinon.stub()};
            meeting.sdpResponseTimer = '1234';
            sendRoapMediaRequestStub.rejects(fakeError);
            sinon.stub(meeting, 'roapMessageReceived');
            const getErrorPayloadForClientErrorCodeStub =
              (webex.internal.newMetrics.callDiagnosticMetrics.getErrorPayloadForClientErrorCode =
                sinon
                  .stub()
                  .callsFake(({clientErrorCode}) => ({errorCode: clientErrorCode, fatal: true})));

            eventListeners[MediaConnectionEventNames.ROAP_MESSAGE_TO_SEND]({
              roapMessage: {
                messageType: 'OFFER',
                seq: 1,
                sdp: 'fake sdp',
                tieBreaker: 12345,
              },
            });

            await testUtils.flushPromises();

            assert.calledOnce(sendRoapMediaRequestStub);
            assert.calledWith(sendRoapMediaRequestStub, {
              seq: 1,
              sdp: 'fake sdp',
              tieBreaker: 12345,
              meeting,
            });
            assert.notCalled(meeting.roapMessageReceived);
            assert.calledOnce(meeting.deferSDPAnswer.reject);
            assert.calledOnce(clock.clearTimeout);
            assert.calledWith(clock.clearTimeout, '1234');
            assert.equal(meeting.sdpResponseTimer, undefined);

            assert.calledOnceWithExactly(getErrorPayloadForClientErrorCodeStub, {
              clientErrorCode: expectedErrorCode,
            });
            assert.calledWithMatch(webex.internal.newMetrics.submitClientEvent, {
              name: 'client.media-engine.remote-sdp-received',
              payload: {
                canProceed,
                errors: [{errorCode: expectedErrorCode, fatal: true}],
              },
              options: {
                meetingId: meeting.id,
                rawError: fakeError,
              },
            });
          };

          it('handles OFFER message correctly when request fails', async () => {
            const fakeError = new Error('fake error');

            await runOfferSendingFailureTest(fakeError, false, 2007);
          });

          it('handles OFFER message correctly when we get a non-homer answer', async () => {
            const fakeError = new MultistreamNotSupportedError();

            await runOfferSendingFailureTest(fakeError, true, 2012);
          });

          it('handles ANSWER message correctly', () => {
            eventListeners[MediaConnectionEventNames.ROAP_MESSAGE_TO_SEND]({
              roapMessage: {
                messageType: 'ANSWER',
                seq: 10,
                sdp: 'fake sdp answer',
                tieBreaker: 12345,
              },
            });

            assert.calledOnce(sendRoapAnswerStub);
            assert.calledWith(sendRoapAnswerStub, {
              seq: 10,
              sdp: 'fake sdp answer',
              mediaId: meeting.mediaId,
              correlationId: meeting.correlationId,
            });
          });

          it('sends metrics if fails to send roap ANSWER message', async () => {
            sendRoapAnswerStub.rejects(new Error('sending answer failed'));

            await eventListeners[MediaConnectionEventNames.ROAP_MESSAGE_TO_SEND]({
              roapMessage: {
                messageType: 'ANSWER',
                seq: 10,
                sdp: 'fake sdp answer',
                tieBreaker: 12345,
              },
            });
            await testUtils.flushPromises();

            assert.calledOnce(Metrics.sendBehavioralMetric);
            assert.calledWithMatch(
              Metrics.sendBehavioralMetric,
              BEHAVIORAL_METRICS.ROAP_ANSWER_FAILURE,
              {
                correlation_id: meeting.correlationId,
                locus_id: meeting.locusUrl.split('/').pop(),
                reason: 'sending answer failed',
              }
            );
          });

          [ErrorType.CONFLICT, ErrorType.DOUBLECONFLICT].forEach((errorType) =>
            it(`handles ERROR message indicating glare condition correctly (errorType=${errorType})`, () => {
              eventListeners[MediaConnectionEventNames.ROAP_MESSAGE_TO_SEND]({
                roapMessage: {
                  messageType: 'ERROR',
                  seq: 10,
                  errorType,
                  tieBreaker: 12345,
                },
              });

              assert.calledOnce(Metrics.sendBehavioralMetric);
              assert.calledWithMatch(
                Metrics.sendBehavioralMetric,
                BEHAVIORAL_METRICS.ROAP_GLARE_CONDITION,
                {
                  correlation_id: meeting.correlationId,
                  locus_id: meeting.locusUrl.split('/').pop(),
                  sequence: 10,
                }
              );

              assert.calledOnce(sendRoapErrorStub);
              assert.calledWith(sendRoapErrorStub, {
                seq: 10,
                errorType,
                mediaId: meeting.mediaId,
                correlationId: meeting.correlationId,
              });
            })
          );

          it('handles ERROR message indicating other errors correctly', () => {
            eventListeners[MediaConnectionEventNames.ROAP_MESSAGE_TO_SEND]({
              roapMessage: {
                messageType: 'ERROR',
                seq: 10,
                errorType: ErrorType.FAILED,
                tieBreaker: 12345,
              },
            });

            assert.notCalled(Metrics.sendBehavioralMetric);

            assert.calledOnce(sendRoapErrorStub);
            assert.calledWith(sendRoapErrorStub, {
              seq: 10,
              errorType: ErrorType.FAILED,
              mediaId: meeting.mediaId,
              correlationId: meeting.correlationId,
            });
          });
        });

        describe('audio and video source count change events', () => {
          beforeEach(() => {
            TriggerProxy.trigger.resetHistory();
            meeting.setupMediaConnectionListeners();
          });

          it('registers for audio and video source count changed', () => {
            assert.isFunction(
              eventListeners[MediaConnectionEventNames.VIDEO_SOURCES_COUNT_CHANGED]
            );
            assert.isFunction(
              eventListeners[MediaConnectionEventNames.AUDIO_SOURCES_COUNT_CHANGED]
            );
          });

          it('forwards the VIDEO_SOURCES_COUNT_CHANGED event as "media:remoteVideoSourceCountChanged"', () => {
            const numTotalSources = 10;
            const numLiveSources = 6;
            const mediaContent = 'SLIDES';

            sinon.stub(meeting.mediaRequestManagers.video, 'setNumCurrentSources');

            eventListeners[MediaConnectionEventNames.VIDEO_SOURCES_COUNT_CHANGED](
              numTotalSources,
              numLiveSources,
              mediaContent
            );

            assert.calledOnceWithExactly(
              TriggerProxy.trigger,
              meeting,
              sinon.match.object,
              'media:remoteVideoSourceCountChanged',
              {
                numTotalSources,
                numLiveSources,
                mediaContent,
              }
            );
          });

          it('forwards the AUDIO_SOURCES_COUNT_CHANGED event as "media:remoteAudioSourceCountChanged"', () => {
            const numTotalSources = 5;
            const numLiveSources = 2;
            const mediaContent = 'MAIN';

            eventListeners[MediaConnectionEventNames.AUDIO_SOURCES_COUNT_CHANGED](
              numTotalSources,
              numLiveSources,
              mediaContent
            );

            assert.calledOnceWithExactly(
              TriggerProxy.trigger,
              meeting,
              sinon.match.object,
              'media:remoteAudioSourceCountChanged',
              {
                numTotalSources,
                numLiveSources,
                mediaContent,
              }
            );
          });

          it('calls setNumCurrentSources() when receives VIDEO_SOURCES_COUNT_CHANGED event for MAIN', () => {
            const numTotalSources = 20;
            const numLiveSources = 10;

            const setNumCurrentSourcesSpy = sinon.stub(
              meeting.mediaRequestManagers.video,
              'setNumCurrentSources'
            );

            eventListeners[MediaConnectionEventNames.VIDEO_SOURCES_COUNT_CHANGED](
              numTotalSources,
              numLiveSources,
              'MAIN'
            );

            assert.calledOnceWithExactly(setNumCurrentSourcesSpy, numTotalSources, numLiveSources);
          });

          it('does not call setNumCurrentSources() when receives VIDEO_SOURCES_COUNT_CHANGED event for SLIDES', () => {
            const numTotalSources = 20;
            const numLiveSources = 10;

            const setNumCurrentSourcesSpy = sinon.stub(
              meeting.mediaRequestManagers.video,
              'setNumCurrentSources'
            );

            eventListeners[MediaConnectionEventNames.VIDEO_SOURCES_COUNT_CHANGED](
              numTotalSources,
              numLiveSources,
              'SLIDES'
            );

            assert.notCalled(setNumCurrentSourcesSpy);
          });
        });
      });

      describe('#setUpLocusInfoSelfListener', () => {
        it('listens to the self unadmitted guest event', (done) => {
          meeting.startKeepAlive = sinon.stub();
          meeting.updateLLMConnection = sinon.stub();
          meeting.locusInfo.emit({function: 'test', file: 'test'}, 'SELF_UNADMITTED_GUEST', test1);
          assert.calledOnceWithExactly(meeting.startKeepAlive);
          assert.calledThrice(TriggerProxy.trigger);
          assert.calledWith(
            TriggerProxy.trigger,
            sinon.match.instanceOf(Meeting),
            {file: 'meeting/index', function: 'setUpLocusInfoSelfListener'},
            'meeting:self:lobbyWaiting',
            {payload: test1}
          );
          assert.calledOnce(meeting.updateLLMConnection);
          assert.calledOnceWithExactly(
            Metrics.sendBehavioralMetric,
            BEHAVIORAL_METRICS.GUEST_ENTERED_LOBBY,
            {
              correlation_id: meeting.correlationId,
            }
          );
          done();
        });
        it('listens to the self admitted guest event and waits for token prefetch before reconnecting LLM', async () => {
          meeting.stopKeepAlive = sinon.stub();
          meeting.updateLLMConnection = sinon.stub();
          let resolvePrefetch;

          meeting.ensureDefaultDatachannelTokenAfterAdmit = sinon.stub().returns(
            new Promise((resolve) => {
              resolvePrefetch = resolve;
            })
          );
          meeting.rtcMetrics = {
            sendNextMetrics: sinon.stub(),
          };

          meeting.locusInfo.emit({function: 'test', file: 'test'}, 'SELF_ADMITTED_GUEST', test1);

          assert.calledOnceWithExactly(meeting.stopKeepAlive);
          assert.calledOnceWithExactly(meeting.ensureDefaultDatachannelTokenAfterAdmit);
          assert.calledThrice(TriggerProxy.trigger);
          assert.calledWith(
            TriggerProxy.trigger,
            sinon.match.instanceOf(Meeting),
            {file: 'meeting/index', function: 'setUpLocusInfoSelfListener'},
            'meeting:self:guestAdmitted',
            {payload: test1}
          );
          assert.notCalled(meeting.updateLLMConnection);
          assert.calledOnceWithExactly(meeting.rtcMetrics.sendNextMetrics);

          assert.calledOnceWithExactly(
            Metrics.sendBehavioralMetric,
            BEHAVIORAL_METRICS.GUEST_EXITED_LOBBY,
            {
              correlation_id: meeting.correlationId,
            }
          );

          resolvePrefetch(false);
          await Promise.resolve();
          await Promise.resolve();

          assert.calledOnce(meeting.updateLLMConnection);
        });

        it('listens to the breakouts changed event', () => {
          meeting.breakouts.updateBreakoutSessions = sinon.stub();

          const payload = 'payload';

          meeting.locusInfo.emit(
            {function: 'test', file: 'test'},
            'SELF_MEETING_BREAKOUTS_CHANGED',
            payload
          );

          assert.calledOnceWithExactly(meeting.breakouts.updateBreakoutSessions, payload);
          assert.calledWith(
            TriggerProxy.trigger,
            meeting,
            {file: 'meeting/index', function: 'setUpLocusInfoSelfListener'},
            EVENT_TRIGGERS.MEETING_BREAKOUTS_UPDATE
          );
        });

        it('listens to the self roles changed event', () => {
          const payload = {oldRoles: [], newRoles: ['COHOST', 'MODERATOR']};
          meeting.breakouts.updateCanManageBreakouts = sinon.stub();
          meeting.simultaneousInterpretation.updateCanManageInterpreters = sinon.stub();

          meeting.locusInfo.emit({function: 'test', file: 'test'}, 'SELF_ROLES_CHANGED', payload);

          assert.calledOnceWithExactly(meeting.breakouts.updateCanManageBreakouts, true);
          assert.calledOnceWithExactly(
            meeting.simultaneousInterpretation.updateCanManageInterpreters,
            true
          );
          assert.calledWith(
            TriggerProxy.trigger,
            meeting,
            {file: 'meeting/index', function: 'setUpLocusInfoSelfListener'},
            EVENT_TRIGGERS.MEETING_SELF_ROLES_CHANGED,
            {payload}
          );
        });

        it('listens to the brb state changed event', () => {
          const assertBrb = (enabled) => {
            meeting.brbState = createBrbState(meeting, false);
            meeting.locusInfo.emit(
              {function: 'test', file: 'test'},
              LOCUSINFO.EVENTS.SELF_MEETING_BRB_CHANGED,
              {brb: {enabled}}
            );
            assert.calledWithExactly(
              TriggerProxy.trigger,
              meeting,
              {file: 'meeting/index', function: 'setUpLocusInfoSelfListener'},
              EVENT_TRIGGERS.MEETING_SELF_BRB_UPDATE,
              {payload: {brb: {enabled}}}
            );
          };

          assertBrb(true);
          assertBrb(false);
        });

        it('listens to the interpretation changed event', () => {
          meeting.simultaneousInterpretation.updateSelfInterpretation = sinon.stub();

          const payload = 'payload';

          meeting.locusInfo.emit(
            {function: 'test', file: 'test'},
            'SELF_MEETING_INTERPRETATION_CHANGED',
            payload
          );

          assert.calledOnceWithExactly(
            meeting.simultaneousInterpretation.updateSelfInterpretation,
            payload
          );
          assert.calledWith(
            TriggerProxy.trigger,
            meeting,
            {file: 'meeting/index', function: 'setUpLocusInfoSelfListener'},
            EVENT_TRIGGERS.MEETING_INTERPRETATION_UPDATE
          );
        });

        it('listens to the self id changed event and updates aiEnableRequest', () => {
          meeting.aiEnableRequest = {
            selfParticipantIdUpdate: sinon.stub(),
          };

          const payload = {selfId: 'participant-test-123'};

          meeting.locusInfo.emit({function: 'test', file: 'test'}, 'SELF_ID_CHANGED', payload);

          assert.calledOnceWithExactly(
            meeting.aiEnableRequest.selfParticipantIdUpdate,
            payload.selfId
          );
        });
      });

      describe('#setUpBreakoutsListener', () => {
        it('listens to the closing event from breakouts and triggers the closing event', () => {
          TriggerProxy.trigger.reset();
          meeting.breakouts.trigger('BREAKOUTS_CLOSING');

          assert.calledWith(
            TriggerProxy.trigger,
            meeting,
            {file: 'meeting/index', function: 'setUpBreakoutsListener'},
            EVENT_TRIGGERS.MEETING_BREAKOUTS_CLOSING
          );
        });

        it('listens to the message event from breakouts and triggers the message event', () => {
          TriggerProxy.trigger.reset();

          const messageEvent = 'message';

          meeting.breakouts.trigger('MESSAGE', messageEvent);

          assert.calledWith(
            TriggerProxy.trigger,
            meeting,
            {file: 'meeting/index', function: 'setUpBreakoutsListener'},
            EVENT_TRIGGERS.MEETING_BREAKOUTS_MESSAGE,
            messageEvent
          );
        });

        it('listens to the members update event from breakouts and triggers the breakouts update event', () => {
          TriggerProxy.trigger.reset();
          meeting.breakouts.trigger('MEMBERS_UPDATE');

          assert.calledWith(
            TriggerProxy.trigger,
            meeting,
            {file: 'meeting/index', function: 'setUpBreakoutsListener'},
            EVENT_TRIGGERS.MEETING_BREAKOUTS_UPDATE
          );
        });

        it('should not trigger ASK_RETURN_TO_MAIN before joined', () => {
          TriggerProxy.trigger.reset();
          meeting.joinedWith = {state: 'NOT_JOINED'};
          meeting.breakouts.trigger('ASK_RETURN_TO_MAIN');
          assert.notCalled(TriggerProxy.trigger);
        });

        it('listens to the ask return to main event from breakouts and triggers the ask return to main event from meeting', () => {
          TriggerProxy.trigger.reset();
          meeting.joinedWith = {state: 'JOINED'};
          meeting.breakouts.trigger('ASK_RETURN_TO_MAIN');
          assert.calledWith(
            TriggerProxy.trigger,
            meeting,
            {file: 'meeting/index', function: 'setUpBreakoutsListener'},
            EVENT_TRIGGERS.MEETING_BREAKOUTS_ASK_RETURN_TO_MAIN
          );
        });

        it('listens to the leave event from breakouts and triggers the breakout leave event', () => {
          TriggerProxy.trigger.reset();
          meeting.breakouts.trigger('LEAVE_BREAKOUT');
          assert.calledWith(
            TriggerProxy.trigger,
            meeting,
            {file: 'meeting/index', function: 'setUpBreakoutsListener'},
            EVENT_TRIGGERS.MEETING_BREAKOUTS_LEAVE
          );
        });

        it('listens to the breakout ask for help event and triggers the ask for help event', () => {
          TriggerProxy.trigger.reset();
          const helpEvent = {sessionId: 'sessionId', participant: 'participant'};
          meeting.breakouts.trigger('ASK_FOR_HELP', helpEvent);
          assert.calledWith(
            TriggerProxy.trigger,
            meeting,
            {file: 'meeting/index', function: 'setUpBreakoutsListener'},
            EVENT_TRIGGERS.MEETING_BREAKOUTS_ASK_FOR_HELP,
            helpEvent
          );
        });

        it('listens to the preAssignments update event from breakouts and triggers the update event', () => {
          TriggerProxy.trigger.reset();
          meeting.breakouts.trigger('PRE_ASSIGNMENTS_UPDATE');

          assert.calledWith(
            TriggerProxy.trigger,
            meeting,
            {file: 'meeting/index', function: 'setUpBreakoutsListener'},
            EVENT_TRIGGERS.MEETING_BREAKOUTS_PRE_ASSIGNMENTS_UPDATE
          );
        });
      });

      describe('#setupLocusControlsListener', () => {
        it('listens to the locus breakouts update event', () => {
          const locus = {
            breakout: 'breakout',
          };

          meeting.breakouts.updateBreakout = sinon.stub();
          meeting.locusInfo.emit(
            {function: 'test', file: 'test'},
            'CONTROLS_MEETING_BREAKOUT_UPDATED',
            locus
          );

          assert.calledOnceWithExactly(meeting.breakouts.updateBreakout, locus.breakout);
          assert.calledWith(
            TriggerProxy.trigger,
            meeting,
            {file: 'meeting/index', function: 'setupLocusControlsListener'},
            EVENT_TRIGGERS.MEETING_BREAKOUTS_UPDATE
          );
        });

        it('listens to CONTROLS_MUTE_ON_ENTRY_CHANGED', async () => {
          const state = {example: 'value'};

          await meeting.locusInfo.emitScoped(
            {function: 'test', file: 'test'},
            LOCUSINFO.EVENTS.CONTROLS_MUTE_ON_ENTRY_CHANGED,
            {state}
          );

          assert.calledWith(
            TriggerProxy.trigger,
            meeting,
            {file: 'meeting/index', function: 'setupLocusControlsListener'},
            EVENT_TRIGGERS.MEETING_CONTROLS_MUTE_ON_ENTRY_UPDATED,
            {state}
          );
        });

        it('listens to MEETING_CONTROLS_SHARE_CONTROL_UPDATED', async () => {
          const state = {example: 'value'};

          await meeting.locusInfo.emitScoped(
            {function: 'test', file: 'test'},
            LOCUSINFO.EVENTS.CONTROLS_SHARE_CONTROL_CHANGED,
            {state}
          );

          assert.calledWith(
            TriggerProxy.trigger,
            meeting,
            {file: 'meeting/index', function: 'setupLocusControlsListener'},
            EVENT_TRIGGERS.MEETING_CONTROLS_SHARE_CONTROL_UPDATED,
            {state}
          );
        });

        it('listens to MEETING_CONTROLS_DISALLOW_UNMUTE_UPDATED', async () => {
          const state = {example: 'value'};

          await meeting.locusInfo.emitScoped(
            {function: 'test', file: 'test'},
            LOCUSINFO.EVENTS.CONTROLS_DISALLOW_UNMUTE_CHANGED,
            {state}
          );

          assert.calledWith(
            TriggerProxy.trigger,
            meeting,
            {file: 'meeting/index', function: 'setupLocusControlsListener'},
            EVENT_TRIGGERS.MEETING_CONTROLS_DISALLOW_UNMUTE_UPDATED,
            {state}
          );
        });

        it('listens to MEETING_CONTROLS_REACTIONS_UPDATED', async () => {
          const state = {example: 'value'};

          await meeting.locusInfo.emitScoped(
            {function: 'test', file: 'test'},
            LOCUSINFO.EVENTS.CONTROLS_REACTIONS_CHANGED,
            {state}
          );

          assert.calledWith(
            TriggerProxy.trigger,
            meeting,
            {file: 'meeting/index', function: 'setupLocusControlsListener'},
            EVENT_TRIGGERS.MEETING_CONTROLS_REACTIONS_UPDATED,
            {state}
          );
        });

        it('listens to MEETING_CONTROLS_VIEW_THE_PARTICIPANTS_LIST_UPDATED', async () => {
          const state = {example: 'value'};

          await meeting.locusInfo.emitScoped(
            {function: 'test', file: 'test'},
            LOCUSINFO.EVENTS.CONTROLS_VIEW_THE_PARTICIPANTS_LIST_CHANGED,
            {state}
          );

          assert.calledWith(
            TriggerProxy.trigger,
            meeting,
            {file: 'meeting/index', function: 'setupLocusControlsListener'},
            EVENT_TRIGGERS.MEETING_CONTROLS_VIEW_THE_PARTICIPANTS_LIST_UPDATED,
            {state}
          );
        });

        it('listens to MEETING_CONTROLS_RAISE_HAND_UPDATED', async () => {
          const state = {example: 'value'};

          await meeting.locusInfo.emitScoped(
            {function: 'test', file: 'test'},
            LOCUSINFO.EVENTS.CONTROLS_RAISE_HAND_CHANGED,
            {state}
          );

          assert.calledWith(
            TriggerProxy.trigger,
            meeting,
            {file: 'meeting/index', function: 'setupLocusControlsListener'},
            EVENT_TRIGGERS.MEETING_CONTROLS_RAISE_HAND_UPDATED,
            {state}
          );
        });

        it('listens to MEETING_CONTROLS_WEBCAST_UPDATED', async () => {
          const state = {example: 'value'};

          await meeting.locusInfo.emitScoped(
            {function: 'test', file: 'test'},
            LOCUSINFO.EVENTS.CONTROLS_WEBCAST_CHANGED,
            {state}
          );

          assert.calledWith(
            TriggerProxy.trigger,
            meeting,
            {file: 'meeting/index', function: 'setupLocusControlsListener'},
            EVENT_TRIGGERS.MEETING_CONTROLS_WEBCAST_UPDATED,
            {state}
          );
        });

        it('listens to MEETING_CONTROLS_AI_SUMMARY_NOTIFICATION_UPDATED', async () => {
          const aiSummaryNotification = {example: 'value'};

          await meeting.locusInfo.emitScoped(
            {function: 'test', file: 'test'},
            LOCUSINFO.EVENTS.CONTROLS_AI_SUMMARY_NOTIFICATION_UPDATED,
            {aiSummaryNotification}
          );

          assert.calledWith(
            TriggerProxy.trigger,
            meeting,
            {file: 'meeting/index', function: 'setupLocusControlsListener'},
            EVENT_TRIGGERS.MEETING_CONTROLS_AI_SUMMARY_NOTIFICATION_UPDATED,
            {aiSummaryNotification}
          );
        });

        it('listens to MEETING_CONTROLS_MEETING_FULL_UPDATED', async () => {
          const state = {example: 'value'};

          await meeting.locusInfo.emitScoped(
            {function: 'test', file: 'test'},
            LOCUSINFO.EVENTS.CONTROLS_MEETING_FULL_CHANGED,
            {state}
          );

          assert.calledWith(
            TriggerProxy.trigger,
            meeting,
            {file: 'meeting/index', function: 'setupLocusControlsListener'},
            EVENT_TRIGGERS.MEETING_CONTROLS_MEETING_FULL_UPDATED,
            {state}
          );
        });

        it('listens to MEETING_CONTROLS_PRACTICE_SESSION_STATUS_UPDATED', async () => {
          meeting.webinar.updatePracticeSessionStatus = sinon.stub();

          const state = {example: 'value'};

          await meeting.locusInfo.emitScoped(
            {function: 'test', file: 'test'},
            LOCUSINFO.EVENTS.CONTROLS_PRACTICE_SESSION_STATUS_UPDATED,
            {state}
          );

          assert.calledOnceWithExactly(meeting.webinar.updatePracticeSessionStatus, state);
          assert.calledWith(
            TriggerProxy.trigger,
            meeting,
            {file: 'meeting/index', function: 'setupLocusControlsListener'},
            EVENT_TRIGGERS.MEETING_CONTROLS_PRACTICE_SESSION_STATUS_UPDATED,
            {state}
          );
        });

        it('listens to MEETING_CONTROLS_STAGE_VIEW_UPDATED', async () => {
          const state = {example: 'value'};

          await meeting.locusInfo.emitScoped(
            {function: 'test', file: 'test'},
            LOCUSINFO.EVENTS.CONTROLS_STAGE_VIEW_UPDATED,
            {state}
          );

          assert.calledWith(
            TriggerProxy.trigger,
            meeting,
            {file: 'meeting/index', function: 'setupLocusControlsListener'},
            EVENT_TRIGGERS.MEETING_CONTROLS_STAGE_VIEW_UPDATED,
            {state}
          );
        });

        it('listens to MEETING_CONTROLS_VIDEO_UPDATED', async () => {
          const state = {example: 'value'};

          await meeting.locusInfo.emitScoped(
            {function: 'test', file: 'test'},
            LOCUSINFO.EVENTS.CONTROLS_VIDEO_CHANGED,
            {state}
          );

          assert.calledWith(
            TriggerProxy.trigger,
            meeting,
            {file: 'meeting/index', function: 'setupLocusControlsListener'},
            EVENT_TRIGGERS.MEETING_CONTROLS_VIDEO_UPDATED,
            {state}
          );
        });

        it('listens to CONTROLS_ANNOTATION_CHANGED', async () => {
          const state = {example: 'value'};

          await meeting.locusInfo.emitScoped(
            {function: 'test', file: 'test'},
            LOCUSINFO.EVENTS.CONTROLS_ANNOTATION_CHANGED,
            {state}
          );

          assert.calledWith(
            TriggerProxy.trigger,
            meeting,
            {file: 'meeting/index', function: 'setupLocusControlsListener'},
            EVENT_TRIGGERS.MEETING_CONTROLS_ANNOTATION_UPDATED,
            {state}
          );
        });

        it('listens to CONTROLS_AUTO_END_MEETING_WARNING_CHANGED', async () => {
          const state = {example: 'value'};

          await meeting.locusInfo.emitScoped(
            {function: 'test', file: 'test'},
            LOCUSINFO.EVENTS.CONTROLS_AUTO_END_MEETING_WARNING_CHANGED,
            {state}
          );

          assert.calledWith(
            TriggerProxy.trigger,
            meeting,
            {file: 'meeting/index', function: 'setupLocusControlsListener'},
            EVENT_TRIGGERS.MEETING_CONTROLS_AUTO_END_MEETING_WARNING_UPDATED,
            {state}
          );
        });

        it('listens to CONTROLS_REMOTE_DESKTOP_CONTROL_CHANGED', async () => {
          const state = {example: 'value'};

          await meeting.locusInfo.emitScoped(
            {function: 'test', file: 'test'},
            LOCUSINFO.EVENTS.CONTROLS_REMOTE_DESKTOP_CONTROL_CHANGED,
            {state}
          );

          assert.calledWith(
            TriggerProxy.trigger,
            meeting,
            {file: 'meeting/index', function: 'setupLocusControlsListener'},
            EVENT_TRIGGERS.MEETING_CONTROLS_REMOTE_DESKTOP_CONTROL_UPDATED,
            {state}
          );
        });

        it('listens to CONTROLS_POLLING_QA_CHANGED', async () => {
          const state = {example: 'value'};

          await meeting.locusInfo.emitScoped(
            {function: 'test', file: 'test'},
            LOCUSINFO.EVENTS.CONTROLS_POLLING_QA_CHANGED,
            {state}
          );

          assert.calledWith(
            TriggerProxy.trigger,
            meeting,
            {file: 'meeting/index', function: 'setupLocusControlsListener'},
            EVENT_TRIGGERS.MEETING_CONTROLS_POLLING_QA_UPDATED,
            {state}
          );
        });

        const recordingTestCases = [
          {
            description: 'triggers MEETING_STARTED_RECORDING when state is RECORDING',
            state: RECORDING_STATE.RECORDING,
            expectedEvent: EVENT_TRIGGERS.MEETING_STARTED_RECORDING,
            expectedRecordingState: RECORDING_STATE.RECORDING,
          },
          {
            description: 'triggers MEETING_STOPPED_RECORDING when state is IDLE',
            state: RECORDING_STATE.IDLE,
            expectedEvent: EVENT_TRIGGERS.MEETING_STOPPED_RECORDING,
            expectedRecordingState: RECORDING_STATE.IDLE,
          },
          {
            description: 'triggers MEETING_PAUSED_RECORDING when state is PAUSED',
            state: RECORDING_STATE.PAUSED,
            expectedEvent: EVENT_TRIGGERS.MEETING_PAUSED_RECORDING,
            expectedRecordingState: RECORDING_STATE.PAUSED,
          },
          {
            description:
              'triggers MEETING_RESUMED_RECORDING and sets state to RECORDING when state is RESUMED',
            state: RECORDING_STATE.RESUMED,
            expectedEvent: EVENT_TRIGGERS.MEETING_RESUMED_RECORDING,
            expectedRecordingState: RECORDING_STATE.RECORDING,
          },
        ];

        recordingTestCases.forEach(
          ({description, state, expectedEvent, expectedRecordingState}) => {
            it(`listens to CONTROLS_RECORDING_UPDATED - ${description}`, async () => {
              const modifiedBy = 'user-id-123';
              const lastModified = '2026-01-01T00:00:00Z';

              await meeting.locusInfo.emitScoped(
                {function: 'test', file: 'test'},
                LOCUSINFO.EVENTS.CONTROLS_RECORDING_UPDATED,
                {
                  state,
                  modifiedBy,
                  lastModified,
                  modifiedByServiceAppName: undefined,
                  modifiedByServiceAppId: undefined,
                }
              );

              assert.deepEqual(meeting.recording, {
                state: expectedRecordingState,
                modifiedBy,
                lastModified,
                modifiedByServiceAppName: undefined,
                modifiedByServiceAppId: undefined,
              });

              assert.calledWith(
                TriggerProxy.trigger,
                meeting,
                {file: 'meeting/index', function: 'setupLocusControlsListener'},
                expectedEvent,
                meeting.recording
              );
            });
          }
        );

        it('listens to CONTROLS_RECORDING_UPDATED and includes modifiedByServiceAppName and modifiedByServiceAppId when present', async () => {
          const modifiedBy = 'user-id-123';
          const lastModified = '2026-01-01T00:00:00Z';
          const modifiedByServiceAppName = 'My Bot';
          const modifiedByServiceAppId = 'app-id-123';

          await meeting.locusInfo.emitScoped(
            {function: 'test', file: 'test'},
            LOCUSINFO.EVENTS.CONTROLS_RECORDING_UPDATED,
            {
              state: RECORDING_STATE.RECORDING,
              modifiedBy,
              lastModified,
              modifiedByServiceAppName,
              modifiedByServiceAppId,
            }
          );

          assert.deepEqual(meeting.recording, {
            state: RECORDING_STATE.RECORDING,
            modifiedBy,
            lastModified,
            modifiedByServiceAppName,
            modifiedByServiceAppId,
          });

          assert.calledWith(
            TriggerProxy.trigger,
            meeting,
            {file: 'meeting/index', function: 'setupLocusControlsListener'},
            EVENT_TRIGGERS.MEETING_STARTED_RECORDING,
            meeting.recording
          );
        });

        it('listens to the locus interpretation update event', () => {
          const interpretation = {
            siLanguages: [{languageCode: 20, languageName: 'en'}],
          };

          meeting.simultaneousInterpretation.updateInterpretation = sinon.stub();
          meeting.locusInfo.emit(
            {function: 'test', file: 'test'},
            'CONTROLS_MEETING_INTERPRETATION_UPDATED',
            {interpretation}
          );

          assert.calledOnceWithExactly(
            meeting.simultaneousInterpretation.updateInterpretation,
            interpretation
          );
          assert.calledWith(
            TriggerProxy.trigger,
            meeting,
            {file: 'meeting/index', function: 'setupLocusControlsListener'},
            EVENT_TRIGGERS.MEETING_INTERPRETATION_UPDATE
          );
        });

        it('listens to the locus manual caption update event', () => {
          meeting.locusInfo.emit(
            {function: 'test', file: 'test'},
            'CONTROLS_MEETING_MANUAL_CAPTION_UPDATED',
            {enable: true}
          );

          assert.calledWith(
            TriggerProxy.trigger,
            meeting,
            {file: 'meeting/index', function: 'setupLocusControlsListener'},
            EVENT_TRIGGERS.MEETING_MANUAL_CAPTION_UPDATED
          );
        });
      });

      describe('#setUpLocusUrlListener', () => {
        it('listens to the locus url update event', (done) => {
          const newLocusUrl = 'newLocusUrl/12345';
          const payload = {url: newLocusUrl};

          meeting.members = {locusUrlUpdate: sinon.stub().returns(Promise.resolve(test1))};
          meeting.recordingController = {setLocusUrl: sinon.stub().returns(undefined)};
          meeting.controlsOptionsManager = {setLocusUrl: sinon.stub().returns(undefined)};

          meeting.breakouts.locusUrlUpdate = sinon.stub();
          meeting.annotation.locusUrlUpdate = sinon.stub();
          meeting.simultaneousInterpretation.locusUrlUpdate = sinon.stub();
          meeting.webinar.locusUrlUpdate = sinon.stub();
          meeting.aiEnableRequest.locusUrlUpdate = sinon.stub();

          meeting.locusInfo.emit(
            {function: 'test', file: 'test'},
            'LOCUS_INFO_UPDATE_URL',
            payload
          );
          assert.calledWith(meeting.members.locusUrlUpdate, newLocusUrl);
          assert.calledOnceWithExactly(meeting.breakouts.locusUrlUpdate, newLocusUrl);
          assert.calledOnceWithExactly(meeting.annotation.locusUrlUpdate, newLocusUrl);
          assert.calledWith(meeting.members.locusUrlUpdate, newLocusUrl);
          assert.calledWith(meeting.recordingController.setLocusUrl, newLocusUrl);
          assert.calledWith(meeting.controlsOptionsManager.setLocusUrl, newLocusUrl, false);
          assert.calledWith(meeting.simultaneousInterpretation.locusUrlUpdate, newLocusUrl);
          assert.calledWith(meeting.webinar.locusUrlUpdate, newLocusUrl);
          assert.calledWith(meeting.aiEnableRequest.locusUrlUpdate, newLocusUrl);
          assert.equal(meeting.locusUrl, newLocusUrl);
          assert(meeting.locusId, '12345');

          assert.calledThrice(TriggerProxy.trigger);
          assert.calledWith(
            TriggerProxy.trigger,
            sinon.match.instanceOf(Meeting),
            {
              file: 'meeting/index',
              function: 'setUpLocusSelfListener',
            },
            EVENT_TRIGGERS.MEETING_LOCUS_URL_UPDATE,
            {locusUrl: 'newLocusUrl/12345'}
          );

          done();
        });
        it('update mainLocusUrl for controlsOptionManager if payload.isMainLocus as true', (done) => {
          const newLocusUrl = 'newLocusUrl/12345';
          const payload = {url: newLocusUrl, isMainLocus: true};

          meeting.controlsOptionsManager = {setLocusUrl: sinon.stub().returns(undefined)};

          meeting.locusInfo.emit(
            {function: 'test', file: 'test'},
            'LOCUS_INFO_UPDATE_URL',
            payload
          );

          assert.calledWith(meeting.controlsOptionsManager.setLocusUrl, newLocusUrl, true);

          done();
        });
      });

      describe('#setUpLocusServicesListener', () => {
        it('listens to the locus services update event', (done) => {
          const newLocusServices = {
            services: {
              record: {
                url: 'url',
              },
              approval: {
                url: 'url',
              },
            },
          };

          meeting.recordingController = {
            setServiceUrl: sinon.stub().returns(undefined),
            setSessionId: sinon.stub().returns(undefined),
          };
          meeting.annotation = {
            approvalUrlUpdate: sinon.stub().returns(undefined),
          };
          meeting.simultaneousInterpretation = {
            approvalUrlUpdate: sinon.stub().returns(undefined),
          };
          meeting.aiEnableRequest = {
            approvalUrlUpdate: sinon.stub().returns(undefined),
          };

          meeting.locusInfo.emit(
            {function: 'test', file: 'test'},
            'LINKS_SERVICES',
            newLocusServices
          );

          assert.calledWith(
            meeting.recordingController.setServiceUrl,
            newLocusServices.services.record.url
          );
          assert.calledWith(
            meeting.annotation.approvalUrlUpdate,
            newLocusServices.services.approval.url
          );
          assert.calledWith(
            meeting.simultaneousInterpretation.approvalUrlUpdate,
            newLocusServices.services.approval.url
          );
          assert.calledWith(
            meeting.aiEnableRequest.approvalUrlUpdate,
            newLocusServices.services.approval.url
          );
          assert.calledOnce(meeting.recordingController.setSessionId);
          done();
        });
      });

      describe('#setUpLocusResourcesListener', () => {
        it('listens to the locus resources update event', (done) => {
          const newLocusResources = {
            resources: {
              webcastInstance: {
                url: 'url',
              },
            },
          };

          meeting.webinar = {
            updateWebcastUrl: sinon.stub().returns(undefined),
          };

          meeting.locusInfo.emit(
            {function: 'test', file: 'test'},
            'LINKS_RESOURCES',
            newLocusResources
          );

          assert.calledWith(meeting.webinar.updateWebcastUrl, newLocusResources);

          done();
        });
      });

      describe('#setUpLocusInfoMediaInactiveListener', () => {
        it('listens to disconnect due to un activity ', (done) => {
          TriggerProxy.trigger.reset();
          meeting.locusInfo.emit(
            {function: 'test', file: 'test'},
            EVENTS.DISCONNECT_DUE_TO_INACTIVITY,
            {reason: 'inactive'}
          );
          assert.calledTwice(TriggerProxy.trigger);

          assert.calledWith(
            TriggerProxy.trigger,
            meeting,
            {file: 'meeting/index', function: 'setUpLocusInfoMediaInactiveListener'},
            EVENTS.REQUEST_UPLOAD_LOGS,
            meeting
          );

          assert.calledWith(
            TriggerProxy.trigger,
            meeting,
            {file: 'meeting/index', function: 'setUpLocusInfoMediaInactiveListener'},
            EVENT_TRIGGERS.MEETING_SELF_LEFT,
            'inactive'
          );

          done();
        });

        it('listens to disconnect due to in activity and rejoin', (done) => {
          TriggerProxy.trigger.reset();
          sinon.stub(meeting, 'reconnect');

          meeting.config.reconnection.autoRejoin = true;
          meeting.locusInfo.emit(
            {function: 'test', file: 'test'},
            EVENTS.DISCONNECT_DUE_TO_INACTIVITY,
            {reason: 'inactive'}
          );
          assert.calledOnce(TriggerProxy.trigger);

          assert.calledWith(
            TriggerProxy.trigger,
            meeting,
            {file: 'meeting/index', function: 'setUpLocusInfoMediaInactiveListener'},
            EVENTS.REQUEST_UPLOAD_LOGS,
            meeting
          );

          assert.calledOnce(meeting.reconnect);

          meeting.reconnect.restore();

          done();
        });
      });

      describe('#setUpLocusInfoMeetingListener', () => {
        let cleanUpSpy;

        [
          {
            description: 'host ends the meeting',
            parsedLocus: {fullState: {type: 'MEETING', state: 'INACTIVE'}},
          },
          {
            description: 'host removes this user',
            parsedLocus: {
              fullState: {type: 'MEETING', state: 'ACTIVE'},
              self: {removed: true},
            },
          },
        ].forEach(({description, parsedLocus}) => {
          it(`stops E2EE when Locus destroys the meeting without a leave (${description})`, async () => {
            const e2eeStop = sinon.stub().resolves();
            const destroyListener = sinon.spy();

            meeting.e2ee = {stop: e2eeStop};
            meeting.locusInfo.parsedLocus = parsedLocus;
            meeting.locusInfo.fullState = parsedLocus.fullState;
            meeting.locusInfo.on(EVENTS.DESTROY_MEETING, destroyListener);

            meeting.locusInfo.isMeetingActive();
            await testUtils.flushPromises();

            assert.calledOnceWithMatch(destroyListener, {shouldLeave: false});
            assert.calledOnce(e2eeStop);
          });
        });

        it('listens to destroy meeting event from locus info  ', (done) => {
          TriggerProxy.trigger.reset();
          sinon.stub(meeting.reconnectionManager, 'cleanUp');
          cleanUpSpy = sinon.stub(MeetingUtil, 'cleanUp');

          meeting.locusInfo.emit({function: 'test', file: 'test'}, EVENTS.DESTROY_MEETING, {
            shouldLeave: false,
            reason: 'ended',
          });
          assert.calledOnce(TriggerProxy.trigger);
          assert.calledOnce(MeetingUtil.cleanUp);
          assert.calledWith(
            TriggerProxy.trigger,
            meeting,
            {
              file: 'meeting/index',
              function: 'setUpLocusInfoMeetingListener',
            },
            EVENTS.DESTROY_MEETING,
            {
              reason: 'ended',
              meetingId: meeting.id,
            }
          );
          cleanUpSpy.restore();
          done();
        });
      });

      describe('#setUpInterpretationListener', () => {
        it('listens to the support languages update event from interpretation and triggers the update event', () => {
          TriggerProxy.trigger.reset();
          meeting.simultaneousInterpretation.trigger('SUPPORT_LANGUAGES_UPDATE');

          assert.calledWith(
            TriggerProxy.trigger,
            meeting,
            {file: 'meeting/index', function: 'setUpInterpretationListener'},
            EVENT_TRIGGERS.MEETING_INTERPRETATION_SUPPORT_LANGUAGES_UPDATE
          );
        });

        it('listens to the handoff request event from interpretation and triggers the update event', () => {
          TriggerProxy.trigger.reset();
          const payload = {};
          meeting.simultaneousInterpretation.trigger('HANDOFF_REQUESTS_ARRIVED', payload);

          assert.calledWith(
            TriggerProxy.trigger,
            meeting,
            {file: 'meeting/index', function: 'setUpInterpretationListener'},
            EVENT_TRIGGERS.MEETING_INTERPRETATION_HANDOFF_REQUESTS_ARRIVED,
            payload
          );
        });
      });
    });
    describe('Private Detailed API and Helpers', () => {
      let sandbox;

      beforeEach(() => {
        sandbox = sinon.createSandbox();
        sandbox.stub(meeting.mediaProperties, 'unsetRemoteStreams').returns(Promise.resolve());
      });

      afterEach(() => {
        sandbox.restore();
        sandbox = null;
      });

      describe('#releaseScreenShareFloor', () => {
        it('should have #releaseScreenShareFloor', () => {
          assert.exists(meeting.releaseScreenShareFloor);
        });
        beforeEach(() => {
          meeting.selfId = 'some self id';
          meeting.locusInfo.mediaShares = [
            {name: 'content', url: url1, floor: {beneficiary: {id: meeting.selfId}}},
          ];
          meeting.locusInfo.self = {url: url2};
          meeting.mediaProperties = {mediaDirection: {sendShare: true}};
          meeting.meetingRequest.changeMeetingFloor = sinon.stub().returns(Promise.resolve());
          (meeting.deviceUrl = 'deviceUrl.com'), (meeting.localShareInstanceId = '1234-5678');
          webex.internal.newMetrics.callDiagnosticLatencies.saveTimestamp = sinon.stub();
          webex.internal.newMetrics.callDiagnosticLatencies.getShareDuration = sinon
            .stub()
            .returns(1000);
        });
        it('should call changeMeetingFloor()', async () => {
          meeting.screenShareFloorState = 'GRANTED';
          const share = meeting.releaseScreenShareFloor();

          assert.calledWith(meeting.meetingRequest.changeMeetingFloor, {
            disposition: FLOOR_ACTION.RELEASED,
            personUrl: url2,
            deviceUrl: 'deviceUrl.com',
            uri: url1,
            resourceUrl: undefined,
            shareInstanceId: '1234-5678',
          });

          assert.exists(share.then);
          await share;
          assert.calledOnce(meeting.meetingRequest.changeMeetingFloor);

          // ensure the share stop timestamp is saved
          assert.calledWith(webex.internal.newMetrics.callDiagnosticLatencies.saveTimestamp, {
            key: 'internal.client.share.stopped',
          });

          // ensure the CA share stopped metric is submitted with duration
          assert.calledWith(webex.internal.newMetrics.submitClientEvent, {
            name: 'client.share.stopped',
            payload: {
              mediaType: 'share',
              shareInstanceId: meeting.localShareInstanceId,
              shareDuration: 1000,
            },
            options: {meetingId: meeting.id},
          });
        });
        it('should not call changeMeetingFloor() if someone else already has the floor', async () => {
          // change selfId so that it doesn't match the beneficiary id from meeting.locusInfo.mediaShares
          meeting.selfId = 'new self id';

          const share = meeting.releaseScreenShareFloor();

          assert.exists(share.then);
          await share;
          assert.notCalled(meeting.meetingRequest.changeMeetingFloor);
        });
      });

      describe('#setSipUri', () => {
        it('should set the sip Uri and return null', () => {
          assert.notOk(meeting.sipUri);
          meeting.setSipUri(test1);
          assert.equal(meeting.sipUri, test1);
        });
      });

      describe('#finalizeMeetingAfterInitialLocusSetup', () => {
        it('refreshes destination from synced locus when destination type is LOCUS_ID', () => {
          const syncedLocus = {url: 'https://locus.example.com/locus/123', info: {topic: 'x'}};

          meeting.destinationType = DESTINATION_TYPE.LOCUS_ID;
          meeting.destination = {info: {topic: 'old'}};

          meeting.finalizeMeetingAfterInitialLocusSetup(syncedLocus);

          assert.equal(meeting.destination, syncedLocus);
        });

        it('does not refresh destination when destination type is not LOCUS_ID', () => {
          const syncedLocus = {url: 'https://locus.example.com/locus/123', info: {topic: 'x'}};
          const originalDestination = {destination: 'original-destination'};

          meeting.destinationType = DESTINATION_TYPE.CONVERSATION_URL;
          meeting.destination = originalDestination;

          meeting.finalizeMeetingAfterInitialLocusSetup(syncedLocus);

          assert.equal(meeting.destination, originalDestination);
        });

        it('fetches meeting info when meetingInfo is empty and destination has info', () => {
          const fetchMeetingInfoStub = sinon.stub(meeting, 'fetchMeetingInfo').resolves();

          meeting.meetingInfo = {};
          meeting.destination = {url: 'https://locus.example.com/locus/123', info: {topic: 'x'}};

          meeting.finalizeMeetingAfterInitialLocusSetup({});

          assert.calledOnceWithExactly(fetchMeetingInfoStub, {});
        });

        it('does not fetch meeting info when destination has no info', () => {
          const fetchMeetingInfoStub = sinon.stub(meeting, 'fetchMeetingInfo').resolves();

          meeting.meetingInfo = {};
          meeting.destination = {url: 'https://locus.example.com/locus/123'};

          meeting.finalizeMeetingAfterInitialLocusSetup({});

          assert.notCalled(fetchMeetingInfoStub);
        });

        it('does not fetch meeting info when meetingInfo is already populated', () => {
          const fetchMeetingInfoStub = sinon.stub(meeting, 'fetchMeetingInfo').resolves();

          meeting.meetingInfo = {meetingJoinUrl: 'https://example.com/join/abc'};
          meeting.destination = {url: 'https://locus.example.com/locus/123', info: {topic: 'x'}};

          meeting.finalizeMeetingAfterInitialLocusSetup({});

          assert.notCalled(fetchMeetingInfoStub);
        });

        it('does not fetch meeting info when delayed fetch timer is already scheduled', () => {
          const fetchMeetingInfoStub = sinon.stub(meeting, 'fetchMeetingInfo').resolves();

          meeting.meetingInfo = {};
          meeting.destination = {url: 'https://locus.example.com/locus/123', info: {topic: 'x'}};
          meeting.fetchMeetingInfoTimeoutId = 42;

          meeting.finalizeMeetingAfterInitialLocusSetup({});

          assert.notCalled(fetchMeetingInfoStub);
        });

        ['CALL', 'SIP_BRIDGE', 'SPACE_SHARE'].forEach((fullStateType) => {
          it(`does not fetch meeting info when destination is a 1:1 call (fullState.type ${fullStateType})`, () => {
            const fetchMeetingInfoStub = sinon.stub(meeting, 'fetchMeetingInfo').resolves();

            meeting.meetingInfo = {};
            meeting.destination = {
              url: 'https://locus.example.com/locus/123',
              info: {topic: 'x'},
            };

            meeting.finalizeMeetingAfterInitialLocusSetup({fullState: {type: fullStateType}});

            assert.notCalled(fetchMeetingInfoStub);
          });
        });

        it('swallows async fetchMeetingInfo errors and logs info', async () => {
          const error = new Error('fetch failed');

          meeting.meetingInfo = {};
          meeting.destination = {url: 'https://locus.example.com/locus/123', info: {topic: 'x'}};
          sinon.stub(meeting, 'fetchMeetingInfo').returns(Promise.reject(error));
          const loggerInfoStub = sinon.stub(LoggerProxy.logger, 'info');

          await meeting.finalizeMeetingAfterInitialLocusSetup({});

          assert.calledOnce(loggerInfoStub);
          assert.match(
            loggerInfoStub.firstCall.args[0],
            /Meeting:index#finalizeMeetingAfterInitialLocusSetup --> deferred fetchMeetingInfo failed: fetch failed/
          );
        });
      });

      describe('#emailInput', () => {
        it('should set the email input', () => {
          assert.notOk(meeting.emailInput);
          meeting.emailInput = 'current';
          assert.equal(meeting.emailInput, 'current');
        });
      });

      describe('#userNameInput', () => {
        it('should set the user name input', () => {
          assert.notOk(meeting.userNameInput);
          meeting.userNameInput = 'current';
          assert.equal(meeting.userNameInput, 'current');
        });
      });

      describe('#setPermissionTokenPayload', () => {
        let now;
        let clock;

        beforeEach(() => {
          now = Date.now();

          // mock `new Date()` with constant `now`
          clock = sinon.useFakeTimers(now);
        });

        afterEach(() => {
          clock.restore();
        });
        it('sets correctly', () => {
          assert.notOk(meeting.permissionTokenPayload);

          const permissionTokenPayloadData = {permission: {userPolicies: {a: true}}, exp: '123456'};

          meeting.setPermissionTokenPayload(
            'eyJhbGciOiJIUzI1NiJ9.eyJleHAiOiIxMjM0NTYiLCJwZXJtaXNzaW9uIjp7InVzZXJQb2xpY2llcyI6eyJhIjp0cnVlfX19.wkTk0Hp8sUlq2wi2nP4-Ym4Xb7aEUHzyXA1kzk6f0V0'
          );

          assert.deepEqual(meeting.permissionTokenPayload, permissionTokenPayloadData);
          assert.deepEqual(meeting.permissionTokenReceivedLocalTime, now);
        });
      });

      describe('#setSelfUserPolicies', () => {
        it('sets correctly when policy data is present in token', () => {
          assert.notOk(meeting.selfUserPolicies);

          const testUrl = 'https://example.com';

          const policyData = {
            permission: {
              userPolicies: {a: true},
              enforceVBGImagesURL: testUrl,
            },
          };
          meeting.permissionTokenPayload = policyData;

          meeting.setSelfUserPolicies();

          assert.deepEqual(meeting.selfUserPolicies, policyData.permission.userPolicies);
          assert.equal(meeting.enforceVBGImagesURL, testUrl);
        });

        it('handles missing permission data', () => {
          assert.notOk(meeting.selfUserPolicies);

          const policyData = {};
          meeting.permissionTokenPayload = policyData;

          meeting.setSelfUserPolicies();

          assert.deepEqual(meeting.selfUserPolicies, undefined);
        });

        it('handles missing policy data', () => {
          assert.notOk(meeting.selfUserPolicies);

          const policyData = {permission: {}};
          meeting.permissionTokenPayload = policyData;

          meeting.setSelfUserPolicies();

          assert.deepEqual(meeting.selfUserPolicies, undefined);
        });

        it('handles missing token', () => {
          assert.notOk(meeting.selfUserPolicies);

          meeting.setSelfUserPolicies();

          assert.deepEqual(meeting.selfUserPolicies, undefined);
        });
      });

      describe('#unsetRemoteStreams', () => {
        it('should unset the remote streams and return null', () => {
          meeting.mediaProperties.unsetRemoteStreams = sinon.stub().returns(true);
          meeting.unsetRemoteStreams();
          assert.calledOnce(meeting.mediaProperties.unsetRemoteStreams);
        });
      });
      // TODO: remove
      describe('#setMercuryListener', () => {
        it('should listen to mercury events', () => {
          meeting.reconnect = sinon.stub().returns(true);
          meeting.webex.internal.mercury.on = sinon.stub().returns(true);
          meeting.setMercuryListener(test1, test2);
          assert.instanceOf(meeting.reconnectionManager, ReconnectionManager);
          assert.calledTwice(meeting.webex.internal.mercury.on);
        });
      });
      describe('#closePeerConnections', () => {
        it('should close the webrtc media connection, and return a promise', async () => {
          const setNetworkStatusSpy = sinon.spy(meeting, 'setNetworkStatus');
          const fakeWebrtcMediaConnection = {close: sinon.stub()};
          meeting.mediaProperties.webrtcMediaConnection = fakeWebrtcMediaConnection;

          meeting.audio = {id: 'fakeAudioMuteState'};
          meeting.video = {id: 'fakeVideoMuteState'};

          const pcs = meeting.closePeerConnections();

          assert.exists(pcs.then);
          await pcs;
          assert.calledOnce(fakeWebrtcMediaConnection.close);
          assert.calledOnceWithExactly(setNetworkStatusSpy, undefined);
          assert.equal(meeting.audio, null);
          assert.equal(meeting.video, null);
          assert.equal(meeting.mediaProperties.webrtcMediaConnection, null);
        });

        it('should close the webrtc media connection, but keep audio and video props unchanged if called with resetMuteStates=false', async () => {
          const setNetworkStatusSpy = sinon.spy(meeting, 'setNetworkStatus');
          const fakeWebrtcMediaConnection = {close: sinon.stub()};
          meeting.mediaProperties.webrtcMediaConnection = fakeWebrtcMediaConnection;

          const fakeAudio = {id: 'fakeAudioMuteState'};
          const fakeVideo = {id: 'fakeVideoMuteState'};

          meeting.audio = fakeAudio;
          meeting.video = fakeVideo;

          await meeting.closePeerConnections(false);

          assert.calledOnce(fakeWebrtcMediaConnection.close);
          assert.calledOnceWithExactly(setNetworkStatusSpy, undefined);
          assert.equal(meeting.audio, fakeAudio);
          assert.equal(meeting.video, fakeVideo);
          assert.equal(meeting.mediaProperties.webrtcMediaConnection, null);
        });
      });

      describe('#unsetPeerConnections', () => {
        it('should unset the peer connections', () => {
          meeting.mediaProperties.unsetPeerConnection = sinon.stub().returns(true);
          meeting.webex.internal.mercury.off = sinon.stub().returns(true);
          meeting.unsetPeerConnections();
          assert.calledOnce(meeting.mediaProperties.unsetPeerConnection);
          assert.notCalled(meeting.webex.internal.mercury.off);
        });

        it('should unset the peer connections and turn off mercury listeners if config.reconnection.detection is true', () => {
          meeting.config.reconnection.detection = true;
          meeting.mediaProperties.unsetPeerConnection = sinon.stub().returns(true);
          meeting.webex.internal.mercury.off = sinon.stub().returns(true);
          meeting.unsetPeerConnections();
          assert.calledOnce(meeting.mediaProperties.unsetPeerConnection);
          assert.calledTwice(meeting.webex.internal.mercury.off);
          assert.calledWith(meeting.webex.internal.mercury.off.firstCall, ONLINE);
          assert.calledWith(meeting.webex.internal.mercury.off.secondCall, OFFLINE);
        });
      });

      describe('localConstraintsChangeHandler', () => {
        it('calls updatePreferredBitrateKbps when not multistream', () => {
          meeting.isMultistream = false;
          meeting.mediaProperties.webrtcMediaConnection = {
            updatePreferredBitrateKbps: sinon.stub(),
          };

          meeting.localConstraintsChangeHandler();

          assert.calledOnce(
            meeting.mediaProperties.webrtcMediaConnection.updatePreferredBitrateKbps
          );
        });

        it('does not call updatePreferredBitrateKbps when multistream', () => {
          meeting.isMultistream = true;
          meeting.mediaProperties.webrtcMediaConnection = {
            updatePreferredBitrateKbps: sinon.stub(),
          };

          meeting.localConstraintsChangeHandler();

          assert.notCalled(
            meeting.mediaProperties.webrtcMediaConnection.updatePreferredBitrateKbps
          );
        });

        it('does not throw when webrtcMediaConnection is undefined', () => {
          meeting.isMultistream = false;
          meeting.mediaProperties.webrtcMediaConnection = undefined;

          assert.doesNotThrow(() => meeting.localConstraintsChangeHandler());
        });
      });

      describe('#parseMeetingInfo', () => {
        const checkParseMeetingInfo = (expectedInfoToParse) => {
          assert.equal(meeting.conversationUrl, expectedInfoToParse.conversationUrl);
          assert.equal(meeting.locusUrl, expectedInfoToParse.locusUrl);
          assert.equal(meeting.sipUri, expectedInfoToParse.sipUri);
          assert.equal(meeting.meetingNumber, expectedInfoToParse.meetingNumber);
          assert.equal(meeting.meetingJoinUrl, expectedInfoToParse.meetingJoinUrl);
          assert.equal(meeting.owner, expectedInfoToParse.owner);
          assert.equal(meeting.permissionToken, expectedInfoToParse.permissionToken);
          assert.deepEqual(meeting.selfUserPolicies, expectedInfoToParse.selfUserPolicies);

          if (expectedInfoToParse.permissionTokenPayload) {
            assert.deepEqual(
              meeting.permissionTokenPayload,
              expectedInfoToParse.permissionTokenPayload
            );
          }
        };

        it('should parse meeting info from api return when locus meeting object is not available, set values, and return null', () => {
          meeting.config.experimental = {enableMediaNegotiatedEvent: true};
          meeting.config.experimental.enableUnifiedMeetings = true;

          const expectedPermissionTokenPayload = {
            exp: '123456',
            permission: {
              userPolicies: {
                a: true,
              },
            },
          };

          // generated permissionToken with secret `secret` and
          // value `JSON.stringify(expectedPermissionTokenPayload)`
          const permissionToken =
            'eyJhbGciOiJIUzI1NiJ9.eyJleHAiOiIxMjM0NTYiLCJwZXJtaXNzaW9uIjp7InVzZXJQb2xpY2llcyI6eyJhIjp0cnVlfX19.wkTk0Hp8sUlq2wi2nP4-Ym4Xb7aEUHzyXA1kzk6f0V0';

          const FAKE_MEETING_INFO = {
            conversationUrl: uuid1,
            locusUrl: url1,
            meetingJoinUrl: url2,
            meetingNumber: '12345',
            permissionToken,
            sipMeetingUri: test1,
            sipUrl: test1,
            owner: test2,
          };

          meeting.parseMeetingInfo(FAKE_MEETING_INFO);

          const expectedInfoToParse = {
            conversationUrl: uuid1,
            locusUrl: url1,
            sipUri: test1,
            meetingNumber: '12345',
            meetingJoinUrl: url2,
            owner: test2,
            selfUserPolicies: {a: true},
            permissionToken,
            permissionTokenPayload: expectedPermissionTokenPayload,
          };

          checkParseMeetingInfo(expectedInfoToParse);
        });
        it('should parse meeting info from locus meeting object if possible, else from api return, set values, and return null', () => {
          meeting.config.experimental = {enableMediaNegotiatedEvent: true};
          meeting.config.experimental.enableUnifiedMeetings = true;
          const FAKE_LOCUS_MEETING = {
            conversationUrl: 'locusConvURL',
            url: 'locusUrl',
            info: {
              webExMeetingId: 'locusMeetingId',
              sipUri: 'locusSipUri',
              owner: 'locusOwner',
            },
          };
          const FAKE_MEETING_INFO = {
            conversationUrl: uuid1,
            locusUrl: url1,
            meetingJoinUrl: url2,
            meetingNumber: '12345',
            permissionToken:
              'eyJhbGciOiJIUzI1NiJ9.eyJleHAiOiIxMjM0NTYiLCJwZXJtaXNzaW9uIjp7InVzZXJQb2xpY2llcyI6eyJhIjp0cnVlfX19.wkTk0Hp8sUlq2wi2nP4-Ym4Xb7aEUHzyXA1kzk6f0V0',
            sipMeetingUri: test1,
            sipUrl: test1,
            owner: test2,
          };

          meeting.parseMeetingInfo(FAKE_MEETING_INFO, FAKE_LOCUS_MEETING);
          const expectedInfoToParse = {
            conversationUrl: 'locusConvURL',
            locusUrl: 'locusUrl',
            sipUri: 'locusSipUri',
            meetingNumber: 'locusMeetingId',
            meetingJoinUrl: url2,
            permissionToken:
              'eyJhbGciOiJIUzI1NiJ9.eyJleHAiOiIxMjM0NTYiLCJwZXJtaXNzaW9uIjp7InVzZXJQb2xpY2llcyI6eyJhIjp0cnVlfX19.wkTk0Hp8sUlq2wi2nP4-Ym4Xb7aEUHzyXA1kzk6f0V0',
            owner: 'locusOwner',
            selfUserPolicies: {a: true},
          };

          checkParseMeetingInfo(expectedInfoToParse);
        });
        it('should parse meeting info from api return, set values, and return null', () => {
          meeting.config.experimental = {enableMediaNegotiatedEvent: true};
          meeting.config.experimental.enableUnifiedMeetings = true;
          const FAKE_MEETING_INFO = {
            conversationUrl: uuid1,
            locusUrl: url1,
            meetingJoinUrl: url2,
            meetingNumber: '12345',
            permissionToken:
              'eyJhbGciOiJIUzI1NiJ9.eyJleHAiOiIxMjM0NTYiLCJwZXJtaXNzaW9uIjp7InVzZXJQb2xpY2llcyI6eyJhIjp0cnVlfX19.wkTk0Hp8sUlq2wi2nP4-Ym4Xb7aEUHzyXA1kzk6f0V0',
            sipMeetingUri: test1,
            sipUrl: test1,
            owner: test2,
          };

          meeting.parseMeetingInfo(FAKE_MEETING_INFO);
          const expectedInfoToParse = {
            conversationUrl: uuid1,
            locusUrl: url1,
            sipUri: test1,
            meetingNumber: '12345',
            meetingJoinUrl: url2,
            permissionToken:
              'eyJhbGciOiJIUzI1NiJ9.eyJleHAiOiIxMjM0NTYiLCJwZXJtaXNzaW9uIjp7InVzZXJQb2xpY2llcyI6eyJhIjp0cnVlfX19.wkTk0Hp8sUlq2wi2nP4-Ym4Xb7aEUHzyXA1kzk6f0V0',
            owner: test2,
            selfUserPolicies: {a: true},
          };

          checkParseMeetingInfo(expectedInfoToParse);
        });
        it('should parse meeting info, set values, and return null when destination is a string', () => {
          meeting.config.experimental = {enableMediaNegotiatedEvent: true};
          meeting.config.experimental.enableUnifiedMeetings = true;
          const FAKE_STRING_DESTINATION = 'sipUrl';
          const FAKE_MEETING_INFO = {
            conversationUrl: uuid1,
            locusUrl: url1,
            meetingJoinUrl: url2,
            meetingNumber: '12345',
            permissionToken:
              'eyJhbGciOiJIUzI1NiJ9.eyJleHAiOiIxMjM0NTYiLCJwZXJtaXNzaW9uIjp7InVzZXJQb2xpY2llcyI6eyJhIjp0cnVlfX19.wkTk0Hp8sUlq2wi2nP4-Ym4Xb7aEUHzyXA1kzk6f0V0',
            sipMeetingUri: test1,
            sipUrl: test1,
            owner: test2,
          };

          meeting.parseMeetingInfo(FAKE_MEETING_INFO, FAKE_STRING_DESTINATION);
          const expectedInfoToParse = {
            conversationUrl: uuid1,
            locusUrl: url1,
            sipUri: test1,
            meetingNumber: '12345',
            meetingJoinUrl: url2,
            owner: test2,
            permissionToken:
              'eyJhbGciOiJIUzI1NiJ9.eyJleHAiOiIxMjM0NTYiLCJwZXJtaXNzaW9uIjp7InVzZXJQb2xpY2llcyI6eyJhIjp0cnVlfX19.wkTk0Hp8sUlq2wi2nP4-Ym4Xb7aEUHzyXA1kzk6f0V0',
            selfUserPolicies: {a: true},
          };

          checkParseMeetingInfo(expectedInfoToParse);
        });

        it('should parse meeting info, set values, and return null when permissionToken is not present', () => {
          meeting.config.experimental = {enableMediaNegotiatedEvent: true};
          meeting.config.experimental.enableUnifiedMeetings = true;
          const FAKE_STRING_DESTINATION = 'sipUrl';
          const FAKE_MEETING_INFO = {
            conversationUrl: uuid1,
            locusUrl: url1,
            meetingJoinUrl: url2,
            meetingNumber: '12345',
            sipMeetingUri: test1,
            sipUrl: test1,
            owner: test2,
          };

          meeting.parseMeetingInfo(FAKE_MEETING_INFO, FAKE_STRING_DESTINATION);
          const expectedInfoToParse = {
            conversationUrl: uuid1,
            locusUrl: url1,
            sipUri: test1,
            meetingNumber: '12345',
            meetingJoinUrl: url2,
            owner: test2,
          };

          checkParseMeetingInfo(expectedInfoToParse);
        });

        it('should parse interpretation info correctly', () => {
          const parseInterpretationInfo = sinon.spy(MeetingUtil, 'parseInterpretationInfo');
          const mockToggleOnData = {
            meetingSiteSetting: {
              enableHostInterpreterControlSI: true,
            },
            turnOnSimultaneousInterpretation: true,
            simultaneousInterpretation: {
              currentSIInterpreter: false,
              siLanguages: [
                {
                  languageCode: 'ar',
                  languageGroupId: 4,
                },
              ],
            },
            permissionToken:
              'eyJhbGciOiJIUzI1NiJ9.eyJleHAiOiIxMjM0NTYiLCJwZXJtaXNzaW9uIjp7InVzZXJQb2xpY2llcyI6eyJhIjp0cnVlfX19.wkTk0Hp8sUlq2wi2nP4-Ym4Xb7aEUHzyXA1kzk6f0V0',
          };
          meeting.parseMeetingInfo(mockToggleOnData);
          assert.calledOnceWithExactly(parseInterpretationInfo, meeting, mockToggleOnData);
        });

        it('should handle error', () => {
          const parseInterpretationInfo = sinon.spy(MeetingUtil, 'parseInterpretationInfo');
          const FAKE_MEETING_INFO = {
            conversationUrl: uuid1,
            locusUrl: url1,
            meetingJoinUrl: url2,
            meetingNumber: '12345',
            permissionToken: 'abc',
            sipMeetingUri: test1,
            sipUrl: test1,
            owner: test2,
          };
          meeting.parseMeetingInfo(FAKE_MEETING_INFO, undefined, 'Error');

          checkParseMeetingInfo({
            locusUrl: meeting.locusUrl,
          });
          assert.calledOnceWithExactly(parseInterpretationInfo, meeting, FAKE_MEETING_INFO);
        });
      });

      describe('#setUpLocusInfoAssignHostListener', () => {
        let locusInfoOnSpy;
        let inMeetingActionsSetSpy;

        beforeEach(() => {
          locusInfoOnSpy = sinon.spy(meeting.locusInfo, 'on');
          inMeetingActionsSetSpy = sinon.spy(meeting.inMeetingActions, 'set');
        });

        afterEach(() => {
          locusInfoOnSpy.restore();
          inMeetingActionsSetSpy.restore();
        });

        it('registers the correct event', () => {
          meeting.setUpLocusInfoAssignHostListener();

          assert.calledOnce(locusInfoOnSpy);

          assert.equal(locusInfoOnSpy.firstCall.args[0], 'LOCUS_INFO_CAN_ASSIGN_HOST');
          const callback = locusInfoOnSpy.firstCall.args[1];

          const payload = {canAssignHost: true};

          callback(payload);

          assert.calledWith(inMeetingActionsSetSpy, payload);

          assert.calledWith(
            TriggerProxy.trigger,
            meeting,
            {
              file: 'meeting/index',
              function: 'setUpLocusInfoAssignHostListener',
            },
            'meeting:actionsUpdate',
            meeting.inMeetingActions.get()
          );

          TriggerProxy.trigger.resetHistory();

          callback(payload);

          assert.notCalled(TriggerProxy.trigger);
        });
      });

      describe('#setUpLocusInfoMeetingInfoListener', () => {
        let locusInfoOnSpy;
        let handleDataChannelUrlChangeSpy;
        let updateMeetingActionsSpy;

        beforeEach(() => {
          locusInfoOnSpy = sinon.spy(meeting.locusInfo, 'on');
          handleDataChannelUrlChangeSpy = sinon.spy(meeting, 'handleDataChannelUrlChange');
          updateMeetingActionsSpy = sinon.spy(meeting, 'updateMeetingActions');
        });

        afterEach(() => {
          locusInfoOnSpy.restore();
          updateMeetingActionsSpy.restore();
        });

        it('registers the correct MEETING_INFO_UPDATED event', () => {
          const userDisplayPolicy = {a: true};
          const userDisplayHints = ['LOCK_CONTROL_UNLOCK'];
          const datachannelUrl = 'some url';

          const setUserPolicySpy = sinon.spy(meeting.recordingController, 'setUserPolicy');
          const setRecordingDisplayHintsSpy = sinon.spy(
            meeting.recordingController,
            'setDisplayHints'
          );
          const setControlsDisplayHintsSpy = sinon.spy(
            meeting.controlsOptionsManager,
            'setDisplayHints'
          );

          meeting.selfUserPolicies = userDisplayPolicy;
          meeting.userDisplayHints = userDisplayHints;
          meeting.datachannelUrl = datachannelUrl;

          meeting.setUpLocusInfoMeetingInfoListener();

          assert.calledThrice(locusInfoOnSpy);

          assert.equal(locusInfoOnSpy.firstCall.args[0], 'MEETING_LOCKED');
          assert.equal(locusInfoOnSpy.secondCall.args[0], 'MEETING_UNLOCKED');
          assert.equal(locusInfoOnSpy.thirdCall.args[0], 'MEETING_INFO_UPDATED');
          const callback = locusInfoOnSpy.thirdCall.args[1];

          callback({isInitializing: true});

          assert.calledWith(updateMeetingActionsSpy);
          assert.calledWith(setRecordingDisplayHintsSpy, userDisplayHints);
          assert.calledWith(setUserPolicySpy, userDisplayPolicy);
          assert.calledWith(setControlsDisplayHintsSpy, userDisplayHints);
          assert.calledWith(handleDataChannelUrlChangeSpy, datachannelUrl);

          assert.neverCalledWith(
            TriggerProxy.trigger,
            meeting,
            {
              file: 'meetings',
              function: 'setUpLocusInfoMeetingInfoListener',
            },
            'meeting:meetingInfoUpdated'
          );

          callback({isIntialized: false});

          assert.calledWith(updateMeetingActionsSpy);
          assert.calledWith(setRecordingDisplayHintsSpy, userDisplayHints);
          assert.calledWith(setUserPolicySpy, userDisplayPolicy);
          assert.calledWith(setControlsDisplayHintsSpy, userDisplayHints);
          assert.calledWith(handleDataChannelUrlChangeSpy, datachannelUrl);

          assert.calledWith(
            TriggerProxy.trigger,
            meeting,
            {
              file: 'meetings',
              function: 'setUpLocusInfoMeetingInfoListener',
            },
            'meeting:meetingInfoUpdated'
          );
        });
      });

      describe('#updateMeetingActions', () => {
        let inMeetingActionsSetSpy;
        let canUserLockSpy;
        let canUserUnlockSpy;
        let canUserStartSpy;
        let canUserStopSpy;
        let canUserPauseSpy;
        let canUserResumeSpy;
        let canSetMuteOnEntrySpy;
        let canUnsetMuteOnEntrySpy;
        let canSetDisallowUnmuteSpy;
        let canUnsetDisallowUnmuteSpy;
        let canUserRaiseHandSpy;
        let bothLeaveAndEndMeetingAvailableSpy;
        let requireHostEndMeetingBeforeLeaveSpy;
        let canUserLowerAllHandsSpy;
        let canUserLowerSomeoneElsesHandSpy;
        let waitingForOthersToJoinSpy;
        let canSendReactionsSpy;
        let requiresPostMeetingDataConsentPromptSpy;
        let canUserRenameSelfAndObservedSpy;
        let canUserRenameOthersSpy;
        let canShareWhiteBoardSpy;
        let canMoveToLobbySpy;
        let isSpokenLanguageAutoDetectionEnabledSpy;
        let showAutoEndMeetingWarningSpy;
        let canAttendeeRequestAiAssistantEnabledSpy;
        let attendeeRequestAiAssistantDeclinedAllSpy;
        let isAnonymizeDisplayNamesEnabledSpy;
        // Due to import tree issues, hasHints must be stubed within the scope of the `it`.

        beforeEach(() => {
          canUserLockSpy = sinon.spy(MeetingUtil, 'canUserLock');
          canUserUnlockSpy = sinon.spy(MeetingUtil, 'canUserUnlock');
          canUserStartSpy = sinon.spy(RecordingUtil, 'canUserStart');
          canUserStopSpy = sinon.spy(RecordingUtil, 'canUserStop');
          canUserPauseSpy = sinon.spy(RecordingUtil, 'canUserPause');
          canUserResumeSpy = sinon.spy(RecordingUtil, 'canUserResume');
          canSetMuteOnEntrySpy = sinon.spy(ControlsOptionsUtil, 'canSetMuteOnEntry');
          canUnsetMuteOnEntrySpy = sinon.spy(ControlsOptionsUtil, 'canUnsetMuteOnEntry');
          canSetDisallowUnmuteSpy = sinon.spy(ControlsOptionsUtil, 'canSetDisallowUnmute');
          canUnsetDisallowUnmuteSpy = sinon.spy(ControlsOptionsUtil, 'canUnsetDisallowUnmute');
          inMeetingActionsSetSpy = sinon.spy(meeting.inMeetingActions, 'set');
          canUserRaiseHandSpy = sinon.spy(MeetingUtil, 'canUserRaiseHand');
          canUserLowerAllHandsSpy = sinon.spy(MeetingUtil, 'canUserLowerAllHands');
          bothLeaveAndEndMeetingAvailableSpy = sinon.spy(
            MeetingUtil,
            'bothLeaveAndEndMeetingAvailable'
          );
          requireHostEndMeetingBeforeLeaveSpy = sinon.spy(
            MeetingUtil,
            'requireHostEndMeetingBeforeLeave'
          );
          canUserLowerSomeoneElsesHandSpy = sinon.spy(MeetingUtil, 'canUserLowerSomeoneElsesHand');
          waitingForOthersToJoinSpy = sinon.spy(MeetingUtil, 'waitingForOthersToJoin');
          canSendReactionsSpy = sinon.spy(MeetingUtil, 'canSendReactions');
          canUserRenameSelfAndObservedSpy = sinon.spy(MeetingUtil, 'canUserRenameSelfAndObserved');
          requiresPostMeetingDataConsentPromptSpy = sinon.spy(
            MeetingUtil,
            'requiresPostMeetingDataConsentPrompt'
          );
          canUserRenameOthersSpy = sinon.spy(MeetingUtil, 'canUserRenameOthers');
          canShareWhiteBoardSpy = sinon.spy(MeetingUtil, 'canShareWhiteBoard');
          canMoveToLobbySpy = sinon.spy(MeetingUtil, 'canMoveToLobby');
          showAutoEndMeetingWarningSpy = sinon.spy(MeetingUtil, 'showAutoEndMeetingWarning');
          isSpokenLanguageAutoDetectionEnabledSpy = sinon.spy(
            MeetingUtil,
            'isSpokenLanguageAutoDetectionEnabled'
          );
          canAttendeeRequestAiAssistantEnabledSpy = sinon.spy(
            MeetingUtil,
            'canAttendeeRequestAiAssistantEnabled'
          );
          attendeeRequestAiAssistantDeclinedAllSpy = sinon.spy(
            MeetingUtil,
            'attendeeRequestAiAssistantDeclinedAll'
          );
          isAnonymizeDisplayNamesEnabledSpy = sinon.spy(
            MeetingUtil,
            'isAnonymizeDisplayNamesEnabled'
          );
        });

        afterEach(() => {
          inMeetingActionsSetSpy.restore();
          waitingForOthersToJoinSpy.restore();
          showAutoEndMeetingWarningSpy.restore();
          canAttendeeRequestAiAssistantEnabledSpy.restore();
          attendeeRequestAiAssistantDeclinedAllSpy.restore();
          isAnonymizeDisplayNamesEnabledSpy.restore();
        });

        forEach(
          [
            {
              actionName: 'canShareApplication',
              expectedEnabled: true,
              arePolicyRestrictionsSupported: false,
            },
            {
              actionName: 'canShareApplication',
              expectedEnabled: false,
              arePolicyRestrictionsSupported: true,
            },
            {
              actionName: 'canShareDesktop',
              arePolicyRestrictionsSupported: false,
              expectedEnabled: true,
            },
            {
              actionName: 'canShareDesktop',
              arePolicyRestrictionsSupported: true,
              expectedEnabled: false,
            },
            {
              actionName: 'canShareContent',
              arePolicyRestrictionsSupported: false,
              expectedEnabled: true,
            },
            {
              actionName: 'canShareContent',
              arePolicyRestrictionsSupported: true,
              expectedEnabled: false,
            },
            {
              actionName: 'canUseVoip',
              expectedEnabled: true,
              arePolicyRestrictionsSupported: false,
            },
            {
              actionName: 'canUseVoip',
              expectedEnabled: false,
              arePolicyRestrictionsSupported: true,
            },
          ],
          ({actionName, arePolicyRestrictionsSupported, expectedEnabled}) => {
            it(`${actionName} is ${expectedEnabled} when the call type is ${arePolicyRestrictionsSupported}`, () => {
              meeting.userDisplayHints = [];
              meeting.meetingInfo = {some: 'info'};
              sinon
                .stub(meeting, 'arePolicyRestrictionsSupported')
                .returns(arePolicyRestrictionsSupported);

              meeting.updateMeetingActions();

              assert.equal(meeting.inMeetingActions.get()[actionName], expectedEnabled);
            });
          }
        );

        forEach(
          [
            {
              actionName: 'canShareFile',
              requiredDisplayHints: [DISPLAY_HINTS.SHARE_FILE],
              requiredPolicies: [SELF_POLICY.SUPPORT_FILE_SHARE],
            },
            {
              actionName: 'canShareApplication',
              requiredDisplayHints: [DISPLAY_HINTS.SHARE_APPLICATION],
              requiredPolicies: [SELF_POLICY.SUPPORT_APP_SHARE],
            },
            {
              actionName: 'canShareCamera',
              requiredDisplayHints: [DISPLAY_HINTS.SHARE_CAMERA],
              requiredPolicies: [SELF_POLICY.SUPPORT_CAMERA_SHARE],
            },
            {
              actionName: 'canBroadcastMessageToBreakout',
              requiredDisplayHints: [DISPLAY_HINTS.BROADCAST_MESSAGE_TO_BREAKOUT],
              requiredPolicies: [SELF_POLICY.SUPPORT_BROADCAST_MESSAGE],
            },
            {
              actionName: 'canShareDesktop',
              requiredDisplayHints: [DISPLAY_HINTS.SHARE_DESKTOP],
              requiredPolicies: [SELF_POLICY.SUPPORT_DESKTOP_SHARE],
            },
            {
              actionName: 'canTransferFile',
              requiredDisplayHints: [],
              requiredPolicies: [SELF_POLICY.SUPPORT_FILE_TRANSFER],
            },
            {
              actionName: 'canRealtimeCloseCaption',
              requiredDisplayHints: [],
              requiredPolicies: [SELF_POLICY.SUPPORT_REALTIME_CLOSE_CAPTION],
            },
            {
              actionName: 'canRealtimeCloseCaptionManual',
              requiredDisplayHints: [],
              requiredPolicies: [SELF_POLICY.SUPPORT_REALTIME_CLOSE_CAPTION_MANUAL],
            },
            {
              actionName: 'canChat',
              requiredDisplayHints: [],
              requiredPolicies: [SELF_POLICY.SUPPORT_CHAT],
            },
            {
              actionName: 'canShareDesktop',
              requiredDisplayHints: [DISPLAY_HINTS.SHARE_DESKTOP],
              requiredPolicies: [],
              enableUnifiedMeetings: false,
              arePolicyRestrictionsSupported: false,
            },
            {
              actionName: 'canShareApplication',
              requiredDisplayHints: [DISPLAY_HINTS.SHARE_APPLICATION],
              requiredPolicies: [],
              enableUnifiedMeetings: false,
              arePolicyRestrictionsSupported: false,
            },
            {
              actionName: 'canAnnotate',
              requiredDisplayHints: [],
              requiredPolicies: [SELF_POLICY.SUPPORT_ANNOTATION],
            },
            {
              actionName: 'canPollingAndQA',
              requiredDisplayHints: [],
              requiredPolicies: [SELF_POLICY.SUPPORT_POLLING_AND_QA],
            },
            {
              actionName: 'canShareWhiteBoard',
              requiredDisplayHints: [DISPLAY_HINTS.SHARE_WHITEBOARD],
              requiredPolicies: [SELF_POLICY.SUPPORT_WHITEBOARD],
            },
          ],
          ({
            actionName,
            requiredDisplayHints,
            requiredPolicies,
            enableUnifiedMeetings,
            meetingInfo,
            arePolicyRestrictionsSupported,
          }) => {
            it(`${actionName} is enabled when the conditions are met`, () => {
              meeting.userDisplayHints = requiredDisplayHints;
              meeting.selfUserPolicies = undefined;
              sinon
                .stub(meeting, 'arePolicyRestrictionsSupported')
                .returns(arePolicyRestrictionsSupported);

              meeting.config.experimental.enableUnifiedMeetings = isUndefined(enableUnifiedMeetings)
                ? true
                : enableUnifiedMeetings;

              meeting.meetingInfo = isUndefined(meetingInfo) ? {some: 'info'} : meetingInfo;

              if (requiredPolicies) {
                meeting.selfUserPolicies = {};
              }
              forEach(requiredPolicies, (policy) => {
                meeting.selfUserPolicies[policy] = true;
              });

              meeting.updateMeetingActions();

              assert.isTrue(meeting.inMeetingActions.get()[actionName]);
            });

            if (requiredDisplayHints.length !== 0) {
              it(`${actionName} is disabled when the required display hints are missing`, () => {
                meeting.userDisplayHints = [];
                meeting.selfUserPolicies = undefined;

                meeting.meetingInfo = isUndefined(meetingInfo) ? {some: 'info'} : meetingInfo;

                if (requiredPolicies) {
                  meeting.selfUserPolicies = {};
                }
                forEach(requiredPolicies, (policy) => {
                  meeting.selfUserPolicies[policy] = true;
                });

                meeting.updateMeetingActions();

                assert.isFalse(meeting.inMeetingActions.get()[actionName]);
              });
            }

            it(`${actionName} is disabled when the required policies are missing`, () => {
              meeting.userDisplayHints = requiredDisplayHints;
              meeting.selfUserPolicies = undefined;

              if (requiredPolicies) {
                meeting.selfUserPolicies = {};
              }
              meeting.meetingInfo = isUndefined(meetingInfo) ? {some: 'info'} : meetingInfo;

              meeting.updateMeetingActions();

              assert.isFalse(meeting.inMeetingActions.get()[actionName]);
            });
          }
        );

        forEach(
          [
            {
              meetingInfo: {
                video: {
                  supportHDV: true,
                  supportHQV: true,
                },
              },
              selfUserPolicies: {
                [SELF_POLICY.SUPPORT_HDV]: true,
                [SELF_POLICY.SUPPORT_HQV]: true,
              },
              expectedActions: {
                supportHQV: true,
                supportHDV: true,
              },
            },
            {
              meetingInfo: {
                video: {
                  supportHDV: false,
                  supportHQV: false,
                },
              },
              selfUserPolicies: {
                [SELF_POLICY.SUPPORT_HDV]: true,
                [SELF_POLICY.SUPPORT_HQV]: true,
              },
              expectedActions: {
                supportHQV: false,
                supportHDV: false,
              },
            },
            {
              meetingInfo: {
                video: {
                  supportHDV: true,
                  supportHQV: true,
                },
              },
              selfUserPolicies: {
                [SELF_POLICY.SUPPORT_HDV]: false,
                [SELF_POLICY.SUPPORT_HQV]: false,
              },
              expectedActions: {
                supportHQV: false,
                supportHDV: false,
              },
            },
            {
              meetingInfo: undefined,
              selfUserPolicies: {},
              expectedActions: {
                supportHQV: true,
                supportHDV: true,
              },
            },
            {
              meetingInfo: {some: 'data'},
              selfUserPolicies: undefined,
              expectedActions: {
                supportHQV: true,
                supportHDV: true,
              },
            },
          ],
          ({meetingInfo, selfUserPolicies, expectedActions}) => {
            it(`expectedActions are ${JSON.stringify(
              expectedActions
            )} when policies are ${JSON.stringify(
              selfUserPolicies
            )} and meetingInfo is ${JSON.stringify(meetingInfo)}`, () => {
              meeting.meetingInfo = meetingInfo;
              meeting.selfUserPolicies = selfUserPolicies;

              meeting.updateMeetingActions();

              assert.deepEqual(
                {
                  supportHDV: meeting.inMeetingActions.supportHDV,
                  supportHQV: meeting.inMeetingActions.supportHQV,
                },
                expectedActions
              );
            });
          }
        );

        forEach(
          [
            // policies supported and enforce is true
            {
              meetingInfo: {video: {}},
              selfUserPolicies: {
                [SELF_POLICY.ENFORCE_VIRTUAL_BACKGROUND]: true,
              },
              expectedActions: {
                enforceVirtualBackground: true,
              },
            },
            // policies supported and enforce is false
            {
              meetingInfo: {video: {}},
              selfUserPolicies: {
                [SELF_POLICY.ENFORCE_VIRTUAL_BACKGROUND]: false,
              },
              expectedActions: {
                enforceVirtualBackground: false,
              },
            },
            // policies not supported but enforce is true
            {
              meetingInfo: undefined,
              selfUserPolicies: {
                [SELF_POLICY.ENFORCE_VIRTUAL_BACKGROUND]: true,
              },
              expectedActions: {
                enforceVirtualBackground: false,
              },
            },
          ],
          ({meetingInfo, selfUserPolicies, expectedActions}) => {
            it(`expectedActions are ${JSON.stringify(
              expectedActions
            )} when policies are ${JSON.stringify(
              selfUserPolicies
            )} and meetingInfo is ${JSON.stringify(meetingInfo)}`, () => {
              meeting.meetingInfo = meetingInfo;
              meeting.selfUserPolicies = selfUserPolicies;

              meeting.updateMeetingActions();

              assert.deepEqual(
                {
                  enforceVirtualBackground: meeting.inMeetingActions.enforceVirtualBackground,
                },
                expectedActions
              );
            });
          }
        );

        it('canUseVoip is disabled when the required policies are missing', () => {
          meeting.userDisplayHints = [DISPLAY_HINTS.VOIP_IS_ENABLED];
          meeting.selfUserPolicies = {};
          meeting.meetingInfo.supportVoIP = true;

          meeting.updateMeetingActions();

          assert.isFalse(meeting.inMeetingActions.get()['canUseVoip']);
        });

        it('canUseVoip is enabled based on api info when the conditions are met', () => {
          meeting.userDisplayHints = undefined;
          meeting.selfUserPolicies = {[SELF_POLICY.SUPPORT_VOIP]: true};
          meeting.meetingInfo.supportVoIP = true;

          meeting.updateMeetingActions();

          assert.isTrue(meeting.inMeetingActions.get()['canUseVoip']);
        });

        it('canUseVoip is enabled based on api info when the conditions are met - no display hints', () => {
          meeting.userDisplayHints = [];
          meeting.selfUserPolicies = {[SELF_POLICY.SUPPORT_VOIP]: true};
          meeting.meetingInfo.supportVoIP = true;

          meeting.updateMeetingActions();

          assert.isTrue(meeting.inMeetingActions.get()['canUseVoip']);
        });

        it('canUseVoip is enabled when there is no meeting info', () => {
          meeting.updateMeetingActions();

          assert.isTrue(meeting.inMeetingActions.get()['canUseVoip']);
        });

        it('canUseVoip is enabled when it is a locus call', () => {
          meeting.meetingInfo = {some: 'info'};
          meeting.type = 'CALL';

          meeting.updateMeetingActions();

          assert.isTrue(meeting.inMeetingActions.get()['canUseVoip']);
        });

        it('canUseVoip is disabled based on api info when supportVoip is false', () => {
          meeting.userDisplayHints = undefined;
          meeting.selfUserPolicies = {[SELF_POLICY.SUPPORT_VOIP]: true};
          meeting.meetingInfo.supportVoIP = false;

          meeting.updateMeetingActions();

          assert.isFalse(meeting.inMeetingActions.get()['canUseVoip']);
        });

        it('canUseVoip is disabled based on api info when the required policies are missing', () => {
          meeting.userDisplayHints = undefined;
          meeting.selfUserPolicies = {};
          meeting.meetingInfo.supportVoIP = true;

          meeting.updateMeetingActions();

          assert.isFalse(meeting.inMeetingActions.get()['canUseVoip']);
        });

        it('canUseVoip is enabled when there are no policies', () => {
          meeting.userDisplayHints = [DISPLAY_HINTS.VOIP_IS_ENABLED];
          meeting.selfUserPolicies = undefined;
          meeting.meetingInfo.supportVoIP = false;

          meeting.updateMeetingActions();

          assert.isTrue(meeting.inMeetingActions.get()['canUseVoip']);
        });

        forEach(
          [
            {
              meetingInfo: {},
              selfUserPolicies: {
                [SELF_POLICY.SUPPORT_VIDEO]: true,
              },
              expectedActions: {
                canDoVideo: true,
              },
            },
            {
              meetingInfo: {},
              selfUserPolicies: {
                [SELF_POLICY.SUPPORT_VIDEO]: false,
              },
              expectedActions: {
                canDoVideo: true,
              },
            },
            {
              meetingInfo: {some: 'data'},
              selfUserPolicies: {
                [SELF_POLICY.SUPPORT_VIDEO]: true,
              },
              expectedActions: {
                canDoVideo: false,
              },
            },
            {
              meetingInfo: {some: 'data'},
              selfUserPolicies: undefined,
              expectedActions: {
                canDoVideo: true,
              },
            },
            {
              meetingInfo: {
                video: {},
              },
              selfUserPolicies: {
                [SELF_POLICY.SUPPORT_VIDEO]: true,
              },
              expectedActions: {
                canDoVideo: true,
              },
            },
            {
              meetingInfo: undefined,
              selfUserPolicies: {},
              expectedActions: {
                canDoVideo: true,
              },
            },
            {
              meetingInfo: {
                video: {},
              },
              selfUserPolicies: {
                [SELF_POLICY.SUPPORT_VIDEO]: false,
              },
              expectedActions: {
                canDoVideo: false,
              },
            },
          ],
          ({meetingInfo, selfUserPolicies, expectedActions}) => {
            it(`has expectedActions ${JSON.stringify(
              expectedActions
            )} when policies are ${JSON.stringify(
              selfUserPolicies
            )} and meetingInfo is ${JSON.stringify(meetingInfo)}`, () => {
              meeting.meetingInfo = meetingInfo;
              meeting.selfUserPolicies = selfUserPolicies;
              meeting.config.experimental.enableUnifiedMeetings = true;

              meeting.updateMeetingActions();

              assert.deepEqual(
                {
                  canDoVideo: meeting.inMeetingActions.canDoVideo,
                },
                expectedActions
              );
            });
          }
        );

        it('correctly updates the meeting actions', () => {
          // Due to import tree issues, hasHints must be stubed within the scope of the `it`.
          const restorableHasHints = ControlsOptionsUtil.hasHints;
          ControlsOptionsUtil.hasHints = sinon.stub().returns(true);
          const hasPoliciesSpy = sinon.stub(ControlsOptionsUtil, 'hasPolicies').returns(true);

          const selfUserPolicies = {a: true};
          meeting.selfUserPolicies = {a: true};
          const userDisplayHints = ['LOCK_CONTROL_UNLOCK'];
          meeting.userDisplayHints = ['LOCK_CONTROL_UNLOCK'];
          meeting.meetingInfo.supportVoIP = true;
          meeting.roles = [];

          meeting.updateMeetingActions();

          assert.calledWith(canUserLockSpy, userDisplayHints);
          assert.calledWith(canUserUnlockSpy, userDisplayHints);
          assert.calledWith(canUserStartSpy, userDisplayHints);
          assert.calledWith(canUserStopSpy, userDisplayHints);
          assert.calledWith(canUserPauseSpy, userDisplayHints);
          assert.calledWith(canUserResumeSpy, userDisplayHints);
          assert.calledWith(canSetMuteOnEntrySpy, userDisplayHints);
          assert.calledWith(canUnsetMuteOnEntrySpy, userDisplayHints);
          assert.calledWith(canSetDisallowUnmuteSpy, userDisplayHints);
          assert.calledWith(canUnsetDisallowUnmuteSpy, userDisplayHints);
          assert.calledWith(canUserRaiseHandSpy, userDisplayHints);
          assert.calledWith(bothLeaveAndEndMeetingAvailableSpy, userDisplayHints);
          assert.calledWith(requireHostEndMeetingBeforeLeaveSpy, userDisplayHints);
          assert.calledWith(canUserLowerAllHandsSpy, userDisplayHints);
          assert.calledWith(canUserLowerSomeoneElsesHandSpy, userDisplayHints);
          assert.calledWith(waitingForOthersToJoinSpy, userDisplayHints);
          assert.calledWith(canSendReactionsSpy, null, userDisplayHints);
          assert.calledWith(canUserRenameSelfAndObservedSpy, userDisplayHints);
          assert.calledWith(requiresPostMeetingDataConsentPromptSpy, userDisplayHints);
          assert.calledWith(canUserRenameOthersSpy, userDisplayHints);
          assert.calledWith(canShareWhiteBoardSpy, userDisplayHints, selfUserPolicies);
          assert.calledWith(canMoveToLobbySpy, userDisplayHints);
          assert.calledWith(showAutoEndMeetingWarningSpy, userDisplayHints);
          assert.calledWith(isSpokenLanguageAutoDetectionEnabledSpy, userDisplayHints);
          assert.calledWith(
            canAttendeeRequestAiAssistantEnabledSpy,
            userDisplayHints,
            meeting.roles
          );
          assert.calledWith(attendeeRequestAiAssistantDeclinedAllSpy, userDisplayHints);
          assert.calledWith(isAnonymizeDisplayNamesEnabledSpy, userDisplayHints);

          assert.calledWith(ControlsOptionsUtil.hasHints, {
            requiredHints: [DISPLAY_HINTS.MUTE_ALL],
            displayHints: userDisplayHints,
          });
          assert.calledWith(ControlsOptionsUtil.hasHints, {
            requiredHints: [DISPLAY_HINTS.UNMUTE_ALL],
            displayHints: userDisplayHints,
          });
          assert.calledWith(ControlsOptionsUtil.hasHints, {
            requiredHints: [DISPLAY_HINTS.ENABLE_HARD_MUTE],
            displayHints: userDisplayHints,
          });
          assert.calledWith(ControlsOptionsUtil.hasHints, {
            requiredHints: [DISPLAY_HINTS.DISABLE_HARD_MUTE],
            displayHints: userDisplayHints,
          });
          assert.calledWith(ControlsOptionsUtil.hasHints, {
            requiredHints: [DISPLAY_HINTS.ENABLE_MUTE_ON_ENTRY],
            displayHints: userDisplayHints,
          });
          assert.calledWith(ControlsOptionsUtil.hasHints, {
            requiredHints: [DISPLAY_HINTS.DISABLE_MUTE_ON_ENTRY],
            displayHints: userDisplayHints,
          });
          assert.calledWith(ControlsOptionsUtil.hasHints, {
            requiredHints: [DISPLAY_HINTS.ENABLE_REACTIONS],
            displayHints: userDisplayHints,
          });
          assert.calledWith(ControlsOptionsUtil.hasHints, {
            requiredHints: [DISPLAY_HINTS.DISABLE_REACTIONS],
            displayHints: userDisplayHints,
          });
          assert.calledWith(ControlsOptionsUtil.hasHints, {
            requiredHints: [DISPLAY_HINTS.ENABLE_SHOW_DISPLAY_NAME],
            displayHints: userDisplayHints,
          });
          assert.calledWith(ControlsOptionsUtil.hasHints, {
            requiredHints: [DISPLAY_HINTS.DISABLE_SHOW_DISPLAY_NAME],
            displayHints: userDisplayHints,
          });
          assert.calledWith(ControlsOptionsUtil.hasHints, {
            requiredHints: [DISPLAY_HINTS.SHARE_CONTROL],
            displayHints: userDisplayHints,
          });
          assert.calledWith(ControlsOptionsUtil.hasHints, {
            requiredHints: [DISPLAY_HINTS.ENABLE_VIEW_THE_PARTICIPANT_LIST],
            displayHints: userDisplayHints,
          });
          assert.calledWith(ControlsOptionsUtil.hasHints, {
            requiredHints: [DISPLAY_HINTS.DISABLE_VIEW_THE_PARTICIPANT_LIST],
            displayHints: userDisplayHints,
          });
          assert.calledWith(ControlsOptionsUtil.hasHints, {
            requiredHints: [DISPLAY_HINTS.SHARE_FILE],
            displayHints: userDisplayHints,
          });
          assert.calledWith(ControlsOptionsUtil.hasPolicies, {
            requiredPolicies: [SELF_POLICY.SUPPORT_FILE_SHARE],
            policies: selfUserPolicies,
          });
          assert.calledWith(ControlsOptionsUtil.hasHints, {
            requiredHints: [DISPLAY_HINTS.SHARE_APPLICATION],
            displayHints: userDisplayHints,
          });
          assert.calledWith(ControlsOptionsUtil.hasPolicies, {
            requiredPolicies: [SELF_POLICY.SUPPORT_APP_SHARE],
            policies: selfUserPolicies,
          });
          assert.calledWith(ControlsOptionsUtil.hasHints, {
            requiredHints: [DISPLAY_HINTS.SHARE_CAMERA],
            displayHints: userDisplayHints,
          });
          assert.calledWith(ControlsOptionsUtil.hasPolicies, {
            requiredPolicies: [SELF_POLICY.SUPPORT_CAMERA_SHARE],
            policies: selfUserPolicies,
          });
          assert.calledWith(ControlsOptionsUtil.hasHints, {
            requiredHints: [DISPLAY_HINTS.SHARE_DESKTOP],
            displayHints: userDisplayHints,
          });
          assert.calledWith(ControlsOptionsUtil.hasPolicies, {
            requiredPolicies: [SELF_POLICY.SUPPORT_DESKTOP_SHARE],
            policies: selfUserPolicies,
          });
          assert.calledWith(ControlsOptionsUtil.hasHints, {
            requiredHints: [DISPLAY_HINTS.SHARE_CONTENT],
            displayHints: userDisplayHints,
          });
          assert.calledWith(ControlsOptionsUtil.hasPolicies, {
            requiredPolicies: [SELF_POLICY.SUPPORT_VOIP],
            policies: selfUserPolicies,
          });
          assert.calledWith(ControlsOptionsUtil.hasHints, {
            requiredHints: [DISPLAY_HINTS.ENABLE_ANNOTATION_MEETING_OPTION],
            displayHints: userDisplayHints,
          });
          assert.calledWith(ControlsOptionsUtil.hasHints, {
            requiredHints: [DISPLAY_HINTS.DISABLE_ANNOTATION_MEETING_OPTION],
            displayHints: userDisplayHints,
          });
          assert.calledWith(ControlsOptionsUtil.hasHints, {
            requiredHints: [DISPLAY_HINTS.ENABLE_RDC_MEETING_OPTION],
            displayHints: userDisplayHints,
          });
          assert.calledWith(ControlsOptionsUtil.hasHints, {
            requiredHints: [DISPLAY_HINTS.DISABLE_RDC_MEETING_OPTION],
            displayHints: userDisplayHints,
          });
          assert.calledWith(ControlsOptionsUtil.hasHints, {
            requiredHints: [DISPLAY_HINTS.ENABLE_ATTENDEE_START_POLLING_QA],
            displayHints: userDisplayHints,
          });
          assert.calledWith(ControlsOptionsUtil.hasHints, {
            requiredHints: [DISPLAY_HINTS.DISABLE_ATTENDEE_START_POLLING_QA],
            displayHints: userDisplayHints,
          });

          assert.calledWith(
            TriggerProxy.trigger,
            meeting,
            {
              file: 'meeting/index',
              function: 'updateMeetingActions',
            },
            'meeting:actionsUpdate',
            meeting.inMeetingActions.get()
          );

          TriggerProxy.trigger.resetHistory();

          meeting.updateMeetingActions();

          assert.notCalled(TriggerProxy.trigger);

          ControlsOptionsUtil.hasHints = restorableHasHints;
          hasPoliciesSpy.restore();
        });
      });

      describe('#handleDataChannelUrlChange', () => {
        let updateLLMConnectionSpy;
        let updatePSDataChannelSpy;

        beforeEach(() => {
          updateLLMConnectionSpy = sinon.spy(meeting, 'updateLLMConnection');
          updatePSDataChannelSpy = sinon.stub(meeting.webinar, 'updatePSDataChannel').resolves();
          meeting.webinar.isJoinPracticeSessionDataChannel = sinon.stub().returns(false);
        });

        const check = (
          url,
          practiceSessionDatachannelUrl,
          {expectedMainCalled, expectedPracticeCalled}
        ) => {
          meeting.handleDataChannelUrlChange(url, practiceSessionDatachannelUrl);

          if (expectedMainCalled) {
            assert.calledWith(updateLLMConnectionSpy);
          } else {
            assert.notCalled(updateLLMConnectionSpy);
          }

          if (expectedPracticeCalled) {
            assert.calledWith(updatePSDataChannelSpy);
          } else {
            assert.notCalled(updatePSDataChannelSpy);
          }
        };

        it('calls deferred updateLLMConnection if datachannelURL is set and the enableAutomaticLLM is true', () => {
          meeting.config.enableAutomaticLLM = true;
          check('some url', undefined, {expectedMainCalled: true, expectedPracticeCalled: false});
        });

        it('does not call updateLLMConnection if datachannelURL is undefined', () => {
          meeting.config.enableAutomaticLLM = true;
          check(undefined, undefined, {
            expectedMainCalled: false,
            expectedPracticeCalled: false,
          });
        });

        it('does not call updateLLMConnection if enableAutomaticLLM is false', () => {
          check('some url', 'some practice url', {
            expectedMainCalled: false,
            expectedPracticeCalled: false,
          });
        });

        it('calls updatePSDataChannel when practice-session routing is active', () => {
          meeting.config.enableAutomaticLLM = true;
          meeting.webinar.isJoinPracticeSessionDataChannel.returns(true);

          check('some url', 'some practice url', {
            expectedMainCalled: true,
            expectedPracticeCalled: true,
          });
        });

        it('does not call updatePSDataChannel when the main datachannelURL is undefined', () => {
          meeting.config.enableAutomaticLLM = true;
          meeting.webinar.isJoinPracticeSessionDataChannel.returns(true);

          check(undefined, 'some practice url', {
            expectedMainCalled: false,
            expectedPracticeCalled: false,
          });
        });
      });

      describe('#saveDataChannelToken', () => {
        beforeEach(() => {
          meeting._pendingDatachannelToken = undefined;
          meeting.webinar._pendingPracticeSessionDatachannelToken = undefined;
        });

        it('saves datachannelToken to _pendingDatachannelToken', () => {
          meeting.saveDataChannelToken({
            locus: {
              self: {datachannelToken: 'default-token'},
            },
          });

          assert.equal(meeting._pendingDatachannelToken, 'default-token');
        });

        it('saves practiceSessionDatachannelToken to webinar._pendingPracticeSessionDatachannelToken', () => {
          meeting.saveDataChannelToken({
            locus: {
              self: {practiceSessionDatachannelToken: 'ps-token'},
            },
          });

          assert.equal(meeting.webinar._pendingPracticeSessionDatachannelToken, 'ps-token');
        });

        it('saves both tokens when both are present', () => {
          meeting.saveDataChannelToken({
            locus: {
              self: {
                datachannelToken: 'default-token',
                practiceSessionDatachannelToken: 'ps-token',
              },
            },
          });

          assert.equal(meeting._pendingDatachannelToken, 'default-token');
          assert.equal(meeting.webinar._pendingPracticeSessionDatachannelToken, 'ps-token');
        });

        it('does not set pending tokens when no tokens are present', () => {
          meeting.saveDataChannelToken({locus: {self: {}}});

          assert.isUndefined(meeting._pendingDatachannelToken);
          assert.isUndefined(meeting.webinar._pendingPracticeSessionDatachannelToken);
        });

        it('handles undefined join gracefully', () => {
          meeting.saveDataChannelToken(undefined);

          assert.isUndefined(meeting._pendingDatachannelToken);
          assert.isUndefined(meeting.webinar._pendingPracticeSessionDatachannelToken);
        });

        it('handles missing locus.self gracefully', () => {
          meeting.saveDataChannelToken({locus: {}});

          assert.isUndefined(meeting._pendingDatachannelToken);
          assert.isUndefined(meeting.webinar._pendingPracticeSessionDatachannelToken);
        });

        it('sets token on llmChannel if it exists', () => {
          const mockChannel = {
            setDatachannelToken: sinon.stub(),
          };
          meeting.llmChannel = mockChannel;

          meeting.saveDataChannelToken({
            locus: {
              self: {datachannelToken: 'default-token'},
            },
          });

          assert.calledOnceWithExactly(mockChannel.setDatachannelToken, 'default-token');
        });
      });

      describe('#updateLLMConnection', () => {
        let mockChannel;
        let mockVoiceaChannel;

        beforeEach(() => {
          // Create a mock channel that createChannel will return
          mockChannel = createMockLLMChannel({
            registerAndConnect: sinon.stub().resolves('something'),
          });

          // Create a mock voicea channel
          mockVoiceaChannel = {
            on: sinon.stub(),
            off: sinon.stub(),
            onSpokenLanguageUpdate: sinon.stub(),
            onCaptionServiceIdUpdate: sinon.stub(),
            requestLanguage: sinon.stub(),
            setSpokenLanguage: sinon.stub(),
            turnOnCaptions: sinon.stub().resolves(),
            listenToEvents: sinon.stub(),
            deregisterEvents: sinon.stub(),
            getIsCaptionBoxOn: sinon.stub().returns(false),
            updateSubchannelSubscriptions: sinon.stub(),
            switchLLMChannel: sinon.stub().resolves(),
            isLLMConnected: sinon.stub().returns(true),
            getKeepTranscriptionSubscribed: sinon.stub().returns(false),
          };

          webex.internal.llm.createChannel = sinon.stub().returns(mockChannel);
          webex.internal.voicea.createChannel = sinon.stub().returns(mockVoiceaChannel);

          // voiceaChannel is created in the Meeting constructor
          meeting.voiceaChannel = mockVoiceaChannel;

          meeting.processRelayEvent = sinon.stub();
          meeting.processLocusLLMEvent = sinon.stub();
          meeting.handleLLMOnline = sinon.stub();
          meeting.clearLLMHealthCheckTimer = sinon.stub();
          meeting.startLLMHealthCheckTimer = sinon.stub();
          meeting.annotation.registerChannel = sinon.stub();

          meeting.webinar.isJoinPracticeSessionDataChannel = sinon.stub().returns(false);
        });

        it('does not connect if the call is not joined yet', async () => {
          meeting.joinedWith = {state: 'any other state'};

          meeting.locusInfo = {
            syncAllHashTreeDatasets: sinon.stub().resolves(),
            url: 'a url',
            info: {datachannelUrl: 'a datachannel url'},
          };

          const result = await meeting.updateLLMConnection();

          assert.notCalled(webex.internal.llm.createChannel);
          assert.equal(result, undefined);
        });

        it('creates a channel and connects when joined', async () => {
          meeting.joinedWith = {state: 'JOINED'};
          meeting.locusInfo = {
            syncAllHashTreeDatasets: sinon.stub().resolves(),
            url: 'a url',
            info: {datachannelUrl: 'a datachannel url'},
          };

          const result = await meeting.updateLLMConnection();

          assert.calledOnceWithExactly(webex.internal.llm.createChannel, {
            enableFailover: true,
            registrationRecovery: {
              datachannelUrl: 'a datachannel url',
              lookupNotBefore: 0,
              registrationRetry: 'available',
            },
          });
          assert.calledWithExactly(
            mockChannel.registerAndConnect,
            'a url',
            'a datachannel url',
            undefined
          );
          assert.equal(result, 'something');
          assert.calledOnceWithExactly(meeting.locusInfo.syncAllHashTreeDatasets, {onlyLLM: true});
        });

        [
          {description: 'same', replacementUrl: 'registration-a', reuses: true},
          {description: 'different', replacementUrl: 'registration-b', reuses: false},
        ].forEach(({description, replacementUrl, reuses}) => {
          it(`scopes recovery when recreating a channel for the ${description} Data Channel`, async () => {
            meeting.joinedWith = {state: 'JOINED'};
            meeting.locusInfo = {
              syncAllHashTreeDatasets: sinon.stub().resolves(),
              url: 'locus-url',
              info: {datachannelUrl: 'registration-a'},
            };
            mockChannel.getLocusUrl.returns('locus-url');
            mockChannel.getDatachannelUrl.returns('registration-a');
            mockChannel.getDatachannelToken.returns('original-channel-token');
            const replacement = createMockLLMChannel();
            const {createChannel} = webex.internal.llm;

            createChannel.onSecondCall().returns(replacement);
            await meeting.updateLLMConnection();
            const retained = createChannel.firstCall.args[0].registrationRecovery;

            retained.lookupNotBefore = 60_000;
            retained.registrationRetry = 'retrying404';
            meeting.locusInfo.info.datachannelUrl = replacementUrl;
            await meeting.updateLLMConnection();

            const recovery = createChannel.secondCall.args[0].registrationRecovery;

            assert.calledOnce(mockChannel.disconnect);
            assert.strictEqual(meeting.llmChannel, replacement);
            assert.calledOnceWithExactly(
              replacement.registerAndConnect,
              'locus-url',
              replacementUrl,
              reuses ? 'original-channel-token' : undefined
            );
            if (reuses) {
              assert.strictEqual(recovery, retained);
            } else {
              assert.notStrictEqual(recovery, retained);
              assert.deepEqual(recovery, {
                datachannelUrl: replacementUrl,
                lookupNotBefore: 0,
                registrationRetry: 'available',
              });
              createChannel.onThirdCall().returns(createMockLLMChannel());
              meeting.locusInfo.info.datachannelUrl = 'registration-a';
              await meeting.updateLLMConnection();
              assert.strictEqual(createChannel.thirdCall.args[0].registrationRecovery, retained);
            }
          });
        });

        it('clears the registration recovery state on permanent meeting cleanup', async () => {
          meeting.joinedWith = {state: 'JOINED'};
          meeting.locusInfo = {
            syncAllHashTreeDatasets: sinon.stub().resolves(),
            url: 'locus-url',
            info: {datachannelUrl: 'registration-a'},
          };
          const {createChannel} = webex.internal.llm;

          await meeting.updateLLMConnection();
          const retained = createChannel.firstCall.args[0].registrationRecovery;

          retained.lookupNotBefore = 60_000;
          retained.registrationRetry = 'stopped';
          await meeting.cleanupLLMConneciton();
          createChannel.onSecondCall().returns(createMockLLMChannel());
          await meeting.updateLLMConnection();

          const recovery = createChannel.secondCall.args[0].registrationRecovery;

          assert.notStrictEqual(recovery, retained);
          assert.deepEqual(recovery, {
            datachannelUrl: 'registration-a',
            lookupNotBefore: 0,
            registrationRetry: 'available',
          });
        });

        [
          {settle: 'resolve', result: {}},
          {settle: 'reject', result: new Error('old registration failed')},
        ].forEach(({settle, result}) => {
          it(`ignores a delayed registration that ${settle}s while its channel disconnects`, async () => {
            meeting.joinedWith = {state: 'JOINED'};
            meeting.locusInfo = {
              syncAllHashTreeDatasets: sinon.stub().resolves(),
              url: 'locus-url',
              info: {datachannelUrl: 'registration-a'},
            };
            const delayed = new Defer();
            const disconnect = new Defer();
            const replacement = createMockLLMChannel();

            mockChannel.registerAndConnect.returns(delayed.promise);
            mockChannel.disconnect.returns(disconnect.promise);
            webex.internal.llm.createChannel.onSecondCall().returns(replacement);
            const previousUpdate = meeting.updateLLMConnection();

            meeting.locusInfo.info.datachannelUrl = 'registration-b';
            const pendingReplacement = meeting.updateLLMConnection();
            delayed[settle](result);
            await previousUpdate;

            assert.strictEqual(meeting.llmChannel, mockChannel);
            disconnect.resolve();
            await pendingReplacement;

            assert.strictEqual(meeting.llmChannel, replacement);
            assert.calledOnce(mockChannel.disconnect);
            assert.notCalled(mockChannel.on);
            assert.calledOnceWithExactly(meeting.locusInfo.syncAllHashTreeDatasets, {
              onlyLLM: true,
            });
            assert.calledOnce(meeting.startLLMHealthCheckTimer);
          });
        });

        it('sets up event listeners on the channel after connection', async () => {
          meeting.joinedWith = {state: 'JOINED'};
          meeting.locusInfo = {
            syncAllHashTreeDatasets: sinon.stub().resolves(),
            url: 'a url',
            info: {datachannelUrl: 'a datachannel url'},
          };

          await meeting.updateLLMConnection();

          assert.calledWithExactly(mockChannel.off, 'event:relay.event', meeting.processRelayEvent);
          assert.calledWithExactly(mockChannel.on, 'event:relay.event', meeting.processRelayEvent);
          assert.calledWithExactly(
            mockChannel.off,
            'event:locus.state_message',
            meeting.processLocusLLMEvent
          );
          assert.calledWithExactly(
            mockChannel.on,
            'event:locus.state_message',
            meeting.processLocusLLMEvent
          );
          assert.calledWithExactly(mockChannel.off, 'online', meeting.handleMainLLMOnline);
          assert.calledWithExactly(mockChannel.on, 'online', meeting.handleMainLLMOnline);
        });

        it('sets refresh handler before registration', async () => {
          meeting.joinedWith = {state: 'JOINED'};
          meeting.locusInfo = {
            syncAllHashTreeDatasets: sinon.stub().resolves(),
            url: 'a url',
            info: {datachannelUrl: 'a datachannel url'},
          };

          await meeting.updateLLMConnection();

          assert.calledOnceWithExactly(mockChannel.setRefreshHandler, sinon.match.func);
          // Verify setRefreshHandler was called before registerAndConnect
          assert.isTrue(mockChannel.setRefreshHandler.calledBefore(mockChannel.registerAndConnect));
        });

        it('refreshes the main channel token even when webinar practice is active', async () => {
          meeting.joinedWith = {state: 'JOINED'};
          meeting.locusInfo = {
            syncAllHashTreeDatasets: sinon.stub().resolves(),
            url: 'a url',
            info: {datachannelUrl: 'a datachannel url'},
          };
          meeting.webinar.isJoinPracticeSessionDataChannel.returns(true);
          const fetchToken = sinon.stub(meeting.meetingRequest, 'fetchDatachannelToken').resolves({
            body: {datachannelToken: 'main-token'},
          });

          await meeting.updateLLMConnection();
          const [refresh] = mockChannel.setRefreshHandler.firstCall.args;

          assert.deepEqual(await refresh(), {
            body: {datachannelToken: 'main-token', dataChannelTokenType: 'llm-default-session'},
          });
          assert.calledOnceWithExactly(fetchToken, {
            locusUrl: meeting.locusUrl,
            requestingParticipantId: meeting.members.selfId,
            isPracticeSession: false,
          });
        });

        it('skips reconnect when already connected to same URLs', async () => {
          meeting.joinedWith = {state: 'JOINED'};
          meeting.locusInfo = {
            syncAllHashTreeDatasets: sinon.stub().resolves(),
            url: 'a url',
            info: {datachannelUrl: 'a datachannel url'},
          };

          // Set up existing channel with matching URLs
          const existingChannel = {
            isConnected: sinon.stub().returns(true),
            isConnecting: sinon.stub().returns(false),
            getLocusUrl: sinon.stub().returns('a url'),
            getDatachannelUrl: sinon.stub().returns('a datachannel url'),
          };
          meeting.llmChannel = existingChannel;

          const result = await meeting.updateLLMConnection();

          assert.notCalled(webex.internal.llm.createChannel);
          assert.equal(result, undefined);
        });

        it('keeps a stopped channel on a same-URL update after Mercury has stopped connecting', async () => {
          meeting.joinedWith = {state: 'JOINED'};
          meeting.locusInfo = {
            syncAllHashTreeDatasets: sinon.stub().resolves(),
            url: 'a url',
            info: {datachannelUrl: 'a datachannel url'},
          };
          const stoppedChannel = createMockLLMChannel({
            getLocusUrl: sinon.stub().returns('a url'),
            getDatachannelUrl: sinon.stub().returns('a datachannel url'),
            isRegistrationRetryStopped: sinon.stub().returns(true),
          });
          meeting.llmChannel = stoppedChannel;

          const result = await meeting.updateLLMConnection();

          assert.isUndefined(result);
          assert.strictEqual(meeting.llmChannel, stoppedChannel);
          assert.notCalled(stoppedChannel.disconnect);
          assert.notCalled(stoppedChannel.registerAndConnect);
          assert.notCalled(webex.internal.llm.createChannel);
        });

        it('disconnects and reconnects when locus URL changes', async () => {
          meeting.joinedWith = {state: 'JOINED'};

          // Set up existing channel with different URL
          const existingChannel = {
            isConnected: sinon.stub().returns(true),
            isConnecting: sinon.stub().returns(false),
            getLocusUrl: sinon.stub().returns('old url'),
            getDatachannelUrl: sinon.stub().returns('a datachannel url'),
            disconnect: sinon.stub().resolves(),
            off: sinon.stub(),
          };
          meeting.llmChannel = existingChannel;
          const originalVoiceaChannel = meeting.voiceaChannel;

          meeting.locusInfo = {
            syncAllHashTreeDatasets: sinon.stub().resolves(),
            url: 'a different url',
            info: {datachannelUrl: 'a datachannel url'},
          };

          const result = await meeting.updateLLMConnection();

          // Should disconnect old channel
          assert.calledOnce(existingChannel.disconnect);
          // Should create new channel
          assert.calledOnce(webex.internal.llm.createChannel);
          // Should connect with new URL
          assert.calledWithExactly(
            mockChannel.registerAndConnect,
            'a different url',
            'a datachannel url',
            undefined
          );
          // voiceaChannel should be preserved during transient reconnect
          assert.strictEqual(meeting.voiceaChannel, originalVoiceaChannel);
          assert.notCalled(mockVoiceaChannel.deregisterEvents);
        });

        it('disconnects and reconnects when datachannel URL changes', async () => {
          meeting.joinedWith = {state: 'JOINED'};

          // Set up existing channel with different datachannel URL
          const existingChannel = {
            isConnected: sinon.stub().returns(true),
            isConnecting: sinon.stub().returns(false),
            getLocusUrl: sinon.stub().returns('a url'),
            getDatachannelUrl: sinon.stub().returns('old datachannel url'),
            disconnect: sinon.stub().resolves(),
            off: sinon.stub(),
          };
          meeting.llmChannel = existingChannel;
          const originalVoiceaChannel = meeting.voiceaChannel;

          meeting.locusInfo = {
            syncAllHashTreeDatasets: sinon.stub().resolves(),
            url: 'a url',
            info: {datachannelUrl: 'a different datachannel url'},
          };

          await meeting.updateLLMConnection();

          // Should disconnect old channel
          assert.calledOnce(existingChannel.disconnect);
          // Should create new channel
          assert.calledOnce(webex.internal.llm.createChannel);
          // Should connect with new datachannel URL
          assert.calledWithExactly(
            mockChannel.registerAndConnect,
            'a url',
            'a different datachannel url',
            undefined
          );
          // voiceaChannel should be preserved during transient reconnect
          assert.strictEqual(meeting.voiceaChannel, originalVoiceaChannel);
          assert.notCalled(mockVoiceaChannel.deregisterEvents);
        });

        it('disconnects when state changes to not joined', async () => {
          meeting.joinedWith = {state: 'any other state'};

          // Set up existing connected channel
          const existingChannel = {
            isConnected: sinon.stub().returns(true),
            isConnecting: sinon.stub().returns(false),
            getLocusUrl: sinon.stub().returns('a url'),
            getDatachannelUrl: sinon.stub().returns('a datachannel url'),
            disconnect: sinon.stub().resolves(),
            off: sinon.stub(),
          };
          meeting.llmChannel = existingChannel;

          meeting.locusInfo = {
            syncAllHashTreeDatasets: sinon.stub().resolves(),
            url: 'a url',
            info: {datachannelUrl: 'a datachannel url'},
          };

          const result = await meeting.updateLLMConnection();

          assert.calledOnce(existingChannel.disconnect);
          assert.notCalled(webex.internal.llm.createChannel);
          assert.equal(result, undefined);
        });

        it('passes pending datachannel token to registerAndConnect', async () => {
          meeting.joinedWith = {state: 'JOINED'};
          meeting._pendingDatachannelToken = 'pending-token';
          meeting.locusInfo = {
            syncAllHashTreeDatasets: sinon.stub().resolves(),
            url: 'a url',
            info: {datachannelUrl: 'a datachannel url'},
          };

          await meeting.updateLLMConnection();

          assert.calledWithExactly(
            mockChannel.registerAndConnect,
            'a url',
            'a datachannel url',
            'pending-token'
          );
          // Pending token should be set on channel
          assert.calledWithExactly(mockChannel.setDatachannelToken, 'pending-token');
          // Pending token should be cleared
          assert.isUndefined(meeting._pendingDatachannelToken);
        });

        it('uses channel token if no pending token', async () => {
          meeting.joinedWith = {state: 'JOINED'};
          mockChannel.getDatachannelToken.returns('channel-token');
          meeting.locusInfo = {
            syncAllHashTreeDatasets: sinon.stub().resolves(),
            url: 'a url',
            info: {datachannelUrl: 'a datachannel url'},
          };

          await meeting.updateLLMConnection();

          assert.calledWithExactly(
            mockChannel.registerAndConnect,
            'a url',
            'a datachannel url',
            'channel-token'
          );
        });

        it('clears llmChannel on registration failure', async () => {
          const registerError = new Error('registration failed');
          mockChannel.registerAndConnect.rejects(registerError);

          meeting.joinedWith = {state: 'JOINED'};
          meeting.locusInfo = {
            syncAllHashTreeDatasets: sinon.stub().resolves(),
            url: 'a url',
            info: {datachannelUrl: 'a datachannel url'},
          };

          try {
            await meeting.updateLLMConnection();
            assert.fail('Expected updateLLMConnection to reject');
          } catch (error) {
            assert.equal(error, registerError);
          }

          assert.isUndefined(meeting.llmChannel);
        });

        it('starts LLM health check timer after successful connection', async () => {
          meeting.joinedWith = {state: 'JOINED'};
          meeting.locusInfo = {
            syncAllHashTreeDatasets: sinon.stub().resolves(),
            url: 'a url',
            info: {datachannelUrl: 'a datachannel url'},
          };

          await meeting.updateLLMConnection();

          assert.calledOnce(meeting.startLLMHealthCheckTimer);
        });

        it('reuses voiceaChannel after successful connection', async () => {
          meeting.joinedWith = {state: 'JOINED'};
          meeting.locusInfo = {
            syncAllHashTreeDatasets: sinon.stub().resolves(),
            url: 'a url',
            info: {datachannelUrl: 'a datachannel url'},
          };

          await meeting.updateLLMConnection();

          assert.notCalled(webex.internal.voicea.createChannel);
          assert.strictEqual(meeting.voiceaChannel, mockVoiceaChannel);
          assert.calledOnceWithExactly(mockVoiceaChannel.switchLLMChannel, mockChannel);
        });

        it('creates and binds a voiceaChannel after the previous channel was cleaned up', async () => {
          meeting.joinedWith = {state: 'JOINED'};
          meeting.voiceaChannel = undefined;
          meeting.locusInfo = {
            syncAllHashTreeDatasets: sinon.stub().resolves(),
            url: 'a url',
            info: {datachannelUrl: 'a datachannel url'},
          };

          await meeting.updateLLMConnection();

          assert.calledOnceWithExactly(webex.internal.voicea.createChannel);
          assert.strictEqual(meeting.voiceaChannel, mockVoiceaChannel);
          assert.calledOnceWithExactly(mockVoiceaChannel.switchLLMChannel, mockChannel);
        });

        it('keeps both consumers assigned to practice while its socket is being replaced', async () => {
          meeting.joinedWith = {state: 'JOINED'};
          meeting.webinar._practiceSessionLLMChannelSelected = true;
          meeting.locusInfo = {
            syncAllHashTreeDatasets: sinon.stub().resolves(),
            url: 'a url',
            info: {datachannelUrl: 'a datachannel url'},
          };

          await meeting.updateLLMConnection();

          assert.isFalse(meeting.webinar.isPracticeSessionLLMChannelConnected());
          assert.notCalled(meeting.annotation.registerChannel);
          assert.notCalled(mockVoiceaChannel.switchLLMChannel);
        });

        it('logs warning when switchLLMChannel fails', async () => {
          meeting.joinedWith = {state: 'JOINED'};
          mockVoiceaChannel.switchLLMChannel.rejects(new Error('switch failed'));
          meeting.locusInfo = {
            syncAllHashTreeDatasets: sinon.stub().resolves(),
            url: 'a url',
            info: {datachannelUrl: 'a datachannel url'},
          };

          // Should not throw - fire-and-forget behavior
          const result = await meeting.updateLLMConnection();

          assert.equal(result, 'something');
        });

        it('starts transcription after LLM connects when Locus transcription is active', async () => {
          meeting.joinedWith = {state: 'JOINED'};
          meeting.areVoiceaEventsSetup = false;
          meeting.startTranscription = sinon.stub().resolves();
          meeting.locusInfo = {
            syncAllHashTreeDatasets: sinon.stub().resolves(),
            url: 'a url',
            info: {datachannelUrl: 'a datachannel url'},
            controls: {transcribe: {transcribing: true}},
          };

          await meeting.updateLLMConnection();
          await mockVoiceaChannel.switchLLMChannel.firstCall.returnValue;

          assert.calledOnce(meeting.startTranscription);
        });

        it('does not start transcription after LLM connects when Locus transcription is inactive', async () => {
          meeting.joinedWith = {state: 'JOINED'};
          meeting.areVoiceaEventsSetup = false;
          meeting.startTranscription = sinon.stub().resolves();
          meeting.locusInfo = {
            syncAllHashTreeDatasets: sinon.stub().resolves(),
            url: 'a url',
            info: {datachannelUrl: 'a datachannel url'},
            controls: {transcribe: {transcribing: false}},
          };

          await meeting.updateLLMConnection();

          assert.notCalled(meeting.startTranscription);
        });

        it('does not start transcription when areVoiceaEventsSetup is already true', async () => {
          meeting.joinedWith = {state: 'JOINED'};
          meeting.areVoiceaEventsSetup = true;
          meeting.startTranscription = sinon.stub().resolves();
          meeting.locusInfo = {
            syncAllHashTreeDatasets: sinon.stub().resolves(),
            url: 'a url',
            info: {datachannelUrl: 'a datachannel url'},
            controls: {transcribe: {transcribing: true}},
          };

          await meeting.updateLLMConnection();

          assert.notCalled(meeting.startTranscription);
        });

        forEach(
          [
            {
              description: 'does not start transcription when voiceaChannel is disconnected',
              voiceaChannel: {isLLMConnected: sinon.stub().returns(false)},
            },
            {
              description: 'does not start transcription when voiceaChannel is unavailable',
              voiceaChannel: undefined,
            },
          ],
          ({description, voiceaChannel}) => {
            it(description, () => {
              meeting.areVoiceaEventsSetup = false;
              meeting.locusInfo = {controls: {transcribe: {transcribing: true}}};
              meeting.startTranscription = sinon.stub().resolves();
              meeting.voiceaChannel = voiceaChannel;

              meeting.startTranscriptionIfNeeded();

              assert.notCalled(meeting.startTranscription);
            });
          }
        );

        it('registers annotation channel when not in practice session', async () => {
          meeting.joinedWith = {state: 'JOINED'};
          meeting.locusInfo = {
            syncAllHashTreeDatasets: sinon.stub().resolves(),
            url: 'a url',
            info: {datachannelUrl: 'a datachannel url'},
          };
          meeting.webinar.isJoinPracticeSessionDataChannel.returns(false);

          await meeting.updateLLMConnection();

          assert.calledOnceWithExactly(meeting.annotation.registerChannel, mockChannel);
        });

        it('keeps Annotation on the selected practice channel', async () => {
          meeting.joinedWith = {state: 'JOINED'};
          meeting.locusInfo = {
            syncAllHashTreeDatasets: sinon.stub().resolves(),
            url: 'a url',
            info: {datachannelUrl: 'a datachannel url'},
          };
          meeting.webinar.isJoinPracticeSessionDataChannel.returns(true);
          meeting.webinar._practiceSessionLLMChannelSelected = true;

          await meeting.updateLLMConnection();

          assert.notCalled(meeting.annotation.registerChannel);
        });

        it('binds both consumers to the new main socket when practice loses its URL during replacement', async () => {
          const disconnect = new Defer();
          const oldMain = createMockLLMChannel({
            getLocusUrl: sinon.stub().returns('locus-url'),
            getDatachannelUrl: sinon.stub().returns('old-main-url'),
            disconnect: sinon.stub().returns(disconnect.promise),
          });

          meeting.joinedWith = {state: 'JOINED'};
          meeting.llmChannel = oldMain;
          meeting.locusInfo = {
            syncAllHashTreeDatasets: sinon.stub().resolves(),
            url: 'locus-url',
            info: {datachannelUrl: 'new-main-url', practiceSessionDatachannelUrl: 'practice-url'},
          };
          meeting.webinar.isJoinPracticeSessionDataChannel.returns(true);
          meeting.webinar._practiceSessionLLMChannelSelected = true;
          sinon.stub(meeting.webinar, 'getValidatedWebinarMeeting').returns(meeting);

          const mainReplacement = meeting.updateLLMConnection();

          assert.calledOnce(oldMain.disconnect);
          delete meeting.locusInfo.info.practiceSessionDatachannelUrl;
          await meeting.webinar.updatePSDataChannel();

          assert.isFalse(meeting.webinar.isPracticeSessionLLMChannelSelected());
          assert.notCalled(meeting.annotation.registerChannel);
          assert.notCalled(mockVoiceaChannel.switchLLMChannel);

          disconnect.resolve();
          await mainReplacement;

          assert.strictEqual(meeting.llmChannel, mockChannel);
          assert.calledOnce(webex.internal.llm.createChannel);
          assert.calledOnceWithExactly(meeting.annotation.registerChannel, mockChannel);
          assert.calledOnceWithExactly(mockVoiceaChannel.switchLLMChannel, mockChannel);
        });

        it('keeps both consumers on main until an eligible practice channel connects', async () => {
          meeting.joinedWith = {state: 'JOINED'};
          meeting.locusInfo = {
            syncAllHashTreeDatasets: sinon.stub().resolves(),
            url: 'a url',
            info: {
              datachannelUrl: 'a datachannel url',
              practiceSessionDatachannelUrl: 'ps-url',
            },
          };
          meeting.webinar.isJoinPracticeSessionDataChannel.returns(true);

          await meeting.updateLLMConnection();

          assert.calledWithExactly(
            mockChannel.registerAndConnect,
            'a url',
            'a datachannel url',
            undefined
          );
          assert.calledOnceWithExactly(meeting.annotation.registerChannel, mockChannel);
          assert.calledOnceWithExactly(mockVoiceaChannel.switchLLMChannel, mockChannel);
        });

        describe('#clearMeetingData', () => {
          let existingChannel;

          beforeEach(() => {
            existingChannel = {
              isConnected: sinon.stub().returns(true),
              disconnect: sinon.stub().resolves(),
              off: sinon.stub(),
            };
            meeting.llmChannel = existingChannel;

            meeting.annotation.deregisterEvents = sinon.stub();
            meeting.clearLLMHealthCheckTimer = sinon.stub();
            meeting.stopTranscription = sinon.stub();
            meeting.e2ee = {
              llmChannelChanged: sinon.stub(),
              stop: sinon.stub().resolves(),
            };
            meeting.shareStatus = 'no-share';
          });

          it('disconnects llm channel and removes listeners during meeting data cleanup', async () => {
            await meeting.clearMeetingData();

            assert.calledOnce(existingChannel.disconnect);
            assert.calledWithExactly(existingChannel.off, 'online', meeting.handleMainLLMOnline);
            assert.calledWithExactly(
              existingChannel.off,
              'event:relay.event',
              meeting.processRelayEvent
            );
            assert.calledWithExactly(
              existingChannel.off,
              'event:locus.state_message',
              meeting.processLocusLLMEvent
            );
            assert.called(meeting.clearLLMHealthCheckTimer);
          });

          it('continues cleanup when disconnect fails', async () => {
            existingChannel.disconnect.rejects(new Error('disconnect failed'));

            await meeting.clearMeetingData();

            assert.calledWithExactly(existingChannel.off, 'online', meeting.handleMainLLMOnline);
            assert.calledWithExactly(
              existingChannel.off,
              'event:relay.event',
              meeting.processRelayEvent
            );
            assert.called(meeting.clearLLMHealthCheckTimer);
          });

          it('handles cleanup when no llmChannel exists', async () => {
            meeting.llmChannel = undefined;

            // Should not throw
            await meeting.clearMeetingData();

            assert.called(meeting.clearLLMHealthCheckTimer);
          });
        });

        describe('#cleanupLLMConneciton', () => {
          let existingChannel;

          beforeEach(() => {
            existingChannel = {
              isConnected: sinon.stub().returns(true),
              disconnect: sinon.stub().resolves(),
              off: sinon.stub(),
            };
            meeting.llmChannel = existingChannel;

            meeting.annotation.deregisterEvents = sinon.stub();
            meeting.clearLLMHealthCheckTimer = sinon.stub();
          });

          forEach(
            [
              {
                description: 'destroys voiceaChannel when preserveVoiceaChannel is false (default)',
                llmChannelDefined: true,
                options: undefined,
                expectedVoiceaPreserved: false,
              },
              {
                description:
                  'destroys voiceaChannel when preserveVoiceaChannel is explicitly false',
                llmChannelDefined: true,
                options: {preserveVoiceaChannel: false},
                expectedVoiceaPreserved: false,
              },
              {
                description: 'preserves voiceaChannel when preserveVoiceaChannel is true',
                llmChannelDefined: true,
                options: {preserveVoiceaChannel: true},
                expectedVoiceaPreserved: true,
              },
              {
                description:
                  'cleans up voiceaChannel even when llmChannel is undefined (failed transient reconnect)',
                llmChannelDefined: false,
                options: {preserveVoiceaChannel: false},
                expectedVoiceaPreserved: false,
              },
              {
                description:
                  'preserves voiceaChannel when llmChannel is undefined and preserveVoiceaChannel is true',
                llmChannelDefined: false,
                options: {preserveVoiceaChannel: true},
                expectedVoiceaPreserved: true,
              },
            ],
            ({description, llmChannelDefined, options, expectedVoiceaPreserved}) => {
              it(description, async () => {
                if (!llmChannelDefined) {
                  meeting.llmChannel = undefined;
                }
                const originalVoiceaChannel = meeting.voiceaChannel;

                await meeting.cleanupLLMConneciton(options);

                if (expectedVoiceaPreserved) {
                  assert.notCalled(mockVoiceaChannel.deregisterEvents);
                  assert.strictEqual(meeting.voiceaChannel, originalVoiceaChannel);
                } else {
                  assert.calledOnce(mockVoiceaChannel.deregisterEvents);
                  assert.isUndefined(meeting.voiceaChannel);
                }
                assert.isUndefined(meeting.llmChannel);
              });
            }
          );

          it('passes throwOnError alongside preserveVoiceaChannel', async () => {
            existingChannel.disconnect.rejects(new Error('disconnect failed'));

            // Should not throw when throwOnError is false
            await meeting.cleanupLLMConneciton({throwOnError: false, preserveVoiceaChannel: true});

            assert.notCalled(mockVoiceaChannel.deregisterEvents);
            assert.isDefined(meeting.voiceaChannel);
          });

          it('cleans up LLM event listeners regardless of preserveVoiceaChannel', async () => {
            await meeting.cleanupLLMConneciton({preserveVoiceaChannel: true});

            assert.calledWithExactly(existingChannel.off, 'online', meeting.handleMainLLMOnline);
            assert.calledWithExactly(
              existingChannel.off,
              'event:relay.event',
              meeting.processRelayEvent
            );
            assert.calledWithExactly(
              existingChannel.off,
              'event:locus.state_message',
              meeting.processLocusLLMEvent
            );
            assert.called(meeting.clearLLMHealthCheckTimer);
          });
        });
      });

      describe('#processLocusLLMEvent', () => {
        it('routes the LLM event through locusInfo.parse and records the LLM message with the top-level tracking id', () => {
          const event = {
            data: {
              eventType: 'locus.state_message',
              dataSets: [],
            },
            trackingId: 'envelope-tracking-id',
          };

          meeting.locusInfo.parse = sinon.stub();
          meeting.onLocusSyncLlmMessage = sinon.stub();

          meeting.processLocusLLMEvent(event);

          // The LLM message is parsed without the tracking id - completion is driven from the
          // meeting's LLM handler, not threaded through locusInfo.
          assert.calledOnceWithExactly(meeting.locusInfo.parse, meeting, event.data);
          // Only the client whose /sync request tracking id matches the tracking id echoed back on
          // the top-level LLM event envelope records the LLM arrival; onLocusSyncLlmMessage is a
          // no-op otherwise.
          assert.calledOnceWithExactly(meeting.onLocusSyncLlmMessage, meeting.id, event.trackingId);
        });

        it('does not attempt sync completion when the tracking id is missing', () => {
          const event = {
            data: {
              eventType: 'locus.state_message',
              dataSets: [],
            },
          };

          meeting.locusInfo.parse = sinon.stub();
          meeting.onLocusSyncLlmMessage = sinon.stub();

          meeting.processLocusLLMEvent(event);

          assert.calledOnceWithExactly(meeting.locusInfo.parse, meeting, event.data);
          assert.notCalled(meeting.onLocusSyncLlmMessage);
        });
      });

      describe('#onLocusSyncLlmMessage', () => {
        it('records the LLM arrival time and then tries to complete the metric', () => {
          webex.internal.newMetrics.callDiagnosticLatencies.recordLocusSyncMessageReceived =
            sinon.stub();
          meeting.tryCompleteLocusSyncLatency = sinon.stub();

          meeting.onLocusSyncLlmMessage('meeting-1', 'sync-tracking-id');

          assert.calledOnceWithExactly(
            webex.internal.newMetrics.callDiagnosticLatencies.recordLocusSyncMessageReceived,
            'meeting-1',
            'sync-tracking-id'
          );
          assert.calledOnceWithExactly(
            meeting.tryCompleteLocusSyncLatency,
            'meeting-1',
            'sync-tracking-id'
          );
          // the arrival time must be recorded before completion is attempted
          assert.callOrder(
            webex.internal.newMetrics.callDiagnosticLatencies.recordLocusSyncMessageReceived,
            meeting.tryCompleteLocusSyncLatency
          );
        });
      });

      describe('#tryCompleteLocusSyncLatency', () => {
        beforeEach(() => {
          meeting.emitLocusSyncCompleteMetric = sinon.stub();
        });

        it('emits the metric when both milestones are in (completion succeeds)', () => {
          const completed = {dataSet: 'main', syncLatency: {totalTime: 50}};
          webex.internal.newMetrics.callDiagnosticLatencies.completeLocusSyncLatency = sinon
            .stub()
            .returns(completed);

          meeting.tryCompleteLocusSyncLatency('meeting-1', 'sync-tracking-id');

          assert.calledOnceWithExactly(
            webex.internal.newMetrics.callDiagnosticLatencies.completeLocusSyncLatency,
            'meeting-1',
            'sync-tracking-id'
          );
          assert.calledOnceWithExactly(meeting.emitLocusSyncCompleteMetric, 'meeting-1', completed);
        });

        it('does not emit when completion returns undefined (only one milestone is in)', () => {
          webex.internal.newMetrics.callDiagnosticLatencies.completeLocusSyncLatency = sinon
            .stub()
            .returns(undefined);

          meeting.tryCompleteLocusSyncLatency('meeting-1', 'sync-tracking-id');

          assert.calledOnceWithExactly(
            webex.internal.newMetrics.callDiagnosticLatencies.completeLocusSyncLatency,
            'meeting-1',
            'sync-tracking-id'
          );
          assert.notCalled(meeting.emitLocusSyncCompleteMetric);
        });
      });

      describe('#emitLocusSyncCompleteMetric', () => {
        it('submits client.locus.sync.complete with the llm websocket url and sync latency', () => {
          webex.internal.newMetrics.submitClientEvent.resetHistory();
          webex.internal.llm.getWebSocketUrl = sinon.stub().returns('wss://llm-websocket-url');

          meeting.emitLocusSyncCompleteMetric('meeting-1', {
            dataSet: 'main',
            syncLatency: {totalTime: 50},
          });

          assert.calledOnceWithExactly(webex.internal.newMetrics.submitClientEvent, {
            name: 'client.locus.sync.complete',
            payload: {
              identifiers: {
                llmWebsocketUrl: 'wss://llm-websocket-url',
              },
              llmInfo: {
                dataSet: 'main',
              },
              syncLatency: {totalTime: 50},
            },
            options: {
              meetingId: 'meeting-1',
            },
          });
        });

        it('submits with an undefined llm websocket url when it is unavailable', () => {
          webex.internal.newMetrics.submitClientEvent.resetHistory();
          webex.internal.llm.getWebSocketUrl = sinon.stub().returns(undefined);

          meeting.emitLocusSyncCompleteMetric('meeting-1', {
            dataSet: 'main',
            syncLatency: {totalTime: 50},
          });

          assert.calledOnceWithExactly(webex.internal.newMetrics.submitClientEvent, {
            name: 'client.locus.sync.complete',
            payload: {
              identifiers: {
                llmWebsocketUrl: undefined,
              },
              llmInfo: {
                dataSet: 'main',
              },
              syncLatency: {totalTime: 50},
            },
            options: {
              meetingId: 'meeting-1',
            },
          });
        });
      });

      describe('#setLocus', () => {
        beforeEach(() => {
          meeting.locusInfo.initialSetup = sinon.stub().returns(true);
        });

        it('should read the locus object, set on the meeting and return null', () => {
          const dataSets = {someFakeStuff: 'dataSet'};
          const metadata = {some: 'metadata'};

          meeting.setLocus({
            mediaConnections: [test1],
            locusUrl: url1,
            locusId: uuid1,
            selfId: uuid2,
            mediaId: uuid3,
            locus: {host: {id: uuid4}},
            dataSets,
            metadata,
          });
          assert.calledOnce(meeting.locusInfo.initialSetup);
          assert.calledWith(meeting.locusInfo.initialSetup, {
            trigger: 'join-response',
            locus: {host: {id: uuid4}},
            dataSets,
            metadata,
          });
          assert.equal(meeting.mediaConnections, test1);
          assert.equal(meeting.locusUrl, url1);
          assert.equal(meeting.locusId, uuid1);
          assert.equal(meeting.selfId, uuid2);
          assert.equal(meeting.mediaId, uuid3);
          assert.equal(meeting.hostId, uuid4);
        });
      });

      describe('#waitForSelfUrlChange', () => {
        let waitForSelfUrlChange;
        let locusMediaRequestStub;

        beforeEach(async () => {
          locusMediaRequestStub = sinon
            .stub(LocusMediaRequestModule, 'LocusMediaRequest')
            .returns({id: 'fake LocusMediaRequest instance'});

          meeting.setLocus = sinon.stub().returns(true);
          webex.meetings.registered = true;
          sandbox.stub(MeetingUtil, 'joinMeeting').returns(Promise.resolve('JOIN_RESULT'));
          sinon.stub(meeting, 'updateLLMConnection').returns(Promise.resolve());

          await meeting.join();

          waitForSelfUrlChange = locusMediaRequestStub.firstCall.args[0].waitForSelfUrlChange;
        });

        it('should resolve immediately when joinWithMediaRetryInfo.retryCount > 0', async () => {
          meeting.joinWithMediaRetryInfo = {retryCount: 1, prevJoinResponse: undefined};

          const result = waitForSelfUrlChange();

          assert.instanceOf(result, Promise);
          await result;
        });

        it('should not resolve before the timeout when retryCount is 0', async () => {
          meeting.joinWithMediaRetryInfo = {retryCount: 0, prevJoinResponse: undefined};

          let resolved = false;
          waitForSelfUrlChange().then(() => {
            resolved = true;
          });

          await testUtils.flushPromises();
          assert.isFalse(resolved);
        });

        it('should resolve after the 5s timeout when retryCount is 0', async () => {
          meeting.joinWithMediaRetryInfo = {retryCount: 0, prevJoinResponse: undefined};

          let resolved = false;
          const promise = waitForSelfUrlChange();
          promise.then(() => {
            resolved = true;
          });

          fakeClock.tick(5000);
          await promise;

          assert.isTrue(resolved);
        });

        it('should return the same promise when called multiple times', () => {
          meeting.joinWithMediaRetryInfo = {retryCount: 0, prevJoinResponse: undefined};

          const firstPromise = waitForSelfUrlChange();
          const secondPromise = waitForSelfUrlChange();

          assert.equal(firstPromise, secondPromise);
        });
      });

      describe('preferred video device', () => {
        describe('#getVideoDeviceId', () => {
          it('returns the preferred video device', () => {
            const videoDevice = 'video1';

            sandbox.stub(meeting.mediaProperties, 'videoDeviceId').value(videoDevice);

            assert.equal(meeting.mediaProperties.getVideoDeviceId(), videoDevice);
          });
          it('returns null if the preferred video device is not set', () => {
            sandbox.stub(meeting.mediaProperties, 'videoDeviceId').value(undefined);

            assert.equal(meeting.mediaProperties.getVideoDeviceId(), null);
          });
        });
        describe('#setVideoDeviceId', () => {
          it('sets the preferred video device', () => {
            const videoDevice = 'video1';

            sandbox.stub(meeting.mediaProperties, 'videoDeviceId').value(undefined);
            meeting.mediaProperties.setVideoDeviceId(videoDevice);

            assert.equal(meeting.mediaProperties.videoDeviceId, videoDevice);
          });
        });
      });

      describe('whiteboard share', () => {
        describe('#startWhiteboardShare', () => {
          beforeEach(() => {
            meeting.locusInfo.mediaShares = [{name: 'whiteboard', url: url1}];
            meeting.locusInfo.self = {url: url1};
            meeting.meetingRequest.changeMeetingFloor = sinon.stub().returns(Promise.resolve());
            meeting.deviceUrl = 'deviceUrl.com';
            webex.internal.newMetrics.callDiagnosticLatencies.saveTimestamp = sinon.stub();
          });
          it('should have #startWhiteboardShare', () => {
            assert.exists(meeting.startWhiteboardShare);
          });
          it('should send the whiteboard share', async () => {
            const whiteboardShare = meeting.startWhiteboardShare({
              channelUrl: url2,
            });

            assert.exists(whiteboardShare.then);
            await whiteboardShare;
            assert.calledOnce(meeting.meetingRequest.changeMeetingFloor);

            assert.calledWith(meeting.meetingRequest.changeMeetingFloor, {
              disposition: FLOOR_ACTION.GRANTED,
              personUrl: url1,
              deviceUrl: 'deviceUrl.com',
              uri: url1,
              resourceUrl: {channelUrl: url2},
            });

            // ensure the CA share metric is submitted
            assert.calledWith(webex.internal.newMetrics.submitClientEvent, {
              name: 'client.share.initiated',
              payload: {mediaType: 'whiteboard'},
              options: {meetingId: meeting.id},
            });

            // ensure the share start timestamp is saved
            assert.calledWith(webex.internal.newMetrics.callDiagnosticLatencies.saveTimestamp, {
              key: 'internal.client.share.initiated',
            });
          });
        });
        describe('#stopWhiteboardShare', () => {
          it('should have #stopWhiteboardShare', () => {
            assert.exists(meeting.stopWhiteboardShare);
          });
          beforeEach(() => {
            meeting.locusInfo.mediaShares = [{name: 'whiteboard', url: url1}];
            meeting.locusInfo.self = {url: url1};
            meeting.meetingRequest.changeMeetingFloor = sinon.stub().returns(Promise.resolve());
            meeting.deviceUrl = 'deviceUrl.com';
            webex.internal.newMetrics.callDiagnosticLatencies.saveTimestamp = sinon.stub();
            webex.internal.newMetrics.callDiagnosticLatencies.getShareDuration = sinon
              .stub()
              .returns(1000);
            webex.internal.newMetrics.submitClientEvent = sinon.stub();
          });
          it('should stop the whiteboard share', async () => {
            const whiteboardShare = meeting.stopWhiteboardShare();

            assert.exists(whiteboardShare.then);
            await whiteboardShare;

            assert.calledWith(meeting.meetingRequest.changeMeetingFloor, {
              disposition: FLOOR_ACTION.RELEASED,
              personUrl: url1,
              deviceUrl: 'deviceUrl.com',
              uri: url1,
            });
            assert.calledOnce(meeting.meetingRequest.changeMeetingFloor);

            // ensure the share stop timestamp is saved
            assert.calledWith(webex.internal.newMetrics.callDiagnosticLatencies.saveTimestamp, {
              key: 'internal.client.share.stopped',
            });

            // ensure the CA share stopped metric is submitted with duration
            assert.calledWith(webex.internal.newMetrics.submitClientEvent, {
              name: 'client.share.stopped',
              payload: {
                mediaType: 'whiteboard',
                shareDuration: 1000,
              },
              options: {meetingId: meeting.id},
            });
          });
        });
      });
      describe('share scenarios', () => {
        describe('triggerAnnotationInfoEvent', () => {
          it('check triggerAnnotationInfoEvent event', () => {
            TriggerProxy.trigger.reset();
            const annotationInfo = {version: '1', policy: 'Approval'};
            const expectAnnotationInfo = {
              annotationInfo,
              meetingId: meeting.id,
              resourceType: 'FILE',
            };
            meeting.webex.meetings = {};
            meeting.triggerAnnotationInfoEvent(
              {annotation: annotationInfo, resourceType: 'FILE'},
              {}
            );
            assert.calledWith(
              TriggerProxy.trigger,
              {},
              {
                file: 'meeting/index',
                function: 'triggerAnnotationInfoEvent',
              },
              'meeting:updateAnnotationInfo',
              expectAnnotationInfo
            );

            TriggerProxy.trigger.reset();
            meeting.triggerAnnotationInfoEvent(
              {annotation: annotationInfo, resourceType: 'FILE'},
              {annotation: annotationInfo, resourceType: 'FILE'}
            );
            assert.notCalled(TriggerProxy.trigger);

            TriggerProxy.trigger.reset();
            const annotationInfoUpdate = {version: '1', policy: 'AnnotationNotAllowed'};
            const expectAnnotationInfoUpdated = {
              annotationInfo: annotationInfoUpdate,
              meetingId: meeting.id,
              resourceType: 'FILE',
            };
            meeting.triggerAnnotationInfoEvent(
              {annotation: annotationInfoUpdate, resourceType: 'FILE'},
              {annotation: annotationInfo, resourceType: 'FILE'}
            );
            assert.calledWith(
              TriggerProxy.trigger,
              {},
              {
                file: 'meeting/index',
                function: 'triggerAnnotationInfoEvent',
              },
              'meeting:updateAnnotationInfo',
              expectAnnotationInfoUpdated
            );

            TriggerProxy.trigger.reset();
            meeting.triggerAnnotationInfoEvent(null, {
              annotation: annotationInfoUpdate,
              resourceType: 'FILE',
            });
            assert.notCalled(TriggerProxy.trigger);
          });
        });

        describe('setUpLocusMediaSharesListener', () => {
          beforeEach(() => {
            meeting.selfId = '9528d952-e4de-46cf-8157-fd4823b98377';
            meeting.deviceUrl = 'my-web-url';
            meeting.locusInfo.info = {isWebinar: false};
            webex.internal.newMetrics.callDiagnosticLatencies.saveTimestamp = sinon.stub();
            webex.internal.newMetrics.callDiagnosticLatencies.getShareDuration = sinon
              .stub()
              .returns(1500);
            webex.internal.newMetrics.submitClientEvent = sinon.stub();
          });

          const USER_IDS = {
            ME: '9528d952-e4de-46cf-8157-fd4823b98377',
            REMOTE_A: '5be7e7b0-b304-48da-8083-83bd72b5300d',
            REMOTE_B: 'd4d102a1-17ce-4e17-9b08-bded3de467e4',
          };

          const RESOURCE_URLS = {
            WHITEBOARD_A:
              'https://board-a.wbx2.com/board/api/v1/channels/49cfb550-5517-11eb-a2af-1b9e4bc3da13',
            WHITEBOARD_B:
              'https://board-a.wbx2.com/board/api/v1/channels/977a7330-54f4-11eb-b1ef-91f5eefc7bf3',
          };

          const SHARE_TYPE = {
            FILE: 'FILE',
            DESKTOP: 'DESKTOP',
          };

          const DEVICE_URL = {
            LOCAL_WEB: 'my-web-url',
            LOCAL_MAC: 'my-mac-url',
            REMOTE_A: 'remote-user-A-url',
            REMOTE_B: 'remote-user-B-url',
          };

          const generateContent = (
            beneficiaryId = null,
            disposition = null,
            deviceUrlSharing = null,
            annotation = undefined,
            resourceType = undefined
          ) => ({
            beneficiaryId,
            disposition,
            deviceUrlSharing,
            annotation,
            resourceType,
          });
          const generateWhiteboard = (
            beneficiaryId = null,
            disposition = null,
            resourceUrl = null
          ) => ({beneficiaryId, disposition, resourceUrl});

          const generateData = (
            payload,
            isGranting,
            isContent,
            beneficiaryId,
            resourceUrl,
            isAccepting,
            otherBeneficiaryId,
            annotation,
            url,
            shareInstanceId,
            deviceUrlSharing,
            resourceType
          ) => {
            const newPayload = cloneDeep(payload);

            newPayload.previous = cloneDeep(payload.current);

            const eventTrigger = {
              share: [],
              member: {
                eventName: EVENT_TRIGGERS.MEMBERS_CONTENT_UPDATE,
                eventPayload: {
                  activeSharingId: null,
                  endedSharingId: null,
                },
              },
              meeting: {
                eventName: EVENT_TRIGGERS.MEETING_LOCUS_URL_UPDATE,
                eventPayload: 'newLocusUrl',
              },
            };

            let shareStatus = null;
            const activeSharingId = {
              whiteboard: null,
              content: null,
            };

            if (isGranting) {
              if (isContent) {
                activeSharingId.content = beneficiaryId;
                newPayload.current.content = generateContent(
                  beneficiaryId,
                  FLOOR_ACTION.GRANTED,
                  deviceUrlSharing,
                  annotation,
                  resourceType
                );

                if (isEqual(newPayload.current, newPayload.previous)) {
                  eventTrigger.member = null;
                } else {
                  if (newPayload.current.whiteboard.beneficiaryId) {
                    if (newPayload.current.whiteboard.disposition === FLOOR_ACTION.GRANTED) {
                      newPayload.current.whiteboard.disposition = FLOOR_ACTION.RELEASED;
                      eventTrigger.share.push({
                        eventName: EVENT_TRIGGERS.MEETING_STOPPED_SHARING_WHITEBOARD,
                        functionName: 'stopWhiteboardShare',
                      });
                      eventTrigger.member.eventPayload.endedSharingId =
                        newPayload.current.whiteboard.beneficiaryId;
                    }
                  }

                  if (newPayload.previous.content.beneficiaryId) {
                    if (
                      newPayload.previous.content.beneficiaryId !==
                      newPayload.current.content.beneficiaryId
                    ) {
                      if (newPayload.previous.content.beneficiaryId === USER_IDS.ME) {
                        eventTrigger.share.push({
                          eventName: EVENT_TRIGGERS.MEETING_STOPPED_SHARING_LOCAL,
                          functionName: 'localShare',
                        });
                      } else if (newPayload.current.content.beneficiaryId === USER_IDS.ME) {
                        eventTrigger.share.push({
                          eventName: EVENT_TRIGGERS.MEETING_STOPPED_SHARING_REMOTE,
                          functionName: 'remoteShare',
                        });
                      }
                      eventTrigger.member.eventPayload.endedSharingId =
                        newPayload.previous.content.beneficiaryId;
                    }
                  }

                  if (isAccepting) {
                    eventTrigger.share.push({
                      eventName: EVENT_TRIGGERS.MEETING_STOPPED_SHARING_WHITEBOARD,
                      functionName: 'stopWhiteboardShare',
                    });
                  }

                  // Web client is sharing locally
                  if (beneficiaryId === USER_IDS.ME && deviceUrlSharing === DEVICE_URL.LOCAL_WEB) {
                    eventTrigger.share.push({
                      eventName: EVENT_TRIGGERS.MEETING_STARTED_SHARING_LOCAL,
                      functionName: 'share',
                    });
                  } else {
                    eventTrigger.share.push({
                      eventName: EVENT_TRIGGERS.MEETING_STARTED_SHARING_REMOTE,
                      functionName: 'remoteShare',
                      eventPayload: {
                        memberId: beneficiaryId,
                        url,
                        shareInstanceId,
                        annotationInfo: undefined,
                        resourceType: undefined,
                      },
                    });
                  }
                }

                if (beneficiaryId === USER_IDS.ME && deviceUrlSharing === DEVICE_URL.LOCAL_WEB) {
                  shareStatus = SHARE_STATUS.LOCAL_SHARE_ACTIVE;
                } else {
                  shareStatus = SHARE_STATUS.REMOTE_SHARE_ACTIVE;
                }
              } else {
                newPayload.current.whiteboard = generateWhiteboard(
                  beneficiaryId,
                  FLOOR_ACTION.GRANTED,
                  resourceUrl
                );

                if (newPayload.current.content.beneficiaryId) {
                  if (newPayload.current.content.disposition === FLOOR_ACTION.GRANTED) {
                    newPayload.current.content.disposition = FLOOR_ACTION.RELEASED;
                    if (newPayload.current.content.beneficiaryId === USER_IDS.ME) {
                      eventTrigger.share.push({
                        eventName: EVENT_TRIGGERS.MEETING_STOPPED_SHARING_LOCAL,
                        functionName: 'localShare',
                      });
                    } else {
                      eventTrigger.share.push({
                        eventName: EVENT_TRIGGERS.MEETING_STOPPED_SHARING_REMOTE,
                        functionName: 'remoteShare',
                      });
                    }

                    eventTrigger.member.eventPayload.endedSharingId =
                      newPayload.current.content.beneficiaryId;
                  }
                }

                if (newPayload.previous.content.beneficiaryId) {
                  if (
                    newPayload.previous.content.beneficiaryId !==
                    newPayload.current.content.beneficiaryId
                  ) {
                    if (newPayload.previous.content.beneficiaryId === USER_IDS.ME) {
                      eventTrigger.share.push({
                        eventName: EVENT_TRIGGERS.MEETING_STOPPED_SHARING_LOCAL,
                        functionName: 'localShare',
                      });
                    } else if (newPayload.current.content.beneficiaryId === USER_IDS.ME) {
                      eventTrigger.share.push({
                        eventName: EVENT_TRIGGERS.MEETING_STOPPED_SHARING_REMOTE,
                        functionName: 'remoteShare',
                      });
                    }
                    eventTrigger.member.eventPayload.endedSharingId =
                      newPayload.previous.content.beneficiaryId;
                  }
                }

                if (newPayload.previous.whiteboard.beneficiaryId) {
                  if (
                    newPayload.previous.whiteboard.beneficiaryId !==
                    newPayload.current.whiteboard.beneficiaryId
                  ) {
                    eventTrigger.member.eventPayload.endedSharingId =
                      newPayload.previous.whiteboard.beneficiaryId;
                  }
                }

                activeSharingId.whiteboard = beneficiaryId;

                eventTrigger.share.push(
                  meeting.webinar.selfIsAttendee || meeting.guest
                    ? {
                        eventName: EVENT_TRIGGERS.MEETING_STARTED_SHARING_REMOTE,
                        functionName: 'remoteShare',
                        eventPayload: {
                          memberId: meeting.webinar.selfIsAttendee ? beneficiaryId : null,
                          url,
                          shareInstanceId,
                          annotationInfo: undefined,
                          resourceType: undefined,
                        },
                      }
                    : {
                        eventName: EVENT_TRIGGERS.MEETING_STARTED_SHARING_WHITEBOARD,
                        functionName: 'startWhiteboardShare',
                        eventPayload: {resourceUrl, memberId: beneficiaryId},
                      }
                );

                shareStatus =
                  meeting.webinar.selfIsAttendee || meeting.guest
                    ? SHARE_STATUS.REMOTE_SHARE_ACTIVE
                    : SHARE_STATUS.WHITEBOARD_SHARE_ACTIVE;
              }

              if (eventTrigger.member) {
                eventTrigger.member.eventPayload.activeSharingId = beneficiaryId;
              }
            } else {
              eventTrigger.member.eventPayload.endedSharingId = beneficiaryId;

              if (isContent) {
                newPayload.current.content.disposition = FLOOR_ACTION.RELEASED;

                if (beneficiaryId === USER_IDS.ME && deviceUrlSharing === DEVICE_URL.LOCAL_WEB) {
                  eventTrigger.share.push({
                    eventName: EVENT_TRIGGERS.MEETING_STOPPED_SHARING_LOCAL,
                    functionName: 'localShare',
                  });
                } else {
                  eventTrigger.share.push({
                    eventName: EVENT_TRIGGERS.MEETING_STOPPED_SHARING_REMOTE,
                    functionName: 'remoteShare',
                  });
                }

                shareStatus = SHARE_STATUS.NO_SHARE;
              } else {
                newPayload.current.whiteboard.disposition = FLOOR_ACTION.RELEASED;

                if (isAccepting) {
                  newPayload.current.content.disposition = FLOOR_ACTION.ACCEPTED;
                  newPayload.current.content.beneficiaryId = otherBeneficiaryId;

                  eventTrigger.share.push(
                    meeting.webinar.selfIsAttendee
                      ? {
                          eventName: EVENT_TRIGGERS.MEETING_STARTED_SHARING_REMOTE,
                          functionName: 'remoteShare',
                          eventPayload: {
                            memberId: beneficiaryId,
                            url,
                            shareInstanceId,
                            annotationInfo: undefined,
                            resourceType: undefined,
                          },
                        }
                      : {
                          eventName: EVENT_TRIGGERS.MEETING_STARTED_SHARING_WHITEBOARD,
                          functionName: 'startWhiteboardShare',
                          eventPayload: {resourceUrl, memberId: beneficiaryId},
                        }
                  );

                  shareStatus = meeting.webinar.selfIsAttendee
                    ? SHARE_STATUS.REMOTE_SHARE_ACTIVE
                    : SHARE_STATUS.WHITEBOARD_SHARE_ACTIVE;
                } else {
                  eventTrigger.share.push({
                    eventName: EVENT_TRIGGERS.MEETING_STOPPED_SHARING_WHITEBOARD,
                    functionName: 'stopWhiteboardShare',
                  });

                  shareStatus = SHARE_STATUS.NO_SHARE;
                }
              }
            }

            return {
              payload: newPayload,
              eventTrigger,
              shareStatus,
              activeSharingId,
            };
          };

          const blankPayload = {
            previous: {
              content: generateContent(),
              whiteboard: generateWhiteboard(),
            },
            current: {
              content: generateContent(),
              whiteboard: generateWhiteboard(),
            },
          };

          const payloadTestHelper = (data) => {
            assert.equal(meeting.shareStatus, SHARE_STATUS.NO_SHARE);

            // Called once --> members:update (ignore)
            let callCounter = 2;

            data.forEach((d, index) => {
              meeting.locusInfo.emit(
                {function: 'test', file: 'test'},
                EVENTS.LOCUS_INFO_UPDATE_MEDIA_SHARES,
                d.payload
              );

              assert.equal(meeting.shareStatus, data[index].shareStatus);

              callCounter +=
                data[index].eventTrigger.share.length + (data[index].eventTrigger.member ? 1 : 0);

              assert.callCount(TriggerProxy.trigger, callCounter);

              assert.equal(
                meeting.members.mediaShareWhiteboardId,
                data[index].activeSharingId.whiteboard
              );
              assert.equal(
                meeting.members.mediaShareContentId,
                data[index].activeSharingId.content
              );
            });

            assert.callCount(TriggerProxy.trigger, callCounter);

            // Start with 2 to ignore members:update trigger, and meeting:locus:locusUrl:update

            let i = 2;
            let offset = 3;

            while (i < callCounter) {
              const index = Math.floor(i / offset);

              const {share, member} = data[index].eventTrigger;

              for (let idx = 0; idx < share.length; idx += 1) {
                const shareCallArgs = TriggerProxy.trigger.getCall(i + idx).args;
                const {functionName, eventName, eventPayload} = share[idx];
                const fileName =
                  functionName === 'remoteShare' ? 'meetings/index' : 'meeting/index';
                assert.deepEqual(shareCallArgs[1], {
                  file: fileName,
                  function: functionName,
                });

                assert.equal(shareCallArgs[2], eventName);

                if (functionName === 'startWhiteboardShare') {
                  assert.deepEqual(shareCallArgs[3], eventPayload);
                }

                if (
                  functionName === 'remoteShare' &&
                  eventName === EVENT_TRIGGERS.MEETING_STARTED_SHARING_REMOTE
                ) {
                  assert.deepEqual(shareCallArgs[3], eventPayload);
                }
              }

              // Check Trigger --> members:content:update
              if (member) {
                const memberCallArgs = TriggerProxy.trigger.getCall(i + share.length).args;

                assert.deepEqual(memberCallArgs[1], {
                  file: 'members',
                  function: 'locusMediaSharesUpdate',
                });
                assert.equal(memberCallArgs[2], member.eventName);

                // Check payload --> {activeSharingId, endedSharingId}
                assert.deepEqual(memberCallArgs[3], member.eventPayload);

                i += 1;
              }

              i += share.length;

              if (share.length + 1 > offset) {
                offset = (offset + share.length + 1) / 2;
              } else if (share.length + 1 < offset) {
                offset = share.length + 1 + 0.5;
              }
            }
          };

          describe('relinquishing a local content floor', () => {
            const local = () => ({
              content: generateContent(USER_IDS.ME, FLOOR_ACTION.GRANTED, DEVICE_URL.LOCAL_WEB),
              whiteboard: generateWhiteboard(),
            });
            const released = () => ({
              content: generateContent(USER_IDS.ME, FLOOR_ACTION.RELEASED, DEVICE_URL.LOCAL_WEB),
              whiteboard: generateWhiteboard(),
            });
            const remote = (id = USER_IDS.REMOTE_A, device = DEVICE_URL.REMOTE_A) => ({
              content: generateContent(id, FLOOR_ACTION.GRANTED, device),
              whiteboard: generateWhiteboard(),
            });
            const whiteboard = () => ({
              content: generateContent(),
              whiteboard: generateWhiteboard(
                USER_IDS.REMOTE_A,
                FLOOR_ACTION.GRANTED,
                RESOURCE_URLS.WHITEBOARD_A
              ),
            });
            let handleUpdate;
            let unpublish;
            let logError;
            let video;
            let audio;
            const sharingEvents = () =>
              TriggerProxy.trigger
                .getCalls()
                .map((call) => call.args[2])
                .filter((name) =>
                  [
                    EVENT_TRIGGERS.MEETING_STOPPED_SHARING_LOCAL,
                    EVENT_TRIGGERS.MEETING_STARTED_SHARING_LOCAL,
                    EVENT_TRIGGERS.MEETING_STARTED_SHARING_REMOTE,
                    EVENT_TRIGGERS.MEETING_STARTED_SHARING_WHITEBOARD,
                  ].includes(name)
                );

            beforeEach(() => {
              [handleUpdate] = meeting.locusInfo.listeners(EVENTS.LOCUS_INFO_UPDATE_MEDIA_SHARES);
              video = {id: 'local-share-video'};
              audio = {id: 'local-share-audio'};
              meeting.mediaProperties.shareVideoStream = video;
              meeting.mediaProperties.shareAudioStream = audio;
              meeting.mediaProperties.mediaDirection.sendShare = true;
              meeting.shareStatus = SHARE_STATUS.LOCAL_SHARE_ACTIVE;
              unpublish = sinon.stub(meeting, 'unpublishStreams').resolves();
              logError = sinon.spy(LoggerProxy.logger, 'error');
            });

            it('unpublishes on local release without a subsequent grant', async () => {
              await handleUpdate({previous: local(), current: released()});

              assert.calledOnceWithExactly(unpublish, [video, audio]);
              assert.equal(meeting.shareStatus, SHARE_STATUS.NO_SHARE);
              assert.deepEqual(sharingEvents(), [EVENT_TRIGGERS.MEETING_STOPPED_SHARING_LOCAL]);
            });

            it('unpublishes only once for a split release and remote grant', async () => {
              await handleUpdate({previous: local(), current: released()});
              assert.calledOnceWithExactly(unpublish, [video, audio]);

              await handleUpdate({previous: released(), current: remote()});

              assert.calledOnce(unpublish);
              assert.equal(meeting.shareStatus, SHARE_STATUS.REMOTE_SHARE_ACTIVE);
              assert.deepEqual(sharingEvents(), [
                EVENT_TRIGGERS.MEETING_STOPPED_SHARING_LOCAL,
                EVENT_TRIGGERS.MEETING_STARTED_SHARING_REMOTE,
              ]);
            });

            it('unpublishes for a direct local-to-remote handoff', async () => {
              await handleUpdate({previous: local(), current: remote()});

              assert.calledOnceWithExactly(unpublish, [video, audio]);
              assert.equal(meeting.shareStatus, SHARE_STATUS.REMOTE_SHARE_ACTIVE);
              assert.deepEqual(sharingEvents(), [
                EVENT_TRIGGERS.MEETING_STOPPED_SHARING_LOCAL,
                EVENT_TRIGGERS.MEETING_STARTED_SHARING_REMOTE,
              ]);
            });

            it('preserves a prepared stream with no Locus local share', async () => {
              meeting.shareStatus = SHARE_STATUS.NO_SHARE;
              meeting.screenShareFloorState = ScreenShareFloorStatus.GRANTED;

              await handleUpdate({previous: released(), current: remote()});

              assert.notCalled(unpublish);
              assert.equal(meeting.shareStatus, SHARE_STATUS.REMOTE_SHARE_ACTIVE);
            });

            it('unpublishes when a whiteboard replaces the local share', async () => {
              await handleUpdate({previous: local(), current: whiteboard()});

              assert.calledOnceWithExactly(unpublish, [video, audio]);
              assert.equal(meeting.shareStatus, SHARE_STATUS.WHITEBOARD_SHARE_ACTIVE);
              assert.deepEqual(sharingEvents(), [
                EVENT_TRIGGERS.MEETING_STOPPED_SHARING_LOCAL,
                EVENT_TRIGGERS.MEETING_STARTED_SHARING_WHITEBOARD,
              ]);
            });

            it('does not unpublish a local share which has already stopped sending', async () => {
              meeting.mediaProperties.mediaDirection.sendShare = false;

              await handleUpdate({previous: local(), current: remote()});

              assert.notCalled(unpublish);
              assert.equal(meeting.shareStatus, SHARE_STATUS.REMOTE_SHARE_ACTIVE);
            });

            it('does not unpublish on a repeated local grant', async () => {
              await handleUpdate({previous: local(), current: local(), forceUpdate: true});

              assert.notCalled(unpublish);
              assert.isEmpty(sharingEvents());
            });

            it('does not unpublish a prepared stream when a remote share ends', async () => {
              meeting.shareStatus = SHARE_STATUS.REMOTE_SHARE_ACTIVE;

              await handleUpdate({previous: remote(), current: released()});

              assert.notCalled(unpublish);
              assert.equal(meeting.shareStatus, SHARE_STATUS.NO_SHARE);
            });

            it('waits for local cleanup before notifying about overlapping remote grants', async () => {
              const cleanup = new Defer();
              unpublish.returns(cleanup.promise);

              const release = handleUpdate({previous: local(), current: released()});
              await testUtils.flushPromises();
              assert.calledOnceWithExactly(unpublish, [video, audio]);
              const firstGrant = handleUpdate({previous: released(), current: remote()});
              const secondGrant = handleUpdate({
                previous: remote(),
                current: remote(USER_IDS.REMOTE_B, DEVICE_URL.REMOTE_B),
              });
              await testUtils.flushPromises();
              assert.notInclude(sharingEvents(), EVENT_TRIGGERS.MEETING_STARTED_SHARING_REMOTE);

              cleanup.resolve();
              await Promise.all([release, firstGrant, secondGrant]);

              assert.calledOnceWithExactly(unpublish, [video, audio]);
              assert.deepEqual(sharingEvents(), [
                EVENT_TRIGGERS.MEETING_STOPPED_SHARING_LOCAL,
                EVENT_TRIGGERS.MEETING_STARTED_SHARING_REMOTE,
                EVENT_TRIGGERS.MEETING_STARTED_SHARING_REMOTE,
              ]);
              const remoteMembers = TriggerProxy.trigger
                .getCalls()
                .filter((call) => call.args[2] === EVENT_TRIGGERS.MEETING_STARTED_SHARING_REMOTE)
                .map((call) => call.args[3].memberId);
              assert.deepEqual(remoteMembers, [USER_IDS.REMOTE_A, USER_IDS.REMOTE_B]);
            });

            ['succeeds', 'fails'].forEach((firstOutcome) => {
              it(`orders a local re-grant and release when the first cleanup ${firstOutcome}`, async () => {
                const firstCleanup = new Defer();
                const secondCleanup = new Defer();
                const error = new Error('first share cleanup failed');
                const firstCleanupFails = firstOutcome === 'fails';
                let eventsBeforeSecondCleanup;

                unpublish.onFirstCall().returns(firstCleanup.promise);
                unpublish.onSecondCall().callsFake(() => {
                  eventsBeforeSecondCleanup = sharingEvents();

                  return secondCleanup.promise;
                });

                const firstRelease = handleUpdate({previous: local(), current: released()});
                await testUtils.flushPromises();
                assert.calledOnceWithExactly(unpublish, [video, audio]);

                const nextVideo = {id: 'next-local-share-video'};
                const nextAudio = {id: 'next-local-share-audio'};
                meeting.mediaProperties.shareVideoStream = nextVideo;
                meeting.mediaProperties.shareAudioStream = nextAudio;
                const regrant = handleUpdate({previous: released(), current: local()});
                const secondRelease = handleUpdate({previous: local(), current: released()});
                await testUtils.flushPromises();

                assert.calledOnceWithExactly(unpublish, [video, audio]);
                assert.isEmpty(sharingEvents());
                assert.equal(meeting.shareStatus, SHARE_STATUS.NO_SHARE);

                if (firstCleanupFails) {
                  firstCleanup.reject(error);
                } else {
                  firstCleanup.resolve();
                }
                await Promise.all([firstRelease, regrant]);
                await testUtils.flushPromises();

                assert.calledTwice(unpublish);
                assert.calledWithExactly(unpublish.secondCall, [nextVideo, nextAudio]);
                assert.deepEqual(eventsBeforeSecondCleanup, [
                  EVENT_TRIGGERS.MEETING_STOPPED_SHARING_LOCAL,
                  EVENT_TRIGGERS.MEETING_STARTED_SHARING_LOCAL,
                ]);

                secondCleanup.resolve();
                await secondRelease;

                assert.deepEqual(sharingEvents(), [
                  EVENT_TRIGGERS.MEETING_STOPPED_SHARING_LOCAL,
                  EVENT_TRIGGERS.MEETING_STARTED_SHARING_LOCAL,
                  EVENT_TRIGGERS.MEETING_STOPPED_SHARING_LOCAL,
                ]);
                if (firstCleanupFails) {
                  assert.calledOnceWithExactly(logError, sinon.match.string, error);
                } else {
                  assert.notCalled(logError);
                }
              });
            });

            [released, remote, whiteboard].forEach((next) => {
              it(`logs cleanup failure and preserves sharing notifications (${next.name})`, async () => {
                const error = new Error('test cleanup failed');
                unpublish.rejects(error);

                await handleUpdate({previous: local(), current: next()});

                assert.calledOnceWithExactly(unpublish, [video, audio]);
                assert.calledOnceWithExactly(logError, sinon.match.string, error);
                const events = [EVENT_TRIGGERS.MEETING_STOPPED_SHARING_LOCAL];
                if (next === remote) events.push(EVENT_TRIGGERS.MEETING_STARTED_SHARING_REMOTE);
                if (next === whiteboard) events.push(EVENT_TRIGGERS.MEETING_STARTED_SHARING_WHITEBOARD);
                assert.deepEqual(sharingEvents(), events);
              });
            });
          });

          it('should have #setUpLocusMediaSharesListener', () => {
            assert.exists(meeting.setUpLocusMediaSharesListener);
          });

          describe('Whiteboard Share - Webinar Attendee', () => {
            it('Scenario #1: Whiteboard sharing as a webinar attendee', () => {
              // Set the webinar attendee flag
              meeting.webinar = {selfIsAttendee: true};
              meeting.locusInfo.info.isWebinar = true;
              meeting.shareCAEventSentStatus.receiveStart = true;
              meeting.shareCAEventSentStatus.receiveStop = true;

              // Step 1: Start sharing whiteboard A
              const data1 = generateData(
                blankPayload, // Initial payload
                true, // isGranting: Granting share
                false, // isContent: Whiteboard (not content)
                USER_IDS.REMOTE_A, // Beneficiary ID: Remote user A
                RESOURCE_URLS.WHITEBOARD_A // Resource URL: Whiteboard A
              );

              // Step 2: Stop sharing whiteboard A
              const data2 = generateData(
                data1.payload, // Updated payload from Step 1
                false, // isGranting: Stopping share
                false, // isContent: Whiteboard
                USER_IDS.REMOTE_A // Beneficiary ID: Remote user A
              );

              // Validate the payload changes and status updates
              payloadTestHelper([data1]);

              // Specific assertions for webinar attendee status
              assert.equal(meeting.shareStatus, SHARE_STATUS.REMOTE_SHARE_ACTIVE);
              assert.equal(meeting.shareCAEventSentStatus.receiveStart, false);
              assert.equal(meeting.shareCAEventSentStatus.receiveStop, false);
            });
          });

          describe('Whiteboard Share - User is guest', () => {
            it('User receives a remote share instead of whiteboard share', () => {
              // Set the guest flag
              meeting.guest = true;

              // Step 1: Start sharing whiteboard A
              const data1 = generateData(
                blankPayload, // Initial payload
                true, // isGranting: Granting share
                false, // isContent: Whiteboard (not content)
                USER_IDS.REMOTE_A, // Beneficiary ID: Remote user A
                RESOURCE_URLS.WHITEBOARD_A // Resource URL: Whiteboard A
              );

              // Step 2: Stop sharing whiteboard A
              const data2 = generateData(
                data1.payload, // Updated payload from Step 1
                false, // isGranting: Stopping share
                false, // isContent: Whiteboard
                USER_IDS.REMOTE_A // Beneficiary ID: Remote user A
              );

              // Validate the payload changes and status updates
              payloadTestHelper([data1]);

              // Specific assertions for guest
              assert.equal(meeting.shareStatus, SHARE_STATUS.REMOTE_SHARE_ACTIVE);
            });
          });

          describe('Whiteboard A --> Whiteboard B', () => {
            it('Scenario #1: you share both whiteboards', () => {
              const data1 = generateData(
                blankPayload,
                true,
                false,
                USER_IDS.ME,
                RESOURCE_URLS.WHITEBOARD_A
              );
              const data2 = generateData(
                data1.payload,
                true,
                false,
                USER_IDS.ME,
                RESOURCE_URLS.WHITEBOARD_B
              );
              const data3 = generateData(data2.payload, false, false, USER_IDS.ME);

              payloadTestHelper([data1, data2, data3]);
            });

            it('Scenario #2: you share whiteboard A and remote person A shares whiteboard B', () => {
              const data1 = generateData(
                blankPayload,
                true,
                false,
                USER_IDS.ME,
                RESOURCE_URLS.WHITEBOARD_A
              );
              const data2 = generateData(
                data1.payload,
                true,
                false,
                USER_IDS.REMOTE_A,
                RESOURCE_URLS.WHITEBOARD_B
              );
              const data3 = generateData(data2.payload, false, false, USER_IDS.REMOTE_A);

              payloadTestHelper([data1, data2, data3]);
            });

            it('Scenario #3: remote person A shares whiteboard A and you share whiteboard B', () => {
              const data1 = generateData(
                blankPayload,
                true,
                false,
                USER_IDS.REMOTE_A,
                RESOURCE_URLS.WHITEBOARD_A
              );
              const data2 = generateData(
                data1.payload,
                true,
                false,
                USER_IDS.ME,
                RESOURCE_URLS.WHITEBOARD_B
              );
              const data3 = generateData(data2.payload, false, false, USER_IDS.ME);

              payloadTestHelper([data1, data2, data3]);
            });

            it('Scenario #4: remote person A shares both whiteboards', () => {
              const data1 = generateData(
                blankPayload,
                true,
                false,
                USER_IDS.REMOTE_A,
                RESOURCE_URLS.WHITEBOARD_A
              );
              const data2 = generateData(
                data1.payload,
                true,
                false,
                USER_IDS.REMOTE_A,
                RESOURCE_URLS.WHITEBOARD_B
              );
              const data3 = generateData(data2.payload, false, false, USER_IDS.REMOTE_A);

              payloadTestHelper([data1, data2, data3]);
            });

            it('Scenario #5: remote person A shares whiteboard A and remote person B shares whiteboard B', () => {
              const data1 = generateData(
                blankPayload,
                true,
                false,
                USER_IDS.REMOTE_A,
                RESOURCE_URLS.WHITEBOARD_A
              );
              const data2 = generateData(
                data1.payload,
                true,
                false,
                USER_IDS.REMOTE_B,
                RESOURCE_URLS.WHITEBOARD_B
              );
              const data3 = generateData(data2.payload, false, false, USER_IDS.REMOTE_B);

              payloadTestHelper([data1, data2, data3]);
            });
          });

          describe('Whiteboard A --> Desktop', () => {
            it('Scenario #1: you share whiteboard and then share desktop', () => {
              const data1 = generateData(
                blankPayload,
                true,
                false,
                USER_IDS.ME,
                RESOURCE_URLS.WHITEBOARD_A
              );
              const data2 = generateData(
                data1.payload,
                false,
                false,
                USER_IDS.ME,
                RESOURCE_URLS.WHITEBOARD_A,
                true,
                USER_IDS.ME
              );
              const data3 = generateData(
                data2.payload,
                true,
                true,
                USER_IDS.ME,
                undefined,
                true,
                USER_IDS.ME,
                undefined,
                undefined,
                undefined,
                DEVICE_URL.LOCAL_WEB
              );
              const data4 = generateData(
                data3.payload,
                false,
                true,
                USER_IDS.ME,
                undefined,
                undefined,
                undefined,
                undefined,
                undefined,
                undefined,
                DEVICE_URL.LOCAL_WEB
              );

              payloadTestHelper([data1, data2, data3, data4]);
            });

            it('Scenario #2: you share whiteboard A and remote person A shares desktop', () => {
              const data1 = generateData(
                blankPayload,
                true,
                false,
                USER_IDS.ME,
                RESOURCE_URLS.WHITEBOARD_A
              );
              const data2 = generateData(
                data1.payload,
                false,
                false,
                USER_IDS.ME,
                RESOURCE_URLS.WHITEBOARD_A,
                true,
                USER_IDS.REMOTE_A
              );
              const data3 = generateData(
                data2.payload,
                true,
                true,
                USER_IDS.REMOTE_A,
                undefined,
                true,
                USER_IDS.ME,
                undefined,
                undefined,
                undefined,
                DEVICE_URL.REMOTE_A
              );
              const data4 = generateData(data3.payload, false, true, USER_IDS.REMOTE_A);

              payloadTestHelper([data1, data2, data3, data4]);
            });

            it('Scenario #3: remote person A shares whiteboard and you share desktop', () => {
              const data1 = generateData(
                blankPayload,
                true,
                false,
                USER_IDS.REMOTE_A,
                RESOURCE_URLS.WHITEBOARD_A
              );
              const data2 = generateData(
                data1.payload,
                false,
                false,
                USER_IDS.REMOTE_A,
                RESOURCE_URLS.WHITEBOARD_A,
                true,
                USER_IDS.ME
              );
              const data3 = generateData(
                data2.payload,
                true,
                true,
                USER_IDS.ME,
                undefined,
                true,
                USER_IDS.REMOTE_A,
                undefined,
                undefined,
                undefined,
                DEVICE_URL.LOCAL_WEB
              );
              const data4 = generateData(
                data3.payload,
                false,
                true,
                USER_IDS.ME,
                undefined,
                undefined,
                undefined,
                undefined,
                undefined,
                undefined,
                DEVICE_URL.LOCAL_WEB
              );

              payloadTestHelper([data1, data2, data3, data4]);
            });

            it('Scenario #4: remote person A shares whiteboard and then shares desktop', () => {
              const data1 = generateData(
                blankPayload,
                true,
                false,
                USER_IDS.REMOTE_A,
                RESOURCE_URLS.WHITEBOARD_A
              );
              const data2 = generateData(
                data1.payload,
                false,
                false,
                USER_IDS.REMOTE_A,
                RESOURCE_URLS.WHITEBOARD_A,
                true,
                USER_IDS.REMOTE_A
              );
              const data3 = generateData(
                data2.payload,
                true,
                true,
                USER_IDS.REMOTE_A,
                undefined,
                true,
                USER_IDS.REMOTE_A,
                undefined,
                undefined,
                undefined,
                DEVICE_URL.REMOTE_A
              );
              const data4 = generateData(data3.payload, false, true, USER_IDS.REMOTE_A);

              payloadTestHelper([data1, data2, data3, data4]);
            });

            it('Scenario #5: remote person A shares whiteboard and remote person B shares desktop', () => {
              const data1 = generateData(
                blankPayload,
                true,
                false,
                USER_IDS.REMOTE_A,
                RESOURCE_URLS.WHITEBOARD_A
              );
              const data2 = generateData(
                data1.payload,
                false,
                false,
                USER_IDS.REMOTE_A,
                RESOURCE_URLS.WHITEBOARD_A,
                true,
                USER_IDS.REMOTE_B
              );
              const data3 = generateData(
                data2.payload,
                true,
                true,
                USER_IDS.REMOTE_B,
                undefined,
                true,
                USER_IDS.REMOTE_A,
                undefined,
                undefined,
                undefined,
                DEVICE_URL.REMOTE_B
              );
              const data4 = generateData(data3.payload, false, true, USER_IDS.REMOTE_B);

              payloadTestHelper([data1, data2, data3, data4]);
            });
          });

          describe('Desktop --> Whiteboard A', () => {
            it('Scenario #1: you share desktop and then share whiteboard', () => {
              const data1 = generateData(
                blankPayload,
                true,
                true,
                USER_IDS.ME,
                undefined,
                false,
                undefined,
                undefined,
                undefined,
                undefined,
                DEVICE_URL.LOCAL_WEB
              );
              const data2 = generateData(
                data1.payload,
                true,
                false,
                USER_IDS.ME,
                RESOURCE_URLS.WHITEBOARD_A
              );
              const data3 = generateData(data2.payload, false, false, USER_IDS.ME);

              payloadTestHelper([data1, data2, data3]);
            });

            it('Scenario #2: you share desktop and remote person A shares whiteboard', () => {
              const data1 = generateData(
                blankPayload,
                true,
                true,
                USER_IDS.ME,
                undefined,
                false,
                undefined,
                undefined,
                undefined,
                undefined,
                DEVICE_URL.LOCAL_WEB
              );
              const data2 = generateData(
                data1.payload,
                true,
                false,
                USER_IDS.REMOTE_A,
                RESOURCE_URLS.WHITEBOARD_A
              );
              const data3 = generateData(data2.payload, false, false, USER_IDS.REMOTE_A);

              payloadTestHelper([data1, data2, data3]);
            });

            it('Scenario #3: remote person A shares desktop and you share whiteboard', () => {
              const data1 = generateData(
                blankPayload,
                true,
                true,
                USER_IDS.REMOTE_A,
                undefined,
                false,
                undefined,
                undefined,
                undefined,
                undefined,
                DEVICE_URL.REMOTE_A
              );
              const data2 = generateData(
                data1.payload,
                true,
                false,
                USER_IDS.ME,
                RESOURCE_URLS.WHITEBOARD_A
              );
              const data3 = generateData(data2.payload, false, false, USER_IDS.ME);

              payloadTestHelper([data1, data2, data3]);
            });

            it('Scenario #4: remote person A shares desktop and then shares whiteboard', () => {
              const data1 = generateData(
                blankPayload,
                true,
                true,
                USER_IDS.REMOTE_A,
                undefined,
                false,
                undefined,
                undefined,
                undefined,
                undefined,
                DEVICE_URL.REMOTE_A
              );
              const data2 = generateData(
                data1.payload,
                true,
                false,
                USER_IDS.REMOTE_A,
                RESOURCE_URLS.WHITEBOARD_A
              );
              const data3 = generateData(data2.payload, false, false, USER_IDS.REMOTE_A);

              payloadTestHelper([data1, data2, data3]);
            });

            it('Scenario #5: remote person A shares desktop and remote person B shares whiteboard', () => {
              const data1 = generateData(
                blankPayload,
                true,
                true,
                USER_IDS.REMOTE_A,
                undefined,
                false,
                undefined,
                undefined,
                undefined,
                undefined,
                DEVICE_URL.REMOTE_A
              );
              const data2 = generateData(
                data1.payload,
                true,
                false,
                USER_IDS.REMOTE_B,
                RESOURCE_URLS.WHITEBOARD_B
              );
              const data3 = generateData(data2.payload, false, false, USER_IDS.REMOTE_B);

              payloadTestHelper([data1, data2, data3]);
            });
          });
          describe('Desktop A --> Desktop B', () => {
            it('Scenario #1: you share desktop using web client and then share using native client', () => {
              const data1 = generateData(
                blankPayload,
                true,
                true,
                USER_IDS.ME,
                undefined,
                false,
                undefined,
                undefined,
                undefined,
                undefined,
                DEVICE_URL.LOCAL_WEB
              );
              const data2 = generateData(
                data1.payload,
                false,
                true,
                USER_IDS.ME,
                undefined,
                false,
                undefined,
                undefined,
                undefined,
                undefined,
                DEVICE_URL.LOCAL_WEB
              );
              const data3 = generateData(
                data2.payload,
                true,
                true,
                USER_IDS.ME,
                undefined,
                false,
                undefined,
                undefined,
                undefined,
                undefined,
                DEVICE_URL.LOCAL_MAC
              );
              const data4 = generateData(
                data3.payload,
                false,
                true,
                USER_IDS.ME,
                undefined,
                false,
                undefined,
                undefined,
                undefined,
                undefined,
                DEVICE_URL.LOCAL_MAC
              );

              payloadTestHelper([data1, data2, data3, data4]);
            });

            it('Scenario #2: you share desktop using web client and remote person A shares desktop', () => {
              const data1 = generateData(
                blankPayload,
                true,
                true,
                USER_IDS.ME,
                undefined,
                false,
                undefined,
                undefined,
                undefined,
                undefined,
                DEVICE_URL.LOCAL_WEB
              );
              const data2 = generateData(
                data1.payload,
                true,
                true,
                USER_IDS.REMOTE_A,
                undefined,
                false,
                undefined,
                undefined,
                undefined,
                undefined,
                DEVICE_URL.REMOTE_A
              );
              const data3 = generateData(
                data2.payload,
                false,
                true,
                USER_IDS.REMOTE_A,
                undefined,
                false,
                undefined,
                undefined,
                undefined,
                undefined,
                DEVICE_URL.REMOTE_A
              );

              payloadTestHelper([data1, data2, data3]);
            });

            it('Scenario #3: remote person A shares desktop and then you share desktop using web client', () => {
              const data1 = generateData(
                blankPayload,
                true,
                true,
                USER_IDS.REMOTE_A,
                undefined,
                false,
                undefined,
                undefined,
                undefined,
                undefined,
                DEVICE_URL.REMOTE_A
              );
              const data2 = generateData(
                data1.payload,
                true,
                true,
                USER_IDS.ME,
                undefined,
                false,
                undefined,
                undefined,
                undefined,
                undefined,
                DEVICE_URL.LOCAL_WEB
              );
              const data3 = generateData(
                data2.payload,
                false,
                true,
                USER_IDS.ME,
                undefined,
                false,
                undefined,
                undefined,
                undefined,
                undefined,
                DEVICE_URL.LOCAL_WEB
              );

              payloadTestHelper([data1, data2, data3]);
            });

            it('Scenario #4: remote person A shares desktop A and then shares desktop B', () => {
              const data1 = generateData(blankPayload, true, true, USER_IDS.REMOTE_A);
              const data2 = generateData(data1.payload, true, true, USER_IDS.REMOTE_A);
              const data3 = generateData(data2.payload, false, true, USER_IDS.REMOTE_A);

              payloadTestHelper([data1, data2, data3]);
            });

            it('Scenario #5: remote person A shares desktop A and remote person B shares desktop B', () => {
              const data1 = generateData(
                blankPayload,
                true,
                true,
                USER_IDS.REMOTE_A,
                undefined,
                false,
                undefined,
                undefined,
                undefined,
                undefined,
                DEVICE_URL.REMOTE_A,
                undefined
              );
              const data2 = generateData(
                data1.payload,
                true,
                true,
                USER_IDS.REMOTE_B,
                undefined,
                false,
                undefined,
                undefined,
                undefined,
                undefined,
                DEVICE_URL.REMOTE_B,
                undefined
              );
              const data3 = generateData(data2.payload, false, true, USER_IDS.REMOTE_B, undefined);

              payloadTestHelper([data1, data2, data3]);
            });
          });

          describe('File Share  --> Desktop Share', () => {
            it('Scenario #1: remote person A shares file then share desktop', () => {
              const data1 = generateData(
                blankPayload,
                true,
                true,
                USER_IDS.ME,
                undefined,
                false,
                undefined,
                undefined,
                undefined,
                undefined,
                DEVICE_URL.LOCAL_WEB,
                SHARE_TYPE.FILE
              );
              const data2 = generateData(
                data1.payload,
                true,
                false,
                USER_IDS.ME,
                SHARE_TYPE.DESKTOP
              );
              const data3 = generateData(data2.payload, true, true, USER_IDS.ME);

              payloadTestHelper([data1, data2, data3]);
            });
          });

          it('should send share stopped metric when whiteboard sharing stops', () => {
            // Start whiteboard sharing (this won't trigger metrics)
            const data1 = generateData(
              blankPayload,
              true, // isGranting: true
              false, // isContent: false (whiteboard)
              USER_IDS.ME,
              RESOURCE_URLS.WHITEBOARD_A
            );

            // Stop whiteboard sharing (this should trigger metrics)
            const data2 = generateData(
              data1.payload,
              false, // isGranting: false (stopping share)
              false, // isContent: false (whiteboard)
              USER_IDS.ME
            );

            // Trigger the events
            meeting.locusInfo.emit(
              {function: 'test', file: 'test'},
              EVENTS.LOCUS_INFO_UPDATE_MEDIA_SHARES,
              data1.payload
            );

            meeting.locusInfo.emit(
              {function: 'test', file: 'test'},
              EVENTS.LOCUS_INFO_UPDATE_MEDIA_SHARES,
              data2.payload
            );

            // Verify metrics were called when whiteboard sharing stopped
            assert.calledWith(webex.internal.newMetrics.callDiagnosticLatencies.saveTimestamp, {
              key: 'internal.client.share.stopped',
            });

            assert.calledWith(webex.internal.newMetrics.submitClientEvent, {
              name: 'client.share.stopped',
              payload: {
                mediaType: 'whiteboard',
                shareDuration: 1500, // mocked return value
              },
              options: {
                meetingId: meeting.id,
              },
            });
          });

          describe('handleShareVideoStreamMuteStateChange', () => {
            it('should emit MEETING_SHARE_VIDEO_MUTE_STATE_CHANGE event with correct fields', () => {
              meeting.isMultistream = true;
              meeting.statsAnalyzer = {shareVideoEncoderImplementation: 'OpenH264'};
              meeting.mediaProperties.shareVideoStream = {
                getSettings: sinon.stub().returns({displaySurface: 'monitor', frameRate: 30}),
              };

              meeting.handleShareVideoStreamMuteStateChange(true);

              assert.calledOnceWithExactly(
                Metrics.sendBehavioralMetric,
                BEHAVIORAL_METRICS.MEETING_SHARE_VIDEO_MUTE_STATE_CHANGE,
                {
                  correlationId: meeting.correlationId,
                  muted: true,
                  encoderImplementation: 'OpenH264',
                  displaySurface: 'monitor',
                  isMultistream: true,
                  frameRate: 30,
                }
              );
            });
          });
        });
      });

      describe('#startKeepAlive', () => {
        let clock;
        const defaultKeepAliveUrl = 'keep.alive.url';
        const defaultKeepAliveSecs = 23;
        const defaultExpectedInterval = (defaultKeepAliveSecs - 1) * 750;

        beforeEach(() => {
          clock = sinon.useFakeTimers();
        });
        afterEach(() => {
          clock.restore();
        });

        const progressTime = async (interval) => {
          await clock.tickAsync(interval);
          await testUtils.flushPromises();
        };

        it('startKeepAlive starts the keep alive', async () => {
          meeting.meetingRequest.keepAlive = sinon.stub().returns(Promise.resolve());

          const keepAliveUrl1 = 'keep.alive.url1';
          const keepAliveUrl2 = 'keep.alive.url2';

          assert.isNull(meeting.keepAliveTimerId);
          meeting.joinedWith = {
            keepAliveUrl: keepAliveUrl1,
            keepAliveSecs: defaultKeepAliveSecs,
          };
          meeting.startKeepAlive();
          assert.isNumber(meeting.keepAliveTimerId.id);
          await testUtils.flushPromises();
          assert.notCalled(meeting.meetingRequest.keepAlive);
          await progressTime(defaultExpectedInterval);
          assert.calledOnceWithExactly(meeting.meetingRequest.keepAlive, {
            keepAliveUrl: keepAliveUrl1,
          });
          // joinedWith keep alive url might change (when we fallback from multistream to transcoded)
          meeting.joinedWith.keepAliveUrl = keepAliveUrl2;

          await progressTime(defaultExpectedInterval);
          assert.calledTwice(meeting.meetingRequest.keepAlive);
          assert.calledWith(meeting.meetingRequest.keepAlive, {
            keepAliveUrl: keepAliveUrl2,
          });
        });
        it('startKeepAlive handles existing keepAliveTimerId', async () => {
          meeting.meetingRequest.keepAlive = sinon.stub().returns(Promise.resolve());
          logger.warn = sinon.spy();

          meeting.keepAliveTimerId = 7;
          meeting.joinedWith = {
            keepAliveUrl: defaultKeepAliveUrl,
            keepAliveSecs: defaultKeepAliveSecs,
          };
          meeting.startKeepAlive();
          assert.equal(meeting.keepAliveTimerId, 7);
          await progressTime(defaultExpectedInterval);
          assert.notCalled(meeting.meetingRequest.keepAlive);
        });
        it('startKeepAlive handles missing keepAliveUrl', async () => {
          meeting.meetingRequest.keepAlive = sinon.stub().returns(Promise.resolve());
          logger.warn = sinon.spy();

          assert.isNull(meeting.keepAliveTimerId);
          meeting.joinedWith = {
            keepAliveSecs: defaultKeepAliveSecs,
          };
          meeting.startKeepAlive();
          assert.isNull(meeting.keepAliveTimerId);
          await progressTime(defaultExpectedInterval);
          assert.notCalled(meeting.meetingRequest.keepAlive);
        });
        it('startKeepAlive handles missing keepAliveSecs', async () => {
          meeting.meetingRequest.keepAlive = sinon.stub().returns(Promise.resolve());
          logger.warn = sinon.spy();

          assert.isNull(meeting.keepAliveTimerId);
          meeting.joinedWith = {
            keepAliveUrl: defaultKeepAliveUrl,
          };
          meeting.startKeepAlive();
          assert.isNull(meeting.keepAliveTimerId);
          await progressTime(1);
          assert.notCalled(meeting.meetingRequest.keepAlive);
        });
        it('startKeepAlive handles too low keepAliveSecs', async () => {
          meeting.meetingRequest.keepAlive = sinon.stub().returns(Promise.resolve());
          logger.warn = sinon.spy();

          assert.isNull(meeting.keepAliveTimerId);
          meeting.joinedWith = {
            keepAliveUrl: defaultKeepAliveUrl,
            keepAliveSecs: 1,
          };
          meeting.startKeepAlive();
          assert.isNull(meeting.keepAliveTimerId);
          await progressTime(1);
          assert.notCalled(meeting.meetingRequest.keepAlive);
        });
        it('failed keepAlive stops the keep alives', async () => {
          meeting.meetingRequest.keepAlive = sinon.stub().returns(Promise.reject());

          assert.isNull(meeting.keepAliveTimerId);
          meeting.joinedWith = {
            keepAliveUrl: defaultKeepAliveUrl,
            keepAliveSecs: defaultKeepAliveSecs,
          };
          meeting.startKeepAlive();
          assert.isNumber(meeting.keepAliveTimerId.id);
          await testUtils.flushPromises();
          assert.notCalled(meeting.meetingRequest.keepAlive);
          await progressTime(defaultExpectedInterval);
          assert.calledOnceWithExactly(meeting.meetingRequest.keepAlive, {
            keepAliveUrl: defaultKeepAliveUrl,
          });
          assert.isNull(meeting.keepAliveTimerId);
          await progressTime(defaultExpectedInterval);
          assert.calledOnce(meeting.meetingRequest.keepAlive);
        });
      });
      describe('#refreshDataChannelToken()', () => {
        let meeting;

        beforeEach(() => {
          meeting = Object.create(Meeting.prototype);
          meeting.locusUrl = 'https://locus.example.com';
          meeting.meetingRequest = {
            fetchDatachannelToken: sinon.stub().resolves({
              body: {datachannelToken: 'mock-token'},
            }),
          };
          meeting.members = {
            selfId: 'self-123',
          };
          meeting.webinar = {
            isJoinPracticeSessionDataChannel: sinon.stub().returns(true),
          };
        });

        it('calls fetchDatachannelToken with correct parameters', async () => {
          await meeting.refreshDataChannelToken();

          sinon.assert.calledOnce(meeting.meetingRequest.fetchDatachannelToken);

          sinon.assert.calledWith(meeting.meetingRequest.fetchDatachannelToken, {
            locusUrl: 'https://locus.example.com',
            requestingParticipantId: 'self-123',
            isPracticeSession: true,
          });
        });

        it('can explicitly request a practice token while the meeting is in main-session mode', async () => {
          meeting.webinar.isJoinPracticeSessionDataChannel.returns(false);

          const result = await meeting.refreshDataChannelToken(DataChannelTokenType.PracticeSession);

          assert.calledOnceWithExactly(meeting.meetingRequest.fetchDatachannelToken, {
            locusUrl: 'https://locus.example.com',
            requestingParticipantId: 'self-123',
            isPracticeSession: true,
          });
          assert.equal(result.body.dataChannelTokenType, DataChannelTokenType.PracticeSession);
        });

        it('returns the correct structured result', async () => {
          const result = await meeting.refreshDataChannelToken();

          expect(result).to.deep.equal({
            body: {
              datachannelToken: 'mock-token',
              dataChannelTokenType: 'llm-practice-session',
            },
          });
        });
      });
      describe('#isLLMConnected', () => {
        it('returns true when main LLM channel is connected and not in practice session', () => {
          meeting.webinar = {
            isJoinPracticeSessionDataChannel: sinon.stub().returns(false),
          };
          meeting.llmChannel = {
            isConnected: sinon.stub().returns(true),
          };

          const result = meeting.isLLMConnected();

          expect(result).to.equal(true);
        });

        it('returns false when main LLM channel is not connected and not in practice session', () => {
          meeting.webinar = {
            isJoinPracticeSessionDataChannel: sinon.stub().returns(false),
          };
          meeting.llmChannel = {
            isConnected: sinon.stub().returns(false),
          };

          const result = meeting.isLLMConnected();

          expect(result).to.equal(false);
        });

        it('returns false when no LLM channel exists and not in practice session', () => {
          meeting.webinar = {
            isJoinPracticeSessionDataChannel: sinon.stub().returns(false),
          };
          meeting.llmChannel = undefined;

          const result = meeting.isLLMConnected();

          expect(result).to.equal(false);
        });

        it('returns practice session LLM channel status when in practice session', () => {
          meeting.webinar = {
            isJoinPracticeSessionDataChannel: sinon.stub().returns(true),
            isPracticeSessionLLMChannelConnected: sinon.stub().returns(true),
          };
          meeting.llmChannel = {
            isConnected: sinon.stub().returns(false),
          };

          const result = meeting.isLLMConnected();

          expect(result).to.equal(true);
          sinon.assert.calledOnce(meeting.webinar.isPracticeSessionLLMChannelConnected);
          sinon.assert.notCalled(meeting.llmChannel.isConnected);
        });

        it('returns false when webinar is undefined', () => {
          meeting.webinar = undefined;
          meeting.llmChannel = {
            isConnected: sinon.stub().returns(true),
          };

          const result = meeting.isLLMConnected();

          expect(result).to.equal(true);
        });
      });
      describe('#getLLMLocusUrl', () => {
        it('returns locus URL from main LLM channel when not in practice session', () => {
          meeting.webinar = {
            isJoinPracticeSessionDataChannel: sinon.stub().returns(false),
          };
          meeting.llmChannel = {
            getLocusUrl: sinon.stub().returns('https://locus.example.com/main'),
          };

          const result = meeting.getLLMLocusUrl();

          expect(result).to.equal('https://locus.example.com/main');
        });

        it('returns undefined when no LLM channel exists and not in practice session', () => {
          meeting.webinar = {
            isJoinPracticeSessionDataChannel: sinon.stub().returns(false),
          };
          meeting.llmChannel = undefined;

          const result = meeting.getLLMLocusUrl();

          expect(result).to.be.undefined;
        });

        it('returns practice session locus URL when in practice session', () => {
          meeting.webinar = {
            isJoinPracticeSessionDataChannel: sinon.stub().returns(true),
            getPracticeSessionLocusUrl: sinon.stub().returns('https://locus.example.com/practice'),
          };
          meeting.llmChannel = {
            getLocusUrl: sinon.stub().returns('https://locus.example.com/main'),
          };

          const result = meeting.getLLMLocusUrl();

          expect(result).to.equal('https://locus.example.com/practice');
          sinon.assert.calledOnce(meeting.webinar.getPracticeSessionLocusUrl);
          sinon.assert.notCalled(meeting.llmChannel.getLocusUrl);
        });

        it('returns main channel locus URL when webinar is undefined', () => {
          meeting.webinar = undefined;
          meeting.llmChannel = {
            getLocusUrl: sinon.stub().returns('https://locus.example.com/main'),
          };

          const result = meeting.getLLMLocusUrl();

          expect(result).to.equal('https://locus.example.com/main');
        });
      });
      describe('#getDataChannelTokenType', () => {
        it('returns PracticeSession when webinar is in practice session mode', () => {
          meeting.webinar = {
            isJoinPracticeSessionDataChannel: sinon.stub().returns(true),
          };

          const result = meeting.getDataChannelTokenType();

          expect(result).to.equal('llm-practice-session');
        });

        it('returns Default when not in practice session mode', () => {
          meeting.webinar = {
            isJoinPracticeSessionDataChannel: sinon.stub().returns(false),
          };

          const result = meeting.getDataChannelTokenType();

          expect(result).to.equal('llm-default-session');
        });
      });
      describe('#stopKeepAlive', () => {
        let clock;
        const defaultKeepAliveUrl = 'keep.alive.url';
        const defaultKeepAliveSecs = 23;
        const defaultExpectedInterval = (defaultKeepAliveSecs - 1) * 750;

        beforeEach(() => {
          clock = sinon.useFakeTimers();
        });
        afterEach(() => {
          clock.restore();
        });

        const progressTime = async (interval) => {
          await clock.tickAsync(interval);
          await testUtils.flushPromises();
        };

        it('stopKeepAlive stops the keep alive', async () => {
          meeting.meetingRequest.keepAlive = sinon.stub().returns(Promise.resolve());

          assert.isNull(meeting.keepAliveTimerId);
          meeting.joinedWith = {
            keepAliveUrl: defaultKeepAliveUrl,
            keepAliveSecs: defaultKeepAliveSecs,
          };
          meeting.startKeepAlive();
          assert.isNumber(meeting.keepAliveTimerId.id);
          await progressTime(defaultExpectedInterval);
          assert.calledOnceWithExactly(meeting.meetingRequest.keepAlive, {
            keepAliveUrl: defaultKeepAliveUrl,
          });

          meeting.stopKeepAlive();
          assert.isNull(meeting.keepAliveTimerId);
          await progressTime(defaultExpectedInterval);
          assert.calledOnce(meeting.meetingRequest.keepAlive);
        });
        it('stopKeepAlive handles missing keepAliveTimerId', async () => {
          assert.isNull(meeting.keepAliveTimerId);
          meeting.stopKeepAlive();
        });
      });

      describe('#setPostMeetingDataConsent', () => {
        it('should have #setPostMeetingDataConsent', () => {
          assert.exists(meeting.setPostMeetingDataConsent);
        });

        beforeEach(() => {
          meeting.meetingRequest.setPostMeetingDataConsent = sinon
            .stub()
            .returns(Promise.resolve());
        });

        [true, false].forEach((accept) => {
          it(`should send consent with ${accept}`, async () => {
            const id = uuidv4();
            meeting.locusUrl = `https://locus-test.wbx2.com/locus/api/v1/loci/${accept}`;
            meeting.deviceUrl = `https://wdm-test.wbx2.com/wdm/api/v1/devices/${accept}`;
            meeting.members.selfId = id;

            const consentPromise = meeting.setPostMeetingDataConsent(accept);

            assert.exists(consentPromise.then);
            await consentPromise;
            assert.calledOnceWithExactly(meeting.meetingRequest.setPostMeetingDataConsent, {
              locusUrl: `https://locus-test.wbx2.com/locus/api/v1/loci/${accept}`,
              postMeetingDataConsent: accept,
              selfId: id,
              deviceUrl: `https://wdm-test.wbx2.com/wdm/api/v1/devices/${accept}`,
            });
          });
        });
      });

      describe('#sendReaction', () => {
        it('should have #sendReaction', () => {
          assert.exists(meeting.sendReaction);
        });

        beforeEach(() => {
          meeting.meetingRequest.sendReaction = sinon.stub().returns(Promise.resolve());
        });

        it('should send reaction with the right data and return a promise', async () => {
          meeting.locusInfo.controls = {reactions: {reactionChannelUrl: 'Fake URL'}};

          const reactionPromise = meeting.sendReaction('thumb_down', 'light');

          assert.exists(reactionPromise.then);
          await reactionPromise;
          assert.calledOnceWithExactly(meeting.meetingRequest.sendReaction, {
            reactionChannelUrl: 'Fake URL',
            reaction: {
              type: 'thumb_down',
              codepoints: '1F44E',
              shortcodes: ':thumbsdown:',
              tone: {
                type: 'light_skin_tone',
                codepoints: '1F3FB',
                shortcodes: ':skin-tone-2:',
              },
            },
            participantId: meeting.members.selfId,
          });
        });

        it('should fail sending a reaction if data channel is undefined', async () => {
          meeting.locusInfo.controls = {reactions: {reactionChannelUrl: undefined}};

          await assert.isRejected(
            meeting.sendReaction('thumb_down', 'light'),
            Error,
            'Error sending reaction, service url not found.'
          );

          assert.notCalled(meeting.meetingRequest.sendReaction);
        });

        it('should send a custom reaction type not in the known list', async () => {
          meeting.locusInfo.controls = {reactions: {reactionChannelUrl: 'Fake URL'}};

          const reactionPromise = meeting.sendReaction('custom_reaction', 'light');

          assert.exists(reactionPromise.then);
          await reactionPromise;
          assert.calledOnceWithExactly(meeting.meetingRequest.sendReaction, {
            reactionChannelUrl: 'Fake URL',
            reaction: {
              type: 'custom_reaction',
              tone: {
                type: 'light_skin_tone',
                codepoints: '1F3FB',
                shortcodes: ':skin-tone-2:',
              },
            },
            participantId: meeting.members.selfId,
          });
        });

        it('should send a reaction with default skin tone if provided skinToneType is invalid ', async () => {
          meeting.locusInfo.controls = {reactions: {reactionChannelUrl: 'Fake URL'}};

          const reactionPromise = meeting.sendReaction('thumb_down', 'invalid_skin_tone');

          assert.exists(reactionPromise.then);
          await reactionPromise;
          assert.calledOnceWithExactly(meeting.meetingRequest.sendReaction, {
            reactionChannelUrl: 'Fake URL',
            reaction: {
              type: 'thumb_down',
              codepoints: '1F44E',
              shortcodes: ':thumbsdown:',
              tone: {type: 'normal_skin_tone', codepoints: '', shortcodes: ''},
            },
            participantId: meeting.members.selfId,
          });
        });

        it('should send a reaction with default skin tone if none provided', async () => {
          meeting.locusInfo.controls = {reactions: {reactionChannelUrl: 'Fake URL'}};

          const reactionPromise = meeting.sendReaction('thumb_down');

          assert.exists(reactionPromise.then);
          await reactionPromise;
          assert.calledOnceWithExactly(meeting.meetingRequest.sendReaction, {
            reactionChannelUrl: 'Fake URL',
            reaction: {
              type: 'thumb_down',
              codepoints: '1F44E',
              shortcodes: ':thumbsdown:',
              tone: {type: 'normal_skin_tone', codepoints: '', shortcodes: ''},
            },
            participantId: meeting.members.selfId,
          });
        });
      });
      describe('#toggleReactions', () => {
        it('should have #toggleReactions', () => {
          assert.exists(meeting.toggleReactions);
        });

        beforeEach(() => {
          meeting.meetingRequest.toggleReactions = sinon.stub().returns(Promise.resolve());
        });

        it('should toggle the reactions with the right data and return a promise', async () => {
          meeting.locusUrl = 'locusUrl';
          meeting.locusInfo.controls = {reactions: {enabled: false}};

          const togglePromise = meeting.toggleReactions(true);

          assert.exists(togglePromise.then);
          await togglePromise;
          assert.calledOnceWithExactly(meeting.meetingRequest.toggleReactions, {
            locusUrl: 'locusUrl',
            enable: true,
            requestingParticipantId: meeting.members.selfId,
          });
        });

        it('should resolve immediately if already enabled', async () => {
          meeting.locusUrl = 'locusUrl';
          meeting.locusInfo.controls = {reactions: {enabled: true}};

          const togglePromise = meeting.toggleReactions(true);

          const response = await togglePromise;

          assert.equal(response, 'Reactions are already enabled.');
          assert.notCalled(meeting.meetingRequest.toggleReactions);
        });

        it('should resolve immediately if already disabled', async () => {
          meeting.locusUrl = 'locusUrl';
          meeting.locusInfo.controls = {reactions: {enabled: false}};

          const togglePromise = meeting.toggleReactions(false);

          const response = await togglePromise;

          assert.equal(response, 'Reactions are already disabled.');
          assert.notCalled(meeting.meetingRequest.toggleReactions);
        });

        it('should toggle reactions on if controls is undefined and enable = true', async () => {
          meeting.locusUrl = 'locusUrl';
          meeting.locusInfo.controls = undefined;

          const togglePromise = meeting.toggleReactions(true);

          assert.exists(togglePromise.then);
          await togglePromise;
          assert.calledOnceWithExactly(meeting.meetingRequest.toggleReactions, {
            locusUrl: 'locusUrl',
            enable: true,
            requestingParticipantId: meeting.members.selfId,
          });
        });
      });

      describe('SELF_REMOTE_VIDEO_MUTE_STATUS_UPDATED locus event', () => {
        let spy;

        beforeEach('setup sinon', () => {
          spy = sinon.spy();
        });

        const testEmit = async (muted) => {
          await meeting.locusInfo.emitScoped(
            {},
            LOCUSINFO.EVENTS.SELF_REMOTE_VIDEO_MUTE_STATUS_UPDATED,
            {
              muted,
            }
          );

          assert.calledWith(
            TriggerProxy.trigger,
            sinon.match.instanceOf(Meeting),
            {
              file: 'meeting/index',
              function: 'setUpLocusInfoSelfListener',
            },
            muted
              ? EVENT_TRIGGERS.MEETING_SELF_VIDEO_MUTED_BY_OTHERS
              : EVENT_TRIGGERS.MEETING_SELF_VIDEO_UNMUTED_BY_OTHERS,
            {
              payload: {
                muted,
              },
            }
          );
        };

        it('emits the expected event when muted', async () => {
          await testEmit(true);
        });

        it('emits the expected event when not muted', async () => {
          await testEmit(false);
        });
      });

      describe('LOCAL_UNMUTE_REQUIRED locus event', () => {
        const testEmit = async (unmuteAllowed) => {
          meeting.audio = {
            handleServerLocalUnmuteRequired: sinon.stub(),
          };
          await meeting.locusInfo.emitScoped({}, LOCUSINFO.EVENTS.LOCAL_UNMUTE_REQUIRED, {
            unmuteAllowed,
          });

          assert.calledWith(
            TriggerProxy.trigger,
            sinon.match.instanceOf(Meeting),
            {
              file: 'meeting/index',
              function: 'setUpLocusInfoSelfListener',
            },
            EVENT_TRIGGERS.MEETING_SELF_UNMUTED_BY_OTHERS,
            {
              payload: {
                unmuteAllowed,
              },
            }
          );
          assert.calledOnceWithExactly(
            meeting.audio.handleServerLocalUnmuteRequired,
            meeting,
            unmuteAllowed
          );
        };

        [true, false].forEach((unmuteAllowed) => {
          it(`emits the expected event and calls handleServerLocalUnmuteRequired() when unmuteAllowed=${unmuteAllowed}`, async () => {
            await testEmit(unmuteAllowed);
          });
        });
      });
    });
  });

  describe('#buildLeaveFetchRequestOptions', () => {
    it('should have #buildLeaveFetchRequestOptions', () => {
      assert.exists(meeting.buildLeaveFetchRequestOptions);
    });

    it('calls expected functions', () => {
      const buildLeaveFetchRequestOptionsSpy = sinon.spy(
        MeetingUtil,
        'buildLeaveFetchRequestOptions'
      );
      const prepareFetchOptionsSpy = sinon.stub();
      webex.prepareFetchOptions = prepareFetchOptionsSpy;

      meeting.buildLeaveFetchRequestOptions({resourceId: 'foo'});

      assert.calledOnce(buildLeaveFetchRequestOptionsSpy);
      assert.instanceOf(buildLeaveFetchRequestOptionsSpy.getCall(0).args[0], Meeting);
      assert.deepEqual(buildLeaveFetchRequestOptionsSpy.getCall(0).args[1], {resourceId: 'foo'});

      assert.calledOnce(prepareFetchOptionsSpy);
      assert.deepEqual(prepareFetchOptionsSpy.getCall(0).args[0], {
        body: {
          correlationId: meeting.correlationId,
          device: {
            deviceType: undefined,
            url: uuid3,
          },
          usingResource: 'foo',
        },
        method: 'PUT',
        uri: `${url1}/participant/${uuid1}/leave`,
      });
    });
  });

  describe('#getPermissionTokenExpiryInfo', () => {
    let now;
    let clock;

    beforeEach(() => {
      now = Date.now();

      // mock `new Date()` with constant `now`
      clock = sinon.useFakeTimers(now);
    });

    afterEach(() => {
      clock.restore();
    });

    it('should return undefined if exp is undefined', () => {
      assert.equal(meeting.getPermissionTokenExpiryInfo(), undefined);
    });

    it('should return the expected positive exp', () => {
      // set permission token as now + 1 sec
      const expiryTime = now + 1000;
      meeting.permissionTokenPayload = {exp: expiryTime.toString(), iat: now};
      meeting.permissionTokenReceivedLocalTime = now;
      assert.deepEqual(meeting.getPermissionTokenExpiryInfo(), {
        timeLeft: 1,
        expiryTime: Number(expiryTime),
        currentTime: now,
      });
    });

    it('should return the expected negative exp', () => {
      // set permission token as now - 1 sec
      const expiryTime = now - 1000;
      meeting.permissionTokenPayload = {exp: expiryTime.toString(), iat: now};
      meeting.permissionTokenReceivedLocalTime = now;
      assert.deepEqual(meeting.getPermissionTokenExpiryInfo(), {
        timeLeft: -1,
        expiryTime: Number(expiryTime),
        currentTime: now,
      });
    });

    describe('#getPermissionTokenExpiryInfo with wrong current time which is in future', () => {
      let now;
      let clock;
      beforeEach(() => {
        // current time is 3 hours off
        now = Date.now() + 10800000;

        // mock `new Date()` with constant `now`
        clock = sinon.useFakeTimers(now);
      });

      afterEach(() => {
        clock.restore();
      });

      it('should return the expected positive exp when client time is wrong', () => {
        const serverTime = Date.now();

        // set permission token as now + 1 sec
        const expiryTime = serverTime + 1000;
        meeting.permissionTokenPayload = {exp: expiryTime.toString(), iat: serverTime};
        meeting.permissionTokenReceivedLocalTime = now;
        assert.deepEqual(meeting.getPermissionTokenExpiryInfo(), {
          timeLeft: 1,
          expiryTime: Number(expiryTime),
          currentTime: now,
        });
      });

      it('should return the expected negative exp when client time is wrong', () => {
        const serverTime = Date.now();
        // set permission token as now - 1 sec
        const expiryTime = serverTime - 1000;
        meeting.permissionTokenPayload = {exp: expiryTime.toString(), iat: serverTime};
        meeting.permissionTokenReceivedLocalTime = now;
        assert.deepEqual(meeting.getPermissionTokenExpiryInfo(), {
          timeLeft: -1,
          expiryTime: Number(expiryTime),
          currentTime: now,
        });
      });
    });

    describe('#getPermissionTokenExpiryInfo with wrong current Time which is in the past', () => {
      let now;
      let clock;
      beforeEach(() => {
        // current time is 3 hours off
        now = Date.now() - 10800000;

        // mock `new Date()` with constant `now`
        clock = sinon.useFakeTimers(now);
      });

      afterEach(() => {
        clock.restore();
      });

      it('should return the expected positive exp when client time is wrong', () => {
        const serverTime = Date.now();

        // set permission token as now + 1 sec
        const expiryTime = serverTime + 1000;
        meeting.permissionTokenPayload = {exp: expiryTime.toString(), iat: serverTime};
        meeting.permissionTokenReceivedLocalTime = now;
        assert.deepEqual(meeting.getPermissionTokenExpiryInfo(), {
          timeLeft: 1,
          expiryTime: Number(expiryTime),
          currentTime: now,
        });
      });

      it('should return the expected negative exp when client time is wrong', () => {
        const serverTime = Date.now();
        // set permission token as now - 1 sec
        const expiryTime = serverTime - 1000;
        meeting.permissionTokenPayload = {exp: expiryTime.toString(), iat: serverTime};
        meeting.permissionTokenReceivedLocalTime = now;
        assert.deepEqual(meeting.getPermissionTokenExpiryInfo(), {
          timeLeft: -1,
          expiryTime: Number(expiryTime),
          currentTime: now,
        });
      });
    });
  });

  describe('#checkAndRefreshPermissionToken', () => {
    it('should not fire refreshPermissionToken if permissionToken is not defined', async () => {
      meeting.getPermissionTokenExpiryInfo = sinon.stub().returns(undefined);
      meeting.refreshPermissionToken = sinon.stub().returns(Promise.resolve('test return value'));

      const returnValue = await meeting.checkAndRefreshPermissionToken(10, 'ttl-join');

      assert.calledOnce(meeting.getPermissionTokenExpiryInfo);
      assert.notCalled(meeting.refreshPermissionToken);
      assert.equal(returnValue, undefined);
    });

    it('should fire refreshPermissionToken if time left is below 10sec', async () => {
      meeting.getPermissionTokenExpiryInfo = sinon
        .stub()
        .returns({timeLeft: 9, expiryTime: 122132, currentTime: Date.now()});
      meeting.refreshPermissionToken = sinon.stub().returns(Promise.resolve('test return value'));

      const returnValue = await meeting.checkAndRefreshPermissionToken(10, 'ttl-join');

      assert.calledOnce(meeting.getPermissionTokenExpiryInfo);
      assert.calledOnceWithExactly(meeting.refreshPermissionToken, 'ttl-join');
      assert.equal(returnValue, 'test return value');
    });

    it('should fire refreshPermissionToken if time left is equal 10sec', async () => {
      meeting.getPermissionTokenExpiryInfo = sinon
        .stub()
        .returns({timeLeft: 10, expiryTime: 122132, currentTime: Date.now()});
      meeting.refreshPermissionToken = sinon.stub().returns(Promise.resolve('test return value'));

      const returnValue = await meeting.checkAndRefreshPermissionToken(10, 'ttl-join');

      assert.calledOnce(meeting.getPermissionTokenExpiryInfo);
      assert.calledOnceWithExactly(meeting.refreshPermissionToken, 'ttl-join');
      assert.equal(returnValue, 'test return value');
    });

    it('should not fire refreshPermissionToken if time left is higher than 10sec', async () => {
      meeting.getPermissionTokenExpiryInfo = sinon
        .stub()
        .returns({timeLeft: 11, expiryTime: 122132, currentTime: Date.now()});
      meeting.refreshPermissionToken = sinon.stub().returns(Promise.resolve('test return value'));

      const returnValue = await meeting.checkAndRefreshPermissionToken(10, 'ttl-join');

      assert.calledOnce(meeting.getPermissionTokenExpiryInfo);
      assert.notCalled(meeting.refreshPermissionToken);
      assert.equal(returnValue, undefined);
    });
  });

  describe('#roapMessageReceived', () => {
    it('calls roapMessageReceived on the webrtc media connection', () => {
      const fakeMessage = {messageType: 'ANSWER', sdp: 'fake sdp'};

      const getMediaServer = sinon.stub(MeetingsUtil, 'getMediaServer').returns('homer');

      meeting.mediaProperties.webrtcMediaConnection = {
        roapMessageReceived: sinon.stub(),
      };

      meeting.roapMessageReceived(fakeMessage);

      assert.calledOnceWithExactly(
        meeting.mediaProperties.webrtcMediaConnection.roapMessageReceived,
        fakeMessage
      );
      assert.calledOnceWithExactly(getMediaServer, 'fake sdp');
      assert.equal(meeting.mediaProperties.webrtcMediaConnection.mediaServer, 'homer');
    });

    it('throws MultistreamNotSupportedError if we get a non-homer SDP answer', async () => {
      const fakeMessage = {messageType: 'ANSWER', sdp: 'fake sdp'};

      meeting.isMultistream = true;
      meeting.mediaProperties.webrtcMediaConnection = {
        roapMessageReceived: sinon.stub(),
      };

      sinon.stub(MeetingsUtil, 'getMediaServer').returns('linus');

      try {
        await meeting.roapMessageReceived(fakeMessage);

        assert.fail('Expected MultistreamNotSupportedError to be thrown');
      } catch (e) {
        assert.isTrue(e instanceof MultistreamNotSupportedError);
      }

      assert.notCalled(meeting.mediaProperties.webrtcMediaConnection.roapMessageReceived);
    });

    it('does not call getMediaServer for a roap message other than ANSWER', async () => {
      const fakeMessage = {messageType: 'ERROR', sdp: 'fake sdp'};

      meeting.isMultistream = true;
      meeting.mediaProperties.webrtcMediaConnection = {
        roapMessageReceived: sinon.stub(),
      };
      meeting.mediaProperties.webrtcMediaConnection.mediaServer = 'linus';

      const getMediaServerStub = sinon.stub(MeetingsUtil, 'getMediaServer').returns('something');

      meeting.roapMessageReceived(fakeMessage);

      assert.calledOnceWithExactly(
        meeting.mediaProperties.webrtcMediaConnection.roapMessageReceived,
        fakeMessage
      );
      assert.notCalled(getMediaServerStub);
      assert.equal(meeting.mediaProperties.webrtcMediaConnection.mediaServer, 'linus'); // check that it hasn't been overwritten
    });
  });

  describe('#verifyRegistrationId', () => {
    it('calls fetchMeetingInfo() with the passed registrationId and captcha code', async () => {
      // simulate successful case
      meeting.fetchMeetingInfo = sinon.stub().resolves();
      const result = await meeting.verifyRegistrationId('registrationId', 'captcha id');

      assert(Metrics.sendBehavioralMetric.calledOnce);
      assert.calledWith(
        Metrics.sendBehavioralMetric,
        BEHAVIORAL_METRICS.VERIFY_REGISTRATION_ID_SUCCESS
      );
      assert.equal(result.isRegistrationIdValid, true);
      assert.equal(result.requiredCaptcha, null);
      assert.equal(result.failureReason, MEETING_INFO_FAILURE_REASON.NONE);
      assert.calledWith(meeting.fetchMeetingInfo, {
        registrationId: 'registrationId',
        captchaCode: 'captcha id',
        sendCAevents: false,
      });
    });
    it('handles registrationIdError returned by fetchMeetingInfo', async () => {
      meeting.fetchMeetingInfo = sinon.stub().callsFake(() => {
        meeting.meetingInfoFailureReason = MEETING_INFO_FAILURE_REASON.WRONG_REGISTRATIONID;

        return Promise.reject(new JoinWebinarError());
      });
      const result = await meeting.verifyRegistrationId('registrationId', 'captcha id');

      assert.equal(result.isRegistrationIdValid, false);
      assert.equal(result.requiredCaptcha, null);
      assert.equal(result.failureReason, MEETING_INFO_FAILURE_REASON.WRONG_REGISTRATION_ID);
    });
    it('handles CaptchaError returned by fetchMeetingInfo', async () => {
      const FAKE_CAPTCHA = {captchaId: 'some catcha id...'};

      meeting.fetchMeetingInfo = sinon.stub().callsFake(() => {
        meeting.meetingInfoFailureReason = MEETING_INFO_FAILURE_REASON.WRONG_CAPTCHA;
        meeting.requiredCaptcha = FAKE_CAPTCHA;

        return Promise.reject(new CaptchaError());
      });
      const result = await meeting.verifyRegistrationId('registrationId', 'captcha id');

      assert.equal(result.isRegistrationIdValid, false);
      assert.deepEqual(result.requiredCaptcha, FAKE_CAPTCHA);
      assert.equal(result.failureReason, MEETING_INFO_FAILURE_REASON.WRONG_CAPTCHA);
    });
  });

  describe('#setStage', () => {
    const check = async (options, expectedVideoLayout) => {
      const locusUrl = `https://locus-test.wbx2.com/locus/api/v1/loci/${uuidv4()}`;
      meeting.locusUrl = locusUrl;

      const setStagePromise = meeting.setStage(options);

      assert.exists(setStagePromise.then);
      await setStagePromise;

      assert.calledOnceWithExactly(
        meeting.meetingRequest.synchronizeStage,
        locusUrl,
        expectedVideoLayout
      );
    };

    beforeEach(() => {
      meeting.meetingRequest.synchronizeStage = sinon.stub().returns(Promise.resolve());
    });

    it('sends the expected request when no options are provided', async () => {
      await check(undefined, {
        overrideDefault: true,
        lockAttendeeViewOnStageOnly: false,
        stageParameters: {
          activeSpeakerProportion: 0.5,
          showActiveSpeaker: {show: false, order: 0},
          stageManagerType: 0,
        },
      });
    });

    it('sends the expected request when empty options are provided', async () => {
      await check(
        {},
        {
          overrideDefault: true,
          lockAttendeeViewOnStageOnly: false,
          stageParameters: {
            activeSpeakerProportion: 0.5,
            showActiveSpeaker: {show: false, order: 0},
            stageManagerType: 0,
          },
        }
      );
    });

    [0.25, 0.5, 0.75].forEach((activeSpeakerProportion) => {
      it(`sends the expected request when only the active speaker proportion option is provided as ${activeSpeakerProportion}`, async () => {
        await check(
          {activeSpeakerProportion},
          {
            overrideDefault: true,
            lockAttendeeViewOnStageOnly: false,
            stageParameters: {
              activeSpeakerProportion,
              showActiveSpeaker: {show: false, order: 0},
              stageManagerType: 0,
            },
          }
        );
      });
    });

    it('sends the expected request when only the custom background option is provided', async () => {
      const customBackground = {
        url: `https://test.wbx2.com/background/${uuidv4()}.jpg`,
      };

      await check(
        {customBackground},
        {
          overrideDefault: true,
          lockAttendeeViewOnStageOnly: false,
          stageParameters: {
            activeSpeakerProportion: 0.5,
            showActiveSpeaker: {show: false, order: 0},
            stageManagerType: 2,
          },
          customLayouts: {background: customBackground},
        }
      );
    });

    it('sends the expected request when only the custom logo option is provided', async () => {
      const customLogo = {
        url: `https://test.wbx2.com/logo/${uuidv4()}.png`,
        position: 'LowerRight',
      };

      await check(
        {customLogo},
        {
          overrideDefault: true,
          lockAttendeeViewOnStageOnly: false,
          stageParameters: {
            activeSpeakerProportion: 0.5,
            showActiveSpeaker: {show: false, order: 0},
            stageManagerType: 1,
          },
          customLayouts: {logo: customLogo},
        }
      );
    });

    it('sends the expected request when only the custom name label option is provided', async () => {
      const customNameLabel = {
        accentColor: '#0A7806',
        background: {color: 'rgba(255, 255, 255, 1)'},
        border: {color: 'rgba(255, 255, 255, 1)'},
        content: {
          displayName: {color: 'rgba(0, 0, 0, 0.95)'},
          subtitle: {color: 'rgba(0, 0, 0, 0.6)'},
        },
        decoration: {color: 'rgba(10, 120, 6, 1)'},
        fadeOut: {delay: 15},
        type: 'Primary',
      };

      await check(
        {customNameLabel},
        {
          overrideDefault: true,
          lockAttendeeViewOnStageOnly: false,
          stageParameters: {
            activeSpeakerProportion: 0.5,
            showActiveSpeaker: {show: false, order: 0},
            stageManagerType: 4,
          },
          nameLabelStyle: customNameLabel,
        }
      );
    });

    it('sends the expected request when only the custom background and logo options are provided', async () => {
      const customBackground = {
        url: `https://test.wbx2.com/background/${uuidv4()}.jpg`,
      };
      const customLogo = {
        url: `https://test.wbx2.com/logo/${uuidv4()}.png`,
        position: 'UpperRight',
      };

      await check(
        {customBackground, customLogo},
        {
          overrideDefault: true,
          lockAttendeeViewOnStageOnly: false,
          stageParameters: {
            activeSpeakerProportion: 0.5,
            showActiveSpeaker: {show: false, order: 0},
            stageManagerType: 3,
          },
          customLayouts: {background: customBackground, logo: customLogo},
        }
      );
    });

    it('sends the expected request when only the custom background and name label options are provided', async () => {
      const customBackground = {
        url: `https://test.wbx2.com/background/${uuidv4()}.jpg`,
      };
      const customNameLabel = {
        accentColor: '#00A3FF',
        background: {color: 'rgba(0, 163, 255, 1)'},
        border: {color: 'rgba(0, 163, 255, 1)'},
        content: {
          displayName: {color: 'rgba(255, 255, 255, 0.95)'},
          subtitle: {color: 'rgba(255, 255, 255, 0.7)'},
        },
        decoration: {color: 'rgba(255, 255, 255, 0.95)'},
        fadeOut: {delay: 15},
        type: 'PrimaryInverted',
      };

      await check(
        {customBackground, customNameLabel},
        {
          overrideDefault: true,
          lockAttendeeViewOnStageOnly: false,
          stageParameters: {
            activeSpeakerProportion: 0.5,
            showActiveSpeaker: {show: false, order: 0},
            stageManagerType: 6,
          },
          customLayouts: {background: customBackground},
          nameLabelStyle: customNameLabel,
        }
      );
    });

    it('sends the expected request when only the custom logo and name label options are provided', async () => {
      const customLogo = {
        url: `https://test.wbx2.com/logo/${uuidv4()}.png`,
        position: 'UpperLeft',
      };
      const customNameLabel = {
        accentColor: '#942B2B',
        background: {color: 'rgba(255, 255, 255, 1)'},
        border: {color: 'rgba(148, 43, 43, 1)'},
        content: {
          displayName: {color: 'rgba(0, 0, 0, 0.95)'},
          subtitle: {color: 'rgba(0, 0, 0, 0.6)'},
        },
        decoration: {color: 'rgba(0, 0, 0, 0)'},
        fadeOut: {delay: 15},
        type: 'Secondary',
      };

      await check(
        {customLogo, customNameLabel},
        {
          overrideDefault: true,
          lockAttendeeViewOnStageOnly: false,
          stageParameters: {
            activeSpeakerProportion: 0.5,
            showActiveSpeaker: {show: false, order: 0},
            stageManagerType: 5,
          },
          customLayouts: {logo: customLogo},
          nameLabelStyle: customNameLabel,
        }
      );
    });

    it('sends the expected request when only the custom background, logo, name label options are provided', async () => {
      const customBackground = {
        url: `https://test.wbx2.com/background/${uuidv4()}.jpg`,
      };
      const customLogo = {
        url: `https://test.wbx2.com/logo/${uuidv4()}.png`,
        position: 'LowerLeft',
      };
      const customNameLabel = {
        accentColor: '#EBD960',
        background: {color: 'rgba(235, 217, 96, 0.55)'},
        border: {color: 'rgba(235, 217, 96, 0.55)'},
        content: {
          displayName: {color: 'rgba(255, 255, 255, 0.95)'},
          subtitle: {color: 'rgba(255, 255, 255, 0.7)'},
        },
        decoration: {color: 'rgba(0, 0, 0, 0)'},
        fadeOut: {delay: 15},
        type: 'SecondaryInverted',
      };

      await check(
        {customBackground, customLogo, customNameLabel},
        {
          overrideDefault: true,
          lockAttendeeViewOnStageOnly: false,
          stageParameters: {
            activeSpeakerProportion: 0.5,
            showActiveSpeaker: {show: false, order: 0},
            stageManagerType: 7,
          },
          customLayouts: {background: customBackground, logo: customLogo},
          nameLabelStyle: customNameLabel,
        }
      );
    });

    it('sends the expected request when only the important participants option is provided as empty', async () => {
      await check(
        {importantParticipants: []},
        {
          overrideDefault: true,
          lockAttendeeViewOnStageOnly: false,
          stageParameters: {
            activeSpeakerProportion: 0.5,
            showActiveSpeaker: {show: false, order: 0},
            stageManagerType: 0,
          },
        }
      );
    });

    it('sends the expected request when only the important participants option is provided as populated', async () => {
      const importantParticipants = [
        {mainCsi: 11111111, participantId: uuidv4()},
        {mainCsi: 22222222, participantId: uuidv4()},
        {mainCsi: 33333333, participantId: uuidv4()},
        {mainCsi: 44444444, participantId: uuidv4()},
        {mainCsi: 55555555, participantId: uuidv4()},
        {mainCsi: 66666666, participantId: uuidv4()},
        {mainCsi: 77777777, participantId: uuidv4()},
        {mainCsi: 88888888, participantId: uuidv4()},
      ];

      await check(
        {importantParticipants},
        {
          overrideDefault: true,
          lockAttendeeViewOnStageOnly: false,
          stageParameters: {
            activeSpeakerProportion: 0.5,
            importantParticipants: [
              {...importantParticipants[0], order: 1},
              {...importantParticipants[1], order: 2},
              {...importantParticipants[2], order: 3},
              {...importantParticipants[3], order: 4},
              {...importantParticipants[4], order: 5},
              {...importantParticipants[5], order: 6},
              {...importantParticipants[6], order: 7},
              {...importantParticipants[7], order: 8},
            ],
            showActiveSpeaker: {show: false, order: 0},
            stageManagerType: 0,
          },
        }
      );
    });

    [false, true].forEach((lockAttendeeViewOnStage) => {
      it(`sends the expected request when only the lock attendee view on stage option is provided as ${lockAttendeeViewOnStage}`, async () => {
        await check(
          {lockAttendeeViewOnStage},
          {
            overrideDefault: true,
            lockAttendeeViewOnStageOnly: lockAttendeeViewOnStage,
            stageParameters: {
              activeSpeakerProportion: 0.5,
              showActiveSpeaker: {show: false, order: 0},
              stageManagerType: 0,
            },
          }
        );
      });
    });

    [false, true].forEach((showActiveSpeaker) => {
      it(`sends the expected request when only the show active speaker option is provided as ${showActiveSpeaker}`, async () => {
        await check(
          {showActiveSpeaker},
          {
            overrideDefault: true,
            lockAttendeeViewOnStageOnly: false,
            stageParameters: {
              activeSpeakerProportion: 0.5,
              showActiveSpeaker: {show: showActiveSpeaker, order: 0},
              stageManagerType: 0,
            },
          }
        );
      });
    });

    it('sends the expected request when all options are provided', async () => {
      const activeSpeakerProportion = 0.6;
      const customBackground = {
        url: `https://test.wbx2.com/background/${uuidv4()}.jpg`,
      };
      const customLogo = {
        url: `https://test.wbx2.com/logo/${uuidv4()}.png`,
        position: 'UpperMiddle',
      };
      const customNameLabel = {
        accentColor: '#0A7806',
        background: {color: 'rgba(255, 255, 255, 1)'},
        border: {color: 'rgba(255, 255, 255, 1)'},
        content: {
          displayName: {color: 'rgba(0, 0, 0, 0.95)'},
          subtitle: {color: 'rgba(0, 0, 0, 0.6)'},
        },
        decoration: {color: 'rgba(10, 120, 6, 1)'},
        fadeOut: {delay: 15},
        type: 'Primary',
      };
      const importantParticipants = [
        {mainCsi: 11111111, participantId: uuidv4()},
        {mainCsi: 22222222, participantId: uuidv4()},
        {mainCsi: 33333333, participantId: uuidv4()},
        {mainCsi: 44444444, participantId: uuidv4()},
        {mainCsi: 55555555, participantId: uuidv4()},
        {mainCsi: 66666666, participantId: uuidv4()},
        {mainCsi: 77777777, participantId: uuidv4()},
        {mainCsi: 88888888, participantId: uuidv4()},
      ];
      const lockAttendeeViewOnStage = true;
      const showActiveSpeaker = true;

      await check(
        {
          activeSpeakerProportion,
          customBackground,
          customLogo,
          customNameLabel,
          importantParticipants,
          lockAttendeeViewOnStage,
          showActiveSpeaker,
        },
        {
          overrideDefault: true,
          lockAttendeeViewOnStageOnly: lockAttendeeViewOnStage,
          stageParameters: {
            activeSpeakerProportion,
            importantParticipants: [
              {...importantParticipants[0], order: 1},
              {...importantParticipants[1], order: 2},
              {...importantParticipants[2], order: 3},
              {...importantParticipants[3], order: 4},
              {...importantParticipants[4], order: 5},
              {...importantParticipants[5], order: 6},
              {...importantParticipants[6], order: 7},
              {...importantParticipants[7], order: 8},
            ],
            showActiveSpeaker: {show: showActiveSpeaker, order: 0},
            stageManagerType: 7,
          },
          customLayouts: {background: customBackground, logo: customLogo},
          nameLabelStyle: customNameLabel,
        }
      );
    });
  });

  describe('#unsetStage', () => {
    beforeEach(() => {
      meeting.meetingRequest.synchronizeStage = sinon.stub().returns(Promise.resolve());
    });

    it('sends the expected request', async () => {
      const locusUrl = `https://locus-test.wbx2.com/locus/api/v1/loci/${uuidv4()}`;
      meeting.locusUrl = locusUrl;

      const unsetStagePromise = meeting.unsetStage();

      assert.exists(unsetStagePromise.then);
      await unsetStagePromise;

      assert.calledOnceWithExactly(meeting.meetingRequest.synchronizeStage, locusUrl, {
        overrideDefault: false,
      });
    });
  });

  describe('#notifyHost', () => {
    beforeEach(() => {
      meeting.meetingRequest.notifyHost = sinon.stub().returns(Promise.resolve());
    });

    it('sends the expected request', async () => {
      meeting.meetingInfo.siteFullUrl = `convergedats.webex.com`;
      const meetingUuid = 'meeting-uuid';
      const displayName = ['Test', 'User'];
      meeting.locusId = 'locusId';

      const notifyHostPromise = meeting.notifyHost(meetingUuid, displayName);

      assert.exists(notifyHostPromise.then);
      await notifyHostPromise;

      assert.calledOnceWithExactly(
        meeting.meetingRequest.notifyHost,
        meeting.meetingInfo.siteFullUrl,
        meeting.locusId,
        meetingUuid,
        displayName
      );
    });
  });

  describe('#sipCallOut', () => {
    beforeEach(() => {
      meeting.meetingRequest.sipCallOut = sinon.stub().returns(Promise.resolve({body: {}}));
    });

    it('sends the expected request', async () => {
      const address = 'sip:user@example.com';
      const displayName = 'John Doe';
      const meetingId = 'a643beaa47f04eedac08f1310ca12366';

      meeting.meetingInfo = {
        meetingId,
      };

      const sipCallOutPromise = meeting.sipCallOut(address, displayName);

      assert.exists(sipCallOutPromise.then);
      await sipCallOutPromise;

      assert.calledOnceWithExactly(
        meeting.meetingRequest.sipCallOut,
        meetingId,
        meetingId,
        address,
        displayName
      );
    });
  });

  describe('#cancelSipCallOut', () => {
    beforeEach(() => {
      meeting.meetingRequest.cancelSipCallOut = sinon.stub().returns(Promise.resolve({body: {}}));
    });

    it('sends the expected request', async () => {
      const participantId = '12345-abcde';

      const cancelSipCallOutPromise = meeting.cancelSipCallOut(participantId);

      assert.exists(cancelSipCallOutPromise.then);
      await cancelSipCallOutPromise;

      assert.calledOnceWithExactly(meeting.meetingRequest.cancelSipCallOut, participantId);
    });
  });
});
