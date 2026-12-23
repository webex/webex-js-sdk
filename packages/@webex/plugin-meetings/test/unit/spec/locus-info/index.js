import 'jsdom-global/register';
import sinon from 'sinon';
import {cloneDeep, forEach} from 'lodash';
import {assert} from '@webex/test-helper-chai';
import MockWebex from '@webex/test-helper-mock-webex';
import {webexTrackingIdSequenceNumbers} from '@webex/webex-core';
import Meetings from '@webex/plugin-meetings';
import LocusInfo, {
  createLocusFromHashTreeMessage,
  findMeetingForHashTreeMessage,
} from '@webex/plugin-meetings/src/locus-info';
import SelfUtils from '@webex/plugin-meetings/src/locus-info/selfUtils';
import InfoUtils from '@webex/plugin-meetings/src/locus-info/infoUtils';
import EmbeddedAppsUtils from '@webex/plugin-meetings/src/locus-info/embeddedAppsUtils';
import MediaSharesUtils from '@webex/plugin-meetings/src/locus-info//mediaSharesUtils';
import LocusDeltaParser from '@webex/plugin-meetings/src/locus-info/parser';
import Metrics from '@webex/plugin-meetings/src/metrics';
import * as HashTreeParserModule from '@webex/plugin-meetings/src/hashTree/hashTreeParser';
import MeetingsUtil from '@webex/plugin-meetings/src/meetings/util';

import {MEETING_REMOVED_REASON} from '@webex/plugin-meetings/src/constants';
import BEHAVIORAL_METRICS from '@webex/plugin-meetings/src/metrics/constants';
import LoggerProxy from '@webex/plugin-meetings/src/common/logs/logger-proxy';
import {self, selfWithInactivity} from './selfConstant';
import {
  LOCUSINFO,
  RECORDING_STATE,
  LOCUSEVENT,
  EVENTS,
  DISPLAY_HINTS,
  _CALL_,
  LOCUS,
  MEETING_STATE,
  _MEETING_,
  _SIP_BRIDGE_,
  _SPACE_SHARE_,
} from '../../../../src/constants';
import testUtils from '../../../utils/testUtils';

describe('plugin-meetings', () => {
  describe('LocusInfo index', () => {
    let mockMeeting;
    const updateMeeting = (object) => {
      if (mockMeeting && object && Object.keys(object).length) {
        Object.keys(object).forEach((key) => {
          mockMeeting[key] = object[key];
        });
      }
    };
    const locus = {};
    const meetingId = 'meetingId';
    let locusInfo;
    let sendBehavioralMetricStub;

    const webex = new MockWebex({
      children: {
        meetings: Meetings,
      },
    });

    beforeEach(() => {
      mockMeeting = {};
      locusInfo = new LocusInfo({updateMeeting}, webex, meetingId);

      locusInfo.init(locus);

      locusInfo.parsedLocus = {
        states: [{one: 'one'}],
        fullState: {type: 'MEETING'},
        info: {
          sipUri: 'abc@webex.com',
          isUnlocked: true,
          isLocked: false,
          displayHints: {
            joined: ['ROSTER_IN_MEETING', 'LOCK_STATUS_UNLOCKED'],
            moderator: [],
          },
        },
      };

      sendBehavioralMetricStub = sinon.stub(Metrics, 'sendBehavioralMetric');
    });

    afterEach(() => {
      sinon.restore();
    });

    describe('#initialSetup', () => {
      let HashTreeParserStub;
      let mockHashTreeParser;
      let updateLocusCacheStub;
      let updateLocusInfoStub;
      let isNewFullLocusStub;

      beforeEach(() => {
        mockHashTreeParser = {
          initializeFromMessage: sinon.stub().resolves(),
          initializeFromGetLociResponse: sinon.stub().resolves(),
        };
        HashTreeParserStub = sinon
          .stub(HashTreeParserModule, 'default')
          .returns(mockHashTreeParser);
        updateLocusCacheStub = sinon.stub(locusInfo, 'updateLocusCache');
        updateLocusInfoStub = sinon.stub(locusInfo, 'updateLocusInfo');
        isNewFullLocusStub = sinon.stub(locusInfo.locusParser, 'isNewFullLocus').returns(true);
      });

      afterEach(() => {
        sinon.restore();
      });

      const createHashTreeMessage = (visibleDataSets) => ({
        locusUrl: 'http://locus-url.com',
        locusStateElements: [
          {
            htMeta: {elementId: {type: 'metadata'}},
            data: {visibleDataSets},
          },
        ],
        dataSets: [{name: 'dataset1', url: 'test-url'}],
      });

      const createLocusWithVisibleDataSets = (visibleDataSets) => ({
        url: 'http://locus-url.com',
        self: {visibleDataSets},
        participants: [],
        links: {
          resources: {
            visibleDataSets: {url: 'http://visible-datasets-url.com'},
          },
        },
      });

      it('should initialize the hash tree parser when triggered from a hash tree locus message', async () => {
        const visibleDataSets = ['dataset1', 'dataset2'];
        const hashTreeMessage = createHashTreeMessage(visibleDataSets);

        await locusInfo.initialSetup({
          trigger: 'locus-message',
          hashTreeMessage,
        });

        assert.calledOnceWithExactly(
          HashTreeParserStub,
          sinon.match({
            initialLocus: {
              locus: null,
              dataSets: hashTreeMessage.dataSets,
            },
            metadata: {
              htMeta: hashTreeMessage.locusStateElements[0].htMeta,
              visibleDataSets,
            },
            webexRequest: sinon.match.func,
            callbacks: sinon.match({
              locusInfoUpdateCallback: sinon.match.func,
            }),
            debugId: sinon.match.string,
          })
        );
        assert.calledOnceWithExactly(mockHashTreeParser.initializeFromMessage, hashTreeMessage);
        assert.notCalled(updateLocusCacheStub);
        assert.notCalled(updateLocusInfoStub);
        assert.isTrue(locusInfo.emitChange);
      });

      it('passes a generateTrackingId callback that reuses the tracking-id interceptor sequence', async () => {
        webex.sessionId = 'test-session';
        const hashTreeMessage = createHashTreeMessage(['dataset1']);

        await locusInfo.initialSetup({trigger: 'locus-message', hashTreeMessage});

        const {generateTrackingId} = HashTreeParserStub.firstCall.args[0].callbacks;

        // The interceptor for this webex is present in the exposed map -> reuse its sequence.
        const fakeInterceptor = {webex, sequence: 7};
        webexTrackingIdSequenceNumbers.set(fakeInterceptor, 0);

        try {
          assert.equal(generateTrackingId(), 'test-session_7');
        } finally {
          webexTrackingIdSequenceNumbers.delete(fakeInterceptor);
        }
      });

      it('passes a generateTrackingId callback that falls back to a uuid when no interceptor is registered', async () => {
        webex.sessionId = 'test-session';
        const hashTreeMessage = createHashTreeMessage(['dataset1']);

        await locusInfo.initialSetup({trigger: 'locus-message', hashTreeMessage});

        const {generateTrackingId} = HashTreeParserStub.firstCall.args[0].callbacks;

        assert.match(
          generateTrackingId(),
          /^test-session_[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/
        );
      });

      it('passes an isLlmExpected callback that is true when current device is joined', async () => {
        locusInfo.parsedLocus.self = {
          state: 'LEFT',
          joinedWith: {state: 'JOINED'},
        };

        await locusInfo.initialSetup({
          trigger: 'locus-message',
          hashTreeMessage: createHashTreeMessage(['dataset1']),
        });

        const {isLlmExpected} = HashTreeParserStub.firstCall.args[0].callbacks;

        assert.equal(isLlmExpected(), true);
      });

      it('passes an isLlmExpected callback that is false when self is joined but current device is not joined', async () => {
        locusInfo.parsedLocus.self = {
          state: 'JOINED',
          joinedWith: {state: 'LEFT'},
        };

        await locusInfo.initialSetup({
          trigger: 'locus-message',
          hashTreeMessage: createHashTreeMessage(['dataset1']),
        });

        const {isLlmExpected} = HashTreeParserStub.firstCall.args[0].callbacks;

        assert.equal(isLlmExpected(), false);
      });

      it('should not initialize the hash tree when triggered from a non-hash tree locus message', async () => {
        const locus = {url: 'http://locus-url.com', participants: []};

        await locusInfo.initialSetup({
          trigger: 'locus-message',
          locus,
        });

        assert.notCalled(HashTreeParserStub);
        assert.notCalled(mockHashTreeParser.initializeFromMessage);
        assert.calledOnceWithExactly(updateLocusCacheStub, locus);
        assert.calledOnce(updateLocusInfoStub);
        assert.isTrue(locusInfo.emitChange);
      });

      it('should initialize the hash tree parser correctly when triggered from a join response containing datasets', async () => {
        const visibleDataSets = ['dataset1', 'dataset2'];
        const locus = createLocusWithVisibleDataSets(visibleDataSets);
        const dataSets = [{name: 'dataset1', url: 'http://dataset-url.com'}];
        const metadata = {
          htMeta: {elementId: {type: 'metadata'}},
          visibleDataSets,
        };

        await locusInfo.initialSetup({
          trigger: 'join-response',
          locus,
          dataSets,
          metadata,
        });

        assert.calledOnceWithExactly(
          HashTreeParserStub,
          sinon.match({
            initialLocus: {
              locus,
              dataSets,
            },
            metadata,
            webexRequest: sinon.match.func,
            callbacks: sinon.match({
              locusInfoUpdateCallback: sinon.match.func,
            }),
            debugId: sinon.match.string,
          })
        );
        assert.calledOnceWithExactly(updateLocusCacheStub, locus);
        assert.calledOnce(updateLocusInfoStub);
        assert.isTrue(locusInfo.emitChange);
      });

      it('should do normal (classic) initialization when triggered from a join response without datasets', async () => {
        const locus = {url: 'http://locus-url.com', participants: []};

        await locusInfo.initialSetup({
          trigger: 'join-response',
          locus,
        });

        assert.notCalled(HashTreeParserStub);
        assert.calledOnceWithExactly(updateLocusCacheStub, locus);
        assert.calledOnce(updateLocusInfoStub);
        assert.isTrue(locusInfo.emitChange);
      });

      it('calls onLocusSynced callback passed as second argument with full locus from join response', async () => {
        const syncedLocus = {url: 'http://locus-url.com', participants: []};
        const onLocusSynced = sinon.stub();

        await locusInfo.initialSetup(
          {
            trigger: 'join-response',
            locus: syncedLocus,
          },
          onLocusSynced
        );

        assert.calledOnceWithExactly(onLocusSynced, syncedLocus);
      });

      it('swallows onLocusSynced callback errors and logs warn', async () => {
        const syncedLocus = {url: 'http://locus-url.com', participants: []};
        const callbackError = new Error('onLocusSynced failed');
        const onLocusSynced = sinon.stub().throws(callbackError);
        const loggerWarnStub = LoggerProxy.logger.warn?.isSinonProxy
          ? LoggerProxy.logger.warn
          : sinon.stub(LoggerProxy.logger, 'warn');

        loggerWarnStub.resetHistory();

        await locusInfo.initialSetup(
          {
            trigger: 'join-response',
            locus: syncedLocus,
          },
          onLocusSynced
        );

        assert.calledOnceWithExactly(onLocusSynced, syncedLocus);
        assert.calledOnce(loggerWarnStub);
        assert.match(
          loggerWarnStub.firstCall.args[0],
          /Locus-info:index#initialSetup --> onLocusSynced callback failed/
        );
      });

      it('should initialize the hash tree parser correctly when triggered from a get loci response containing visible datasets', async () => {
        const visibleDataSets = ['dataset1', 'dataset2'];
        const locus = createLocusWithVisibleDataSets(visibleDataSets);

        await locusInfo.initialSetup({
          trigger: 'get-loci-response',
          locus,
        });

        assert.calledOnceWithExactly(
          HashTreeParserStub,
          sinon.match({
            initialLocus: {
              locus: null,
              dataSets: [],
            },
            webexRequest: sinon.match.func,
            callbacks: sinon.match({
              locusInfoUpdateCallback: sinon.match.func,
            }),
            debugId: sinon.match.string,
            metadata: null,
          })
        );
        assert.calledOnceWithExactly(mockHashTreeParser.initializeFromGetLociResponse, locus);
        assert.notCalled(updateLocusCacheStub);
        assert.notCalled(updateLocusInfoStub);
        assert.isTrue(locusInfo.emitChange);
      });

      it('should do normal (classic) initialization when triggered from a get loci response without visible datasets', async () => {
        const locus = {url: 'http://locus-url.com', participants: []};

        await locusInfo.initialSetup({
          trigger: 'get-loci-response',
          locus,
        });

        assert.notCalled(HashTreeParserStub);
        assert.notCalled(mockHashTreeParser.initializeFromGetLociResponse);
        assert.calledOnceWithExactly(updateLocusCacheStub, locus);
        assert.calledOnce(updateLocusInfoStub);
        assert.isTrue(locusInfo.emitChange);
      });

      it('throws if called with "locus-message" and Metadata object without visibleDataSets', async () => {
        const hashTreeMessage = {
          locusStateElements: [
            {
              htMeta: {elementId: {type: 'Metadata'}},
              data: {},
            },
          ],
          dataSets: [{name: 'dataset1', url: 'test-url'}],
        };
        try {
          await locusInfo.initialSetup({
            trigger: 'locus-message',
            hashTreeMessage,
          });
          assert.fail('should have thrown an error');
        } catch (error) {
          assert.equal(
            error.message,
            'Metadata object with visibleDataSets is missing in the message'
          );
        }
      });

      describe('should setup correct locusInfoUpdateCallback when creating HashTreeParser', () => {
        const {OBJECTS_UPDATED} = HashTreeParserModule.LocusInfoUpdateType;
        const {MEETING_ENDED} = HashTreeParserModule.LocusInfoUpdateType;
        const {LOCUS_NOT_FOUND} = HashTreeParserModule.LocusInfoUpdateType;

        let locusInfoUpdateCallback;
        let onDeltaLocusStub;
        let expectedLocusInfo;

        beforeEach(async () => {
          onDeltaLocusStub = sinon.stub(locusInfo, 'onDeltaLocus');

          await locusInfo.initialSetup({
            trigger: 'locus-message',
            hashTreeMessage: {
              locusUrl: 'fake-locus-url',
              locusStateElements: [
                {
                  htMeta: {elementId: {type: 'Metadata'}},
                  data: {visibleDataSets: [{name: 'dataset1', url: 'test-url'}]},
                },
              ],
              dataSets: [{name: 'dataset1', url: 'test-url'}],
            },
          });

          locusInfoUpdateCallback =
            HashTreeParserStub.firstCall.args[0].callbacks.locusInfoUpdateCallback;

          assert.isDefined(locusInfoUpdateCallback);

          // setup fake initial locusInfo state
          locusInfo.controls = {id: 'fake-controls'};
          locusInfo.fullState = {id: 'fake-full-state'};
          locusInfo.host = {id: 'fake-host'};
          locusInfo.info = {id: 'fake-info'};
          locusInfo.links = {id: 'fake-links'};
          locusInfo.mediaShares = [
            {
              id: 'fake-media-share-1',
              htMeta: {elementId: {type: 'mediashare', id: 'fake-ht-mediaShare-1', version: 1}},
            },
            {
              id: 'fake-media-share-2',
              htMeta: {elementId: {type: 'mediashare', id: 'fake-ht-mediaShare-2', version: 1}},
            },
          ];
          locusInfo.embeddedApps = [
            {
              id: 'fake-embedded-app-1',
              htMeta: {elementId: {type: 'embeddedapp', id: 'fake-ht-embeddedApp-1', version: 1}},
            },
            {
              id: 'fake-embedded-app-2',
              htMeta: {elementId: {type: 'embeddedapp', id: 'fake-ht-embeddedApp-2', version: 1}},
            },
          ];
          locusInfo.meetings = {id: 'fake-meetings'};
          locusInfo.participants = [
            {id: 'fake-participant-1', name: 'Participant One'},
            {id: 'fake-participant-2', name: 'Participant Two'},
          ];
          locusInfo.hashTreeObjectId2ParticipantId.set(
            'fake-ht-participant-1',
            'fake-participant-1'
          );
          locusInfo.hashTreeObjectId2ParticipantId.set(
            'fake-ht-participant-2',
            'fake-participant-2'
          );
          locusInfo.replaces = {id: 'fake-replaces'};
          locusInfo.self = {id: 'fake-self'};
          locusInfo.url = 'fake-locus-url';
          locusInfo.htMeta = {elementId: {type: 'locus', id: 'fake-ht-locus-id', version: 1}};

          const createdHashTreeParser = locusInfo.hashTreeParsers.get('fake-locus-url');

          assert.isDefined(createdHashTreeParser);
          // this flag would have been set to true on the first callback triggered by initialSetup() wa called earlier
          // it's not because we're mocking HashTreeParser, so we have to set it manually here
          createdHashTreeParser.initializedFromHashTree = true;

          // setup the default expected locus info state that each test builds upon
          expectedLocusInfo = {
            controls: {id: 'fake-controls'},
            fullState: {id: 'fake-full-state'},
            host: {id: 'fake-host'},
            info: {id: 'fake-info'},
            links: {id: 'fake-links'},
            mediaShares: [
              {
                id: 'fake-media-share-1',
                htMeta: {elementId: {type: 'mediashare', id: 'fake-ht-mediaShare-1', version: 1}},
              },
              {
                id: 'fake-media-share-2',
                htMeta: {elementId: {type: 'mediashare', id: 'fake-ht-mediaShare-2', version: 1}},
              },
            ],
            embeddedApps: [
              {
                id: 'fake-embedded-app-1',
                htMeta: {elementId: {type: 'embeddedapp', id: 'fake-ht-embeddedApp-1', version: 1}},
              },
              {
                id: 'fake-embedded-app-2',
                htMeta: {elementId: {type: 'embeddedapp', id: 'fake-ht-embeddedApp-2', version: 1}},
              },
            ],
            meetings: {id: 'fake-meetings'},
            jsSdkMeta: {removedParticipantIds: [], forceReplaceMembers: false},
            participants: [], // empty means there were no participant updates
            replaces: {id: 'fake-replaces'},
            self: {id: 'fake-self'},
            url: 'fake-locus-url',
            htMeta: {elementId: {type: 'locus', id: 'fake-ht-locus-id', version: 1}},
            sequence: null, // not relevant for hash trees, so should remain null
            syncUrl: undefined, // not relevant for hash trees, so should remain undefined
          };
        });

        it('should process locus update correctly when called with updated SELF', () => {
          const newSelf = {
            id: 'new-self',
            visibleDataSets: ['dataset1', 'dataset2'],
          };

          // simulate an update from the HashTreeParser (normally this would be triggered by incoming locus messages)
          locusInfoUpdateCallback({
            updateType: OBJECTS_UPDATED,
            updatedObjects: [{htMeta: {elementId: {type: 'self'}}, data: newSelf}],
          });

          // check onDeltaLocus() was called with correctly updated locus info
          assert.calledOnceWithExactly(onDeltaLocusStub, {
            ...expectedLocusInfo,
            self: newSelf,
          });
        });

        it('should process locus update correctly when called with updated SELF (webinar non-attendee)', () => {
          const newSelf = {
            id: 'new-self',
            visibleDataSets: ['dataset1', 'dataset2'],
            controls: {
              role: {
                roles: [
                  {type: 'PANELIST', hasRole: true},
                  {type: 'ATTENDEE', hasRole: false},
                ],
              },
            },
          };
          locusInfo.info.isWebinar = true;

          // simulate an update from the HashTreeParser (normally this would be triggered by incoming locus messages)
          locusInfoUpdateCallback({
            updateType: OBJECTS_UPDATED,
            updatedObjects: [{htMeta: {elementId: {type: 'self'}}, data: newSelf}],
          });

          // check onDeltaLocus() was called with correctly updated locus info
          // without any participant generated
          assert.calledOnceWithExactly(onDeltaLocusStub, {
            ...expectedLocusInfo,
            info: {
              ...expectedLocusInfo.info,
              isWebinar: true,
            },
            self: newSelf,
          });
        });

        it('should generate a participant when called with updated SELF for webinar attendee', () => {
          const newSelf = {
            id: 'new-self',
            visibleDataSets: ['dataset1', 'dataset2'],
            controls: {
              role: {
                roles: [
                  {type: 'something else - should be ignored', hasRole: true},
                  {type: 'ATTENDEE', hasRole: true},
                ],
              },
            },
          };

          locusInfo.info.isWebinar = true;

          // simulate an update from the HashTreeParser (normally this would be triggered by incoming locus messages)
          locusInfoUpdateCallback({
            updateType: OBJECTS_UPDATED,
            updatedObjects: [{htMeta: {elementId: {type: 'self'}}, data: newSelf}],
          });

          // check onDeltaLocus() was called with correctly updated locus info
          // that contains a participant created from self
          assert.calledOnceWithExactly(onDeltaLocusStub, {
            ...expectedLocusInfo,
            info: {
              ...expectedLocusInfo.info,
              isWebinar: true,
            },
            self: newSelf,
            participants: [
              {
                ...newSelf,
              },
            ],
          });
        });

        it('should process locus update correctly when called with updated fullState', () => {
          const newFullState = {
            id: 'new-fullState',
            visibleDataSets: ['dataset1', 'dataset2'],
          };

          // simulate an update from the HashTreeParser (normally this would be triggered by incoming locus messages)
          locusInfoUpdateCallback({
            updateType: OBJECTS_UPDATED,
            updatedObjects: [{htMeta: {elementId: {type: 'fullState'}}, data: newFullState}],
          });

          // check onDeltaLocus() was called with correctly updated locus info
          assert.calledOnceWithExactly(onDeltaLocusStub, {
            ...expectedLocusInfo,
            fullState: newFullState,
          });
        });

        it('should process locus update correctly when called with updated info', () => {
          const newInfo = {
            id: 'new-info',
            visibleDataSets: ['dataset1', 'dataset2'],
          };

          // simulate an update from the HashTreeParser (normally this would be triggered by incoming locus messages)
          locusInfoUpdateCallback({
            updateType: OBJECTS_UPDATED,
            updatedObjects: [{htMeta: {elementId: {type: 'info'}}, data: newInfo}],
          });

          // check onDeltaLocus() was called with correctly updated locus info
          assert.calledOnceWithExactly(onDeltaLocusStub, {
            ...expectedLocusInfo,
            info: newInfo,
          });
        });

        it('should process locus update correctly when called with updated links', () => {
          const newLinks = {
            id: 'new-links',
            visibleDataSets: ['dataset1', 'dataset2'],
          };

          // simulate an update from the HashTreeParser (normally this would be triggered by incoming locus messages)
          locusInfoUpdateCallback({
            updateType: OBJECTS_UPDATED,
            updatedObjects: [{htMeta: {elementId: {type: 'links'}}, data: newLinks}],
          });

          // check onDeltaLocus() was called with correctly updated locus info
          assert.calledOnceWithExactly(onDeltaLocusStub, {
            ...expectedLocusInfo,
            links: newLinks,
          });
        });

        it('should process locus update correctly when called with updated LOCUS object', () => {
          // setup new updated locus that has many things missing
          const newLocusHtMeta = {elementId: {type: 'locus', version: 42}};
          const newLocus = {
            host: 'new-host',
            htMeta: newLocusHtMeta,
          };

          // simulate an update from the HashTreeParser (normally this would be triggered by incoming locus messages)
          locusInfoUpdateCallback({
            updateType: OBJECTS_UPDATED,
            updatedObjects: [{htMeta: newLocusHtMeta, data: newLocus}],
          });

          // check onDeltaLocus() was called with correctly updated locus info
          assert.calledOnceWithExactly(onDeltaLocusStub, {
            // these fields are not part of Locus object, so should keep their old values:
            controls: {id: 'fake-controls'},
            info: {id: 'fake-info'},
            fullState: {id: 'fake-full-state'},
            self: {id: 'fake-self'},
            links: {id: 'fake-links'},
            mediaShares: expectedLocusInfo.mediaShares,
            embeddedApps: expectedLocusInfo.embeddedApps,
            // and now the new fields
            ...newLocus,
            htMeta: newLocusHtMeta,
            participants: [], // empty means there were no participant updates
            jsSdkMeta: {removedParticipantIds: [], forceReplaceMembers: false}, // no participants were removed
          });
        });

        // this test is checking that we cope with an edge case if Locus
        // sends us something that they shouldn't
        it('should process locus update correctly when called with updated LOCUS object that contains info/fullState/self/participants etc', () => {
          // setup new updated locus that has many things missing
          const newLocusHtMeta = {elementId: {type: 'locus', version: 42}};
          const newLocus = {
            host: 'new-host',
            htMeta: newLocusHtMeta,
          };

          // simulate an update from the HashTreeParser (normally this would be triggered by incoming locus messages)
          locusInfoUpdateCallback({
            updateType: OBJECTS_UPDATED,
            updatedObjects: [
              {
                htMeta: newLocusHtMeta,
                data: {
                  ...newLocus,
                  // all these fields below should be ignored and not override the existing ones in our "old" Locus
                  controls: {id: 'new-controls'},
                  info: 'new-info',
                  fullState: 'new-fullState',
                  self: 'new-self',
                  participants: 'new-participants',
                  mediaShares: 'new-mediaShares',
                  embeddedApps: 'new-embeddedApps',
                },
              },
            ],
          });

          // check onDeltaLocus() was called with correctly updated locus info
          // with old values for the fields that should be ignored (like "info" or "fullState")
          assert.calledOnceWithExactly(onDeltaLocusStub, {
            // these fields have the "old" values:
            controls: {id: 'fake-controls'},
            info: {id: 'fake-info'},
            fullState: {id: 'fake-full-state'},
            self: {id: 'fake-self'},
            links: {id: 'fake-links'},
            mediaShares: expectedLocusInfo.mediaShares,
            embeddedApps: expectedLocusInfo.embeddedApps,
            participants: [], // empty means there were no participant updates
            jsSdkMeta: {removedParticipantIds: [], forceReplaceMembers: false}, // no participants were removed
            ...newLocus,
            htMeta: newLocusHtMeta,
          });
        });

        it('should process locus update correctly when called with removed LOCUS object followed by updated LOCUS object', () => {
          // setup new updated locus that has many things missing
          const newLocusHtMeta = {elementId: {type: 'locus', version: 99}};
          const newLocus = {
            info: 'new-info',
            links: 'new-links',
            htMeta: newLocusHtMeta,
          };

          // simulate an update from the HashTreeParser (normally this would be triggered by incoming locus messages)
          locusInfoUpdateCallback({
            updateType: OBJECTS_UPDATED,
            updatedObjects: [
              // first, a removal of LOCUS object
              {htMeta: {elementId: {type: 'locus'}}, data: null},
              // followed by an update of LOCUS object
              {htMeta: newLocusHtMeta, data: newLocus},
            ],
          });

          // check onDeltaLocus() was called with correctly updated locus info
          assert.calledOnceWithExactly(onDeltaLocusStub, {
            // these fields are not part of Locus object, so should keep their old values:
            controls: {id: 'fake-controls'},
            info: {id: 'fake-info'},
            fullState: {id: 'fake-full-state'},
            self: {id: 'fake-self'},
            links: {id: 'fake-links'},
            mediaShares: expectedLocusInfo.mediaShares,
            embeddedApps: expectedLocusInfo.embeddedApps,
            // and now the new fields
            ...newLocus,
            htMeta: newLocusHtMeta,
            participants: [], // empty means there were no participant updates
            jsSdkMeta: {removedParticipantIds: [], forceReplaceMembers: false}, // no participants were removed
          });
        });

        it('should send a metric if unsupported sequence of LOCUS object updates occurs (update followed by removal)', () => {
          const newLocus = {
            info: 'new-info',
          };
          const newLocusHtMeta = {elementId: {type: 'locus', version: 99}};

          // simulate an update from the HashTreeParser (normally this would be triggered by incoming locus messages)
          locusInfoUpdateCallback({
            updateType: OBJECTS_UPDATED,
            updatedObjects: [
              // first, an update
              {htMeta: newLocusHtMeta, data: newLocus},
              // followed by removal
              {htMeta: {elementId: {type: 'locus'}}, data: null},
            ],
          });

          assert.calledWith(
            sendBehavioralMetricStub,
            'js_sdk_locus_hash_tree_unsupported_operation',
            {
              locusUrl: 'fake-locus-url',
              message: 'LOCUS object update followed by removal',
            }
          );
        });

        it('should send a metric if unsupported sequence of LOCUS object updates occurs (multiple updates)', () => {
          const newLocus1 = {
            info: 'new-info-1',
          };
          const newLocus2 = {
            info: 'new-info-2',
            url: 'new-url-2',
          };

          // simulate an update from the HashTreeParser (normally this would be triggered by incoming locus messages)
          locusInfoUpdateCallback({
            updateType: OBJECTS_UPDATED,
            updatedObjects: [
              // first, an update
              {htMeta: {elementId: {type: 'locus'}}, data: newLocus1},
              // followed by another update
              {htMeta: {elementId: {type: 'locus'}}, data: newLocus2},
            ],
          });

          assert.calledWith(
            sendBehavioralMetricStub,
            'js_sdk_locus_hash_tree_unsupported_operation',
            {
              locusUrl: 'new-url-2',
              message: 'multiple LOCUS object updates',
            }
          );
        });

        it('should process locus update correctly when called with added/updated/removed PARTICIPANT objects', () => {
          const newParticipant = {
            id: 'fake-participant-3',
            name: 'New Participant',
          };
          const updatedParticipant2 = {
            id: 'fake-participant-2',
            name: 'Updated Participant Two',
          };
          // simulate an update from the HashTreeParser (normally this would be triggered by incoming locus messages)
          // with 1 participant added, 1 updated, and 1 removed
          locusInfoUpdateCallback({
            updateType: OBJECTS_UPDATED,
            updatedObjects: [
              {htMeta: {elementId: {type: 'participant', id: 'fake-ht-participant-1'}}, data: null},
              {
                htMeta: {elementId: {type: 'participant', id: 'fake-ht-participant-3'}},
                data: newParticipant,
              },
              {
                htMeta: {elementId: {type: 'participant', id: 'fake-ht-participant-2'}},
                data: updatedParticipant2,
              },
            ],
          });

          // check onDeltaLocus() was called with correctly updated locus info
          assert.calledOnceWithExactly(onDeltaLocusStub, {
            ...expectedLocusInfo,
            participants: [newParticipant, updatedParticipant2],
            jsSdkMeta: {removedParticipantIds: ['fake-participant-1'], forceReplaceMembers: false},
          });
          // and that the hashTreeObjectId2ParticipantId map was updated correctly
          assert.isUndefined(locusInfo.hashTreeObjectId2ParticipantId.get('fake-ht-participant-1'));
          assert.equal(
            locusInfo.hashTreeObjectId2ParticipantId.get('fake-ht-participant-2'),
            'fake-participant-2'
          );
          assert.equal(
            locusInfo.hashTreeObjectId2ParticipantId.get('fake-ht-participant-3'),
            'fake-participant-3'
          );
        });

        it('should process locus update correctly when called with updated MEDIASHARE objects', () => {
          const newMediaShare = {
            id: 'new-mediaShare-3',
            htMeta: {elementId: {type: 'mediashare', id: 'fake-ht-mediaShare-3', version: 100}},
          };
          const updatedMediaShare2 = {
            id: 'fake-media-share-2',
            someNewProp: 'newValue',
            htMeta: {elementId: {type: 'mediashare', id: 'fake-ht-mediaShare-2', version: 100}},
          };
          // simulate an update from the HashTreeParser (normally this would be triggered by incoming locus messages)
          // with 1 participant added, 1 updated, and 1 removed
          locusInfoUpdateCallback({
            updateType: OBJECTS_UPDATED,
            updatedObjects: [
              {htMeta: {elementId: {type: 'mediashare', id: 'fake-ht-mediaShare-1'}}, data: null},
              {
                htMeta: {elementId: {type: 'mediashare', id: 'fake-ht-mediaShare-2'}},
                data: updatedMediaShare2,
              },
              {
                htMeta: {elementId: {type: 'mediashare', id: 'fake-ht-mediaShare-3'}},
                data: newMediaShare,
              },
            ],
          });

          // check onDeltaLocus() was called with correctly updated locus info
          assert.calledOnceWithExactly(onDeltaLocusStub, {
            ...expectedLocusInfo,
            mediaShares: [updatedMediaShare2, newMediaShare],
          });
        });

        it('should process locus update correctly when called with updated EMBEDDEDAPP objects', () => {
          const newEmbeddedApp = {
            id: 'new-embedded-app-3',
            htMeta: {elementId: {type: 'embeddedapp', id: 'fake-ht-embeddedApp-3', version: 100}},
          };
          const updatedEmbeddedApp2 = {
            id: 'fake-embedded-app-2',
            someNewProp: 'newValue',
            htMeta: {elementId: {type: 'embeddedapp', id: 'fake-ht-embeddedApp-2', version: 100}},
          };
          // simulate an update from the HashTreeParser (normally this would be triggered by incoming locus messages)
          // with 1 embedded app added, 1 updated, and 1 removed
          locusInfoUpdateCallback({
            updateType: OBJECTS_UPDATED,
            updatedObjects: [
              {htMeta: {elementId: {type: 'embeddedapp', id: 'fake-ht-embeddedApp-1'}}, data: null},
              {
                htMeta: {elementId: {type: 'embeddedapp', id: 'fake-ht-embeddedApp-2'}},
                data: updatedEmbeddedApp2,
              },
              {
                htMeta: {elementId: {type: 'embeddedapp', id: 'fake-ht-embeddedApp-3'}},
                data: newEmbeddedApp,
              },
            ],
          });

          // check onDeltaLocus() was called with correctly updated locus info
          assert.calledOnceWithExactly(onDeltaLocusStub, {
            ...expectedLocusInfo,
            embeddedApps: [updatedEmbeddedApp2, newEmbeddedApp],
          });
        });

        it('should process locus update correctly when called with a combination of various updated objects', () => {
          const newSelf = {
            id: 'new-self',
            visibleDataSets: ['dataset1', 'dataset2'],
          };
          const updatedMediaShare2 = {
            id: 'fake-media-share-2',
            someNewProp: 'newValue',
            htMeta: {elementId: {type: 'mediashare', id: 'fake-ht-mediaShare-2', version: 100}},
          };
          const updatedParticipant2 = {
            id: 'fake-participant-2',
            name: 'Updated Participant Two',
          };

          // simulate an update from the HashTreeParser (normally this would be triggered by incoming locus messages)
          locusInfoUpdateCallback({
            updateType: OBJECTS_UPDATED,
            updatedObjects: [
              {
                htMeta: {elementId: {type: 'mediashare', id: 'fake-ht-mediaShare-2'}},
                data: updatedMediaShare2,
              },
              {htMeta: {elementId: {type: 'self'}}, data: newSelf},
              {
                htMeta: {elementId: {type: 'participant', id: 'fake-ht-participant-2'}},
                data: updatedParticipant2,
              },
            ],
          });

          // check onDeltaLocus() was called with correctly updated locus info
          assert.calledOnceWithExactly(onDeltaLocusStub, {
            ...expectedLocusInfo,
            mediaShares: [
              {
                id: 'fake-media-share-1',
                htMeta: {elementId: {type: 'mediashare', id: 'fake-ht-mediaShare-1', version: 1}},
              },
              updatedMediaShare2,
            ],
            participants: [updatedParticipant2],
            self: newSelf,
          });
        });

        it('should process locus update correctly when called with multiple CONTROL object updates', () => {
          const firstControl = {
            muteOnEntry: {enabled: true},
            lock: {locked: true, meta: {lastModified: 'YESTERDAY', modifiedBy: 'John Doe'}},
          };
          const secondControl = {
            reactions: {enabled: true},
          };

          // simulate an update from the HashTreeParser (normally this would be triggered by incoming locus messages)
          locusInfoUpdateCallback({
            updateType: OBJECTS_UPDATED,
            updatedObjects: [
              {
                htMeta: {elementId: {type: 'controlentry', id: 'control-1'}},
                data: firstControl,
              },
              {
                htMeta: {elementId: {type: 'controlentry', id: 'control-2'}},
                data: secondControl,
              },
            ],
          });

          // check onDeltaLocus() was called with correctly updated locus info
          // all keys from both controls should be merged into the controls object
          assert.calledOnceWithExactly(onDeltaLocusStub, {
            ...expectedLocusInfo,
            controls: {
              id: 'fake-controls',
              muteOnEntry: {enabled: true},
              lock: {locked: true, meta: {lastModified: 'YESTERDAY', modifiedBy: 'John Doe'}},
              reactions: {enabled: true},
            },
          });
        });

        it('should process locus update correctly when CONTROL object is received with no data', () => {
          // simulate an update from the HashTreeParser (normally this would be triggered by incoming locus messages)
          locusInfoUpdateCallback({
            updateType: OBJECTS_UPDATED,
            updatedObjects: [
              {
                htMeta: {elementId: {type: 'controlentry', id: 'some-control-id'}},
                data: null,
              },
            ],
          });

          // check onDeltaLocus() was called with correctly updated locus info
          // when data is null, it should be ignored and not change the controls
          assert.calledOnceWithExactly(onDeltaLocusStub, {
            ...expectedLocusInfo,
          });
        });

        it('should handle MEETING_ENDED correctly', () => {
          const fakeMeeting = {id: 'fake-meeting-from-collection'};
          const collectionGetStub = sinon
            .stub(locusInfo.webex.meetings.meetingCollection, 'get')
            .returns(fakeMeeting);
          const destroyStub = sinon.stub(locusInfo.webex.meetings, 'destroy');

          // simulate an update from the HashTreeParser (normally this would be triggered by incoming locus messages)
          locusInfoUpdateCallback({updateType: MEETING_ENDED});

          assert.calledOnceWithExactly(collectionGetStub, locusInfo.meetingId);
          assert.calledOnceWithExactly(
            destroyStub,
            fakeMeeting,
            MEETING_REMOVED_REASON.SELF_REMOVED
          );
        });

        // this could happen if meeting gets destroyed while we're doing some async hash tree operation like a sync
        it('should handle MEETING_ENDED correctly when meeting is not found in the collection', () => {
          const collectionGetStub = sinon
            .stub(locusInfo.webex.meetings.meetingCollection, 'get')
            .returns(null);
          const destroyStub = sinon.stub(locusInfo.webex.meetings, 'destroy');

          // simulate an update from the HashTreeParser (normally this would be triggered by incoming locus messages)
          locusInfoUpdateCallback({updateType: MEETING_ENDED});

          assert.calledOnceWithExactly(collectionGetStub, locusInfo.meetingId);
          assert.notCalled(destroyStub);
        });

        it('should handle LOCUS_NOT_FOUND by calling syncMeetings with skipHashTreeSync', () => {
          const syncMeetingsStub = sinon.stub(locusInfo.webex.meetings, 'syncMeetings').resolves();

          locusInfoUpdateCallback({updateType: LOCUS_NOT_FOUND});

          assert.calledOnceWithExactly(syncMeetingsStub, {
            keepOnlyLocusMeetings: false,
            skipHashTreeSync: true,
          });
        });

        it('should handle LOCUS_NOT_FOUND and log error if syncMeetings fails', async () => {
          const syncError = new Error('sync failed');
          const syncMeetingsStub = sinon
            .stub(locusInfo.webex.meetings, 'syncMeetings')
            .rejects(syncError);
          const logErrorStub = LoggerProxy.logger.error?.isSinonProxy
            ? LoggerProxy.logger.error
            : sinon.stub(LoggerProxy.logger, 'error');

          logErrorStub.resetHistory();

          locusInfoUpdateCallback({updateType: LOCUS_NOT_FOUND});

          assert.calledOnceWithExactly(syncMeetingsStub, {
            keepOnlyLocusMeetings: false,
            skipHashTreeSync: true,
          });

          // wait for the promise rejection to be handled
          await testUtils.flushPromises();

          assert.calledOnce(logErrorStub);
          assert.match(logErrorStub.firstCall.args[0], /syncMeetings failed after LOCUS_NOT_FOUND/);
        });

        it('should set forceReplaceMembers to true on the first update for a locusUrl (initializedFromHashTree is false)', () => {
          const createdHashTreeParser = locusInfo.hashTreeParsers.get('fake-locus-url');
          createdHashTreeParser.initializedFromHashTree = false;

          locusInfoUpdateCallback({
            updateType: OBJECTS_UPDATED,
            updatedObjects: [
              {
                htMeta: {elementId: {type: 'self'}},
                data: {id: 'new-self'},
              },
            ],
          });

          assert.calledOnce(onDeltaLocusStub);
          assert.equal(onDeltaLocusStub.firstCall.args[0].jsSdkMeta.forceReplaceMembers, true);
          assert.isTrue(createdHashTreeParser.initializedFromHashTree);
        });

        it('should set forceReplaceMembers to false on subsequent updates (initializedFromHashTree is true)', () => {
          locusInfoUpdateCallback({
            updateType: OBJECTS_UPDATED,
            updatedObjects: [
              {
                htMeta: {elementId: {type: 'self'}},
                data: {id: 'new-self'},
              },
            ],
          });

          assert.calledOnce(onDeltaLocusStub);
          assert.equal(onDeltaLocusStub.firstCall.args[0].jsSdkMeta.forceReplaceMembers, false);
        });

        it('should copy participant data to self when participant matches self identity and state is LEFT with reason MOVED', () => {
          locusInfo.self = {id: 'fake-self', identity: 'user-123'};

          locusInfoUpdateCallback({
            updateType: OBJECTS_UPDATED,
            updatedObjects: [
              {
                htMeta: {elementId: {type: 'participant', id: 99}},
                data: {
                  id: 'participant-matching-self',
                  identity: 'user-123',
                  state: 'LEFT',
                  reason: 'MOVED',
                  roles: ['MODERATOR'],
                },
              },
            ],
          });

          assert.calledOnce(onDeltaLocusStub);
          const passedLocus = onDeltaLocusStub.firstCall.args[0];

          assert.equal(passedLocus.self.identity, 'user-123');
          assert.equal(passedLocus.self.state, 'LEFT');
          assert.equal(passedLocus.self.reason, 'MOVED');
        });
      });
    });

    describe('#updateControls', () => {
      let newControls;

      beforeEach('setup new controls', () => {
        newControls = {
          disallowUnmute: {enabled: true},
          lock: {},
          meetingFull: {meetingFull: false, meetingPanelistFull: true},
          muteOnEntry: {enabled: true},
          raiseHand: {enabled: true},
          reactions: {enabled: true, showDisplayNameWithReactions: true},
          record: {
            recording: false,
            paused: false,
            meta: {
              lastModified: 'TODAY',
              modifiedBy: 'George Kittle',
            },
          },
          shareControl: {control: 'example-value'},
          transcribe: {},
          viewTheParticipantList: {enabled: true, panelistEnabled: true, attendeeCount: false},
          meetingContainer: {
            meetingContainerUrl: 'http://new-url.com',
          },
          entryExitTone: {enabled: true, mode: 'foo'},
          video: {enabled: true},
          videoLayout: {
            overrideDefault: true,
            lockAttendeeViewOnStageOnly: false,
            stageParameters: {},
          },
          webcastControl: {streaming: false},
          practiceSession: {enabled: true},
          annotationControl: {enabled: true},
          rdcControl: {enabled: true},
        };
      });

      afterEach(() => {
        newControls = null;
      });

      it('should update the controls object', () => {
        locusInfo.updateControls(newControls);

        assert.equal(locusInfo.controls, newControls);
      });

      it('should trigger the CONTROLS_MUTE_ON_ENTRY_CHANGED event when necessary', () => {
        locusInfo.controls = {};
        locusInfo.emitScoped = sinon.stub();
        locusInfo.updateControls(newControls);

        assert.calledWith(
          locusInfo.emitScoped,
          {file: 'locus-info', function: 'updateControls'},
          LOCUSINFO.EVENTS.CONTROLS_MUTE_ON_ENTRY_CHANGED,
          {state: newControls.muteOnEntry}
        );
      });

      it('should trigger the CONTROLS_SHARE_CONTROL_CHANGED event when necessary', () => {
        locusInfo.controls = {};
        locusInfo.emitScoped = sinon.stub();
        locusInfo.updateControls(newControls);

        assert.calledWith(
          locusInfo.emitScoped,
          {file: 'locus-info', function: 'updateControls'},
          LOCUSINFO.EVENTS.CONTROLS_SHARE_CONTROL_CHANGED,
          {state: newControls.shareControl}
        );
      });

      it('should trigger the CONTROLS_DISALLOW_UNMUTE_CHANGED event when necessary', () => {
        locusInfo.controls = {};
        locusInfo.emitScoped = sinon.stub();
        locusInfo.updateControls(newControls);

        assert.calledWith(
          locusInfo.emitScoped,
          {file: 'locus-info', function: 'updateControls'},
          LOCUSINFO.EVENTS.CONTROLS_DISALLOW_UNMUTE_CHANGED,
          {state: newControls.disallowUnmute}
        );
      });

      it('should trigger the CONTROLS_REACTIONS_CHANGED event when necessary', () => {
        locusInfo.controls = {};
        locusInfo.emitScoped = sinon.stub();
        locusInfo.updateControls(newControls);

        assert.calledWith(
          locusInfo.emitScoped,
          {file: 'locus-info', function: 'updateControls'},
          LOCUSINFO.EVENTS.CONTROLS_REACTIONS_CHANGED,
          {state: newControls.reactions}
        );
      });

      it('should trigger the CONTROLS_VIEW_THE_PARTICIPANTS_LIST_CHANGED event when necessary', () => {
        locusInfo.controls = {};
        locusInfo.emitScoped = sinon.stub();
        locusInfo.updateControls(newControls);

        assert.calledWith(
          locusInfo.emitScoped,
          {file: 'locus-info', function: 'updateControls'},
          LOCUSINFO.EVENTS.CONTROLS_VIEW_THE_PARTICIPANTS_LIST_CHANGED,
          {state: newControls.viewTheParticipantList}
        );
      });

      it('should trigger the CONTROLS_RAISE_HAND_CHANGED event when necessary', () => {
        locusInfo.controls = {};
        locusInfo.emitScoped = sinon.stub();
        locusInfo.updateControls(newControls);

        assert.calledWith(
          locusInfo.emitScoped,
          {file: 'locus-info', function: 'updateControls'},
          LOCUSINFO.EVENTS.CONTROLS_RAISE_HAND_CHANGED,
          {state: newControls.raiseHand}
        );
      });

      it('should trigger the CONTROLS_VIDEO_CHANGED event when necessary', () => {
        locusInfo.controls = {};
        locusInfo.emitScoped = sinon.stub();
        locusInfo.updateControls(newControls);

        assert.calledWith(
          locusInfo.emitScoped,
          {file: 'locus-info', function: 'updateControls'},
          LOCUSINFO.EVENTS.CONTROLS_VIDEO_CHANGED,
          {state: newControls.video}
        );
      });

      it('should trigger the CONTROLS_STAGE_VIEW_UPDATED event when necessary', () => {
        locusInfo.controls = {};
        locusInfo.emitScoped = sinon.stub();
        locusInfo.updateControls(newControls);

        assert.calledWith(
          locusInfo.emitScoped,
          {file: 'locus-info', function: 'updateControls'},
          LOCUSINFO.EVENTS.CONTROLS_STAGE_VIEW_UPDATED,
          {state: newControls.videoLayout}
        );
      });

      it('should trigger the CONTROLS_WEBCAST_CHANGED event when necessary', () => {
        locusInfo.controls = {};
        locusInfo.emitScoped = sinon.stub();
        locusInfo.updateControls(newControls);

        assert.calledWith(
          locusInfo.emitScoped,
          {file: 'locus-info', function: 'updateControls'},
          LOCUSINFO.EVENTS.CONTROLS_WEBCAST_CHANGED,
          {state: newControls.webcastControl}
        );
      });

      it('should trigger the CONTROLS_MEETING_FULL_CHANGED event when necessary', () => {
        locusInfo.controls = {};
        locusInfo.emitScoped = sinon.stub();
        locusInfo.updateControls(newControls);

        assert.calledWith(
          locusInfo.emitScoped,
          {file: 'locus-info', function: 'updateControls'},
          LOCUSINFO.EVENTS.CONTROLS_MEETING_FULL_CHANGED,
          {state: newControls.meetingFull}
        );
      });

      it('should trigger the CONTROLS_PRACTICE_SESSION_STATUS_UPDATED event when necessary', () => {
        locusInfo.controls = {};
        locusInfo.emitScoped = sinon.stub();
        locusInfo.updateControls(newControls);

        assert.calledWith(
          locusInfo.emitScoped,
          {file: 'locus-info', function: 'updateControls'},
          LOCUSINFO.EVENTS.CONTROLS_PRACTICE_SESSION_STATUS_UPDATED,
          {state: newControls.practiceSession}
        );
      });

      it('should not trigger the CONTROLS_RECORDING_UPDATED event', () => {
        locusInfo.controls = {};
        locusInfo.emitScoped = sinon.stub();
        locusInfo.updateControls(newControls);

        locusInfo.emitScoped.getCalls().forEach((x) => {
          // check that no calls in emitScoped are for CONTROLS_RECORDING_UPDATED
          assert.notEqual(x.args[1], LOCUSINFO.EVENTS.CONTROLS_RECORDING_UPDATED);
        });
      });

      it('should trigger the CONTROLS_ANNOTATION_CHANGED event when necessary', () => {
        locusInfo.controls = {};
        locusInfo.emitScoped = sinon.stub();
        locusInfo.updateControls(newControls);

        assert.calledWith(
          locusInfo.emitScoped,
          {file: 'locus-info', function: 'updateControls'},
          LOCUSINFO.EVENTS.CONTROLS_ANNOTATION_CHANGED,
          {state: newControls.annotationControl}
        );
      });

      it('should trigger the CONTROLS_REMOTE_DESKTOP_CONTROL_CHANGED event when necessary', () => {
        locusInfo.controls = {};
        locusInfo.emitScoped = sinon.stub();
        locusInfo.updateControls(newControls);

        assert.calledWith(
          locusInfo.emitScoped,
          {file: 'locus-info', function: 'updateControls'},
          LOCUSINFO.EVENTS.CONTROLS_REMOTE_DESKTOP_CONTROL_CHANGED,
          {state: newControls.rdcControl}
        );
      });

      it('should trigger the CONTROLS_POLLING_QA_CHANGED event when necessary', () => {
        locusInfo.controls = {};
        locusInfo.emitScoped = sinon.stub();
        newControls.pollingQAControl = {enabled: true};
        locusInfo.updateControls(newControls);

        assert.calledWith(
          locusInfo.emitScoped,
          {file: 'locus-info', function: 'updateControls'},
          LOCUSINFO.EVENTS.CONTROLS_POLLING_QA_CHANGED,
          {state: newControls.pollingQAControl}
        );
      });

      it('should keep the recording state to `IDLE`', () => {
        locusInfo.controls = {
          record: {
            recording: true,
            paused: false,
            meta: {
              lastModified: 'TODAY',
              modifiedBy: 'George Kittle',
            },
          },
          shareControl: {},
          transcribe: {},
        };
        locusInfo.emitScoped = sinon.stub();
        locusInfo.updateControls(newControls);

        assert.calledWith(
          locusInfo.emitScoped,
          {
            file: 'locus-info',
            function: 'updateControls',
          },
          LOCUSINFO.EVENTS.CONTROLS_RECORDING_UPDATED,
          {
            state: RECORDING_STATE.IDLE,
            modifiedBy: 'George Kittle',
            lastModified: 'TODAY',
            modifiedByServiceAppName: undefined,
            modifiedByServiceAppId: undefined,
          }
        );
      });

      it('should update the recording state to `RECORDING`', () => {
        locusInfo.controls = {
          lock: {},
          meetingFull: {},
          record: {
            recording: false,
            paused: false,
            meta: {
              lastModified: 'TODAY',
              modifiedBy: 'George Kittle',
            },
          },
          shareControl: {},
          transcribe: {},
        };
        newControls.record.recording = true;
        locusInfo.emitScoped = sinon.stub();
        locusInfo.updateControls(newControls);

        assert.calledWith(
          locusInfo.emitScoped,
          {
            file: 'locus-info',
            function: 'updateControls',
          },
          LOCUSINFO.EVENTS.CONTROLS_RECORDING_UPDATED,
          {
            state: RECORDING_STATE.RECORDING,
            modifiedBy: 'George Kittle',
            lastModified: 'TODAY',
            modifiedByServiceAppName: undefined,
            modifiedByServiceAppId: undefined,
          }
        );
      });

      it('should update the recording state to `PAUSED`', () => {
        locusInfo.emitScoped = sinon.stub();
        locusInfo.controls = {
          lock: {},
          meetingFull: {},
          record: {
            recording: false,
            paused: false,
            meta: {
              lastModified: 'TODAY',
              modifiedBy: 'George Kittle',
            },
          },
          shareControl: {},
          transcribe: {},
        };
        newControls.record.paused = true;
        newControls.record.recording = true;
        locusInfo.updateControls(newControls);

        assert.calledWith(
          locusInfo.emitScoped,
          {
            file: 'locus-info',
            function: 'updateControls',
          },
          LOCUSINFO.EVENTS.CONTROLS_RECORDING_UPDATED,
          {
            state: RECORDING_STATE.PAUSED,
            modifiedBy: 'George Kittle',
            lastModified: 'TODAY',
            modifiedByServiceAppName: undefined,
            modifiedByServiceAppId: undefined,
          }
        );
      });

      it('should update the recording state to `RESUMED`', () => {
        locusInfo.emitScoped = sinon.stub();
        locusInfo.controls = {
          lock: {},
          meetingFull: {},
          record: {
            recording: false,
            paused: true,
            meta: {
              lastModified: 'TODAY',
              modifiedBy: 'George Kittle',
            },
          },
          shareControl: {},
          transcribe: {},
        };
        // there must be a recording to be paused/resumed
        newControls.record.recording = true;
        newControls.record.paused = false;
        locusInfo.updateControls(newControls);

        assert.calledWith(
          locusInfo.emitScoped,
          {
            file: 'locus-info',
            function: 'updateControls',
          },
          LOCUSINFO.EVENTS.CONTROLS_RECORDING_UPDATED,
          {
            state: RECORDING_STATE.RESUMED,
            modifiedBy: 'George Kittle',
            lastModified: 'TODAY',
            modifiedByServiceAppName: undefined,
            modifiedByServiceAppId: undefined,
          }
        );
      });

      it('should update the recording state to `IDLE` even if `pause`status changes', () => {
        locusInfo.emitScoped = sinon.stub();
        locusInfo.controls = {
          lock: {},
          meetingFull: {},
          record: {
            recording: true,
            paused: true,
            meta: {
              lastModified: 'TODAY',
              modifiedBy: 'George Kittle',
            },
          },
          shareControl: {},
          transcribe: {},
        };
        newControls.record.recording = false;
        newControls.record.paused = false;
        locusInfo.updateControls(newControls);

        assert.calledWith(
          locusInfo.emitScoped,
          {
            file: 'locus-info',
            function: 'updateControls',
          },
          LOCUSINFO.EVENTS.CONTROLS_RECORDING_UPDATED,
          {
            state: RECORDING_STATE.IDLE,
            modifiedBy: 'George Kittle',
            lastModified: 'TODAY',
            modifiedByServiceAppName: undefined,
            modifiedByServiceAppId: undefined,
          }
        );
      });

      it('should include service app fields in the recording event when present', () => {
        locusInfo.controls = {
          record: {
            recording: false,
            paused: false,
            meta: {
              lastModified: 'TODAY',
              modifiedBy: 'George Kittle',
            },
          },
          shareControl: {},
          transcribe: {},
        };
        newControls.record.recording = true;
        newControls.record.meta.modifiedByServiceAppName = 'My Bot';
        newControls.record.meta.modifiedByServiceAppId = 'app-id-123';
        locusInfo.emitScoped = sinon.stub();
        locusInfo.updateControls(newControls);

        assert.calledWith(
          locusInfo.emitScoped,
          {
            file: 'locus-info',
            function: 'updateControls',
          },
          LOCUSINFO.EVENTS.CONTROLS_RECORDING_UPDATED,
          {
            state: RECORDING_STATE.RECORDING,
            modifiedBy: 'George Kittle',
            lastModified: 'TODAY',
            modifiedByServiceAppName: 'My Bot',
            modifiedByServiceAppId: 'app-id-123',
          }
        );
      });

      it('should update the breakout state', () => {
        locusInfo.emitScoped = sinon.stub();
        const tmpStub = sinon
          .stub(SelfUtils, 'getReplacedBreakoutMoveId')
          .returns('breakoutMoveId');
        newControls.breakout = {breakout: {}};
        const selfInfo = {};

        locusInfo.updateControls(newControls, selfInfo);

        assert.calledWith(
          locusInfo.emitScoped,
          {
            file: 'locus-info',
            function: 'updateControls',
          },
          LOCUSINFO.EVENTS.CONTROLS_MEETING_BREAKOUT_UPDATED,
          {
            breakout: newControls.breakout,
          }
        );
        tmpStub.restore();
      });

      it('should update the interpretation state', () => {
        locusInfo.emitScoped = sinon.stub();
        newControls.interpretation = {siLanguages: [{languageCode: 20, languageName: 'en'}]};
        const selfInfo = {};

        locusInfo.updateControls(newControls, selfInfo);

        assert.calledWith(
          locusInfo.emitScoped,
          {
            file: 'locus-info',
            function: 'updateControls',
          },
          LOCUSINFO.EVENTS.CONTROLS_MEETING_INTERPRETATION_UPDATED,
          {
            interpretation: newControls.interpretation,
          }
        );
      });

      it('should update the transcript state', () => {
        locusInfo.emitScoped = sinon.stub();
        locusInfo.controls = {
          lock: {},
          meetingFull: {},
          record: {
            recording: false,
            paused: true,
            meta: {
              lastModified: 'TODAY',
              modifiedBy: 'George Kittle',
            },
          },
          shareControl: {},
          transcribe: {
            transcribing: false,
            caption: false,
          },
        };
        newControls.transcribe.transcribing = true;
        newControls.transcribe.caption = true;

        locusInfo.updateControls(newControls);

        assert.calledWith(
          locusInfo.emitScoped,
          {
            file: 'locus-info',
            function: 'updateControls',
          },
          LOCUSINFO.EVENTS.CONTROLS_MEETING_TRANSCRIBE_UPDATED,
          {
            transcribing: true,
            caption: true,
          }
        );
      });

      it('should update the hesiod llm id', () => {
        locusInfo.emitScoped = sinon.stub();
        locusInfo.controls = {
          transcribe: {
            transcribing: false,
            caption: true,
            hesiodLlmId: '123a-456b-789c',
          },
        };
        newControls.transcribe.transcribing = false;
        newControls.transcribe.caption = true;
        newControls.transcribe.hesiodLlmId = '789d-456e-123f';

        locusInfo.updateControls(newControls);

        assert.calledWith(
          locusInfo.emitScoped,
          {
            file: 'locus-info',
            function: 'updateControls',
          },
          LOCUSINFO.EVENTS.CONTROLS_MEETING_HESIOD_LLM_ID_UPDATED,
          {
            hesiodLlmId: '789d-456e-123f',
          }
        );
      });

      it('should emit CONTROLS_AI_SUMMARY_NOTIFICATION_UPDATED when aiSummaryNotification changes', () => {
        locusInfo.emitScoped = sinon.stub();
        locusInfo.controls = {
          transcribe: {
            transcribing: false,
            caption: false,
            aiSummaryNotification: false,
          },
        };
        newControls.transcribe.transcribing = false;
        newControls.transcribe.caption = false;
        newControls.transcribe.aiSummaryNotification = true;

        locusInfo.updateControls(newControls);

        assert.calledWith(
          locusInfo.emitScoped,
          {
            file: 'locus-info',
            function: 'updateControls',
          },
          LOCUSINFO.EVENTS.CONTROLS_AI_SUMMARY_NOTIFICATION_UPDATED,
          {
            aiSummaryNotification: true,
          }
        );
      });

      it('should update the transcribe spoken language', () => {
        locusInfo.emitScoped = sinon.stub();
        locusInfo.controls = {
          transcribe: {
            transcribing: false,
            caption: true,
            spokenLanguage: 'en-US',
          },
        };
        newControls.transcribe.transcribing = false;
        newControls.transcribe.caption = true;
        newControls.transcribe.spokenLanguage = 'fr';

        locusInfo.updateControls(newControls);

        assert.calledWith(
          locusInfo.emitScoped,
          {
            file: 'locus-info',
            function: 'updateControls',
          },
          LOCUSINFO.EVENTS.CONTROLS_MEETING_TRANSCRIPTION_SPOKEN_LANGUAGE_UPDATED,
          {
            spokenLanguage: 'fr',
          }
        );
      });

      it('should update the manual caption state', () => {
        locusInfo.emitScoped = sinon.stub();
        locusInfo.controls = {
          manualCaptionControl: {enabled: false},
        };

        locusInfo.updateControls({manualCaptionControl: {enabled: true}});

        assert.calledWith(
          locusInfo.emitScoped,
          {
            file: 'locus-info',
            function: 'updateControls',
          },
          LOCUSINFO.EVENTS.CONTROLS_MEETING_MANUAL_CAPTION_UPDATED,
          {
            enabled: true,
          }
        );
      });

      it('should update the meetingContainerURL from null', () => {
        locusInfo.controls = {
          meetingContainer: {meetingContainerUrl: null},
        };

        locusInfo.emitScoped = sinon.stub();
        locusInfo.updateControls(newControls);

        assert.calledWith(
          locusInfo.emitScoped,
          {
            file: 'locus-info',
            function: 'updateControls',
          },
          LOCUSINFO.EVENTS.CONTROLS_MEETING_CONTAINER_UPDATED,
          {meetingContainerUrl: 'http://new-url.com'}
        );
      });

      it('should update the meetingContainerURL from not null', () => {
        locusInfo.controls = {
          meetingContainer: {meetingContainerUrl: 'http://old-url.com'},
        };

        locusInfo.emitScoped = sinon.stub();
        locusInfo.updateControls(newControls);

        assert.calledWith(
          locusInfo.emitScoped,
          {
            file: 'locus-info',
            function: 'updateControls',
          },
          LOCUSINFO.EVENTS.CONTROLS_MEETING_CONTAINER_UPDATED,
          {meetingContainerUrl: 'http://new-url.com'}
        );
      });

      it('should update the meetingContainerURL from missing', () => {
        locusInfo.controls = {};

        locusInfo.emitScoped = sinon.stub();
        locusInfo.updateControls(newControls);

        assert.calledWith(
          locusInfo.emitScoped,
          {
            file: 'locus-info',
            function: 'updateControls',
          },
          LOCUSINFO.EVENTS.CONTROLS_MEETING_CONTAINER_UPDATED,
          {meetingContainerUrl: 'http://new-url.com'}
        );
      });

      it('should update the entryExitTone when changed', () => {
        locusInfo.controls = {};

        locusInfo.emitScoped = sinon.stub();
        locusInfo.updateControls(newControls);

        assert.calledWith(
          locusInfo.emitScoped,
          {
            file: 'locus-info',
            function: 'updateControls',
          },
          LOCUSINFO.EVENTS.CONTROLS_ENTRY_EXIT_TONE_UPDATED,
          {entryExitTone: 'foo'}
        );
      });

      it('should not update the entryExitTone when unchanged', () => {
        locusInfo.controls = {entryExitTone: {enabled: true, mode: 'foo'}};

        locusInfo.emitScoped = sinon.stub();
        locusInfo.updateControls(newControls);

        locusInfo.emitScoped.getCalls().forEach((x) => {
          // check that no calls in emitScoped are for CONTROLS_ENTRY_EXIT_TONE_UPDATED
          assert.notEqual(x.args[1], LOCUSINFO.EVENTS.CONTROLS_ENTRY_EXIT_TONE_UPDATED);
        });
      });

      it('should update videoEnabled when changed', () => {
        locusInfo.controls = {};

        locusInfo.emitScoped = sinon.stub();
        locusInfo.updateControls(newControls);

        assert.calledWith(
          locusInfo.emitScoped,
          {
            file: 'locus-info',
            function: 'updateControls',
          },
          LOCUSINFO.EVENTS.SELF_REMOTE_VIDEO_MUTE_STATUS_UPDATED,
          {unmuteAllowed: true}
        );

        assert.equal(mockMeeting.unmuteVideoAllowed, true);
      });

      it('should not update videoEnabled when unchanged', () => {
        locusInfo.controls = {videoEnabled: true};

        locusInfo.emitScoped = sinon.stub();
        locusInfo.updateControls(newControls);

        locusInfo.emitScoped.getCalls().forEach((x) => {
          // check that no calls in emitScoped are for SELF_REMOTE_VIDEO_MUTE_STATUS_UPDATED
          assert.notEqual(x.args[1], LOCUSINFO.EVENTS.SELF_REMOTE_VIDEO_MUTE_STATUS_UPDATED);
        });

        assert.equal(mockMeeting.unmuteVideoAllowed, undefined);
      });
    });

    describe('#updateParticipants()', () => {
      let newParticipants;

      beforeEach('setup new participants', () => {
        newParticipants = [
          {
            person: {
              id: 1234,
            },
            status: {
              audioStatus: 'testValue',
              videoSlidesStatus: 'testValue',
              videoStatus: 'testValue',
            },
          },
        ];
      });

      it('should assert that the correct recordingId, selfIdentity, selfId, and hostId are being set and emitted from updateParticipants', () => {
        locusInfo.parsedLocus = {
          controls: {
            record: {
              modifiedBy: '1',
            },
          },
          self: {
            selfIdentity: '123',
            selfId: '2',
          },
          host: {
            hostId: '3',
          },
        };
        locusInfo.emitScoped = sinon.stub();
        locusInfo.updateParticipants({}, []);

        // if this assertion fails, double-check the attributes used in
        // the updateParticipants function in locus-info/index.js
        assert.calledWith(
          locusInfo.emitScoped,
          {
            file: 'locus-info',
            function: 'updateParticipants',
          },
          EVENTS.LOCUS_INFO_UPDATE_PARTICIPANTS,
          {
            participants: {},
            recordingId: '1',
            selfIdentity: '123',
            selfId: '2',
            hostId: '3',
            isReplace: undefined,
            removedParticipantIds: [],
          }
        );
        // note: in a real use case, recordingId, selfId, and hostId would all be the same
        // for this specific test, we are double-checking that each of the id's
        // are being correctly grabbed from locusInfo.parsedLocus within updateParticipants
      });

      it('should call with breakout control info', () => {
        locusInfo.parsedLocus = {
          controls: {
            record: {
              modifiedBy: '1',
            },
          },
          self: {
            selfIdentity: '123',
            selfId: '2',
          },
          host: {
            hostId: '3',
          },
        };

        locusInfo.emitScoped = sinon.stub();
        locusInfo.updateParticipants({}, [], true);

        assert.calledWith(
          locusInfo.emitScoped,
          {
            file: 'locus-info',
            function: 'updateParticipants',
          },
          EVENTS.LOCUS_INFO_UPDATE_PARTICIPANTS,
          {
            participants: {},
            recordingId: '1',
            selfIdentity: '123',
            selfId: '2',
            hostId: '3',
            isReplace: true,
            removedParticipantIds: [],
          }
        );
      });

      it('should call with participant display name', () => {
        const failureParticipant = [
          {
            person: {
              id: 5678,
              primaryDisplayString: 'Test User',
            },
            reason: 'FAILURE',
          },
        ];

        locusInfo.emitScoped = sinon.stub();
        locusInfo.updateParticipants(failureParticipant, []);
        assert.calledWith(
          locusInfo.emitScoped,
          {
            file: 'locus-info',
            function: 'updateParticipants',
          },
          LOCUSINFO.EVENTS.PARTICIPANT_REASON_CHANGED,
          {
            displayName: 'Test User',
          }
        );
      });
    });

    describe('#updateSelf', () => {
      describe('LLM watchdog re-evaluation', () => {
        it('re-evaluates LLM watchdogs on all hash tree parsers when self transitions to joined', () => {
          const parserA = {reevaluateLlmWatchdogs: sinon.stub()};
          const parserB = {reevaluateLlmWatchdogs: sinon.stub()};
          locusInfo.hashTreeParsers.set('urlA', {parser: parserA});
          locusInfo.hashTreeParsers.set('urlB', {parser: parserB});

          // start with LLM not expected (no self yet)
          locusInfo.parsedLocus.self = undefined;
          locusInfo.webex.internal.device.url = self.deviceUrl;

          // the self fixture's joined device has state JOINED -> isLlmExpected becomes true
          locusInfo.updateSelf(cloneDeep(self));

          assert.calledOnceWithExactly(parserA.reevaluateLlmWatchdogs);
          assert.calledOnceWithExactly(parserB.reevaluateLlmWatchdogs);
        });

        it('does not re-evaluate LLM watchdogs when LLM was already expected before the update', () => {
          const parser = {reevaluateLlmWatchdogs: sinon.stub()};
          locusInfo.hashTreeParsers.set('urlA', {parser});
          locusInfo.webex.internal.device.url = self.deviceUrl;

          // first update establishes the JOINED state (LLM already expected)
          locusInfo.updateSelf(cloneDeep(self));
          parser.reevaluateLlmWatchdogs.resetHistory();

          // second update while already joined must not re-trigger re-evaluation
          locusInfo.updateSelf(cloneDeep(self));

          assert.notCalled(parser.reevaluateLlmWatchdogs);
        });

        it('does not re-evaluate LLM watchdogs when the self update does not make LLM expected', () => {
          const parser = {reevaluateLlmWatchdogs: sinon.stub()};
          locusInfo.hashTreeParsers.set('urlA', {parser});

          locusInfo.parsedLocus.self = undefined;
          // device url does not match any of self's devices -> joinedWith is undefined -> not expected
          locusInfo.webex.internal.device.url = 'https://some-other-device-url.com';

          locusInfo.updateSelf(cloneDeep(self));

          assert.notCalled(parser.reevaluateLlmWatchdogs);
        });
      });

      it('should trigger SELF_MEETING_BRB_CHANGED when brb state changed', () => {
        locusInfo.self = undefined;

        const assertBrb = (enabled) => {
          const selfWithBrbChanged = cloneDeep(self);
          selfWithBrbChanged.controls.brb = enabled;

          locusInfo.emitScoped = sinon.stub();
          locusInfo.updateSelf(selfWithBrbChanged);

          assert.calledWith(
            locusInfo.emitScoped,
            {file: 'locus-info', function: 'updateSelf'},
            LOCUSINFO.EVENTS.SELF_MEETING_BRB_CHANGED,
            {brb: enabled}
          );
        };

        assertBrb(true);
        assertBrb(false);
      });

      it('should not trigger SELF_MEETING_BRB_CHANGED when brb state did not change', () => {
        const assertBrbUnchanged = (value) => {
          locusInfo.self = undefined;

          const selfWithBrbChanged = cloneDeep(self);
          selfWithBrbChanged.controls.brb = value;

          locusInfo.updateSelf(selfWithBrbChanged);

          locusInfo.emitScoped = sinon.stub();

          const newSelf = cloneDeep(self);
          newSelf.controls.brb = value;

          locusInfo.updateSelf(newSelf);

          assert.neverCalledWith(
            locusInfo.emitScoped,
            {file: 'locus-info', function: 'updateSelf'},
            LOCUSINFO.EVENTS.SELF_MEETING_BRB_CHANGED,
            {brb: value}
          );
        };

        assertBrbUnchanged(true);
        assertBrbUnchanged(false);
      });

      it('should not trigger SELF_MEETING_BRB_CHANGED when brb state is undefined', () => {
        const selfWithBrbChanged = cloneDeep(self);
        selfWithBrbChanged.controls.brb = false;
        locusInfo.updateSelf(selfWithBrbChanged);

        locusInfo.emitScoped = sinon.stub();

        const newSelf = cloneDeep(self);
        newSelf.controls.brb = undefined;

        locusInfo.updateSelf(newSelf);

        assert.neverCalledWith(
          locusInfo.emitScoped,
          {file: 'locus-info', function: 'updateSelf'},
          LOCUSINFO.EVENTS.SELF_MEETING_BRB_CHANGED,
          {brb: undefined}
        );
      });

      it('should trigger CONTROLS_MEETING_LAYOUT_UPDATED when the meeting layout controls change', () => {
        const layoutType = 'EXAMPLE TYPE';

        locusInfo.self = undefined;
        const selfWithLayoutChanged = cloneDeep(self);

        selfWithLayoutChanged.controls.layouts = [
          {
            type: layoutType,
          },
        ];

        locusInfo.emitScoped = sinon.stub();
        locusInfo.updateSelf(selfWithLayoutChanged);

        assert.calledWith(
          locusInfo.emitScoped,
          {
            file: 'locus-info',
            function: 'updateSelf',
          },
          LOCUSINFO.EVENTS.CONTROLS_MEETING_LAYOUT_UPDATED,
          {layout: layoutType}
        );
      });

      it('should not trigger CONTROLS_MEETING_LAYOUT_UPDATED when the meeting layout controls did not change', () => {
        const layoutType = 'EXAMPLE TYPE';

        locusInfo.self = undefined;
        const selfWithLayoutChanged = cloneDeep(self);

        selfWithLayoutChanged.controls.layouts = [
          {
            type: layoutType,
          },
        ];

        // Set the layout prior to stubbing to validate it does not change.
        locusInfo.updateSelf(selfWithLayoutChanged);

        locusInfo.emitScoped = sinon.stub();

        locusInfo.updateSelf(selfWithLayoutChanged);

        assert.neverCalledWith(
          locusInfo.emitScoped,
          {
            file: 'locus-info',
            function: 'updateSelf',
          },
          LOCUSINFO.EVENTS.CONTROLS_MEETING_LAYOUT_UPDATED,
          {layout: layoutType}
        );
      });

      it('should trigger MEDIA_INACTIVITY on server media inactivity', () => {
        locusInfo.webex.internal.device.url = selfWithInactivity.deviceUrl;
        locusInfo.updateSelf(self);

        locusInfo.emitScoped = sinon.stub();
        locusInfo.updateSelf(selfWithInactivity);

        assert.calledWith(
          locusInfo.emitScoped,
          {
            file: 'locus-info',
            function: 'updateSelf',
          },
          LOCUSINFO.EVENTS.MEDIA_INACTIVITY,
          SelfUtils.getMediaStatus(selfWithInactivity.mediaSessions)
        );
      });

      it('should trigger SELF_REMOTE_MUTE_STATUS_UPDATED when muted on entry', () => {
        // usually "previous self" is just undefined when we get first self from locus with remote mute
        locusInfo.self = undefined;
        const selfWithMutedByOthers = cloneDeep(self);

        selfWithMutedByOthers.controls.audio.muted = true;

        locusInfo.webex.internal.device.url = self.deviceUrl;
        locusInfo.emitScoped = sinon.stub();
        locusInfo.updateSelf(selfWithMutedByOthers);

        assert.calledWith(
          locusInfo.emitScoped,
          {
            file: 'locus-info',
            function: 'updateSelf',
          },
          LOCUSINFO.EVENTS.SELF_REMOTE_MUTE_STATUS_UPDATED,
          {muted: true, unmuteAllowed: true, modifiedBy: null}
        );

        // but sometimes "previous self" is defined, but without controls.audio.muted, so we test this here:
        locusInfo.updateSelf(self);
        locusInfo.self.controls.audio = {};

        locusInfo.updateSelf(selfWithMutedByOthers);
        assert.calledWith(
          locusInfo.emitScoped,
          {
            file: 'locus-info',
            function: 'updateSelf',
          },
          LOCUSINFO.EVENTS.SELF_REMOTE_MUTE_STATUS_UPDATED,
          {muted: true, unmuteAllowed: true, modifiedBy: null}
        );
      });

      it('should not trigger SELF_REMOTE_MUTE_STATUS_UPDATED when not muted on entry', () => {
        locusInfo.self = undefined;
        const selfWithMutedByOthersFalse = cloneDeep(self);

        selfWithMutedByOthersFalse.controls.audio.muted = false;

        locusInfo.webex.internal.device.url = self.deviceUrl;
        locusInfo.emitScoped = sinon.stub();
        locusInfo.updateSelf(selfWithMutedByOthersFalse);

        // we might get some calls to emitScoped, but we need to check that none of them are for SELF_REMOTE_MUTE_STATUS_UPDATED
        locusInfo.emitScoped.getCalls().forEach((x) => {
          assert.notEqual(x.args[1], LOCUSINFO.EVENTS.SELF_REMOTE_MUTE_STATUS_UPDATED);
        });
      });

      it('should not trigger SELF_REMOTE_MUTE_STATUS_UPDATED when being removed from meeting', () => {
        locusInfo.webex.internal.device.url = self.deviceUrl;
        const selfWithMutedByOthers = cloneDeep(self);

        selfWithMutedByOthers.controls.audio.muted = true;

        locusInfo.updateSelf(selfWithMutedByOthers);

        // when user gets removed from meeting we receive a Locus DTO without any self.controls
        const selfWithoutControls = cloneDeep(self);

        selfWithoutControls.controls = undefined;

        locusInfo.emitScoped = sinon.stub();
        locusInfo.updateSelf(selfWithoutControls);

        // we might get some calls to emitScoped, but we need to check that none of them are for SELF_REMOTE_MUTE_STATUS_UPDATED
        locusInfo.emitScoped.getCalls().forEach((x) => {
          assert.notEqual(x.args[1], LOCUSINFO.EVENTS.SELF_REMOTE_MUTE_STATUS_UPDATED);
        });
      });

      it('should trigger SELF_REMOTE_MUTE_STATUS_UPDATED on othersMuted', () => {
        locusInfo.webex.internal.device.url = self.deviceUrl;
        locusInfo.updateSelf(self);
        const selfWithMutedByOthers = cloneDeep(self);

        selfWithMutedByOthers.controls.audio.muted = true;

        locusInfo.emitScoped = sinon.stub();
        locusInfo.updateSelf(selfWithMutedByOthers);

        assert.calledWith(
          locusInfo.emitScoped,
          {
            file: 'locus-info',
            function: 'updateSelf',
          },
          LOCUSINFO.EVENTS.SELF_REMOTE_MUTE_STATUS_UPDATED,
          {muted: true, unmuteAllowed: true, modifiedBy: null}
        );
      });

      describe('SELF_REMOTE_VIDEO_MUTE_STATUS_UPDATED', () => {
        it('should emit event when video muted on entry', () => {
          // usually "previous self" is just undefined when we get first self from locus
          locusInfo.self = undefined;
          const selfWithMutedByOthers = cloneDeep(self);

          // remoteVideoMuted
          selfWithMutedByOthers.controls.video.muted = true;

          locusInfo.webex.internal.device.url = self.deviceUrl;
          locusInfo.emitScoped = sinon.stub();
          locusInfo.updateSelf(selfWithMutedByOthers);

          assert.calledWith(
            locusInfo.emitScoped,
            {
              file: 'locus-info',
              function: 'updateSelf',
            },
            LOCUSINFO.EVENTS.SELF_REMOTE_VIDEO_MUTE_STATUS_UPDATED,
            {muted: true}
          );

          // but sometimes "previous self" is defined, but without controls.audio.muted, so we test this here:
          locusInfo.updateSelf(self);
          locusInfo.self.controls.video = {};

          locusInfo.updateSelf(selfWithMutedByOthers);
          assert.calledWith(
            locusInfo.emitScoped,
            {
              file: 'locus-info',
              function: 'updateSelf',
            },
            LOCUSINFO.EVENTS.SELF_REMOTE_VIDEO_MUTE_STATUS_UPDATED,
            {muted: true}
          );
        });

        it('should not emit event when not muted on entry', () => {
          locusInfo.self = undefined;
          const selfWithMutedByOthersFalse = cloneDeep(self);

          selfWithMutedByOthersFalse.controls.video.muted = false;

          locusInfo.webex.internal.device.url = self.deviceUrl;
          locusInfo.emitScoped = sinon.stub();
          locusInfo.updateSelf(selfWithMutedByOthersFalse);

          // we might get some calls to emitScoped, but we need to check that none of them are for SELF_REMOTE_VIDEO_MUTE_STATUS_UPDATED
          locusInfo.emitScoped.getCalls().forEach((x) => {
            assert.notEqual(x.args[1], LOCUSINFO.EVENTS.SELF_REMOTE_VIDEO_MUTE_STATUS_UPDATED);
          });
        });

        it('should emit event when remoteVideoMuted changed', () => {
          locusInfo.webex.internal.device.url = self.deviceUrl;
          locusInfo.updateSelf(self);
          const selfWithMutedByOthers = cloneDeep(self);

          selfWithMutedByOthers.controls.video.muted = true;

          locusInfo.emitScoped = sinon.stub();
          locusInfo.updateSelf(selfWithMutedByOthers);

          assert.calledWith(
            locusInfo.emitScoped,
            {
              file: 'locus-info',
              function: 'updateSelf',
            },
            LOCUSINFO.EVENTS.SELF_REMOTE_VIDEO_MUTE_STATUS_UPDATED,
            {muted: true}
          );
        });
      });

      it('should trigger SELF_MEETING_BREAKOUTS_CHANGED when breakouts changed', () => {
        locusInfo.updateSelf(self);
        const selfWithBreakoutsChanged = cloneDeep(self);

        selfWithBreakoutsChanged.controls.breakout.sessions.active[0].name = 'new name';

        locusInfo.emitScoped = sinon.stub();
        locusInfo.updateSelf(selfWithBreakoutsChanged);

        assert.calledWith(
          locusInfo.emitScoped,
          {
            file: 'locus-info',
            function: 'updateSelf',
          },
          LOCUSINFO.EVENTS.SELF_MEETING_BREAKOUTS_CHANGED,
          {
            breakoutSessions: {
              active: [
                {
                  name: 'new name',
                  groupId: '0e73abb8-5584-49d8-be8d-806d2a8247ca',
                  sessionId: '1cf41ab1-2e57-4d95-b7e9-5613acddfb0f',
                  sessionType: 'BREAKOUT',
                },
              ],
              allowed: [
                {
                  name: 'Breakout session 2',
                  groupId: '0e73abb8-5584-49d8-be8d-806d2a8247ca',
                  sessionId: '1cf41ab1-2e57-4d95-b7e9-5613acddfb0f',
                  sessionType: 'BREAKOUT',
                },
              ],
            },
          }
        );
      });

      it('should trigger SELF_REMOTE_MUTE_STATUS_UPDATED if muted and disallowUnmute changed', () => {
        locusInfo.webex.internal.device.url = self.deviceUrl;
        locusInfo.updateSelf(self);
        const selfWithMutedByOthersAndDissalowUnmute = cloneDeep(self);

        // first simulate remote mute
        selfWithMutedByOthersAndDissalowUnmute.controls.audio.muted = true;
        selfWithMutedByOthersAndDissalowUnmute.controls.audio.disallowUnmute = true;

        locusInfo.emitScoped = sinon.stub();
        locusInfo.updateSelf(selfWithMutedByOthersAndDissalowUnmute);

        assert.calledWith(
          locusInfo.emitScoped,
          {
            file: 'locus-info',
            function: 'updateSelf',
          },
          LOCUSINFO.EVENTS.SELF_REMOTE_MUTE_STATUS_UPDATED,
          {muted: true, unmuteAllowed: false, modifiedBy: null}
        );

        // now change only disallowUnmute
        const selfWithMutedByOthers = cloneDeep(self);

        selfWithMutedByOthers.controls.audio.muted = true;
        selfWithMutedByOthers.controls.audio.disallowUnmute = false;

        locusInfo.updateSelf(selfWithMutedByOthers);

        assert.calledWith(
          locusInfo.emitScoped,
          {
            file: 'locus-info',
            function: 'updateSelf',
          },
          LOCUSINFO.EVENTS.SELF_REMOTE_MUTE_STATUS_UPDATED,
          {muted: true, unmuteAllowed: true, modifiedBy: null}
        );
      });

      it('should include modifiedBy in payload when muted by host', () => {
        locusInfo.webex.internal.device.url = self.deviceUrl;
        locusInfo.updateSelf(self);
        const newSelf = cloneDeep(self);
        newSelf.controls.audio.muted = true;
        newSelf.controls.audio.meta = {modifiedBy: 'host-uuid-123'};

        locusInfo.emitScoped = sinon.stub();
        locusInfo.updateSelf(newSelf);

        assert.calledWith(
          locusInfo.emitScoped,
          {
            file: 'locus-info',
            function: 'updateSelf',
          },
          LOCUSINFO.EVENTS.SELF_REMOTE_MUTE_STATUS_UPDATED,
          {muted: true, unmuteAllowed: true, modifiedBy: 'host-uuid-123'}
        );
      });

      it('should trigger LOCAL_UNMUTE_REQUIRED on localAudioUnmuteRequired', () => {
        locusInfo.webex.internal.device.url = self.deviceUrl;
        locusInfo.updateSelf(self);
        const selfWithLocalUnmuteRequired = cloneDeep(self);

        selfWithLocalUnmuteRequired.controls.audio.muted = false;
        selfWithLocalUnmuteRequired.controls.audio.localAudioUnmuteRequired = true;
        selfWithLocalUnmuteRequired.controls.audio.meta = {modifiedBy: 'host-uuid-123'};

        locusInfo.emitScoped = sinon.stub();
        locusInfo.updateSelf(selfWithLocalUnmuteRequired);

        assert.calledWith(
          locusInfo.emitScoped,
          {
            file: 'locus-info',
            function: 'updateSelf',
          },
          LOCUSINFO.EVENTS.LOCAL_UNMUTE_REQUIRED,
          {
            muted: false,
            unmuteAllowed: true,
            modifiedBy: 'host-uuid-123',
          }
        );
      });

      it('should set modifiedBy to null on LOCAL_UNMUTE_REQUIRED when it is unavailable', () => {
        locusInfo.webex.internal.device.url = self.deviceUrl;
        locusInfo.updateSelf(self);
        const selfWithLocalUnmuteRequired = cloneDeep(self);

        selfWithLocalUnmuteRequired.controls.audio.muted = false;
        selfWithLocalUnmuteRequired.controls.audio.localAudioUnmuteRequired = true;

        locusInfo.emitScoped = sinon.stub();
        locusInfo.updateSelf(selfWithLocalUnmuteRequired);

        assert.calledWith(
          locusInfo.emitScoped,
          {
            file: 'locus-info',
            function: 'updateSelf',
          },
          LOCUSINFO.EVENTS.LOCAL_UNMUTE_REQUIRED,
          {
            muted: false,
            unmuteAllowed: true,
            modifiedBy: null,
          }
        );
      });

      it('should trigger LOCAL_UNMUTE_REQUESTED when receiving requestedToUnmute=true', () => {
        locusInfo.webex.internal.device.url = self.deviceUrl;
        locusInfo.updateSelf(self);
        const selfWithRequestedToUnmute = cloneDeep(self);

        selfWithRequestedToUnmute.controls.audio.requestedToUnmute = true;
        selfWithRequestedToUnmute.controls.audio.lastModifiedRequestedToUnmute =
          '2023-06-16T19:25:04.369Z';

        locusInfo.emitScoped = sinon.stub();
        locusInfo.updateSelf(selfWithRequestedToUnmute);

        assert.calledWith(
          locusInfo.emitScoped,
          {
            file: 'locus-info',
            function: 'updateSelf',
          },
          LOCUSINFO.EVENTS.LOCAL_UNMUTE_REQUESTED,
          {}
        );

        // now change requestedToUnmute back to false -> it should NOT trigger LOCAL_UNMUTE_REQUESTED
        const selfWithoutRequestedToUnmute = cloneDeep(selfWithRequestedToUnmute);

        selfWithoutRequestedToUnmute.controls.audio.requestedToUnmute = false;

        locusInfo.emitScoped.resetHistory();
        locusInfo.updateSelf(selfWithoutRequestedToUnmute);

        assert.neverCalledWith(
          locusInfo.emitScoped,
          {
            file: 'locus-info',
            function: 'updateSelf',
          },
          LOCUSINFO.EVENTS.LOCAL_UNMUTE_REQUESTED,
          {}
        );
      });

      it('should trigger SELF_OBSERVING when moving meeting to DX', () => {
        locusInfo.webex.internal.device.url = self.deviceUrl;
        locusInfo.updateSelf(self);
        const selfInitiatedMove = cloneDeep(self);

        // Inital move meeting is iniated
        selfInitiatedMove.devices[0].intent.type = 'MOVE_MEDIA';

        locusInfo.updateSelf(selfInitiatedMove);

        locusInfo.emitScoped = sinon.stub();
        // When dx joined the meeting after move
        const selfAfterDxJoins = cloneDeep(self);

        selfAfterDxJoins.devices[0].intent.type = 'OBSERVE';

        locusInfo.updateSelf(selfAfterDxJoins);

        assert.calledWith(
          locusInfo.emitScoped,
          {
            file: 'locus-info',
            function: 'updateSelf',
          },
          LOCUSINFO.EVENTS.SELF_OBSERVING
        );
      });

      it('should not trigger SELF_CANNOT_VIEW_PARTICIPANT_LIST_CHANGE when not updated', () => {
        const selfClone = cloneDeep(self);

        selfClone.canNotViewTheParticipantList = false; // same

        // Set the layout prior to stubbing to validate it does not change.
        locusInfo.updateSelf(self);

        locusInfo.emitScoped = sinon.stub();

        locusInfo.updateSelf(selfClone);

        assert.neverCalledWith(
          locusInfo.emitScoped,
          {
            file: 'locus-info',
            function: 'updateSelf',
          },
          LOCUSINFO.EVENTS.SELF_CANNOT_VIEW_PARTICIPANT_LIST_CHANGE,
          {canNotViewTheParticipantList: false}
        );
      });

      it('should trigger SELF_CANNOT_VIEW_PARTICIPANT_LIST_CHANGE when updated', () => {
        const selfClone = cloneDeep(self);

        selfClone.canNotViewTheParticipantList = true; // different

        // Set the layout prior to stubbing to validate it does not change.
        locusInfo.updateSelf(self);

        locusInfo.emitScoped = sinon.stub();

        locusInfo.updateSelf(selfClone);

        assert.calledWith(
          locusInfo.emitScoped,
          {
            file: 'locus-info',
            function: 'updateSelf',
          },
          LOCUSINFO.EVENTS.SELF_CANNOT_VIEW_PARTICIPANT_LIST_CHANGE,
          {canNotViewTheParticipantList: true}
        );
      });

      it('should not trigger SELF_IS_SHARING_BLOCKED_CHANGE when not updated', () => {
        const selfClone = cloneDeep(self);

        selfClone.isSharingBlocked = false; // same

        // Set the layout prior to stubbing to validate it does not change.
        locusInfo.updateSelf(self);

        locusInfo.emitScoped = sinon.stub();

        locusInfo.updateSelf(selfClone);

        assert.neverCalledWith(
          locusInfo.emitScoped,
          {
            file: 'locus-info',
            function: 'updateSelf',
          },
          LOCUSINFO.EVENTS.SELF_IS_SHARING_BLOCKED_CHANGE,
          {isSharingBlocked: false}
        );
      });

      it('should trigger SELF_IS_SHARING_BLOCKED_CHANGE when updated', () => {
        const selfClone = cloneDeep(self);

        selfClone.isSharingBlocked = true; // different

        // Set the layout prior to stubbing to validate it does not change.
        locusInfo.updateSelf(self);

        locusInfo.emitScoped = sinon.stub();

        locusInfo.updateSelf(selfClone);

        assert.calledWith(
          locusInfo.emitScoped,
          {
            file: 'locus-info',
            function: 'updateSelf',
          },
          LOCUSINFO.EVENTS.SELF_IS_SHARING_BLOCKED_CHANGE,
          {isSharingBlocked: true}
        );
      });

      it('should trigger SELF_ROLES_CHANGED if self roles changed', () => {
        locusInfo.updateSelf(self);
        locusInfo.emitScoped = sinon.stub();
        const sampleNewSelf = cloneDeep(self);
        sampleNewSelf.controls.role.roles = [{type: 'COHOST', hasRole: true}];

        locusInfo.updateSelf(sampleNewSelf);

        assert.calledWith(
          locusInfo.emitScoped,
          {
            file: 'locus-info',
            function: 'updateSelf',
          },
          LOCUSINFO.EVENTS.SELF_ROLES_CHANGED,
          {oldRoles: ['PRESENTER'], newRoles: ['COHOST']}
        );
      });

      it('should not trigger SELF_ROLES_CHANGED if self roles not changed', () => {
        locusInfo.updateSelf(self);
        locusInfo.emitScoped = sinon.stub();
        const sampleNewSelf = cloneDeep(self);
        sampleNewSelf.controls.role.roles = [{type: 'PRESENTER', hasRole: true}];

        locusInfo.updateSelf(sampleNewSelf);

        assert.neverCalledWith(
          locusInfo.emitScoped,
          {
            file: 'locus-info',
            function: 'updateSelf',
          },
          LOCUSINFO.EVENTS.SELF_ROLES_CHANGED,
          {oldRoles: ['PRESENTER'], newRoles: ['PRESENTER']}
        );
      });

      it('should trigger SELF_MEETING_INTERPRETATION_CHANGED if self interpretation info changed', () => {
        locusInfo.updateSelf(self);
        locusInfo.emitScoped = sinon.stub();
        const sampleNewSelf = cloneDeep(self);
        sampleNewSelf.controls.interpretation.targetLanguage = 'it';

        locusInfo.updateSelf(sampleNewSelf);

        assert.calledWith(
          locusInfo.emitScoped,
          {
            file: 'locus-info',
            function: 'updateSelf',
          },
          LOCUSINFO.EVENTS.SELF_MEETING_INTERPRETATION_CHANGED,
          {
            interpretation: sampleNewSelf.controls.interpretation,
            selfParticipantId: self.id,
          }
        );
      });

      it('should not trigger SELF_MEETING_INTERPRETATION_CHANGED if self interpretation info not changed', () => {
        locusInfo.updateSelf(self);
        locusInfo.emitScoped = sinon.stub();
        const sampleNewSelf = cloneDeep(self);
        sampleNewSelf.controls.interpretation.targetLanguage = 'cn'; // same with previous one

        locusInfo.updateSelf(sampleNewSelf);

        assert.neverCalledWith(
          locusInfo.emitScoped,
          {
            file: 'locus-info',
            function: 'updateSelf',
          },
          LOCUSINFO.EVENTS.SELF_MEETING_INTERPRETATION_CHANGED,
          {
            interpretation: sampleNewSelf.controls.interpretation,
            selfParticipantId: self.id,
          }
        );
      });

      it('should not trigger any events if controls is undefined', () => {
        locusInfo.updateSelf(self);
        locusInfo.emitScoped = sinon.stub();
        const newSelf = cloneDeep(self);
        newSelf.controls = undefined;

        locusInfo.updateSelf(newSelf);

        const eventsSet = new Set([
          LOCUSINFO.EVENTS.CONTROLS_MEETING_LAYOUT_UPDATED,
          LOCUSINFO.EVENTS.SELF_MEETING_BREAKOUTS_CHANGED,
          LOCUSINFO.EVENTS.SELF_MEETING_BRB_CHANGED,
          LOCUSINFO.EVENTS.SELF_MEETING_INTERPRETATION_CHANGED,
          LOCUSINFO.EVENTS.LOCAL_UNMUTE_REQUIRED,
          LOCUSINFO.EVENTS.SELF_REMOTE_MUTE_STATUS_UPDATED,
        ]);

        // check all events that contain logic on controls existence
        locusInfo.emitScoped.getCalls().forEach((call) => {
          const eventName = call.args[1];
          assert.isFalse(eventsSet.has(eventName));
        });
      });

      it('calls getSelves with correct parameters', () => {
        const getSelvesStub = sinon.stub(SelfUtils, 'getSelves').returns({
          current: {},
          previous: {},
          updates: {},
        });

        locusInfo.webex.internal.device.url = self.deviceUrl;
        locusInfo.participants = [{id: '1'}, {id: '2'}];
        locusInfo.parsedLocus.self = {id: 'fake parsed locus self id'};

        const parsedLocusSelf = locusInfo.parsedLocus.self; // need to store it before it's updated in updateSelf
        locusInfo.updateSelf(self);

        assert.calledWith(
          getSelvesStub,
          parsedLocusSelf,
          self,
          locusInfo.webex.internal.device.url,
          locusInfo.participants
        );

        getSelvesStub.restore();
      });
    });

    describe('#updateMeetingInfo', () => {
      let meetingInfo;
      let getInfosSpy;
      let getRolesSpy;
      let isJoinedSpy;

      beforeEach('setup meeting info', () => {
        meetingInfo = {
          displayHints: {
            joined: ['ROSTER_IN_MEETING', 'LOCK_STATUS_UNLOCKED'],
            moderator: [],
          },
        };
        getInfosSpy = sinon.spy(InfoUtils, 'getInfos');
        getRolesSpy = sinon.spy(SelfUtils, 'getRoles');
        isJoinedSpy = sinon.spy(SelfUtils, 'isJoined');
      });

      afterEach(() => {
        getRolesSpy.restore();
        getInfosSpy.restore();
        isJoinedSpy.restore();
      });

      it('should trigger MEETING_LOCKED/UNLOCKED when meeting gets locked/unlocked', () => {
        const meetingInfoLocked = cloneDeep(meetingInfo);

        const idx = meetingInfoLocked.displayHints.joined.indexOf('LOCK_STATUS_UNLOCKED');

        if (idx !== -1) {
          meetingInfoLocked.displayHints.joined[idx] = 'LOCK_STATUS_LOCKED';
        }

        locusInfo.webex.internal.device.url = self.deviceUrl;
        locusInfo.emitScoped = sinon.stub();
        locusInfo.updateMeetingInfo(meetingInfoLocked, self);

        assert.calledWith(
          locusInfo.emitScoped,
          {
            file: 'locus-info',
            function: 'updateMeetingInfo',
          },
          LOCUSINFO.EVENTS.MEETING_LOCKED,
          meetingInfoLocked
        );

        // now unlock the meeting and verify that we get the right event
        const meetingInfoUnlocked = cloneDeep(meetingInfo); // meetingInfo already is "unlocked"

        locusInfo.updateMeetingInfo(meetingInfoUnlocked, self);

        assert.calledWith(
          locusInfo.emitScoped,
          {
            file: 'locus-info',
            function: 'updateMeetingInfo',
          },
          LOCUSINFO.EVENTS.MEETING_UNLOCKED,
          meetingInfoUnlocked
        );
      });

      it('should trigger MEETING_INFO_UPDATED even if the roles array is empty', () => {
        const initialInfo = cloneDeep(meetingInfo);

        const updateSelf = cloneDeep(self);
        updateSelf.controls.role.roles = [];

        locusInfo.emitScoped = sinon.stub();
        locusInfo.updateMeetingInfo(initialInfo, updateSelf);

        assert.calledWith(
          locusInfo.emitScoped,
          {
            file: 'locus-info',
            function: 'updateMeetingInfo',
          },
          LOCUSINFO.EVENTS.MEETING_INFO_UPDATED,
          {
            isInitializing: !self,
          }
        );
      });

      const checkMeetingInfoUpdatedCalled = (expected, payload) => {
        const expectedArgs = [
          locusInfo.emitScoped,
          {
            file: 'locus-info',
            function: 'updateMeetingInfo',
          },
          LOCUSINFO.EVENTS.MEETING_INFO_UPDATED,
          payload,
        ];

        if (expected) {
          assert.calledWith(...expectedArgs);
        } else {
          assert.neverCalledWith(...expectedArgs);
        }
        locusInfo.emitScoped.resetHistory();
      };

      const checkMeetingInfoUpdatedCalledForRoles = (expected, payload) => {
        const expectedArgs = [
          locusInfo.emitScoped,
          {
            file: 'locus-info',
            function: 'updateMeetingInfo',
          },
          LOCUSINFO.EVENTS.MEETING_INFO_UPDATED,
          payload,
        ];

        if (expected) {
          assert.calledWith(...expectedArgs);
        } else {
          assert.neverCalledWith(...expectedArgs);
        }
        locusInfo.emitScoped.resetHistory();
      };

      it('emits MEETING_INFO_UPDATED and updates the meeting if the info changes', () => {
        const initialInfo = cloneDeep(meetingInfo);

        let expectedMeeting;

        // simulate that updateSelf has been called previously (as happens in production)
        // so that parsedLocus.self reflects the joined state
        locusInfo.parsedLocus.self = {state: 'JOINED'};

        /*
        When the event is triggered, it is required that the meeting has already
        been updated. This is why the meeting is being checked within the stubbed event emitter
        */
        sinon.stub(locusInfo, 'emitScoped').callsFake(() => {
          assert.deepEqual(mockMeeting, expectedMeeting);
        });

        // set the info initially as locusInfo.info starts as undefined
        expectedMeeting = {
          attendee: {},
          coHost: {
            LOWER_SOMEONE_ELSES_HAND: true,
          },
          isLocked: false,
          isUnlocked: true,
          moderator: {
            LOWER_SOMEONE_ELSES_HAND: true,
          },
          panelist: {},
          policy: {
            LOCK_STATUS_UNLOCKED: true,
            ROSTER_IN_MEETING: true,
          },
          presenter: {},
          userDisplayHints: ['ROSTER_IN_MEETING', 'LOCK_STATUS_UNLOCKED'],
        };
        locusInfo.updateMeetingInfo(initialInfo, self);

        // since it was initially undefined, this should trigger the event

        checkMeetingInfoUpdatedCalled(true, {isInitializing: false});

        const newInfo = cloneDeep(meetingInfo);

        newInfo.displayHints.coHost = [DISPLAY_HINTS.LOCK_CONTROL_LOCK];

        // Updating with different info should trigger the event
        expectedMeeting = {
          attendee: {},
          coHost: {
            LOWER_SOMEONE_ELSES_HAND: true,
            LOCK_CONTROL_LOCK: true,
          },
          isLocked: false,
          isUnlocked: true,
          moderator: {
            LOWER_SOMEONE_ELSES_HAND: true,
          },
          panelist: {},
          policy: {
            LOCK_STATUS_UNLOCKED: true,
            ROSTER_IN_MEETING: true,
          },
          presenter: {},
          userDisplayHints: ['ROSTER_IN_MEETING', 'LOCK_STATUS_UNLOCKED'],
        };
        locusInfo.updateMeetingInfo(newInfo, self);

        checkMeetingInfoUpdatedCalled(true, {isInitializing: false});

        // update it with the same info
        expectedMeeting = {
          attendee: {},
          coHost: {
            LOWER_SOMEONE_ELSES_HAND: true,
            LOCK_CONTROL_LOCK: true,
          },
          isLocked: false,
          isUnlocked: true,
          moderator: {
            LOWER_SOMEONE_ELSES_HAND: true,
          },
          panelist: {},
          policy: {
            LOCK_STATUS_UNLOCKED: true,
            ROSTER_IN_MEETING: true,
          },
          presenter: {},
          userDisplayHints: ['ROSTER_IN_MEETING', 'LOCK_STATUS_UNLOCKED'],
        };
        locusInfo.updateMeetingInfo(newInfo, self);

        // since the info is the same it should not call trigger the event
        checkMeetingInfoUpdatedCalled(false, {isInitializing: false});

        // update it with the same info, but roles changed
        const updateSelf = cloneDeep(self);
        updateSelf?.controls?.role?.roles.push({
          type: 'COHOST',
          hasRole: true,
        });
        expectedMeeting = {
          attendee: {},
          coHost: {
            LOWER_SOMEONE_ELSES_HAND: true,
            LOCK_CONTROL_LOCK: true,
          },
          isLocked: false,
          isUnlocked: true,
          moderator: {
            LOWER_SOMEONE_ELSES_HAND: true,
          },
          panelist: {},
          policy: {
            LOCK_STATUS_UNLOCKED: true,
            ROSTER_IN_MEETING: true,
          },
          presenter: {},
          userDisplayHints: [
            'ROSTER_IN_MEETING',
            'LOCK_STATUS_UNLOCKED',
            'LOCK_CONTROL_LOCK',
            'LOWER_SOMEONE_ELSES_HAND',
          ],
        };
        locusInfo.updateMeetingInfo(newInfo, updateSelf);
        // since the info is the same but roles changed, it should call trigger the event
        checkMeetingInfoUpdatedCalledForRoles(true, {isInitializing: false});
      });

      it('gets roles from self if available', () => {
        const initialInfo = cloneDeep(meetingInfo);

        const parsedLocusInfo = cloneDeep(locusInfo.parsedLocus.info);

        locusInfo.updateMeetingInfo(initialInfo, self);

        assert.calledWith(getRolesSpy, self);
        assert.calledWith(getInfosSpy, parsedLocusInfo, initialInfo, ['PRESENTER']);
      });

      it('gets roles from parsedLocus if self not passed in', () => {
        const initialInfo = cloneDeep(meetingInfo);

        locusInfo.parsedLocus.self = {
          roles: ['MODERATOR', 'COHOST'],
        };

        sinon.stub(locusInfo, 'emitScoped');

        const parsedLocusInfo = cloneDeep(locusInfo.parsedLocus.info);

        locusInfo.updateMeetingInfo(initialInfo);
        assert.calledWith(isJoinedSpy, locusInfo.parsedLocus.self);
        assert.neverCalledWith(getRolesSpy, self);
        assert.calledWith(getInfosSpy, parsedLocusInfo, initialInfo, ['MODERATOR', 'COHOST']);

        // since self is not passed to updateMeetingInfo, MEETING_INFO_UPDATED should be triggered with isIntializing: true
        checkMeetingInfoUpdatedCalledForRoles(true, {isInitializing: true});
      });

      // joined-section hints (like ROSTER_IN_MEETING) are filtered out while not joined, so they
      // are a good proxy for verifying that userDisplayHints get recomputed on a join transition
      [
        {
          name: 'the JOINED delta carries the info section',
          getSecondInfo: (info) => info,
        },
        {
          name: 'the JOINED delta omits the info section (falls back to stored info)',
          getSecondInfo: () => undefined,
        },
      ].forEach(({name, getSecondInfo}) => {
        it(`recomputes userDisplayHints when self transitions to JOINED with unchanged roles and ${name}`, () => {
          const info = cloneDeep(meetingInfo); // joined: ['ROSTER_IN_MEETING', 'LOCK_STATUS_UNLOCKED']

          const notJoinedSelf = cloneDeep(self);
          notJoinedSelf.state = 'IDLE';
          notJoinedSelf.controls.role.roles = [];

          const joinedSelf = cloneDeep(self);
          joinedSelf.state = 'JOINED';
          joinedSelf.controls.role.roles = [];

          sinon.stub(locusInfo, 'emitScoped');

          // first update while not joined: joined-section hints are filtered out
          locusInfo.updateMeetingInfo(info, notJoinedSelf);
          assert.notInclude(locusInfo.parsedLocus.info.userDisplayHints, 'ROSTER_IN_MEETING');
          assert.notInclude(locusInfo.parsedLocus.info.userDisplayHints, 'LOCK_STATUS_UNLOCKED');

          // self transitions to JOINED - info and roles are unchanged
          locusInfo.updateMeetingInfo(getSecondInfo(info), joinedSelf);

          // the hints must be recomputed with the new joined state
          assert.include(locusInfo.parsedLocus.info.userDisplayHints, 'ROSTER_IN_MEETING');
          assert.include(locusInfo.parsedLocus.info.userDisplayHints, 'LOCK_STATUS_UNLOCKED');
          checkMeetingInfoUpdatedCalled(true, {isInitializing: false});
        });
      });
    });

    describe('#updateMediaShares', () => {
      let getMediaSharesSpy;

      beforeEach(() => {
        // Spy on MediaSharesUtils.getMediaShares
        getMediaSharesSpy = sinon.stub(MediaSharesUtils, 'getMediaShares');

        // Stub the emitScoped method to monitor its calls
        sinon.stub(locusInfo, 'emitScoped');
      });

      afterEach(() => {
        getMediaSharesSpy.restore();
        locusInfo.emitScoped.restore();
      });

      it('should update media shares and emit LOCUS_INFO_UPDATE_MEDIA_SHARES when mediaShares change', () => {
        const initialMediaShares = {audio: true, video: false};
        const newMediaShares = {audio: false, video: true};

        locusInfo.mediaShares = initialMediaShares;
        locusInfo.parsedLocus = {mediaShares: null};

        const parsedMediaShares = {
          current: newMediaShares,
          previous: initialMediaShares,
        };

        // Stub MediaSharesUtils.getMediaShares to return the expected parsedMediaShares
        getMediaSharesSpy.returns(parsedMediaShares);

        // Call the function
        locusInfo.updateMediaShares(newMediaShares);

        // Assert that MediaSharesUtils.getMediaShares was called with correct arguments
        assert.calledWith(getMediaSharesSpy, initialMediaShares, newMediaShares);

        // Assert that updateMeeting was called with the parsed current media shares
        assert.deepEqual(locusInfo.parsedLocus.mediaShares, newMediaShares);
        assert.deepEqual(locusInfo.mediaShares, newMediaShares);

        // Assert that emitScoped was called with the correct event
        assert.calledWith(
          locusInfo.emitScoped,
          {
            file: 'locus-info',
            function: 'updateMediaShares',
          },
          EVENTS.LOCUS_INFO_UPDATE_MEDIA_SHARES,
          {
            current: newMediaShares,
            previous: initialMediaShares,
            forceUpdate: false,
          }
        );
      });

      it('should force update media shares and emit LOCUS_INFO_UPDATE_MEDIA_SHARES even if shares are the same', () => {
        const initialMediaShares = {audio: true, video: false};
        locusInfo.mediaShares = initialMediaShares;
        locusInfo.parsedLocus = {mediaShares: null};

        const parsedMediaShares = {
          current: initialMediaShares,
          previous: initialMediaShares,
        };

        getMediaSharesSpy.returns(parsedMediaShares);

        // Call the function with forceUpdate = true
        locusInfo.updateMediaShares(initialMediaShares, true);

        // Assert that MediaSharesUtils.getMediaShares was called
        assert.calledWith(getMediaSharesSpy, initialMediaShares, initialMediaShares);

        // Assert that emitScoped was called with the correct event
        assert.calledWith(
          locusInfo.emitScoped,
          {
            file: 'locus-info',
            function: 'updateMediaShares',
          },
          EVENTS.LOCUS_INFO_UPDATE_MEDIA_SHARES,
          {
            current: initialMediaShares,
            previous: initialMediaShares,
            forceUpdate: true,
          }
        );
      });

      it('should not emit LOCUS_INFO_UPDATE_MEDIA_SHARES if mediaShares do not change and forceUpdate is false', () => {
        const initialMediaShares = {audio: true, video: false};
        locusInfo.mediaShares = initialMediaShares;

        // Call the function with the same mediaShares and forceUpdate = false
        locusInfo.updateMediaShares(initialMediaShares);

        // Assert that MediaSharesUtils.getMediaShares was not called
        assert.notCalled(getMediaSharesSpy);

        // Assert that emitScoped was not called
        assert.notCalled(locusInfo.emitScoped);
      });

      it('should update internal state correctly when mediaShares are updated', () => {
        const initialMediaShares = {audio: true, video: false};
        const newMediaShares = {audio: false, video: true};

        locusInfo.mediaShares = initialMediaShares;
        locusInfo.parsedLocus = {mediaShares: null};

        const parsedMediaShares = {
          current: newMediaShares,
          previous: initialMediaShares,
        };

        getMediaSharesSpy.returns(parsedMediaShares);

        // Call the function
        locusInfo.updateMediaShares(newMediaShares);

        // Assert that the internal state was updated correctly
        assert.deepEqual(locusInfo.parsedLocus.mediaShares, newMediaShares);
        assert.deepEqual(locusInfo.mediaShares, newMediaShares);
      });
    });

    describe('#updateEmbeddedApps()', () => {
      const newEmbeddedApps = [
        {
          url: 'https://hecate-b.wbx2.com/apps/api/v1/locus/7a4994a7',
          sequence: 138849877016800000,
          appId:
            'Y2lzY29zcGFyazovL3VzL0FQUExJQ0FUSU9OLzQxODc1MGQ0LTM3ZDctNGY2MC1hOWE3LWEwZTE1NDFhNjRkNg',
          instanceInfo: {
            appInstanceUrl:
              'https://webex.sli.do/participant/event/mFKKjcYxzx9h31eyWgngFS?clusterId=eu1',
            externalAppInstanceUrl: '',
            title: 'Active session',
          },
          state: 'STARTED',
          lastModified: '2022-10-13T21:01:41.680Z',
        },
      ];

      it('properly updates the meeting embeddedApps', () => {
        const prev = mockMeeting.embeddedApps;

        locusInfo.updateEmbeddedApps(newEmbeddedApps);

        assert.notEqual(mockMeeting.embeddedApps, prev);
        assert.isNotNull(mockMeeting.embeddedApps?.[0].type);
      });

      it("does not emit EMBEDDED_APPS_UPDATED when apps didn't change", () => {
        locusInfo.updateEmbeddedApps(newEmbeddedApps);

        locusInfo.emitScoped = sinon.stub();

        const clonedApps = cloneDeep(newEmbeddedApps);

        locusInfo.updateEmbeddedApps(clonedApps);

        assert.notCalled(locusInfo.emitScoped);
      });

      it('emits EMBEDDED_APPS_UPDATED when apps changed', () => {
        locusInfo.updateEmbeddedApps(newEmbeddedApps);

        locusInfo.emitScoped = sinon.stub();

        const clonedApps = cloneDeep(newEmbeddedApps);

        clonedApps[0].state = 'STOPPED';
        const expectedApps = EmbeddedAppsUtils.parse(clonedApps);

        locusInfo.updateEmbeddedApps(clonedApps);

        assert.calledWith(
          locusInfo.emitScoped,
          {
            file: 'locus-info',
            function: 'updateEmbeddedApps',
          },
          LOCUSINFO.EVENTS.EMBEDDED_APPS_UPDATED,
          expectedApps
        );
      });
    });

    describe('#createHashTreeParser', () => {
      let HashTreeParserStub;

      beforeEach(() => {
        HashTreeParserStub = sinon.stub(HashTreeParserModule, 'default').returns({
          initializeFromMessage: sinon.stub().resolves(),
          initializeFromGetLociResponse: sinon.stub().resolves(),
          state: 'active',
          stop: sinon.stub(),
          handleMessage: sinon.stub(),
        });
      });

      const setupParserViaInitialSetup = async (locusUrl = 'http://locus-url-A.com') => {
        await locusInfo.initialSetup({
          trigger: 'locus-message',
          hashTreeMessage: {
            locusUrl,
            locusStateElements: [
              {
                htMeta: {elementId: {type: 'Metadata'}},
                data: {visibleDataSets: [{name: 'dataset1', url: 'test-url'}]},
              },
            ],
            dataSets: [{name: 'dataset1', url: 'test-url'}],
          },
        });
      };

      it('should stop existing active parsers when creating a new one', async () => {
        await setupParserViaInitialSetup('http://locus-url-A.com');

        const firstParser = locusInfo.hashTreeParsers.get('http://locus-url-A.com').parser;

        await setupParserViaInitialSetup('http://locus-url-B.com');

        assert.calledOnce(firstParser.stop);
      });

      it('should set replacedAt on existing entries when replacedAt is provided', async () => {
        await setupParserViaInitialSetup('http://locus-url-A.com');

        // Call createHashTreeParser with replacedAt via parse -> handleHashTreeParserSwitch
        // which calls createHashTreeParser with replacedAt from the self element
        locusInfo.webex.internal.device.url = 'http://device-url.com';
        const message = {
          locusUrl: 'http://locus-url-B.com',
          locusStateElements: [
            {
              htMeta: {elementId: {type: 'Metadata'}},
              data: {visibleDataSets: [{name: 'dataset1', url: 'test-url'}]},
            },
            {
              htMeta: {elementId: {type: 'Self'}},
              data: {
                devices: [
                  {
                    url: 'http://device-url.com',
                    replaces: [
                      {locusUrl: 'http://locus-url-A.com', replacedAt: '2026-01-01T00:00:00Z'},
                    ],
                  },
                ],
              },
            },
          ],
          dataSets: [{name: 'dataset1', url: 'test-url'}],
        };

        locusInfo.parse(mockMeeting, {
          eventType: LOCUSEVENT.HASH_TREE_DATA_UPDATED,
          stateElementsMessage: message,
        });

        assert.equal(
          locusInfo.hashTreeParsers.get('http://locus-url-A.com').replacedAt,
          '2026-01-01T00:00:00Z'
        );
      });

      it('should not set replacedAt on existing entries when replacedAt is not provided', async () => {
        await setupParserViaInitialSetup('http://locus-url-A.com');

        await setupParserViaInitialSetup('http://locus-url-B.com');

        assert.isUndefined(locusInfo.hashTreeParsers.get('http://locus-url-A.com').replacedAt);
      });

      it('should store the new parser in hashTreeParsers map with the correct locusUrl key', async () => {
        await setupParserViaInitialSetup('http://locus-url-A.com');

        assert.isTrue(locusInfo.hashTreeParsers.has('http://locus-url-A.com'));
        assert.isDefined(locusInfo.hashTreeParsers.get('http://locus-url-A.com').parser);
      });

      it('should clear hashTreeObjectId2ParticipantId when creating a new parser', async () => {
        await setupParserViaInitialSetup('http://locus-url-A.com');
        locusInfo.hashTreeObjectId2ParticipantId.set(1, 'participant-1');

        await setupParserViaInitialSetup('http://locus-url-B.com');

        assert.equal(locusInfo.hashTreeObjectId2ParticipantId.size, 0);
      });

      it('should not stop already stopped parsers', async () => {
        await setupParserViaInitialSetup('http://locus-url-A.com');
        const firstParser = locusInfo.hashTreeParsers.get('http://locus-url-A.com').parser;
        firstParser.state = 'stopped';

        await setupParserViaInitialSetup('http://locus-url-B.com');

        assert.notCalled(firstParser.stop);
      });
    });

    describe('#handleHashTreeParserSwitch', () => {
      const deviceUrl = 'http://device-url.com';
      const locusUrlA = 'http://locus-url-A.com';
      const locusUrlB = 'http://locus-url-B.com';

      let HashTreeParserStub;

      const createMockParser = (state = 'active') => ({
        state,
        stop: sinon.stub(),
        resumeFromMessage: sinon.stub(),
        handleMessage: sinon.stub(),
      });

      const createSelfElementWithReplaces = (replacedLocusUrl, replacedAt) => ({
        htMeta: {elementId: {type: 'Self'}},
        data: {
          deviceUrl,
          devices: [{url: deviceUrl, replaces: [{locusUrl: replacedLocusUrl, replacedAt}]}],
        },
      });

      const createMetadataElement = () => ({
        htMeta: {elementId: {type: 'Metadata'}},
        data: {visibleDataSets: [{name: 'dataset1', url: 'test-url'}]},
      });

      beforeEach(() => {
        locusInfo.webex.internal.device.url = deviceUrl;
        HashTreeParserStub = sinon
          .stub(HashTreeParserModule, 'default')
          .returns(createMockParser());
      });

      it('should create a new parser when no entry exists for locusUrl and metadata has visibleDataSets', () => {
        // set up an existing parser for a different url
        locusInfo.hashTreeParsers.set(locusUrlA, {
          parser: createMockParser(),
          initializedFromHashTree: true,
        });

        const message = {
          locusUrl: locusUrlB,
          locusStateElements: [createMetadataElement()],
          dataSets: [{name: 'dataset1', url: 'test-url'}],
        };

        locusInfo.parse(mockMeeting, {
          eventType: LOCUSEVENT.HASH_TREE_DATA_UPDATED,
          stateElementsMessage: message,
        });

        assert.isTrue(locusInfo.hashTreeParsers.has(locusUrlB));
      });

      it('should return true when no entry exists even if no metadata is available', () => {
        locusInfo.hashTreeParsers.set(locusUrlA, {
          parser: createMockParser(),
          initializedFromHashTree: true,
        });
        const parserA = locusInfo.hashTreeParsers.get(locusUrlA).parser;

        const message = {
          locusUrl: locusUrlB,
          locusStateElements: [],
          dataSets: [],
        };

        locusInfo.parse(mockMeeting, {
          eventType: LOCUSEVENT.HASH_TREE_DATA_UPDATED,
          stateElementsMessage: message,
        });

        // no new parser created since no metadata
        assert.isFalse(locusInfo.hashTreeParsers.has(locusUrlB));
        // the existing parser's handleMessage should NOT have been called
        assert.notCalled(parserA.handleMessage);
      });

      it('should resume a stopped parser when replaces info is newer', () => {
        const parserA = createMockParser('stopped');
        const parserB = createMockParser('active');
        locusInfo.hashTreeParsers.set(locusUrlA, {
          parser: parserA,
          replacedAt: '2026-01-01T00:00:00Z',
          initializedFromHashTree: true,
        });
        locusInfo.hashTreeParsers.set(locusUrlB, {parser: parserB, initializedFromHashTree: true});

        const message = {
          locusUrl: locusUrlA,
          locusStateElements: [
            createSelfElementWithReplaces(locusUrlB, '2026-02-01T00:00:00Z'),
            createMetadataElement(),
          ],
          dataSets: [{name: 'dataset1', url: 'test-url'}],
        };

        locusInfo.parse(mockMeeting, {
          eventType: LOCUSEVENT.HASH_TREE_DATA_UPDATED,
          stateElementsMessage: message,
        });

        assert.calledOnce(parserA.resumeFromMessage);
        assert.calledOnce(parserB.stop);
      });

      it('should not resume a stopped parser when replaces info is not newer', () => {
        const parserA = createMockParser('stopped');
        const parserB = createMockParser('active');
        locusInfo.hashTreeParsers.set(locusUrlA, {
          parser: parserA,
          replacedAt: '2026-03-01T00:00:00Z',
          initializedFromHashTree: true,
        });
        locusInfo.hashTreeParsers.set(locusUrlB, {parser: parserB, initializedFromHashTree: true});

        const message = {
          locusUrl: locusUrlA,
          locusStateElements: [createSelfElementWithReplaces(locusUrlB, '2026-01-01T00:00:00Z')],
          dataSets: [{name: 'dataset1', url: 'test-url'}],
        };

        locusInfo.parse(mockMeeting, {
          eventType: LOCUSEVENT.HASH_TREE_DATA_UPDATED,
          stateElementsMessage: message,
        });

        assert.notCalled(parserA.resumeFromMessage);
        assert.notCalled(parserB.stop);
      });

      it('should return true for a stopped parser with no replaces info', () => {
        const parserA = createMockParser('stopped');
        locusInfo.hashTreeParsers.set(locusUrlA, {parser: parserA, initializedFromHashTree: true});

        const message = {
          locusUrl: locusUrlA,
          locusStateElements: [],
          dataSets: [],
        };

        locusInfo.parse(mockMeeting, {
          eventType: LOCUSEVENT.HASH_TREE_DATA_UPDATED,
          stateElementsMessage: message,
        });

        assert.notCalled(parserA.resumeFromMessage);
        assert.notCalled(parserA.handleMessage);
      });

      it('should return false when the entry exists and parser is active', () => {
        const parserA = createMockParser('active');
        locusInfo.hashTreeParsers.set(locusUrlA, {parser: parserA, initializedFromHashTree: true});

        const message = {
          locusUrl: locusUrlA,
          locusStateElements: [],
          dataSets: [],
        };

        locusInfo.parse(mockMeeting, {
          eventType: LOCUSEVENT.HASH_TREE_DATA_UPDATED,
          stateElementsMessage: message,
        });

        assert.calledOnceWithExactly(parserA.handleMessage, message);
      });

      it('should pass replacedAt from replaces to createHashTreeParser when creating a new parser', () => {
        locusInfo.hashTreeParsers.set(locusUrlA, {
          parser: createMockParser(),
          initializedFromHashTree: true,
        });

        const message = {
          locusUrl: locusUrlB,
          locusStateElements: [
            createMetadataElement(),
            createSelfElementWithReplaces(locusUrlA, '2026-05-01T00:00:00Z'),
          ],
          dataSets: [{name: 'dataset1', url: 'test-url'}],
        };

        locusInfo.parse(mockMeeting, {
          eventType: LOCUSEVENT.HASH_TREE_DATA_UPDATED,
          stateElementsMessage: message,
        });

        assert.isTrue(locusInfo.hashTreeParsers.has(locusUrlB));
        assert.equal(locusInfo.hashTreeParsers.get(locusUrlA).replacedAt, '2026-05-01T00:00:00Z');
      });
    });

    describe('#handleHashTreeMessage', () => {
      it('should call handleHashTreeParserSwitch and not call handleMessage if parser was switched', () => {
        const locusUrlA = 'http://locus-url-A.com';
        const locusUrlB = 'http://locus-url-B.com';
        const parserA = {
          state: 'stopped',
          handleMessage: sinon.stub(),
          resume: sinon.stub(),
          stop: sinon.stub(),
        };
        locusInfo.hashTreeParsers.set(locusUrlA, {parser: parserA, initializedFromHashTree: true});

        // message for a stopped parser without replaces -> handleHashTreeParserSwitch returns true
        const message = {
          locusUrl: locusUrlA,
          locusStateElements: [],
          dataSets: [],
        };

        locusInfo.parse(mockMeeting, {
          eventType: LOCUSEVENT.HASH_TREE_DATA_UPDATED,
          stateElementsMessage: message,
        });

        assert.notCalled(parserA.handleMessage);
      });

      it('should call handleMessage on the correct parser when no switch occurs', () => {
        const locusUrlA = 'http://locus-url-A.com';
        const parserA = {state: 'active', handleMessage: sinon.stub()};
        locusInfo.hashTreeParsers.set(locusUrlA, {parser: parserA, initializedFromHashTree: true});

        const message = {
          locusUrl: locusUrlA,
          locusStateElements: [],
          dataSets: [],
        };

        locusInfo.parse(mockMeeting, {
          eventType: LOCUSEVENT.HASH_TREE_DATA_UPDATED,
          stateElementsMessage: message,
        });

        assert.calledOnceWithExactly(parserA.handleMessage, message);
      });

      it('should send mismatch metric when eventType is not HASH_TREE_DATA_UPDATED', () => {
        const locusUrlA = 'http://locus-url-A.com';
        const parserA = {state: 'active', handleMessage: sinon.stub()};
        locusInfo.hashTreeParsers.set(locusUrlA, {parser: parserA, initializedFromHashTree: true});

        locusInfo.parse(mockMeeting, {
          eventType: LOCUSEVENT.SELF_CHANGED,
          stateElementsMessage: {locusUrl: locusUrlA, locusStateElements: [], dataSets: []},
        });

        assert.calledOnceWithExactly(
          sendBehavioralMetricStub,
          'js_sdk_locus_classic_vs_hash_tree_mismatch',
          {
            correlationId: mockMeeting.correlationId,
            message: `got ${LOCUSEVENT.SELF_CHANGED}, expected ${LOCUSEVENT.HASH_TREE_DATA_UPDATED}`,
          }
        );
        assert.notCalled(parserA.handleMessage);
      });
    });

    describe('#sendClassicVsHashTreeMismatchMetric', () => {
      it('should send the metric when called for the first time', () => {
        locusInfo.sendClassicVsHashTreeMismatchMetric(mockMeeting, 'some mismatch');

        assert.calledOnceWithExactly(
          sendBehavioralMetricStub,
          'js_sdk_locus_classic_vs_hash_tree_mismatch',
          {
            correlationId: mockMeeting.correlationId,
            message: 'some mismatch',
          }
        );
      });

      it('should send the metric up to 5 times and stop after that', () => {
        for (let i = 0; i < 7; i += 1) {
          locusInfo.sendClassicVsHashTreeMismatchMetric(mockMeeting, `mismatch ${i}`);
        }

        assert.callCount(sendBehavioralMetricStub, 5);
        assert.equal(locusInfo.classicVsHashTreeMismatchMetricCounter, 5);
      });
    });

    describe('#handleLocusAPIResponse', () => {
      it('calls handleLocusDelta when we are not using hash trees', () => {
        const fakeLocus = {eventType: LOCUSEVENT.DIFFERENCE};

        sinon.stub(locusInfo, 'handleLocusDelta');

        locusInfo.handleLocusAPIResponse(mockMeeting, {locus: fakeLocus});

        assert.calledWith(locusInfo.handleLocusDelta, fakeLocus, mockMeeting);
      });
      it('calls hash tree parser when we are using hash trees', () => {
        const fakeLocus = {eventType: LOCUSEVENT.DIFFERENCE, url: 'http://locus-url.com'};
        const fakeDataSets = [{name: 'dataset1', url: 'http://test.com'}];
        const responseBody = {locus: fakeLocus, dataSets: fakeDataSets};

        // Create a mock hash tree parser
        const mockHashTreeParser = {
          handleLocusUpdate: sinon.stub(),
        };
        locusInfo.hashTreeParsers.set(fakeLocus.url, {
          parser: mockHashTreeParser,
          initializedFromHashTree: true,
        });

        sinon.stub(locusInfo, 'onDeltaLocus');

        locusInfo.handleLocusAPIResponse(mockMeeting, responseBody);

        assert.calledOnceWithExactly(mockHashTreeParser.handleLocusUpdate, responseBody);
      });

      it('should handle unwrapped LocusDTO (without locus wrapper) when hash tree parser exists', () => {
        const fakeLocus = {url: 'http://locus-url.com', fullState: {state: 'ACTIVE'}};
        const mockHashTreeParser = {handleLocusUpdate: sinon.stub()};
        locusInfo.hashTreeParsers.set(fakeLocus.url, {
          parser: mockHashTreeParser,
          initializedFromHashTree: true,
        });

        locusInfo.handleLocusAPIResponse(mockMeeting, fakeLocus);

        assert.calledOnceWithExactly(mockHashTreeParser.handleLocusUpdate, {locus: fakeLocus});
      });

      it('should handle unwrapped LocusDTO in classic mode (no hash tree parser)', () => {
        const fakeLocus = {url: 'http://locus-url.com', fullState: {state: 'ACTIVE'}};
        sinon.stub(locusInfo, 'handleLocusDelta');

        locusInfo.handleLocusAPIResponse(mockMeeting, fakeLocus);

        assert.calledOnceWithExactly(locusInfo.handleLocusDelta, fakeLocus, mockMeeting);
      });

      it('should send mismatch metric in classic mode when wrapped response has dataSets', () => {
        const fakeLocus = {url: 'http://locus-url.com'};
        sinon.stub(locusInfo, 'handleLocusDelta');

        locusInfo.handleLocusAPIResponse(mockMeeting, {
          locus: fakeLocus,
          dataSets: [{name: 'dataset1', url: 'test-url'}],
        });

        assert.calledOnceWithExactly(
          sendBehavioralMetricStub,
          'js_sdk_locus_classic_vs_hash_tree_mismatch',
          {
            correlationId: mockMeeting.correlationId,
            message: 'unexpected hash tree dataSets in API response',
          }
        );
        assert.calledOnce(locusInfo.handleLocusDelta);
      });

      describe('parser switch via API response', () => {
        const deviceUrl = 'http://device-url.com';
        const locusUrlA = 'http://locus-url-A.com';
        const locusUrlB = 'http://locus-url-B.com';

        let HashTreeParserStub;

        const createMockApiParser = (state = 'active') => ({
          state,
          stop: sinon.stub(),
          resumeFromApiResponse: sinon.stub(),
          handleLocusUpdate: sinon.stub(),
          initializeFromGetLociResponse: sinon.stub(),
        });

        const createLocusWithReplaces = (url, replacedLocusUrl, replacedAt) => ({
          url,
          self: {
            devices: [{url: deviceUrl, replaces: [{locusUrl: replacedLocusUrl, replacedAt}]}],
          },
        });

        const createLocusWithoutReplaces = (url) => ({
          url,
          self: {devices: [{url: deviceUrl}]},
        });

        beforeEach(() => {
          locusInfo.webex.internal.device.url = deviceUrl;
          HashTreeParserStub = sinon
            .stub(HashTreeParserModule, 'default')
            .returns(createMockApiParser());
        });

        it('should create a new parser and initialize it when no entry exists for the locusUrl', () => {
          // existing parser for a different url so hashTreeParsers.size > 0
          locusInfo.hashTreeParsers.set(locusUrlA, {
            parser: createMockApiParser(),
            initializedFromHashTree: true,
          });

          const locus = createLocusWithReplaces(locusUrlB, locusUrlA, '2026-01-01T00:00:00Z');
          sinon.stub(locusInfo, 'handleLocusDelta');

          locusInfo.handleLocusAPIResponse(mockMeeting, {locus});

          assert.isTrue(locusInfo.hashTreeParsers.has(locusUrlB));
          const newEntry = locusInfo.hashTreeParsers.get(locusUrlB);
          assert.isFalse(newEntry.initializedFromHashTree);

          // the stub returns the mock, so initializeFromGetLociResponse should be called on it
          const createdParser = HashTreeParserStub.returnValues[0];
          assert.calledOnceWithExactly(createdParser.initializeFromGetLociResponse, locus);
          assert.notCalled(locusInfo.handleLocusDelta);
        });

        it('should reactivate a stopped parser when replaces info is newer', () => {
          const parserA = createMockApiParser('stopped');
          const parserB = createMockApiParser('active');
          locusInfo.hashTreeParsers.set(locusUrlA, {
            parser: parserA,
            replacedAt: '2026-01-01T00:00:00Z',
            initializedFromHashTree: true,
          });
          locusInfo.hashTreeParsers.set(locusUrlB, {
            parser: parserB,
            initializedFromHashTree: true,
          });

          const locus = createLocusWithReplaces(locusUrlA, locusUrlB, '2026-02-01T00:00:00Z');

          locusInfo.handleLocusAPIResponse(mockMeeting, {locus});

          assert.calledOnce(parserA.resumeFromApiResponse);
          assert.calledWithExactly(parserA.resumeFromApiResponse, locus);
          assert.calledOnce(parserB.stop);
          assert.equal(locusInfo.hashTreeParsers.get(locusUrlB).replacedAt, '2026-02-01T00:00:00Z');
          assert.isFalse(locusInfo.hashTreeParsers.get(locusUrlA).initializedFromHashTree);
        });

        it('should not reactivate a stopped parser when replaces info is not newer', () => {
          const parserA = createMockApiParser('stopped');
          const parserB = createMockApiParser('active');
          locusInfo.hashTreeParsers.set(locusUrlA, {
            parser: parserA,
            replacedAt: '2026-03-01T00:00:00Z',
            initializedFromHashTree: true,
          });
          locusInfo.hashTreeParsers.set(locusUrlB, {
            parser: parserB,
            initializedFromHashTree: true,
          });

          const locus = createLocusWithReplaces(locusUrlA, locusUrlB, '2026-01-01T00:00:00Z');

          locusInfo.handleLocusAPIResponse(mockMeeting, {locus});

          assert.notCalled(parserA.resumeFromApiResponse);
          assert.notCalled(parserB.stop);
        });

        it('should not reactivate a stopped parser when no replaces info is available', () => {
          const parserA = createMockApiParser('stopped');
          locusInfo.hashTreeParsers.set(locusUrlA, {
            parser: parserA,
            initializedFromHashTree: true,
          });

          const locus = createLocusWithoutReplaces(locusUrlA);

          locusInfo.handleLocusAPIResponse(mockMeeting, {locus});

          assert.notCalled(parserA.resumeFromApiResponse);
        });
      });
    });

    describe('#syncAllHashTreeDatasets', () => {
      it('should call syncAllDatasets on each parser that has an entry', async () => {
        const parser1 = {syncAllDatasets: sinon.stub().resolves()};
        const parser2 = {syncAllDatasets: sinon.stub().resolves()};
        locusInfo.hashTreeParsers.set('url1', {parser: parser1});
        locusInfo.hashTreeParsers.set('url2', {parser: parser2});

        await locusInfo.syncAllHashTreeDatasets();

        assert.calledOnce(parser1.syncAllDatasets);
        assert.calledOnce(parser2.syncAllDatasets);
      });

      it('should skip parser entries without a parser object', async () => {
        const parser1 = {syncAllDatasets: sinon.stub().resolves()};
        locusInfo.hashTreeParsers.set('url1', {parser: parser1});
        locusInfo.hashTreeParsers.set('url2', {parser: undefined});

        await locusInfo.syncAllHashTreeDatasets();

        assert.calledOnce(parser1.syncAllDatasets);
      });

      it('should forward options to each parser syncAllDatasets', async () => {
        const parser1 = {syncAllDatasets: sinon.stub().resolves()};
        const parser2 = {syncAllDatasets: sinon.stub().resolves()};
        locusInfo.hashTreeParsers.set('url1', {parser: parser1});
        locusInfo.hashTreeParsers.set('url2', {parser: parser2});

        await locusInfo.syncAllHashTreeDatasets({onlyLLM: true});

        assert.calledOnceWithExactly(parser1.syncAllDatasets, {onlyLLM: true});
        assert.calledOnceWithExactly(parser2.syncAllDatasets, {onlyLLM: true});
      });

      it('should await each parsers syncAllDatasets sequentially', async () => {
        const callOrder = [];
        const parser1 = {
          syncAllDatasets: sinon.stub().callsFake(() => {
            callOrder.push('start1');

            return new Promise((resolve) => {
              setTimeout(() => {
                callOrder.push('end1');
                resolve();
              }, 100);
            });
          }),
        };
        const parser2 = {
          syncAllDatasets: sinon.stub().callsFake(() => {
            callOrder.push('start2');

            return Promise.resolve();
          }),
        };
        locusInfo.hashTreeParsers.set('url1', {parser: parser1});
        locusInfo.hashTreeParsers.set('url2', {parser: parser2});

        const clock = sinon.useFakeTimers();
        const promise = locusInfo.syncAllHashTreeDatasets();
        // parser1 started but parser2 not yet
        assert.deepEqual(callOrder, ['start1']);

        await clock.tickAsync(100);
        await promise;
        // parser1 finished, then parser2 started and finished
        assert.deepEqual(callOrder, ['start1', 'end1', 'start2']);
        clock.restore();
      });
    });

    describe('#LocusDeltaEvents', () => {
      const fakeMeeting = 'fakeMeeting';
      let sandbox = null;
      let locusParser = null;
      let fakeLocus = null;

      beforeEach(() => {
        locusParser = locusInfo.locusParser;
        sandbox = sinon.createSandbox();

        fakeLocus = {
          meeting: true,
          participants: [],
          url: 'newLocusUrl',
          syncUrl: 'newSyncUrl',
        };
      });

      afterEach(() => {
        sandbox.restore();
        sandbox = null;
      });

      it('handles locus delta events', () => {
        sandbox.stub(locusInfo, 'handleLocusDelta');

        const data = {
          eventType: LOCUSEVENT.DIFFERENCE,
          locus: fakeLocus,
        };

        locusInfo.parse(fakeMeeting, data);

        assert.calledWith(locusInfo.handleLocusDelta, fakeLocus, fakeMeeting);
      });

      it('should queue delta event with internal locus parser', () => {
        sandbox.stub(locusParser, 'onDeltaEvent');

        const data = {
          eventType: LOCUSEVENT.DIFFERENCE,
          locus: fakeLocus,
        };

        locusInfo.parse(fakeMeeting, data);

        // queues locus delta event
        assert.calledWith(locusParser.onDeltaEvent, fakeLocus);
      });

      it('should assign a function to onDeltaAction', () => {
        sandbox.stub(locusParser, 'onDeltaEvent');
        assert.isNull(locusParser.onDeltaAction);

        locusInfo.handleLocusDelta(fakeLocus, fakeMeeting);

        assert.isFunction(locusParser.onDeltaAction);
      });

      it('#updateLocusInfo invokes updateLocusUrl before updateMeetingInfo', () => {
        const callOrder = [];
        sinon.stub(locusInfo, 'updateControls');
        sinon.stub(locusInfo, 'updateConversationUrl');
        sinon.stub(locusInfo, 'updateCreated');
        sinon.stub(locusInfo, 'updateFullState');
        sinon.stub(locusInfo, 'updateHostInfo');
        sinon.stub(locusInfo, 'updateMeetingInfo').callsFake(() => {
          callOrder.push('updateMeetingInfo');
        });
        sinon.stub(locusInfo, 'updateMediaShares');
        sinon.stub(locusInfo, 'updateReplaces');
        sinon.stub(locusInfo, 'updateSelf');
        sinon.stub(locusInfo, 'updateLocusUrl').callsFake(() => {
          callOrder.push('updateLocusUrl');
        });
        sinon.stub(locusInfo, 'updateAclUrl');
        sinon.stub(locusInfo, 'updateBasequence');
        sinon.stub(locusInfo, 'updateSequence');
        sinon.stub(locusInfo, 'updateEmbeddedApps');
        sinon.stub(locusInfo, 'updateLinks');
        sinon.stub(locusInfo, 'compareAndUpdate');

        locusInfo.updateLocusInfo(locus);

        // Ensure updateLocusUrl is called before updateMeetingInfo if both are called
        assert.deepEqual(callOrder, ['updateLocusUrl', 'updateMeetingInfo']);
      });

      it('#updateLocusInfo ignores locus when isSelfMovedOrBreakoutEnded returns true', () => {
        const newLocus = {self: {state: 'JOINED'}};

        sinon.stub(MeetingsUtil, 'isSelfMovedOrBreakoutEnded').returns(true);

        locusInfo.updateControls = sinon.stub();
        locusInfo.updateFullState = sinon.stub();
        locusInfo.updateSelf = sinon.stub();

        locusInfo.updateLocusInfo(newLocus);

        assert.calledOnceWithExactly(MeetingsUtil.isSelfMovedOrBreakoutEnded, newLocus);
        assert.notCalled(locusInfo.updateControls);
        assert.notCalled(locusInfo.updateFullState);
        assert.notCalled(locusInfo.updateSelf);

        MeetingsUtil.isSelfMovedOrBreakoutEnded.restore();
      });

      it('#updateLocusInfo puts the Locus DTO top level properties at the right place in LocusInfo class', () => {
        // this test verifies that the top-level properties of Locus DTO are copied
        // into LocusInfo class and set as top level properties too
        // this is important, because the code handling Locus hash trees relies on it, see updateFromHashTree()
        const info = {id: 'info id'};
        const fullState = {id: 'fullState id'};
        const links = {services: {id: 'service links'}, resources: {id: 'resource links'}};
        const self = {id: 'self id'};
        const mediaShares = [{id: 'fake media share'}];

        sinon.stub(SelfUtils, 'getSelves').returns({
          current: {},
          previous: {},
          updates: {},
        });

        const newLocus = {
          info,
          fullState,
          links,
          self,
          mediaShares,
        };

        locusInfo.updateLocusInfo(newLocus);

        assert.deepEqual(locusInfo.info, newLocus.info);
        assert.deepEqual(locusInfo.fullState, newLocus.fullState);
        assert.deepEqual(locusInfo.links, newLocus.links);
        assert.deepEqual(locusInfo.self, newLocus.self);
        assert.deepEqual(locusInfo.mediaShares, newLocus.mediaShares);
      });

      it('onFullLocus() updates the working-copy of locus parser', () => {
        const eventType = 'fakeEvent';

        sandbox.stub(locusInfo, 'updateLocusInfo');
        sandbox.stub(locusInfo, 'updateParticipants');
        sandbox.stub(locusInfo, 'isMeetingActive');
        sandbox.stub(locusInfo, 'handleOneOnOneEvent');
        sandbox.stub(locusParser, 'isNewFullLocus').returns(true);

        locusInfo.onFullLocus('test', fakeLocus, eventType);

        assert.equal(fakeLocus, locusParser.workingCopy);
      });

      it('onFullLocus() does not do anything if the incoming full locus DTO is old', () => {
        const eventType = 'fakeEvent';

        locusParser.workingCopy = {};

        const oldWorkingCopy = locusParser.workingCopy;

        const spies = [
          sandbox.stub(locusInfo, 'updateLocusInfo'),
          sandbox.stub(locusInfo, 'updateParticipants'),
          sandbox.stub(locusInfo, 'isMeetingActive'),
          sandbox.stub(locusInfo, 'handleOneOnOneEvent'),
        ];

        sandbox.stub(locusParser, 'isNewFullLocus').returns(false);

        locusInfo.onFullLocus('test', fakeLocus, eventType);

        spies.forEach((spy) => {
          assert.notCalled(spy);
        });

        assert.equal(oldWorkingCopy, locusParser.workingCopy);
      });

      it('onDeltaAction applies locus delta data to meeting', () => {
        const action = 'fake action';
        const parsedLoci = 'fake loci';

        sandbox.stub(locusParser, 'onDeltaEvent');
        locusInfo.handleLocusDelta(fakeLocus, fakeMeeting);
        sandbox.spy(locusInfo, 'applyLocusDeltaData');

        locusParser.onDeltaAction(action, parsedLoci);

        assert.calledWith(locusInfo.applyLocusDeltaData, action, parsedLoci, fakeMeeting);
      });

      it('catches errors thrown by onDeltaAction and is able to process next Locus delta', () => {
        const fakeLocusDelta = {
          sequence: {
            rangeStart: 0,
            rangeEnd: 0,
          },
        };
        locusInfo.locusParser.workingCopy = {
          sequence: {
            rangeStart: 0,
            rangeEnd: 0,
          },
        };
        const testMeeting = {locusInfo: {onDeltaLocus: sinon.stub()}};

        locusParser.onDeltaAction = sandbox
          .stub()
          .onCall(0)
          .callsFake(() => {
            throw new Error('fake error');
          });

        // simulate first locus delta coming - it will trigger an error thrown by onDeltaAction
        locusInfo.handleLocusDelta(fakeLocusDelta, testMeeting);

        // simulate a second locus delta coming - it should be processed without errors
        locusInfo.handleLocusDelta(fakeLocusDelta, testMeeting);
      });

      it('applyLocusDeltaData handles USE_INCOMING action correctly', () => {
        const {USE_INCOMING} = LocusDeltaParser.loci;
        const meeting = {
          locusInfo: {
            onDeltaLocus: sandbox.stub(),
          },
        };

        locusInfo.applyLocusDeltaData(USE_INCOMING, fakeLocus, meeting);

        assert.calledWith(meeting.locusInfo.onDeltaLocus, fakeLocus);
      });

      it('applyLocusDeltaData gets delta locus on DESYNC action if we have a syncUrl', () => {
        const {DESYNC} = LocusDeltaParser.loci;
        const fakeDeltaLocus = {baseSequence: {}, id: 'fake delta locus'};
        const meeting = {
          meetingRequest: {
            getLocusDTO: sandbox.stub().resolves({body: fakeDeltaLocus}),
          },
          locusInfo: {
            handleLocusDelta: sandbox.stub(),
          },
          locusUrl: 'oldLocusUrl',
        };

        locusInfo.locusParser.workingCopy = {
          syncUrl: 'oldSyncUrl',
        };

        // Since we have a promise inside a function we want to test that's not returned,
        // we will wait and stub it's last function to resolve this waiting promise.
        // Also ensures .handleLocusDelta() is called before .resume()
        return new Promise((resolve) => {
          locusInfo.locusParser.resume = sandbox.stub().callsFake(() => resolve());
          locusInfo.applyLocusDeltaData(DESYNC, fakeLocus, meeting);
        }).then(() => {
          assert.calledOnceWithExactly(meeting.meetingRequest.getLocusDTO, {url: 'oldSyncUrl'});

          assert.calledOnceWithExactly(meeting.locusInfo.handleLocusDelta, fakeDeltaLocus, meeting);
          assert.calledOnce(locusInfo.locusParser.resume);
        });
      });

      it('applyLocusDeltaData gets delta locus on DESYNC action if we have a syncUrl (empty response body)', () => {
        const {DESYNC} = LocusDeltaParser.loci;
        const meeting = {
          meetingRequest: {
            getLocusDTO: sandbox.stub().resolves({body: {}}),
          },
          locusInfo: {
            handleLocusDelta: sandbox.stub(),
            onFullLocus: sandbox.stub(),
          },
          locusUrl: 'oldLocusUrl',
        };

        locusInfo.locusParser.workingCopy = {
          syncUrl: 'oldSyncUrl',
        };

        // Since we have a promise inside a function we want to test that's not returned,
        // we will wait and stub it's last function to resolve this waiting promise.
        return new Promise((resolve) => {
          locusInfo.locusParser.resume = sandbox.stub().callsFake(() => resolve());
          locusInfo.applyLocusDeltaData(DESYNC, fakeLocus, meeting);
        }).then(() => {
          assert.calledOnceWithExactly(meeting.meetingRequest.getLocusDTO, {url: 'oldSyncUrl'});

          assert.notCalled(meeting.locusInfo.handleLocusDelta);
          assert.notCalled(meeting.locusInfo.onFullLocus);
          assert.calledOnce(locusInfo.locusParser.resume);
        });
      });

      it('applyLocusDeltaData gets full locus on DESYNC action if we do not have a syncUrl', () => {
        const {DESYNC} = LocusDeltaParser.loci;
        const fakeFullLocusDto = {id: 'fake full locus dto'};
        const meeting = {
          meetingRequest: {
            getLocusDTO: sandbox.stub().resolves({body: fakeFullLocusDto}),
          },
          locusInfo: {
            onFullLocus: sandbox.stub(),
          },
          locusUrl: 'oldLocusUrl',
        };

        locusInfo.locusParser.workingCopy = {}; // no syncUrl

        // Since we have a promise inside a function we want to test that's not returned,
        // we will wait and stub it's last function to resolve this waiting promise.
        // Also ensures .onFullLocus() is called before .resume()
        return new Promise((resolve) => {
          locusInfo.locusParser.resume = sandbox.stub().callsFake(() => resolve());
          locusInfo.applyLocusDeltaData(DESYNC, fakeLocus, meeting);
        }).then(() => {
          assert.calledOnceWithExactly(meeting.meetingRequest.getLocusDTO, {url: 'oldLocusUrl'});

          assert.calledOnceWithExactly(
            meeting.locusInfo.onFullLocus,
            'classic Locus sync',
            fakeFullLocusDto
          );
          assert.calledOnce(locusInfo.locusParser.resume);
        });
      });

      it('applyLocusDeltaData handles LOCUS_URL_CHANGED action correctly', () => {
        const {LOCUS_URL_CHANGED} = LocusDeltaParser.loci;
        const fakeFullLocus = {
          url: 'new full loci url',
        };
        const meeting = {
          meetingRequest: {
            getLocusDTO: sandbox.stub().resolves({body: fakeFullLocus}),
          },
          locusInfo: {
            handleLocusDelta: sandbox.stub(),
          },
          locusUrl: 'current BO session locus url',
        };

        locusInfo.locusParser.workingCopy = null;

        locusInfo.applyLocusDeltaData(LOCUS_URL_CHANGED, fakeLocus, meeting);
        assert.calledOnceWithExactly(meeting.meetingRequest.getLocusDTO, {url: fakeLocus.url});
      });

      describe('#sync', () => {
        it('pauses the parser and awaits the Locus sync for classic meetings when canSyncClassicLocus is true', async () => {
          const fakeFullLocusDto = {id: 'fake full locus dto'};
          const meeting = {
            meetingRequest: {
              getLocusDTO: sandbox.stub().resolves({body: fakeFullLocusDto}),
            },
            locusInfo: {
              onFullLocus: sandbox.stub(),
            },
            locusUrl: 'someLocusUrl',
          };

          locusInfo.locusParser.workingCopy = {}; // no syncUrl -> full sync
          sandbox.stub(locusInfo.locusParser, 'pause');
          sandbox.stub(locusInfo.locusParser, 'resume');

          await locusInfo.sync(meeting, {canSyncClassicLocus: true, canSyncHashTree: true});

          assert.calledOnce(locusInfo.locusParser.pause);
          assert.calledOnceWithExactly(meeting.meetingRequest.getLocusDTO, {url: 'someLocusUrl'});
          // sync() must not resolve until the fetched DTO has been applied
          assert.calledOnceWithExactly(
            meeting.locusInfo.onFullLocus,
            'classic Locus sync',
            fakeFullLocusDto
          );
          assert.calledOnce(locusInfo.locusParser.resume);
        });

        it('does nothing for classic meetings when the meeting has no Locus URL', async () => {
          const meeting = {
            meetingRequest: {
              getLocusDTO: sandbox.stub().resolves({body: {}}),
            },
            locusUrl: undefined,
          };

          locusInfo.locusParser.workingCopy = {};
          sandbox.stub(locusInfo.locusParser, 'pause');

          await locusInfo.sync(meeting, {canSyncClassicLocus: true, canSyncHashTree: true});

          assert.notCalled(locusInfo.locusParser.pause);
          assert.notCalled(meeting.meetingRequest.getLocusDTO);
        });

        it('does nothing for classic meetings when canSyncClassicLocus is false', async () => {
          const meeting = {
            meetingRequest: {
              getLocusDTO: sandbox.stub().resolves({body: {}}),
            },
            locusUrl: 'someLocusUrl',
          };

          locusInfo.locusParser.workingCopy = {};
          sandbox.stub(locusInfo.locusParser, 'pause');

          await locusInfo.sync(meeting, {canSyncClassicLocus: false, canSyncHashTree: true});

          assert.notCalled(locusInfo.locusParser.pause);
          assert.notCalled(meeting.meetingRequest.getLocusDTO);
        });

        it('syncs hash tree datasets and never does a classic Locus sync for hash tree based meetings', async () => {
          const parser = {syncAllDatasets: sandbox.stub().resolves()};
          const meeting = {
            meetingRequest: {
              getLocusDTO: sandbox.stub().resolves({body: {}}),
            },
          };

          locusInfo.hashTreeParsers.set('someLocusUrl', {parser});
          sandbox.stub(locusInfo.locusParser, 'pause');

          await locusInfo.sync(meeting, {canSyncClassicLocus: true, canSyncHashTree: true});

          assert.calledOnce(parser.syncAllDatasets);
          assert.notCalled(locusInfo.locusParser.pause);
          assert.notCalled(meeting.meetingRequest.getLocusDTO);
        });

        it('does not sync hash tree datasets when canSyncHashTree is false', async () => {
          const parser = {syncAllDatasets: sandbox.stub().resolves()};
          const meeting = {
            meetingRequest: {
              getLocusDTO: sandbox.stub().resolves({body: {}}),
            },
          };

          locusInfo.hashTreeParsers.set('someLocusUrl', {parser});
          sandbox.stub(locusInfo.locusParser, 'pause');

          await locusInfo.sync(meeting, {canSyncClassicLocus: true, canSyncHashTree: false});

          assert.notCalled(parser.syncAllDatasets);
          assert.notCalled(locusInfo.locusParser.pause);
          assert.notCalled(meeting.meetingRequest.getLocusDTO);
        });

        it('preserves the meeting and rejects when the classic sync fails, so the caller can retry', async () => {
          const fetchError = new Error('transient failure');
          const meeting = {
            meetingRequest: {
              getLocusDTO: sandbox.stub().rejects(fetchError),
            },
            locusInfo: {
              onFullLocus: sandbox.stub(),
            },
            locusUrl: 'someLocusUrl',
          };

          locusInfo.locusParser.workingCopy = {}; // no syncUrl -> full sync
          sandbox.stub(locusInfo.locusParser, 'pause');
          sandbox.stub(locusInfo.locusParser, 'resume');
          sandbox.stub(webex.meetings, 'destroy');

          await assert.isRejected(
            locusInfo.sync(meeting, {canSyncClassicLocus: true, canSyncHashTree: true}),
            fetchError
          );

          // the meeting must not be torn down on a transient reconnection sync failure
          assert.notCalled(webex.meetings.destroy);
          // the parser must still be resumed so it isn't left paused
          assert.calledOnce(locusInfo.locusParser.resume);
        });

        it('destroys the meeting and resolves when the classic sync gets a terminal 403, so the caller does not retry', async () => {
          const fake403Error = new Error('meeting ended');
          fake403Error.statusCode = 403;
          const meeting = {
            correlationId: 'correlationId',
            meetingRequest: {
              getLocusDTO: sandbox.stub().rejects(fake403Error),
            },
            locusInfo: {
              onFullLocus: sandbox.stub(),
            },
            locusUrl: 'someLocusUrl',
          };

          locusInfo.locusParser.workingCopy = {syncUrl: 'deltaSyncUrl'}; // delta sync -> 403 is terminal
          sandbox.stub(locusInfo.locusParser, 'pause');
          sandbox.stub(locusInfo.locusParser, 'resume');
          sandbox.stub(webex.meetings, 'destroy');

          // a terminal 403 means the meeting has ended, so the sync must resolve (not reject),
          // otherwise the reconnection flow would retry indefinitely
          await locusInfo.sync(meeting, {canSyncClassicLocus: true, canSyncHashTree: true});

          assert.calledOnceWithExactly(webex.meetings.destroy, meeting, 'LOCUS_DTO_SYNC_FAILED');
          // meeting was destroyed, so the parser is not resumed
          assert.notCalled(locusInfo.locusParser.resume);
        });

        it('destroys the meeting and resolves when the fallback full sync gets a terminal 403, so the caller does not retry', async () => {
          const fakeDeltaError = new Error('delta failed');
          fakeDeltaError.statusCode = 500;
          const fake403Error = new Error('meeting ended');
          fake403Error.statusCode = 403;
          const getLocusDTO = sandbox.stub();
          getLocusDTO.onCall(0).rejects(fakeDeltaError); // delta sync fails with non-403
          getLocusDTO.onCall(1).rejects(fake403Error); // fallback full sync fails with 403
          const meeting = {
            correlationId: 'correlationId',
            meetingRequest: {
              getLocusDTO,
            },
            locusInfo: {
              onFullLocus: sandbox.stub(),
            },
            locusUrl: 'someLocusUrl',
          };

          locusInfo.locusParser.workingCopy = {syncUrl: 'deltaSyncUrl'}; // delta sync -> fallback to full sync
          sandbox.stub(locusInfo.locusParser, 'pause');
          sandbox.stub(locusInfo.locusParser, 'resume');
          sandbox.stub(webex.meetings, 'destroy');

          // a terminal 403 from the fallback full sync means the meeting has ended, so the sync must
          // resolve (not reject), otherwise the reconnection flow would retry indefinitely
          await locusInfo.sync(meeting, {canSyncClassicLocus: true, canSyncHashTree: true});

          assert.calledTwice(getLocusDTO);
          assert.deepEqual(getLocusDTO.getCalls()[0].args, [{url: 'deltaSyncUrl'}]);
          assert.deepEqual(getLocusDTO.getCalls()[1].args, [{url: 'someLocusUrl'}]);
          assert.calledOnceWithExactly(webex.meetings.destroy, meeting, 'LOCUS_DTO_SYNC_FAILED');
          // meeting was destroyed, so the parser is not resumed
          assert.notCalled(locusInfo.locusParser.resume);
        });

        it('destroys the meeting and resolves when the direct full sync (no delta syncUrl) gets a terminal 403, so the caller does not retry', async () => {
          const fake403Error = new Error('meeting ended');
          fake403Error.statusCode = 403;
          const meeting = {
            correlationId: 'correlationId',
            meetingRequest: {
              getLocusDTO: sandbox.stub().rejects(fake403Error),
            },
            locusInfo: {
              onFullLocus: sandbox.stub(),
            },
            locusUrl: 'someLocusUrl',
          };

          locusInfo.locusParser.workingCopy = {}; // no syncUrl -> direct full sync, 403 is terminal
          sandbox.stub(locusInfo.locusParser, 'pause');
          sandbox.stub(locusInfo.locusParser, 'resume');
          sandbox.stub(webex.meetings, 'destroy');

          // a terminal 403 from the direct full sync means the meeting has ended, so the sync must
          // resolve (not reject), otherwise the reconnection flow would retry indefinitely
          await locusInfo.sync(meeting, {canSyncClassicLocus: true, canSyncHashTree: true});

          assert.calledOnceWithExactly(meeting.meetingRequest.getLocusDTO, {url: 'someLocusUrl'});
          assert.calledOnceWithExactly(webex.meetings.destroy, meeting, 'LOCUS_DTO_SYNC_FAILED');
          // meeting was destroyed, so the parser is not resumed
          assert.notCalled(locusInfo.locusParser.resume);
        });
      });

      describe('#doLocusSync', () => {
        it('resolves without destroying the meeting when the DTO is fetched but applying it fails and destroyOnTransientFailure is true', async () => {
          const fakeFullLocusDto = {id: 'fake full locus dto'};
          const applyError = new Error('failed to apply DTO');
          const meeting = {
            correlationId: 'correlationId',
            meetingRequest: {
              getLocusDTO: sandbox.stub().resolves({body: fakeFullLocusDto}),
            },
            locusInfo: {
              onFullLocus: sandbox.stub().throws(applyError),
            },
            locusUrl: 'someLocusUrl',
          };

          locusInfo.locusParser.workingCopy = {}; // no syncUrl -> full sync
          sandbox.stub(locusInfo.locusParser, 'resume');
          sandbox.stub(webex.meetings, 'destroy');

          // destroyOnTransientFailure defaults to true: a successfully fetched DTO that then fails to
          // apply must not reject or destroy the meeting - doLocusSync just resumes the parser and
          // resolves (the returned promise must not reject)
          await locusInfo.doLocusSync(meeting, false, undefined);

          assert.calledOnceWithExactly(
            meeting.locusInfo.onFullLocus,
            'classic Locus sync',
            fakeFullLocusDto
          );
          assert.notCalled(webex.meetings.destroy);
          assert.calledOnce(locusInfo.locusParser.resume);
        });

        it('resolves (does not reject) when the DTO is fetched but applying it fails even when destroyOnTransientFailure is false, so the sync is not retried indefinitely', async () => {
          const fakeFullLocusDto = {id: 'fake full locus dto'};
          const applyError = new Error('failed to apply DTO');
          const meeting = {
            correlationId: 'correlationId',
            meetingRequest: {
              getLocusDTO: sandbox.stub().resolves({body: fakeFullLocusDto}),
            },
            locusInfo: {
              onFullLocus: sandbox.stub().throws(applyError),
            },
            locusUrl: 'someLocusUrl',
          };

          locusInfo.locusParser.workingCopy = {}; // no syncUrl -> full sync
          sandbox.stub(locusInfo.locusParser, 'resume');
          sandbox.stub(webex.meetings, 'destroy');

          // Even on the caller-driven (reconnection) path (destroyOnTransientFailure: false), an
          // application failure must not reject: retrying would re-fetch and re-apply the same
          // unprocessable DTO, so doLocusSync just resumes the parser and resolves.
          await locusInfo.doLocusSync(meeting, false, undefined, {
            destroyOnTransientFailure: false,
          });

          assert.calledOnceWithExactly(
            meeting.locusInfo.onFullLocus,
            'classic Locus sync',
            fakeFullLocusDto
          );
          assert.notCalled(webex.meetings.destroy);
          assert.calledOnce(locusInfo.locusParser.resume);
        });
      });

      describe('edge cases for sync failing', () => {
        const {DESYNC} = LocusDeltaParser.loci;
        const fakeFullLocusDto = {id: 'fake full locus dto'};
        let meeting;

        beforeEach(() => {
          sinon.stub(locusInfo.locusParser, 'resume');
          sinon.stub(webex.meetings, 'destroy');

          meeting = {
            meetingRequest: {
              getLocusDTO: sandbox.stub(),
            },
            locusInfo: {
              handleLocusDelta: sandbox.stub(),
              onFullLocus: sandbox.stub(),
            },
            locusUrl: 'fullSyncUrl',
          };

          locusInfo.locusParser.workingCopy = {
            syncUrl: 'deltaSyncUrl',
          };
        });

        it('applyLocusDeltaData gets full locus on DESYNC action if we do not have a syncUrl and destroys the meeting if that fails', async () => {
          meeting.meetingRequest.getLocusDTO.rejects(new Error('fake error'));

          locusInfo.locusParser.workingCopy = {}; // no syncUrl

          locusInfo.applyLocusDeltaData(DESYNC, fakeLocus, meeting);

          await testUtils.flushPromises();

          assert.calledOnceWithExactly(meeting.meetingRequest.getLocusDTO, {url: 'fullSyncUrl'});

          assert.notCalled(meeting.locusInfo.handleLocusDelta);
          assert.notCalled(meeting.locusInfo.onFullLocus);
          assert.notCalled(locusInfo.locusParser.resume);

          assert.calledOnceWithExactly(webex.meetings.destroy, meeting, 'LOCUS_DTO_SYNC_FAILED');
        });

        it('applyLocusDeltaData first tries a delta sync on DESYNC action and if that fails, does a full locus sync', () => {
          meeting.meetingRequest.getLocusDTO.onCall(0).rejects(new Error('fake error'));
          meeting.meetingRequest.getLocusDTO.onCall(1).resolves({body: fakeFullLocusDto});

          // Since we have a promise inside a function we want to test that's not returned,
          // we will wait and stub it's last function to resolve this waiting promise.
          return new Promise((resolve) => {
            locusInfo.locusParser.resume.callsFake(() => resolve());
            locusInfo.applyLocusDeltaData(DESYNC, fakeLocus, meeting);
          }).then(() => {
            assert.calledTwice(meeting.meetingRequest.getLocusDTO);

            assert.deepEqual(meeting.meetingRequest.getLocusDTO.getCalls()[0].args, [
              {url: 'deltaSyncUrl'},
            ]);
            assert.deepEqual(meeting.meetingRequest.getLocusDTO.getCalls()[1].args, [
              {url: 'fullSyncUrl'},
            ]);

            assert.calledWith(sendBehavioralMetricStub, 'js_sdk_locus_delta_sync_failed', {
              correlationId: meeting.correlationId,
              url: 'deltaSyncUrl',
              reason: 'fake error',
              errorName: 'Error',
              stack: sinon.match.any,
              code: sinon.match.any,
            });

            assert.notCalled(meeting.locusInfo.handleLocusDelta);
            assert.calledOnceWithExactly(
              meeting.locusInfo.onFullLocus,
              'classic Locus sync',
              fakeFullLocusDto
            );
            assert.calledOnce(locusInfo.locusParser.resume);
          });
        });

        it('applyLocusDeltaData first tries a delta sync on DESYNC action and if that fails with 403, it does not do a full locus sync', async () => {
          const fake403Error = new Error('fake error');
          fake403Error.statusCode = 403;

          meeting.meetingRequest.getLocusDTO.onCall(0).rejects(fake403Error);

          locusInfo.applyLocusDeltaData(DESYNC, fakeLocus, meeting);

          await testUtils.flushPromises();

          assert.calledOnceWithExactly(meeting.meetingRequest.getLocusDTO, {url: 'deltaSyncUrl'});

          assert.calledWith(sendBehavioralMetricStub, 'js_sdk_locus_delta_sync_failed', {
            correlationId: meeting.correlationId,
            url: 'deltaSyncUrl',
            reason: 'fake error',
            errorName: 'Error',
            stack: sinon.match.any,
            code: sinon.match.any,
          });

          assert.notCalled(meeting.locusInfo.handleLocusDelta);
          assert.notCalled(meeting.locusInfo.onFullLocus);
          assert.notCalled(locusInfo.locusParser.resume);
        });

        it('applyLocusDeltaData destroys the meeting if both delta sync and full sync fail', async () => {
          meeting.meetingRequest.getLocusDTO.rejects(new Error('fake error'));

          locusInfo.applyLocusDeltaData(DESYNC, fakeLocus, meeting);

          await testUtils.flushPromises();

          assert.calledTwice(meeting.meetingRequest.getLocusDTO);

          assert.deepEqual(meeting.meetingRequest.getLocusDTO.getCalls()[0].args, [
            {url: 'deltaSyncUrl'},
          ]);
          assert.deepEqual(meeting.meetingRequest.getLocusDTO.getCalls()[1].args, [
            {url: 'fullSyncUrl'},
          ]);

          assert.calledWith(sendBehavioralMetricStub, 'js_sdk_locus_delta_sync_failed', {
            correlationId: meeting.correlationId,
            url: 'deltaSyncUrl',
            reason: 'fake error',
            errorName: 'Error',
            stack: sinon.match.any,
            code: sinon.match.any,
          });

          assert.notCalled(meeting.locusInfo.handleLocusDelta);
          assert.notCalled(meeting.locusInfo.onFullLocus);
          assert.notCalled(locusInfo.locusParser.resume);

          assert.calledOnceWithExactly(webex.meetings.destroy, meeting, 'LOCUS_DTO_SYNC_FAILED');
        });
      });

      it('onDeltaLocus handle delta data', () => {
        fakeLocus.participants = [];
        const fakeBreakout = {
          sessionId: 'sessionId',
          groupId: 'groupId',
        };

        fakeLocus.controls = {
          breakout: fakeBreakout,
        };
        locusInfo.controls = {
          breakout: {
            sessionId: 'sessionId',
            groupId: 'groupId',
          },
        };
        locusInfo.updateParticipants = sinon.stub();
        locusInfo.onDeltaLocus(fakeLocus);
        assert.calledWith(locusInfo.updateParticipants, [], undefined, false);

        fakeLocus.controls.breakout.sessionId = 'sessionId2';
        locusInfo.onDeltaLocus(fakeLocus);
        assert.calledWith(locusInfo.updateParticipants, [], undefined, true);
      });

      it('onDeltaLocus merges delta participants with existing participants', () => {
        const FAKE_DELTA_PARTICIPANTS = [{id: '1111'}, {id: '2222'}];
        fakeLocus.participants = FAKE_DELTA_PARTICIPANTS;

        sinon.spy(locusInfo, 'mergeParticipants');
        locusInfo.updateParticipants = sinon.stub();
        const existingParticipants = locusInfo.participants;

        locusInfo.onDeltaLocus(fakeLocus);
        assert.calledOnceWithExactly(
          locusInfo.mergeParticipants,
          existingParticipants,
          FAKE_DELTA_PARTICIPANTS
        );
        assert.calledWith(locusInfo.updateParticipants, FAKE_DELTA_PARTICIPANTS, undefined, false);
      });

      [true, false].forEach((isDelta) =>
        it(`applyLocusDeltaData - handles empty ${
          isDelta ? 'delta' : 'full'
        } DTO in response`, async () => {
          const {DESYNC} = LocusDeltaParser.loci;
          const fakeFullLocusDto = {};
          const meeting = {
            meetingRequest: {
              getLocusDTO: sandbox.stub().resolves({body: fakeFullLocusDto}),
            },
            locusInfo: {
              onFullLocus: sandbox.stub(),
              handleLocusDelta: sandbox.stub(),
            },
            locusUrl: 'fake locus FULL url',
          };

          sinon.stub(locusInfo.locusParser, 'resume').resolves();

          if (isDelta) {
            locusInfo.locusParser.workingCopy = {syncUrl: 'fake locus DELTA url'};
          } else {
            locusInfo.locusParser.workingCopy = {}; // no syncUrl (to trigger FULL DTO request)
          }

          await locusInfo.applyLocusDeltaData(DESYNC, fakeLocus, meeting);

          await testUtils.flushPromises();

          if (isDelta) {
            assert.calledOnceWithExactly(meeting.meetingRequest.getLocusDTO, {
              url: 'fake locus DELTA url',
            });
          } else {
            assert.calledOnceWithExactly(meeting.meetingRequest.getLocusDTO, {
              url: 'fake locus FULL url',
            });
          }
          assert.notCalled(meeting.locusInfo.handleLocusDelta);
          assert.notCalled(meeting.locusInfo.onFullLocus);
          assert.calledOnce(locusInfo.locusParser.resume);
        })
      );

      it('applyLocusDeltaData - handles the case when we get FULL DTO when we asked for DELTA DTO', async () => {
        const {DESYNC} = LocusDeltaParser.loci;
        const fakeFullLocusDto = {someStuff: 'data'}; // non-empty DTO, without baseSequence
        const meeting = {
          meetingRequest: {
            getLocusDTO: sandbox.stub().resolves({body: fakeFullLocusDto}),
          },
          locusInfo: {
            onFullLocus: sandbox.stub(),
            handleLocusDelta: sandbox.stub(),
          },
          locusUrl: 'fake locus FULL url',
        };

        sinon.stub(locusInfo.locusParser, 'resume').resolves();

        locusInfo.locusParser.workingCopy = {syncUrl: 'fake locus DELTA url'};

        await locusInfo.applyLocusDeltaData(DESYNC, fakeLocus, meeting);

        await testUtils.flushPromises();

        assert.calledOnceWithExactly(meeting.meetingRequest.getLocusDTO, {
          url: 'fake locus DELTA url',
        });
        assert.notCalled(meeting.locusInfo.handleLocusDelta);
        assert.calledOnceWithExactly(
          meeting.locusInfo.onFullLocus,
          'classic Locus sync',
          fakeFullLocusDto
        );
        assert.calledOnce(locusInfo.locusParser.resume);
      });
    });

    describe('#updateLocusCache', () => {
      it('cache it if income locus is main session locus', () => {
        const locus = {url: 'url'};
        locusInfo.mainSessionLocusCache = null;
        locusInfo.updateLocusCache(locus);

        assert.deepEqual(locusInfo.mainSessionLocusCache, locus);
      });

      it('not cache it if income locus is breakout session locus', () => {
        const locus = {url: 'url', controls: {breakout: {sessionType: 'BREAKOUT'}}};
        locusInfo.mainSessionLocusCache = null;
        locusInfo.updateLocusCache(locus);

        assert.isNull(locusInfo.mainSessionLocusCache);
      });

      it('should map participant with htMeta.elementId.id of 0 (falsy number) to hashTreeObjectId2ParticipantId', () => {
        const locus = {
          url: 'url',
          participants: [
            {
              id: 'participant-zero',
              htMeta: {elementId: {id: 0}},
            },
          ],
        };

        sinon.stub(locusInfo.locusParser, 'isNewFullLocus').returns(true);
        sinon.stub(locusInfo, 'updateLocusInfo');
        sinon.stub(locusInfo, 'updateParticipants');
        sinon.stub(locusInfo, 'isMeetingActive');
        sinon.stub(locusInfo, 'handleOneOnOneEvent');
        sinon.stub(locusInfo, 'updateEmbeddedApps');
        locusInfo.locusParser.workingCopy = null;

        locusInfo.onFullLocus('test', locus);

        assert.equal(locusInfo.hashTreeObjectId2ParticipantId.get(0), 'participant-zero');
      });
    });

    describe('#onDeltaLocus', () => {
      it('should use forceReplaceMembers from jsSdkMeta when it is defined', () => {
        sinon.stub(locusInfo, 'mergeParticipants');
        sinon.stub(locusInfo, 'updateLocusInfo').returns(true);
        sinon.stub(locusInfo, 'updateParticipants');
        sinon.stub(locusInfo, 'isMeetingActive');

        locusInfo.onDeltaLocus({
          participants: [],
          jsSdkMeta: {forceReplaceMembers: true, removedParticipantIds: []},
        });

        assert.calledOnceWithExactly(locusInfo.updateParticipants, [], [], true, false);
      });

      it('should fall back to isNeedReplaceMembers when forceReplaceMembers is not in jsSdkMeta', () => {
        sinon.stub(locusInfo, 'mergeParticipants');
        sinon.stub(locusInfo, 'updateLocusInfo').returns(true);
        sinon.stub(locusInfo, 'updateParticipants');
        sinon.stub(locusInfo, 'isMeetingActive');

        locusInfo.onDeltaLocus({participants: []});

        // without jsSdkMeta.forceReplaceMembers, uses ControlsUtils.isNeedReplaceMembers result (false by default)
        assert.calledOnceWithExactly(locusInfo.updateParticipants, [], undefined, false, false);
      });

      [
        {
          description: 'a breakout session changes',
          oldControls: {breakout: {groupId: 'group', sessionId: 'main'}},
          newControls: {breakout: {groupId: 'group', sessionId: 'breakout'}},
          oldUrl: 'https://example.com/locus/main',
          newUrl: 'https://example.com/locus/main',
        },
        {
          description: 'the Locus URL changes',
          oldControls: {},
          newControls: {},
          oldUrl: 'https://example.com/locus/main',
          newUrl: 'https://example.com/locus/breakout',
        },
      ].forEach(({description, oldControls, newControls, oldUrl, newUrl}) => {
        it(`reports a session switch when ${description}, even without roster replacement`, () => {
          locusInfo.controls = oldControls;
          locusInfo.url = oldUrl;
          sinon.stub(locusInfo, 'mergeParticipants');
          sinon.stub(locusInfo, 'updateLocusInfo').callsFake(() => {
            locusInfo.controls = newControls;
            locusInfo.url = newUrl;

            return true;
          });
          sinon.stub(locusInfo, 'updateParticipants');
          sinon.stub(locusInfo, 'isMeetingActive');

          locusInfo.onDeltaLocus({
            url: newUrl,
            controls: newControls,
            participants: [],
            jsSdkMeta: {forceReplaceMembers: false},
          });

          assert.calledOnceWithExactly(locusInfo.updateParticipants, [], undefined, false, true);
        });
      });

      it('should not call updateParticipants when updateLocusInfo returns false', () => {
        sinon.stub(locusInfo, 'mergeParticipants');
        sinon.stub(locusInfo, 'updateLocusInfo').returns(false);
        sinon.stub(locusInfo, 'updateParticipants');
        sinon.stub(locusInfo, 'isMeetingActive');

        locusInfo.onDeltaLocus({participants: [], self: {state: 'LEFT', reason: 'MOVED'}});

        assert.notCalled(locusInfo.updateParticipants);
      });

      it('should call updateParticipants when updateLocusInfo returns true', () => {
        sinon.stub(locusInfo, 'mergeParticipants');
        sinon.stub(locusInfo, 'updateLocusInfo').returns(true);
        sinon.stub(locusInfo, 'updateParticipants');
        sinon.stub(locusInfo, 'isMeetingActive');

        locusInfo.onDeltaLocus({participants: [{id: 'p1'}]});

        assert.calledOnce(locusInfo.updateParticipants);
      });

      [
        {forceReplaceMembers: true, selfInParticipants: false, expectedSelfCopied: true},
        {forceReplaceMembers: true, selfInParticipants: true, expectedSelfCopied: false},
        {forceReplaceMembers: false, selfInParticipants: false, expectedSelfCopied: false},
        {forceReplaceMembers: false, selfInParticipants: true, expectedSelfCopied: false},
      ].forEach(({forceReplaceMembers, selfInParticipants, expectedSelfCopied}) => {
        it(`should ${
          expectedSelfCopied ? '' : 'not '
        }copy self into participants when forceReplaceMembers=${forceReplaceMembers} and self ${
          selfInParticipants ? 'is' : 'is not'
        } in participants`, () => {
          const self = {identity: 'selfId', state: 'JOINED', devices: [], status: {}};
          const participant = {identity: selfInParticipants ? 'selfId' : 'other'};
          const locus = {
            participants: [participant],
            self,
            jsSdkMeta: {forceReplaceMembers, removedParticipantIds: []},
          };

          locusInfo.onDeltaLocus(locus);

          const expectedParticipants = expectedSelfCopied ? [participant, self] : [participant];
          assert.deepEqual(locus.participants, expectedParticipants);
        });
      });
    });

    describe('#updateLocusInfo', () => {
      it('should return false when self.reason is MOVED and self.state is LEFT', () => {
        sinon.stub(locusInfo, 'updateControls');

        const result = locusInfo.updateLocusInfo({self: {reason: 'MOVED', state: 'LEFT'}});

        assert.isFalse(result);
        assert.notCalled(locusInfo.updateControls);
      });

      it('should return true when self is not in MOVED/LEFT state', () => {
        sinon.stub(locusInfo, 'updateControls');
        sinon.stub(locusInfo, 'updateConversationUrl');
        sinon.stub(locusInfo, 'updateCreated');
        sinon.stub(locusInfo, 'updateFullState');
        sinon.stub(locusInfo, 'updateHostInfo');
        sinon.stub(locusInfo, 'updateLocusUrl');
        sinon.stub(locusInfo, 'updateMeetingInfo');
        sinon.stub(locusInfo, 'updateMediaShares');
        sinon.stub(locusInfo, 'updateReplaces');
        sinon.stub(locusInfo, 'updateSelf');
        sinon.stub(locusInfo, 'updateAclUrl');
        sinon.stub(locusInfo, 'updateBasequence');
        sinon.stub(locusInfo, 'updateSequence');
        sinon.stub(locusInfo, 'updateEmbeddedApps');
        sinon.stub(locusInfo, 'updateLinks');
        sinon.stub(locusInfo, 'compareAndUpdate');

        const result = locusInfo.updateLocusInfo({self: {state: 'JOINED'}});

        assert.isTrue(result);
        assert.calledOnce(locusInfo.updateControls);
      });
    });

    describe('#getTheLocusToUpdate', () => {
      it('return the cache locus if return to main session and do not clear main session cache', () => {
        locusInfo.mainSessionLocusCache = {url: 'url'};
        locusInfo.controls = {
          breakout: {
            sessionType: 'BREAKOUT',
          },
        };
        const newLocus = {
          controls: {
            breakout: {
              sessionType: 'MAIN',
            },
          },
        };

        assert.deepEqual(locusInfo.getTheLocusToUpdate(newLocus), {url: 'url'});

        locusInfo.clearMainSessionLocusCache = sinon.stub();
        locusInfo.getTheLocusToUpdate(newLocus);
        assert.notCalled(locusInfo.clearMainSessionLocusCache);
      });

      it('return the new locus if return to main session but no cache and do not clear main session cache', () => {
        locusInfo.mainSessionLocusCache = null;
        locusInfo.controls = {
          breakout: {
            sessionType: 'BREAKOUT',
          },
        };
        const newLocus = {
          controls: {
            breakout: {
              sessionType: 'MAIN',
            },
          },
        };

        assert.deepEqual(locusInfo.getTheLocusToUpdate(newLocus), newLocus);

        locusInfo.clearMainSessionLocusCache = sinon.stub();
        locusInfo.getTheLocusToUpdate(newLocus);
        assert.notCalled(locusInfo.clearMainSessionLocusCache);
      });

      it('return the new locus if not return to main session and clear main session cache', () => {
        locusInfo.mainSessionLocusCache = {
          controls: {
            breakout: {
              sessionType: 'MAIN',
            },
          },
          self: {removed: true},
        };
        locusInfo.fullState = {state: 'ACTIVE'};
        locusInfo.controls = {
          breakout: {
            sessionType: 'MAIN',
          },
        };
        const newLocus = {
          controls: {
            breakout: {
              sessionType: 'BREAKOUT',
            },
          },
        };

        locusInfo.clearMainSessionLocusCache = sinon.stub();
        const result = locusInfo.getTheLocusToUpdate(newLocus);
        assert.calledOnce(locusInfo.clearMainSessionLocusCache);

        assert.deepEqual(result, newLocus);
      });

      it('do not clear main session cache when "mainSessionLocusCache?.self?.removed" is not true', () => {
        locusInfo.mainSessionLocusCache = {
          controls: {
            breakout: {
              sessionType: 'MAIN',
            },
          },
          self: {removed: undefined},
        };
        locusInfo.fullState = {state: 'ACTIVE'};
        locusInfo.controls = {
          breakout: {
            sessionType: 'MAIN',
          },
        };
        const newLocus = {
          controls: {
            breakout: {
              sessionType: 'BREAKOUT',
            },
          },
        };

        locusInfo.clearMainSessionLocusCache = sinon.stub();
        locusInfo.getTheLocusToUpdate(newLocus);
        assert.notCalled(locusInfo.clearMainSessionLocusCache);
      });
    });

    describe('#mergeParticipants', () => {
      let participants;
      let sourceParticipants;
      beforeEach(() => {
        participants = [{id: '111', status: 'JOINED'}, {id: '222'}];
        sourceParticipants = [{id: '111', status: 'LEFT'}, {id: '333'}];
      });

      it('merge the participants, replace it by id if exist in old array', () => {
        const result = locusInfo.mergeParticipants(participants, sourceParticipants);
        assert.deepEqual(result, [{id: '111', status: 'LEFT'}, {id: '222'}, {id: '333'}]);
      });

      it('return new participants if previous participants is empty', () => {
        const result = locusInfo.mergeParticipants([], sourceParticipants);
        assert.deepEqual(result, sourceParticipants);
      });

      it('return new participants if previous participants is null/undefined', () => {
        let result = locusInfo.mergeParticipants(null, sourceParticipants);
        assert.deepEqual(result, sourceParticipants);

        result = locusInfo.mergeParticipants(undefined, sourceParticipants);
        assert.deepEqual(result, sourceParticipants);
      });

      it('return previous participants if new participants is empty', () => {
        const result = locusInfo.mergeParticipants(participants, []);
        assert.deepEqual(result, participants);
      });

      it('return previous participants if new participants is null/undefined', () => {
        let result = locusInfo.mergeParticipants(participants, null);
        assert.deepEqual(result, participants);

        result = locusInfo.mergeParticipants(participants, undefined);
        assert.deepEqual(result, participants);
      });
    });

    describe('#updateMainSessionLocusCache', () => {
      let cachedLocus;
      let newLocus;
      beforeEach(() => {
        cachedLocus = {
          controls: {},
          participants: [],
          info: {webExMeetingId: 'testId1', topic: 'test'},
        };
        newLocus = {
          self: {},
          participants: [{id: '111'}],
          info: {testId: 'testId2', webExMeetingName: 'hello'},
        };
      });
      it('shallow merge new locus into cache', () => {
        locusInfo.mainSessionLocusCache = cachedLocus;
        locusInfo.updateMainSessionLocusCache(newLocus);

        assert.deepEqual(locusInfo.mainSessionLocusCache, {
          controls: {},
          participants: [{id: '111'}],
          info: {testId: 'testId2', webExMeetingName: 'hello'},
          self: {},
        });
      });

      it('cache new locus if no cache before', () => {
        locusInfo.mainSessionLocusCache = null;
        locusInfo.updateMainSessionLocusCache(newLocus);

        assert.deepEqual(locusInfo.mainSessionLocusCache, newLocus);
      });

      it('do nothing if new locus is null', () => {
        locusInfo.mainSessionLocusCache = cachedLocus;
        locusInfo.updateMainSessionLocusCache(null);

        assert.deepEqual(locusInfo.mainSessionLocusCache, cachedLocus);
      });
    });

    describe('#clearMainSessionLocusCache', () => {
      it('clear main session locus cache', () => {
        locusInfo.mainSessionLocusCache = {controls: {}};
        locusInfo.clearMainSessionLocusCache();
        assert.isNull(locusInfo.mainSessionLocusCache);
      });
    });

    describe('#cleanUp', () => {
      it('calls cleanUp on all hash tree parsers and clears maps', () => {
        const parser1 = {cleanUp: sinon.stub()};
        const parser2 = {cleanUp: sinon.stub()};

        locusInfo.hashTreeParsers.set('url1', {parser: parser1, initializedFromHashTree: true});
        locusInfo.hashTreeParsers.set('url2', {parser: parser2, initializedFromHashTree: true});
        locusInfo.hashTreeObjectId2ParticipantId.set(1, 'participant1');

        locusInfo.cleanUp();

        assert.calledOnce(parser1.cleanUp);
        assert.calledOnce(parser2.cleanUp);
        assert.equal(locusInfo.hashTreeParsers.size, 0);
        assert.equal(locusInfo.hashTreeObjectId2ParticipantId.size, 0);
      });

      it('works when there are no hash tree parsers', () => {
        locusInfo.cleanUp();

        assert.equal(locusInfo.hashTreeParsers.size, 0);
        assert.equal(locusInfo.hashTreeObjectId2ParticipantId.size, 0);
      });
    });

    describe('#handleOneonOneEvent', () => {
      beforeEach(() => {
        locusInfo.emitScoped = sinon.stub();
      });
      it('emits `REMOTE_RESPONSE`', () => {
        // 'locus.participant_joined'

        locusInfo.parsedLocus.fullState.type = 'SIP_BRIDGE';
        locusInfo.handleOneOnOneEvent('locus.participant_declined');

        assert.calledWith(
          locusInfo.emitScoped,
          {
            file: 'locus-info',
            function: 'handleOneonOneEvent',
          },
          'REMOTE_RESPONSE',
          {
            remoteDeclined: true,
            remoteAnswered: false,
          }
        );

        locusInfo.parsedLocus.fullState.type = 'SIP_BRIDGE';
        locusInfo.handleOneOnOneEvent('locus.participant_joined');

        assert.calledWith(
          locusInfo.emitScoped,
          {
            file: 'locus-info',
            function: 'handleOneonOneEvent',
          },
          'REMOTE_RESPONSE',
          {
            remoteDeclined: false,
            remoteAnswered: true,
          }
        );
      });
    });

    describe('#isMeetingActive', () => {
      beforeEach(() => {
        webex.internal.newMetrics.submitClientEvent.resetHistory();
      });
      forEach([_CALL_, _SIP_BRIDGE_, _SPACE_SHARE_], (type) => {
        describe(`type = ${type}`, () => {
          it('sends client event correctly for state = inactive', () => {
            locusInfo.parsedLocus = {
              fullState: {
                type,
              },
            };

            locusInfo.fullState = {
              state: LOCUS.STATE.INACTIVE,
            };

            locusInfo.isMeetingActive();

            assert.calledWith(webex.internal.newMetrics.submitClientEvent, {
              name: 'client.call.remote-ended',
              options: {
                meetingId: locusInfo.meetingId,
              },
              payload: {
                eventData: {
                  joinInProgress: false,
                },
              },
            });
          });

          it('sends client event correctly for state = PARTNER_LEFT', () => {
            locusInfo.getLocusPartner = sinon.stub().returns({state: MEETING_STATE.STATES.LEFT});
            locusInfo.parsedLocus = {
              fullState: {
                type,
              },
              self: {
                state: MEETING_STATE.STATES.DECLINED,
              },
            };
            locusInfo.isMeetingActive();

            assert.calledWith(webex.internal.newMetrics.submitClientEvent, {
              name: 'client.call.remote-ended',
              options: {
                meetingId: locusInfo.meetingId,
              },
              payload: {
                eventData: {
                  joinInProgress: false,
                },
              },
            });
          });

          it('sends client event correctly for state = SELF_LEFT', () => {
            locusInfo.getLocusPartner = sinon.stub().returns({state: MEETING_STATE.STATES.LEFT});
            locusInfo.parsedLocus = {
              fullState: {
                type,
              },
              self: {
                state: MEETING_STATE.STATES.LEFT,
              },
            };

            locusInfo.isMeetingActive();

            assert.calledWith(webex.internal.newMetrics.submitClientEvent, {
              name: 'client.call.remote-ended',
              options: {
                meetingId: locusInfo.meetingId,
              },
              payload: {
                eventData: {
                  joinInProgress: false,
                },
              },
            });
          });
        });
      });

      it('sends client event correctly for state = MEETING_INACTIVE', () => {
        locusInfo.getLocusPartner = sinon.stub().returns({state: MEETING_STATE.STATES.LEFT});
        locusInfo.parsedLocus = {
          fullState: {
            type: _MEETING_,
          },
        };

        locusInfo.fullState = {
          state: LOCUS.STATE.INACTIVE,
        };

        locusInfo.isMeetingActive();

        assert.calledWith(webex.internal.newMetrics.submitClientEvent, {
          name: 'client.call.remote-ended',
          options: {
            meetingId: locusInfo.meetingId,
          },
        });
      });

      it('does not send client event when state = INACTIVE and endMeetingReason = BREAKOUT_ENDED', () => {
        locusInfo.getLocusPartner = sinon.stub().returns({state: MEETING_STATE.STATES.LEFT});
        locusInfo.parsedLocus = {
          fullState: {
            type: _MEETING_,
          },
        };

        locusInfo.fullState = {
          state: LOCUS.STATE.INACTIVE,
          endMeetingReason: 'BREAKOUT_ENDED',
        };

        locusInfo.isMeetingActive();

        assert.notCalled(webex.internal.newMetrics.submitClientEvent);
      });

      it('sends client event correctly for state self removed', () => {
        locusInfo.emitScoped = sinon.stub();
        locusInfo.parsedLocus = {
          fullState: {
            type: _MEETING_,
          },
          self: {
            removed: true,
          },
        };

        locusInfo.isMeetingActive();

        assert.notCalled(webex.internal.newMetrics.submitClientEvent);
        assert.calledOnceWithExactly(
          locusInfo.emitScoped,
          {
            file: 'locus-info',
            function: 'isMeetingActive',
          },
          EVENTS.DESTROY_MEETING,
          {
            reason: MEETING_REMOVED_REASON.SELF_REMOVED,
            shouldLeave: false,
          }
        );
      });

      describe('destroyMeetingSuspended', () => {
        it('suppresses DESTROY_MEETING for SELF_REMOVED when suspended', () => {
          locusInfo.emitScoped = sinon.stub();
          locusInfo.suspendDestroyMeeting(true);
          locusInfo.parsedLocus = {
            fullState: {
              type: _MEETING_,
            },
            self: {
              removed: true,
            },
          };

          locusInfo.isMeetingActive();

          assert.notCalled(locusInfo.emitScoped);
          assert.calledOnceWithExactly(
            sendBehavioralMetricStub,
            BEHAVIORAL_METRICS.DESTROY_MEETING_WHILE_SUSPENDED,
            {
              meetingId: locusInfo.meetingId,
              reason: 'SELF_REMOVED',
            }
          );
        });

        it('suppresses DESTROY_MEETING for MEETING_INACTIVE_TERMINATING when suspended', () => {
          locusInfo.emitScoped = sinon.stub();
          locusInfo.suspendDestroyMeeting(true);
          locusInfo.parsedLocus = {
            fullState: {
              type: _MEETING_,
            },
          };
          locusInfo.fullState = {
            state: LOCUS.STATE.INACTIVE,
          };

          locusInfo.isMeetingActive();

          assert.notCalled(locusInfo.emitScoped);
          assert.notCalled(webex.internal.newMetrics.submitClientEvent);
          assert.calledOnceWithExactly(
            sendBehavioralMetricStub,
            BEHAVIORAL_METRICS.DESTROY_MEETING_WHILE_SUSPENDED,
            {
              meetingId: locusInfo.meetingId,
              reason: 'MEETING_INACTIVE_TERMINATING',
            }
          );
        });

        [
          {
            reason: 'CALL_INACTIVE',
            setup: () => {
              locusInfo.parsedLocus = {fullState: {type: _CALL_}};
              locusInfo.fullState = {state: LOCUS.STATE.INACTIVE};
            },
          },
          {
            reason: 'PARTNER_LEFT',
            setup: () => {
              locusInfo.getLocusPartner = sinon.stub().returns({state: MEETING_STATE.STATES.LEFT});
              locusInfo.parsedLocus = {
                fullState: {type: _CALL_},
                self: {state: MEETING_STATE.STATES.JOINED},
              };
            },
          },
          {
            reason: 'SELF_LEFT',
            setup: () => {
              locusInfo.getLocusPartner = sinon.stub().returns({state: MEETING_STATE.STATES.LEFT});
              locusInfo.parsedLocus = {
                fullState: {type: _CALL_},
                self: {state: MEETING_STATE.STATES.LEFT},
              };
            },
          },
        ].forEach(({reason, setup}) => {
          it(`sends joinInProgress=true in client event for ${reason} when suspended`, () => {
            locusInfo.suspendDestroyMeeting(true);
            setup();

            locusInfo.isMeetingActive();

            assert.calledWith(webex.internal.newMetrics.submitClientEvent, {
              name: 'client.call.remote-ended',
              options: {
                meetingId: locusInfo.meetingId,
              },
              payload: {
                eventData: {
                  joinInProgress: true,
                },
              },
            });
          });
        });
      });
    });

    describe('#updateLocusUrl', () => {
      it('trigger LOCUS_INFO_UPDATE_URL event with isMainLocus is true as default', () => {
        const fakeUrl = 'https://fake.com/locus';
        locusInfo.emitScoped = sinon.stub();
        locusInfo.updateLocusUrl(fakeUrl);

        assert.calledWith(
          locusInfo.emitScoped,
          {
            file: 'locus-info',
            function: 'updateLocusUrl',
          },
          EVENTS.LOCUS_INFO_UPDATE_URL,
          {
            url: fakeUrl,
            isMainLocus: true,
          }
        );
      });
      it('trigger LOCUS_INFO_UPDATE_URL event with isMainLocus is false', () => {
        const fakeUrl = 'https://fake.com/locus';
        locusInfo.emitScoped = sinon.stub();
        locusInfo.updateLocusUrl(fakeUrl, false);

        assert.calledWith(
          locusInfo.emitScoped,
          {
            file: 'locus-info',
            function: 'updateLocusUrl',
          },
          EVENTS.LOCUS_INFO_UPDATE_URL,
          {
            url: fakeUrl,
            isMainLocus: false,
          }
        );
      });
    });

    // semi-integration tests that use real LocusInfo with real Parser
    // and test various scenarios related to handling out-of-order Locus delta events
    describe('handling of out-of-order Locus delta events', () => {
      let clock;

      const generateDeltaEvent = (base, sequence) => {
        return {
          baseSequence: {
            rangeStart: 0,
            rangeEnd: 0,
            entries: [base],
          },
          sequence: {
            rangeStart: 0,
            rangeEnd: 0,
            entries: [sequence],
          },
          syncUrl: `fake sync url for sequence ${sequence}`,
          self: {
            person: {
              id: 'test person id',
            },
          },
        };
      };

      // a list of example delta events, sorted by time and each event is based on the previous one
      const deltaEvents = [
        generateDeltaEvent(10, 20), // 0
        generateDeltaEvent(20, 30), // 1
        generateDeltaEvent(30, 40), // 2
        generateDeltaEvent(40, 50), // 3
        generateDeltaEvent(50, 60), // 4
        generateDeltaEvent(60, 70), // 5
        generateDeltaEvent(70, 80), // 6
        generateDeltaEvent(80, 90), // 7
        generateDeltaEvent(90, 100), // 8
      ];

      let updateLocusInfoStub; // we use this stub to verify that an event has been fully processed
      let syncRequestStub;

      beforeEach(() => {
        clock = sinon.useFakeTimers();

        sinon.stub(locusInfo, 'updateParticipants');
        sinon.stub(locusInfo, 'isMeetingActive');
        sinon.stub(locusInfo, 'handleOneOnOneEvent');
        updateLocusInfoStub = sinon.stub(locusInfo, 'updateLocusInfo');
        syncRequestStub = sinon.stub().resolves({body: {}});

        mockMeeting.locusInfo = locusInfo;
        mockMeeting.locusUrl = 'fake locus url';
        mockMeeting.meetingRequest = {
          getLocusDTO: syncRequestStub,
        };

        locusInfo.onFullLocus('test', {
          sequence: {
            rangeStart: 0,
            rangeEnd: 0,
            entries: [10],
          },
          self: {
            person: {
              id: 'test person id',
            },
          },
          participants: [],
        });

        updateLocusInfoStub.resetHistory();
      });

      afterEach(() => {
        clock.restore();
      });

      it('queues out-of-order deltas until it receives a correct delta', () => {
        // send some out-of-order deltas
        locusInfo.handleLocusDelta(deltaEvents[1], mockMeeting);
        locusInfo.handleLocusDelta(deltaEvents[4], mockMeeting);

        // they should be queued and not processed
        assert.notCalled(updateLocusInfoStub);

        // now one of the missing ones, but not the one SDK is really waiting for
        locusInfo.handleLocusDelta(deltaEvents[2], mockMeeting);

        // still nothing should be processed
        assert.notCalled(updateLocusInfoStub);

        // now send the one SDK is waiting for
        locusInfo.handleLocusDelta(deltaEvents[0], mockMeeting);

        // so deltaEvents with indexes 1,2,3 can be processed, but 5 still not, because 4 is missing
        assert.callCount(updateLocusInfoStub, 3);
        assert.calledWith(updateLocusInfoStub.getCall(0), deltaEvents[0]);
        assert.calledWith(updateLocusInfoStub.getCall(1), deltaEvents[1]);
        assert.calledWith(updateLocusInfoStub.getCall(2), deltaEvents[2]);

        updateLocusInfoStub.resetHistory();

        // now send deltaEvents[4]
        locusInfo.handleLocusDelta(deltaEvents[3], mockMeeting);

        // and verify deltaEvents[4] and deltaEvents[5] have been processed
        assert.callCount(updateLocusInfoStub, 2);
        assert.calledWith(updateLocusInfoStub.getCall(0), deltaEvents[3]);
        assert.calledWith(updateLocusInfoStub.getCall(1), deltaEvents[4]);
      });

      it('handles out-of-order deltas correctly even if all arrive in reverse order', () => {
        // send a bunch deltas in reverse order
        for (let i = 4; i >= 0; i--) {
          locusInfo.handleLocusDelta(deltaEvents[i], mockMeeting);
        }

        // they should be queued and then processed in correct order
        assert.callCount(updateLocusInfoStub, 5);
        assert.calledWith(updateLocusInfoStub.getCall(0), deltaEvents[0]);
        assert.calledWith(updateLocusInfoStub.getCall(1), deltaEvents[1]);
        assert.calledWith(updateLocusInfoStub.getCall(2), deltaEvents[2]);
        assert.calledWith(updateLocusInfoStub.getCall(3), deltaEvents[3]);
        assert.calledWith(updateLocusInfoStub.getCall(4), deltaEvents[4]);
      });

      it('sends a sync request using syncUrl if it receives at least 1 delta event and processes later deltas after sync correctly', async () => {
        // the test first sends an initial "good" delta
        const initialDeltaIdx = 0;
        const initialDelta = deltaEvents[initialDeltaIdx];

        // then it sends a bunch of out-of-order deltas (at least 6 to trigger a sync), last one being lastOooDelta
        const firstOooDeltaIdx = 2;
        const lastOooDeltaIdx = 7;
        const lastOooDelta = deltaEvents[lastOooDeltaIdx];

        // and finally, after the sync it sends another "good" delta
        const goodDeltaAfterSync = deltaEvents[8];

        const deltaLocusFromSyncResponse = {
          baseSequence: {
            rangeStart: 0,
            rangeEnd: 0,
            entries: [initialDelta.sequence.entries[0]],
          },
          sequence: {
            rangeStart: 0,
            rangeEnd: 0,
            entries: [lastOooDelta.sequence.entries[0]],
          },
          syncUrl: `fake sync url for sequence ${lastOooDelta.sequence.entries[0]}`,
          self: {
            person: {
              id: 'test person id',
            },
          },
        };

        syncRequestStub.resolves({
          body: deltaLocusFromSyncResponse,
        });

        // send one correct delta so that SDK has the syncUrl
        locusInfo.handleLocusDelta(initialDelta, mockMeeting);

        updateLocusInfoStub.resetHistory();

        // send 6 out-of-order deltas to trigger a sync (we're skipping deltaEvents[1])
        for (let i = firstOooDeltaIdx; i <= lastOooDeltaIdx; i++) {
          locusInfo.handleLocusDelta(deltaEvents[i], mockMeeting);
        }

        await testUtils.flushPromises();

        // check that sync was done using the correct syncUrl
        assert.calledOnceWithExactly(syncRequestStub, {url: initialDelta.syncUrl});
        assert.calledOnceWithExactly(updateLocusInfoStub, deltaLocusFromSyncResponse);

        updateLocusInfoStub.resetHistory();

        // now send another delta - a good one, it should be processed as normal
        locusInfo.handleLocusDelta(goodDeltaAfterSync, mockMeeting);

        assert.calledOnceWithExactly(updateLocusInfoStub, goodDeltaAfterSync);
      });

      it('does a sync if blocked on out-of-order deltas for too long', async () => {
        // stub random so that the timer fires after 12500 ms
        sinon.stub(Math, 'random').returns(0.5);

        const oooDelta = deltaEvents[3];

        // setup the stubs so that the sync request receives a full DTO with the sequence equal to the out-of-order delta we simulate
        const fullLocus = {
          sequence: oooDelta.sequence,
        };
        syncRequestStub.resolves({
          body: fullLocus,
        });

        // send an out-of-order delta
        locusInfo.handleLocusDelta(oooDelta, mockMeeting);

        assert.calledOnceWithExactly(sendBehavioralMetricStub, 'js_sdk_locus_delta_ooo', {
          stack: sinon.match.any,
        });

        await clock.tickAsync(12499);
        await testUtils.flushPromises();
        assert.notCalled(syncRequestStub);
        assert.notCalled(updateLocusInfoStub);

        await clock.tickAsync(1);
        await testUtils.flushPromises();

        assert.calledOnceWithExactly(syncRequestStub, {url: mockMeeting.locusUrl});
        assert.calledOnceWithExactly(updateLocusInfoStub, fullLocus);
      });

      it('does a sync if out-of-order deltas queue becomes too big', async () => {
        // setup the stubs so that the sync request receives a full DTO with the sequence equal to the out-of-order delta we simulate
        const fullLocus = {
          sequence: deltaEvents[6].sequence,
        };
        syncRequestStub.resolves({
          body: fullLocus,
        });

        // send 5 deltas, starting from deltaEvents[1] so that SDK is blocked waiting for deltaEvents[0]
        for (let i = 0; i < 5; i++) {
          locusInfo.handleLocusDelta(deltaEvents[i + 1], mockMeeting);
        }

        // nothing should happen, SDK should still be waiting for deltaEvents[0]
        assert.notCalled(syncRequestStub);
        assert.notCalled(updateLocusInfoStub);

        // now send one more out-of-order delta to trigger a sync request
        locusInfo.handleLocusDelta(deltaEvents[6], mockMeeting);

        await testUtils.flushPromises();

        // check sync was done
        assert.calledOnceWithExactly(syncRequestStub, {url: mockMeeting.locusUrl});
        assert.calledOnceWithExactly(updateLocusInfoStub, fullLocus);
      });

      it('processes delta events that are not included in sync response', async () => {
        // this test sends a bunch of out-of-order deltas, this triggers a sync
        // but the full locus response doesn't include the last 2 deltas received, so
        // we check that these 2 deltas are also processed after sync response
        const fullLocusFromSyncResponse = {
          baseSequence: {
            rangeStart: 0,
            rangeEnd: 0,
            entries: [deltaEvents[0].sequence.entries[0]],
          },
          sequence: {
            rangeStart: 0,
            rangeEnd: 0,
            entries: [deltaEvents[5].sequence.entries[0]],
          },
          syncUrl: `fake sync url for sequence ${deltaEvents[5].sequence.entries[0]}`,
          self: {
            person: {
              id: 'test person id',
            },
          },
        };

        syncRequestStub.resolves({
          body: fullLocusFromSyncResponse,
        });

        // send at least 6 out-of-order deltas to trigger a sync (we're skipping deltaEvents[0])
        for (let i = 1; i <= 7; i++) {
          locusInfo.handleLocusDelta(deltaEvents[i], mockMeeting);
        }

        await testUtils.flushPromises();

        // check that sync was done
        assert.calledOnceWithExactly(syncRequestStub, {url: mockMeeting.locusUrl});

        // and that remaining deltas from the queue that were not included in full Locus were also processed
        assert.callCount(updateLocusInfoStub, 3);
        assert.calledWith(updateLocusInfoStub.getCall(0), fullLocusFromSyncResponse);
        assert.calledWith(updateLocusInfoStub.getCall(1), deltaEvents[6]);
        assert.calledWith(updateLocusInfoStub.getCall(2), deltaEvents[7]);
      });
    });

    describe('#parse', () => {
      it('handles hash tree messages correctly', () => {
        const fakeLocusUrl = 'http://locus-url.com';
        const fakeHashTreeMessage = {
          locusUrl: fakeLocusUrl,
          locusStateElements: [
            {
              htMeta: {elementId: {type: 'self'}},
              data: {visibleDataSets: ['dataset1']},
            },
          ],
          dataSets: [{name: 'dataset1', url: 'http://test.com'}],
        };

        const data = {
          eventType: LOCUSEVENT.HASH_TREE_DATA_UPDATED,
          stateElementsMessage: fakeHashTreeMessage,
        };

        // Create a mock hash tree parser
        const mockHashTreeParser = {
          handleMessage: sinon.stub(),
        };
        locusInfo.hashTreeParsers.set(fakeLocusUrl, {
          parser: mockHashTreeParser,
          initializedFromHashTree: true,
        });

        locusInfo.parse(mockMeeting, data);

        assert.calledOnceWithExactly(mockHashTreeParser.handleMessage, fakeHashTreeMessage);
      });

      it('ignores hash tree event when hashTreeParser is not created yet', () => {
        const data = {
          eventType: LOCUSEVENT.HASH_TREE_DATA_UPDATED,
          stateElementsMessage: {
            locusStateElements: [],
            dataSets: [],
          },
        };

        const loggerSpy = sinon.spy(LoggerProxy.logger, 'info');
        const getTheLocusToUpdateStub = sinon.stub(locusInfo, 'getTheLocusToUpdate');

        // Ensure we're not using hash trees
        assert.equal(locusInfo.hashTreeParsers.size, 0);

        locusInfo.parse(mockMeeting, data);

        assert.calledWith(
          loggerSpy,
          'Locus-info:index#parse --> received locus hash tree event before hashTreeParser is created'
        );
        assert.notCalled(getTheLocusToUpdateStub);
      });

      it('should call handleLocusAPIResponse for SDK_LOCUS_FROM_SYNC_MEETINGS when hash tree parsers exist', () => {
        const fakeLocusUrl = 'http://locus-url.com';
        const fakeLocus = {url: fakeLocusUrl, fullState: {state: 'ACTIVE'}};
        const mockHashTreeParser = {
          handleMessage: sinon.stub(),
          handleLocusUpdate: sinon.stub(),
        };
        locusInfo.hashTreeParsers.set(fakeLocusUrl, {
          parser: mockHashTreeParser,
          initializedFromHashTree: true,
        });

        sinon.stub(locusInfo, 'handleLocusDelta');

        locusInfo.parse(mockMeeting, {
          eventType: LOCUSEVENT.SDK_LOCUS_FROM_SYNC_MEETINGS,
          locus: fakeLocus,
        });

        // should route through handleLocusAPIResponse which passes unwrapped LocusDTO to parser
        assert.calledOnce(mockHashTreeParser.handleLocusUpdate);
        assert.notCalled(mockHashTreeParser.handleMessage);
        assert.notCalled(locusInfo.handleLocusDelta);
      });
    });
  });

  describe('#createLocusFromHashTreeMessage', () => {
    const LOCUS_URL = 'https://locus.example.com/loci/abc-123';

    const createElement = (type, data) => ({
      htMeta: {elementId: {type, id: 1, version: 1}},
      data,
    });

    it('returns locus with url and empty participants when no locusStateElements', () => {
      const result = createLocusFromHashTreeMessage({locusUrl: LOCUS_URL});

      assert.deepEqual(result.locus, {participants: [], url: LOCUS_URL});
      assert.isUndefined(result.metadata);
    });

    it('skips elements without data', () => {
      const result = createLocusFromHashTreeMessage({
        locusUrl: LOCUS_URL,
        locusStateElements: [{htMeta: {elementId: {type: 'Self', id: 1, version: 1}}, data: null}],
      });

      assert.deepEqual(result.locus, {participants: [], url: LOCUS_URL});
    });

    [
      {type: 'Self', locusKey: 'self', data: {id: 'self-1', state: 'JOINED'}},
      {type: 'Info', locusKey: 'info', data: {webExMeetingId: '123'}},
      {type: 'FullState', locusKey: 'fullState', data: {state: 'ACTIVE'}},
      {type: 'Links', locusKey: 'links', data: {resources: {}}},
    ].forEach(({type, locusKey, data}) => {
      it(`maps ${type} element to locus.${locusKey}`, () => {
        const result = createLocusFromHashTreeMessage({
          locusUrl: LOCUS_URL,
          locusStateElements: [createElement(type, data)],
        });

        assert.deepEqual(result.locus[locusKey], data);
      });
    });

    it('pushes Participant elements to locus.participants', () => {
      const p1 = {id: 'p1', state: 'JOINED'};
      const p2 = {id: 'p2', state: 'LEFT'};

      const result = createLocusFromHashTreeMessage({
        locusUrl: LOCUS_URL,
        locusStateElements: [createElement('Participant', p1), createElement('Participant', p2)],
      });

      assert.deepEqual(result.locus.participants, [p1, p2]);
    });

    it('pushes MediaShare elements to locus.mediaShares array', () => {
      const share1 = {name: 'whiteboard'};
      const share2 = {name: 'content'};

      const result = createLocusFromHashTreeMessage({
        locusUrl: LOCUS_URL,
        locusStateElements: [
          createElement('MediaShare', share1),
          createElement('MediaShare', share2),
        ],
      });

      assert.deepEqual(result.locus.mediaShares, [share1, share2]);
    });

    it('pushes EmbeddedApp elements to locus.embeddedApps array', () => {
      const app = {appId: 'app-1', state: 'STARTED'};

      const result = createLocusFromHashTreeMessage({
        locusUrl: LOCUS_URL,
        locusStateElements: [createElement('EmbeddedApp', app)],
      });

      assert.deepEqual(result.locus.embeddedApps, [app]);
    });

    it('merges ControlEntry elements into locus.controls', () => {
      const control1 = {record: {recording: true}};
      const control2 = {lock: {locked: false}};

      const result = createLocusFromHashTreeMessage({
        locusUrl: LOCUS_URL,
        locusStateElements: [
          createElement('ControlEntry', control1),
          createElement('ControlEntry', control2),
        ],
      });

      assert.deepEqual(result.locus.controls, {record: {recording: true}, lock: {locked: false}});
    });

    it('spreads Locus element data onto top level but removes managed keys', () => {
      const locusData = {
        url: 'should-be-overridden',
        someTopLevelField: 'value',
        // these are managed by other ObjectTypes and should be removed
        links: {should: 'be removed'},
        info: {should: 'be removed'},
        fullState: {should: 'be removed'},
        self: {should: 'be removed'},
        participants: [{should: 'be removed'}],
        mediaShares: [{should: 'be removed'}],
        controls: {should: 'be removed'},
        embeddedApps: [{should: 'be removed'}],
      };

      const result = createLocusFromHashTreeMessage({
        locusUrl: LOCUS_URL,
        locusStateElements: [createElement('Locus', locusData)],
      });

      assert.equal(result.locus.someTopLevelField, 'value');
      assert.deepEqual(result.locus.participants, []);
      assert.isUndefined(result.locus.links);
      assert.isUndefined(result.locus.info);
      assert.isUndefined(result.locus.fullState);
      assert.isUndefined(result.locus.self);
      assert.isUndefined(result.locus.mediaShares);
      assert.isUndefined(result.locus.controls);
      assert.isUndefined(result.locus.embeddedApps);
    });

    it('extracts Metadata element as metadata in the result', () => {
      const metadataData = {visibleDataSets: [{name: 'ds1', url: 'http://ds1.url'}]};
      const htMeta = {elementId: {type: 'Metadata', id: 99, version: 3}};

      const result = createLocusFromHashTreeMessage({
        locusUrl: LOCUS_URL,
        locusStateElements: [{htMeta, data: metadataData}],
      });

      assert.deepEqual(result.metadata, {...metadataData, htMeta});
      assert.isUndefined(result.locus.metadata);
    });

    it('handles a message with multiple element types', () => {
      const selfData = {id: 'self-1'};
      const participantData = {id: 'p1'};
      const infoData = {webExMeetingId: '456'};

      const result = createLocusFromHashTreeMessage({
        locusUrl: LOCUS_URL,
        locusStateElements: [
          createElement('Self', selfData),
          createElement('Participant', participantData),
          createElement('Info', infoData),
        ],
      });

      assert.deepEqual(result.locus.self, selfData);
      assert.deepEqual(result.locus.participants, [participantData]);
      assert.deepEqual(result.locus.info, infoData);
      assert.equal(result.locus.url, LOCUS_URL);
    });

    it('ignores unknown element types', () => {
      const result = createLocusFromHashTreeMessage({
        locusUrl: LOCUS_URL,
        locusStateElements: [createElement('UnknownType', {foo: 'bar'})],
      });

      assert.deepEqual(result.locus, {participants: [], url: LOCUS_URL});
    });
  });

  describe('findMeetingForHashTreeMessage', () => {
    const deviceUrl = 'https://devices.example.com/device1';

    function createMockMeetingCollection(meetings) {
      return {
        getAll: () => meetings,
      };
    }

    function createMockMeeting(id, hashTreeParsersMap) {
      return {
        id,
        locusInfo: {
          hashTreeParsers: hashTreeParsersMap,
        },
      };
    }

    function createSelfElement(devices) {
      return {
        htMeta: {elementId: {type: 'Self'}},
        data: {
          deviceUrl,
          devices,
        },
      };
    }

    it('returns the meeting when locusUrl matches a hashTreeParser directly', () => {
      const locusUrl = 'https://locus.example.com/loci/abc123';
      const parsersMap = new Map([[locusUrl, {state: 'active'}]]);
      const meeting = createMockMeeting('meeting1', parsersMap);
      const collection = createMockMeetingCollection({meeting1: meeting});

      const message = {locusUrl, locusStateElements: []};

      const result = findMeetingForHashTreeMessage(message, collection, deviceUrl);

      assert.equal(result, meeting);
    });

    it('returns undefined when no meeting matches and message has no locusStateElements', () => {
      const locusUrl = 'https://locus.example.com/loci/unknown';
      const parsersMap = new Map([['https://locus.example.com/loci/other', {state: 'active'}]]);
      const meeting = createMockMeeting('meeting1', parsersMap);
      const collection = createMockMeetingCollection({meeting1: meeting});

      const message = {locusUrl};

      const result = findMeetingForHashTreeMessage(message, collection, deviceUrl);

      assert.isUndefined(result);
    });

    it('returns undefined when no meeting matches and self element has no replaces', () => {
      const locusUrl = 'https://locus.example.com/loci/unknown';
      const parsersMap = new Map([['https://locus.example.com/loci/other', {state: 'active'}]]);
      const meeting = createMockMeeting('meeting1', parsersMap);
      const collection = createMockMeetingCollection({meeting1: meeting});

      const selfElement = createSelfElement([{url: deviceUrl}]);
      const message = {locusUrl, locusStateElements: [selfElement]};

      const result = findMeetingForHashTreeMessage(message, collection, deviceUrl);

      assert.isUndefined(result);
    });

    it('returns the meeting when locusUrl from replaces matches a hashTreeParser', () => {
      const oldLocusUrl = 'https://locus.example.com/loci/old';
      const newLocusUrl = 'https://locus.example.com/loci/new';
      const parsersMap = new Map([[oldLocusUrl, {state: 'active'}]]);
      const meeting = createMockMeeting('meeting1', parsersMap);
      const collection = createMockMeetingCollection({meeting1: meeting});

      const selfElement = createSelfElement([
        {url: deviceUrl, replaces: [{locusUrl: oldLocusUrl}]},
      ]);
      const message = {locusUrl: newLocusUrl, locusStateElements: [selfElement]};

      const result = findMeetingForHashTreeMessage(message, collection, deviceUrl);

      assert.equal(result, meeting);
    });

    it('returns undefined when replaces locusUrl does not match any hashTreeParser', () => {
      const oldLocusUrl = 'https://locus.example.com/loci/old';
      const newLocusUrl = 'https://locus.example.com/loci/new';
      const parsersMap = new Map([
        ['https://locus.example.com/loci/something-else', {state: 'active'}],
      ]);
      const meeting = createMockMeeting('meeting1', parsersMap);
      const collection = createMockMeetingCollection({meeting1: meeting});

      const selfElement = createSelfElement([
        {url: deviceUrl, replaces: [{locusUrl: oldLocusUrl}]},
      ]);
      const message = {locusUrl: newLocusUrl, locusStateElements: [selfElement]};

      const result = findMeetingForHashTreeMessage(message, collection, deviceUrl);

      assert.isUndefined(result);
    });

    it('returns undefined when meetingCollection is empty', () => {
      const collection = createMockMeetingCollection({});
      const message = {locusUrl: 'https://locus.example.com/loci/abc', locusStateElements: []};

      const result = findMeetingForHashTreeMessage(message, collection, deviceUrl);

      assert.isUndefined(result);
    });

    it('checks multiple meetings and returns the correct one', () => {
      const targetLocusUrl = 'https://locus.example.com/loci/target';
      const meeting1 = createMockMeeting(
        'meeting1',
        new Map([['https://locus.example.com/loci/other', {state: 'active'}]])
      );
      const meeting2 = createMockMeeting(
        'meeting2',
        new Map([[targetLocusUrl, {state: 'active'}]])
      );
      const collection = createMockMeetingCollection({meeting1, meeting2});

      const message = {locusUrl: targetLocusUrl, locusStateElements: []};

      const result = findMeetingForHashTreeMessage(message, collection, deviceUrl);

      assert.equal(result, meeting2);
    });

    it('ignores devices that do not match deviceUrl when looking for replaces', () => {
      const oldLocusUrl = 'https://locus.example.com/loci/old';
      const newLocusUrl = 'https://locus.example.com/loci/new';
      const parsersMap = new Map([[oldLocusUrl, {state: 'active'}]]);
      const meeting = createMockMeeting('meeting1', parsersMap);
      const collection = createMockMeetingCollection({meeting1: meeting});

      // self element has replaces, but on a different device
      const selfElement = createSelfElement([
        {url: 'https://devices.example.com/other-device', replaces: [{locusUrl: oldLocusUrl}]},
      ]);
      const message = {locusUrl: newLocusUrl, locusStateElements: [selfElement]};

      const result = findMeetingForHashTreeMessage(message, collection, deviceUrl);

      assert.isUndefined(result);
    });

    it('does not use self element if it is not of type Self', () => {
      const oldLocusUrl = 'https://locus.example.com/loci/old';
      const newLocusUrl = 'https://locus.example.com/loci/new';
      const parsersMap = new Map([[oldLocusUrl, {state: 'active'}]]);
      const meeting = createMockMeeting('meeting1', parsersMap);
      const collection = createMockMeetingCollection({meeting1: meeting});

      // element has replaces data but is not of type Self
      const nonSelfElement = {
        htMeta: {elementId: {type: 'Participant'}},
        data: {
          devices: [{url: deviceUrl, replaces: [{locusUrl: oldLocusUrl}]}],
        },
      };
      const message = {locusUrl: newLocusUrl, locusStateElements: [nonSelfElement]};

      const result = findMeetingForHashTreeMessage(message, collection, deviceUrl);

      assert.isUndefined(result);
    });
  });
});
