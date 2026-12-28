/*!
 * Copyright (c) 2015-2020 Cisco Systems, Inc. See LICENSE file.
 */

import 'jsdom-global/register';
import sinon from 'sinon';
import uuid from 'uuid';
import chai from 'chai';
import chaiAsPromised from 'chai-as-promised';
import {Credentials} from '@webex/webex-core';
import Support from '@webex/internal-plugin-support';
import MockWebex from '@webex/test-helper-mock-webex';
import ParameterError from '@webex/plugin-meetings/src/common/errors/parameter';
import Meetings from '@webex/plugin-meetings';
import Members from '@webex/plugin-meetings/src/members';
import MembersUtil from '@webex/plugin-meetings/src/members/util';
import * as MembersRequestImport from '@webex/plugin-meetings/src/members/request';
import Trigger from '@webex/plugin-meetings/src/common/events/trigger-proxy';
import {EVENT_TRIGGERS} from '@webex/plugin-meetings/src/constants';
import {
  ReclaimHostEmptyWrongKeyError,
  ReclaimHostIsHostAlreadyError,
  ReclaimHostNotAllowedError,
  ReclaimHostNotSupportedError,
} from '../../../../src/common/errors/reclaim-host-role-errors';

const {assert} = chai;

chai.use(chaiAsPromised);
sinon.assert.expose(chai.assert, {prefix: ''});

describe('plugin-meetings', () => {
  let webex;
  let url1;
  let fakeMembersCollection;

  describe('members', () => {
    const sandbox = sinon.createSandbox();
    let createMembers;
    let meeting;
    let membersRequestSpy;

    beforeEach(() => {
      fakeMembersCollection = {
        test1: {
          associatedUsers: new Set(),
          namespace: 'Meetings',
          participant: {
            state: 'JOINED',
            type: 'USER',
            person: {
              id: '6eb08f8b-bf69-3251-a126-b161bead2d21',
              phoneNumber: '+18578675309',
              isExternal: true,
              primaryDisplayString: '+18578675309',
            },
            devices: [
              {
                url: 'https://fakeURL.com',
                deviceType: 'SIP',
                state: 'JOINED',
                intents: [null],
                correlationId: '1234',
                provisionalUrl: 'dialout:///fake',
                isSparkPstn: true,
              },
              {
                url: 'dialout:///fakeagain',
                deviceType: 'PROVISIONAL',
                state: 'JOINED',
                intents: [null],
                correlationId: '4321',
                isVideoCallback: false,
                clientUrl: 'https://fakeURL',
                provisionalType: 'DIAL_OUT_ONLY',
                dialingStatus: 'SUCCESS',
              },
            ],
            status: {
              audioStatus: 'SENDRECV',
              videoStatus: 'INACTIVE',
            },
            id: 'test1',
            guest: true,
            resourceGuest: false,
            moderator: false,
            panelist: false,
            moveToLobbyNotAllowed: true,
            deviceUrl: 'https://fakeDeviceurl',
            url: 'fake participant url for test1',
          },
          id: 'test1',
          status: 'IN_MEETING',
          type: 'USER',
          isModerator: false,
          isHost: false,
          isSelf: false,
          isContentSharing: false,
          pairedWith: {},
        },
      };

      webex = new MockWebex({
        children: {
          meetings: Meetings,
          credentials: Credentials,
          support: Support,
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
          },
        },
      });

      url1 = `https://example.com/${uuid.v4()}`;

      membersRequestSpy = sinon.spy(MembersRequestImport, 'default');

      meeting = {
        request: sinon.mock().returns(Promise.resolve()),
        locusInfo: {
          sequence: {},
        },
      };

      createMembers = (options) => new Members({locusUrl: options.url, meeting}, {parent: webex});
    });

    afterEach(() => {
      membersRequestSpy.restore();
      sandbox.restore();
    });

    describe('constructor', () => {
      it('passes the meeting to the MembersRequest', () => {
        createMembers({});

        assert.calledOnceWithExactly(membersRequestSpy, {meeting}, {parent: webex});
      });
    });

    describe('#addMembers', () => {
      it('should invoke isInvalidInvitee and generateAddMemberOptions from MembersUtil when addMember is called with valid params', async () => {
        sandbox.spy(MembersUtil, 'isInvalidInvitee');
        sandbox.spy(MembersUtil, 'generateAddMemberOptions');

        const members = createMembers({url: url1});

        await members.addMember({phoneNumber: '+18578675309'});
        assert.calledOnce(MembersUtil.isInvalidInvitee);
        assert.calledOnce(MembersUtil.generateAddMemberOptions);
      });

      it('should throw a rejection if there is no locus url', async () => {
        const members = createMembers({url: false});

        assert.isRejected(members.addMember({email: 'test@cisco.com'}));
      });

      it('should accept valid SIP email addresses', async () => {
        sandbox.spy(MembersUtil, 'isInvalidInvitee');

        const members = createMembers({url: true});

        await members.addMember({email: 'sip:test@cisco.com'});

        assert.calledOnce(MembersUtil.isInvalidInvitee);
        assert.isFalse(
          MembersUtil.isInvalidInvitee({email: 'sip:test@cisco.com'}),
          'SIP email should be valid'
        );
      });

      it('should skip email validation if skipEmailValidation is true', async () => {
        sandbox.spy(MembersUtil, 'isInvalidInvitee');

        const members = createMembers({url: true});

        await members.addMember({email: '8618578675309', skipEmailValidation: true});

        assert.notCalled(MembersUtil.isInvalidInvitee);
      });

      it('should not skip email validation if skipEmailValidation is not equal true', async () => {
        sandbox.spy(MembersUtil, 'isInvalidInvitee');

        const members = createMembers({url: true});

        await members.addMember({email: '86185786@ds.com'});

        assert.called(MembersUtil.isInvalidInvitee);
      });

      it('should accept valid phone with isInternalNumber', async () => {
        sandbox.spy(MembersUtil, 'isInvalidInvitee');

        const members = createMembers({url: true});

        await members.addMember({phoneNumber: '+8618578675309', isInternalNumber: false});

        assert.calledOnce(MembersUtil.isInvalidInvitee);
        assert.isFalse(
          MembersUtil.isInvalidInvitee({phoneNumber: '+8618578675309', isInternalNumber: false})
        );
        assert.isTrue(
          MembersUtil.isInvalidInvitee({phoneNumber: '18578675309', isInternalNumber: false})
        );
        assert.isFalse(
          MembersUtil.isInvalidInvitee({phoneNumber: '18578675309', isInternalNumber: true})
        );
        assert.isTrue(
          MembersUtil.isInvalidInvitee({phoneNumber: '+8618578675309', isInternalNumber: true})
        );
      });

      it('should not crash if params is undefined', async () => {
        sandbox.spy(MembersUtil, 'isInvalidInvitee');

        const members = createMembers({url: true});

        try {
          await members.addMember(undefined);
        } catch (err) {
          assert.instanceOf(err, ParameterError);

          assert.equal(
            err.message,
            'The invitee must be defined with either a valid email, emailAddress or phoneNumber property.'
          );
        }

        assert.called(MembersUtil.isInvalidInvitee);
      });
    });

    describe('#admitMembers', () => {
      let members;
      beforeEach(() => {
        members = createMembers({url: url1});
        members.membersRequest.admitMember = sinon.stub().returns(Promise.resolve(true));
      });
      it('should return error if param memberIds is not provided', async () => {
        let error;
        await members.admitMembers().catch((e) => {
          error = e;
        });
        assert.deepEqual(error, new ParameterError('No member ids provided to admit.'));
      });

      it('should call membersRequest.admitMember as expected', async () => {
        await members.admitMembers(['uuid']);
        const arg1 = members.membersRequest.admitMember.getCall(0).args[0];
        assert.equal(arg1.sessionLocusUrls, undefined);
        assert.equal(arg1.locusUrl.includes('https://example.com/'), true);
        assert.deepEqual(arg1.memberIds, ['uuid']);

        const sessionLocusUrls = {
          authorizingLocusUrl: 'authorizingLocusUrl',
          mainLocusUrl: 'mainLocusUrl',
        };
        await members.admitMembers(['uuid'], sessionLocusUrls);
        const arg2 = members.membersRequest.admitMember.getCall(1).args[0];
        assert.equal(arg2.sessionLocusUrls, sessionLocusUrls);
        assert.equal(arg1.locusUrl.includes('https://example.com/'), true);
        assert.deepEqual(arg1.memberIds, ['uuid']);
      });
    });

    describe('#muteMember', () => {
      const testMuteMember = async (mute, isAudio) => {
        sandbox.spy(MembersUtil, 'generateMuteMemberOptions');

        const locusUrl = 'locus-url';
        const members = createMembers({url: locusUrl});
        const {membersRequest} = members;
        sandbox.spy(membersRequest, 'muteMember');

        const memberId = 'bob';

        await members.muteMember(memberId, mute, isAudio);
        assert.calledOnce(MembersUtil.generateMuteMemberOptions);
        assert.calledWith(
          MembersUtil.generateMuteMemberOptions,
          memberId,
          mute,
          members.locusUrl,
          isAudio
        );

        assert.calledOnce(membersRequest.muteMember);
        assert.calledWith(membersRequest.muteMember, {memberId, muted: mute, locusUrl, isAudio});
      };

      it('invokes expected functions when muteMember is called for mute=true, isAudio=true', async () => {
        testMuteMember(true, true);
      });

      it('invokes expected functions when muteMember is called for mute=true, isAudio=false', async () => {
        testMuteMember(true, false);
      });

      it('invokes expected functions when muteMember is called for mute=false, isAudio=true', async () => {
        testMuteMember(false, true);
      });

      it('invokes expected functions when muteMember is called for mute=false, isAudio=false', async () => {
        testMuteMember(false, false);
      });
    });

    describe('#transferHostToMember', () => {
      it('should reject if no locus url is set and no breakoutLocusUrl is provided', async () => {
        const members = createMembers({url: false});

        await assert.isRejected(members.transferHostToMember('bob'));
      });

      it('should reject if no memberId is provided', async () => {
        const members = createMembers({url: url1});

        await assert.isRejected(members.transferHostToMember());
      });

      it('uses the main locus url when no breakoutLocusUrl is provided', async () => {
        sandbox.spy(MembersUtil, 'generateTransferHostMemberOptions');

        const members = createMembers({url: url1});
        const {membersRequest} = members;
        sandbox.spy(membersRequest, 'transferHostToMember');

        await members.transferHostToMember('bob', true);

        assert.calledOnceWithExactly(
          MembersUtil.generateTransferHostMemberOptions,
          'bob',
          true,
          url1
        );
        assert.calledOnceWithExactly(membersRequest.transferHostToMember, {
          memberId: 'bob',
          moderator: true,
          locusUrl: url1,
        });
      });

      it('uses the breakoutLocusUrl when provided', async () => {
        sandbox.spy(MembersUtil, 'generateTransferHostMemberOptions');

        const members = createMembers({url: url1});
        const {membersRequest} = members;
        sandbox.spy(membersRequest, 'transferHostToMember');

        const breakoutLocusUrl = 'https://example.com/breakout-locus';

        await members.transferHostToMember('bob', true, breakoutLocusUrl);

        assert.calledOnceWithExactly(
          MembersUtil.generateTransferHostMemberOptions,
          'bob',
          true,
          breakoutLocusUrl
        );
        assert.calledOnceWithExactly(membersRequest.transferHostToMember, {
          memberId: 'bob',
          moderator: true,
          locusUrl: breakoutLocusUrl,
          authorizingLocusUrl: url1,
        });
      });
    });

    describe('#clearMembers', () => {
      it('should send clear event if clear members', () => {
        const members = createMembers({url: url1});
        members.membersCollection.setAll(fakeMembersCollection);
        sinon.stub(Trigger, 'trigger');
        members.clearMembers();
        assert.deepEqual(members.membersCollection.members, {});
        assert.calledWith(
          Trigger.trigger,
          members,
          {
            file: 'members',
            function: 'clearMembers',
          },
          EVENT_TRIGGERS.MEMBERS_CLEAR,
          {}
        );
        sinon.restore();
      });

      it('should not clear memberIdByHistoryCsi so it survives member removal (e.g. BO entry/exit)', () => {
        const members = createMembers({url: url1});
        members.memberIdByHistoryCsi.set(1000, 'test1');
        members.clearMembers();
        assert.strictEqual(members.memberIdByHistoryCsi.size, 1);
        assert.strictEqual(members.memberIdByHistoryCsi.get(1000), 'test1');
      });

      it("captures the current members' CSIs into memberIdByHistoryCsi before resetting", () => {
        const members = createMembers({url: url1});
        members.membersCollection.setAll({
          m1: {id: 'm1', participant: {devices: [{csis: [1000, 1001]}]}},
          m2: {id: 'm2', participant: {devices: [{csis: [2000]}]}},
        });
        sinon.stub(Trigger, 'trigger');
        members.clearMembers();
        assert.strictEqual(members.memberIdByHistoryCsi.get(1000), 'm1');
        assert.strictEqual(members.memberIdByHistoryCsi.get(1001), 'm1');
        assert.strictEqual(members.memberIdByHistoryCsi.get(2000), 'm2');
        sinon.restore();
      });
    });
    describe('#locusParticipantsUpdate', () => {
      beforeEach(() => {
        sinon.stub(Trigger, 'trigger');
      });

      afterEach(() => {
        sinon.restore();
      });

      it('should send member update event with session info', () => {
        const members = createMembers({url: url1});
        const fakePayload = {
          participants: {
            forEach: sinon.stub(),
          },
          isReplace: true,
        };

        members.locusParticipantsUpdate(fakePayload);

        assert.calledWith(
          Trigger.trigger,
          members,
          {
            file: 'members',
            function: 'locusParticipantsUpdate',
          },
          EVENT_TRIGGERS.MEMBERS_UPDATE,
          {
            delta: {added: [], updated: [], removedIds: []},
            full: {},
            isReplace: true,
          }
        );
      });

      it('should handle participants being removed', () => {
        const members = createMembers({url: url1});

        // setup the collection with a fake member
        members.membersCollection.setAll(fakeMembersCollection);
        assert.equal(Object.keys(members.membersCollection.getAll()).length, 1);

        // remove the member
        members.locusParticipantsUpdate({
          participants: [],
          removedParticipantIds: ['test1'],
        });

        assert.equal(Object.keys(members.membersCollection.getAll()).length, 0);

        // check that the event was emitted
        assert.calledWith(
          Trigger.trigger,
          members,
          {
            file: 'members',
            function: 'locusParticipantsUpdate',
          },
          EVENT_TRIGGERS.MEMBERS_UPDATE,
          {
            delta: {added: [], updated: [], removedIds: ['test1']},
            full: {},
            isReplace: false,
            stageRelevantChanges: {participantIds: ['test1'], panelistDemotedIds: []},
          }
        );
      });

      it('reports participant changes and session switches without changing other event fields', () => {
        const members = createMembers({url: url1});
        members.membersCollection.setAll(fakeMembersCollection);

        members.locusParticipantsUpdate({
          participants: [],
          removedParticipantIds: ['test1'],
          isSessionSwitched: true,
        });

        assert.calledWith(
          Trigger.trigger,
          members,
          {file: 'members', function: 'locusParticipantsUpdate'},
          EVENT_TRIGGERS.MEMBERS_UPDATE,
          {
            delta: {added: [], updated: [], removedIds: ['test1']},
            full: {},
            isReplace: false,
            isSessionSwitched: true,
            stageRelevantChanges: {participantIds: ['test1'], panelistDemotedIds: []},
          }
        );
      });

      describe('handles members with paired devices correctly', () => {
        const runCheck = (propsForUpdate, expectedPropsOnPairedMember) => {
          const members = createMembers({url: url1});

          const DEVICE_PARTICIPANT_URL = 'fake participant url for test2';

          members.membersCollection.setAll(fakeMembersCollection);

          // simulate a locus update with a member that has a paired device
          members.locusParticipantsUpdate({
            ...propsForUpdate,
            participants: [
              {
                id: 'test1',
                type: 'USER',
                person: {},
                devices: [
                  {
                    intents: [
                      {
                        type: 'OBSERVE',
                        associatedWith: DEVICE_PARTICIPANT_URL,
                      },
                    ],
                  },
                ],
              },
              {
                id: 'test2',
                type: 'RESOURCE_ROOM',
                person: {},
                devices: [
                  {
                    state: 'JOINED',
                    intents: [null],
                  },
                ],
                url: DEVICE_PARTICIPANT_URL,
              },
            ],
          });

          let member = members.membersCollection.get('test1');
          assert.isDefined(member.pairedWith);
          assert.strictEqual(member.pairedWith.participantUrl, DEVICE_PARTICIPANT_URL);
          assert.strictEqual(member.pairedWith.memberId, 'test2');

          let pairedDeviceMember = members.membersCollection.get('test2');
          assert(pairedDeviceMember.associatedUsers.has(member.id));
          assert.strictEqual(pairedDeviceMember.associatedUser, member.id);
          assert.strictEqual(pairedDeviceMember.associatedUsers.size, 1);

          assert.strictEqual(
            pairedDeviceMember.isPairedWithSelf,
            expectedPropsOnPairedMember.isPairedWithSelf
          );
          assert.strictEqual(pairedDeviceMember.isHost, expectedPropsOnPairedMember.isHost);

          // now simulate the user and paired device leaving the meeting
          members.locusParticipantsUpdate({
            ...propsForUpdate,
            participants: [
              {
                id: 'test1',
                type: 'USER',
                person: {},
                devices: [],
              },
              {
                id: 'test2',
                type: 'RESOURCE_ROOM',
                person: {},
                devices: [],
              },
            ],
          });

          // and check that all the relevant properties were reset
          member = members.membersCollection.get('test1');
          assert.isDefined(member.pairedWith);
          assert.isUndefined(member.pairedWith.participantUrl);
          assert.isUndefined(member.pairedWith.memberId);

          pairedDeviceMember = members.membersCollection.get('test2');
          assert.strictEqual(pairedDeviceMember.associatedUser, null);
          assert.strictEqual(pairedDeviceMember.associatedUsers.size, 0);

          assert.strictEqual(pairedDeviceMember.isPairedWithSelf, false);
          assert.strictEqual(pairedDeviceMember.isHost, false);
        };

        it('sets the right properties when a member has a paired device', () => {
          runCheck({}, {isPairedWithSelf: false, isHost: false});
        });

        it('sets the right properties when a member has a paired device (isSelf)', () => {
          runCheck({selfId: 'test1'}, {isPairedWithSelf: true, isHost: false});
        });

        it('sets the right properties when a member has a paired device (isHost)', () => {
          runCheck({hostId: 'test1'}, {isPairedWithSelf: false, isHost: true});
        });
      });
    });
    describe('#sendDialPadKey', () => {
      it('should throw a rejection when calling sendDialPadKey with no tones', async () => {
        const members = createMembers({url: url1});

        assert.isRejected(members.sendDialPadKey());
      });

      it('should throw a rejection when calling sendDialPadKey with no member is found', async () => {
        const members = createMembers({url: url1});

        assert.isRejected(members.sendDialPadKey('1', '1234'));
      });

      it('should call genderateSendDTMFOptions with proper options on Members util if we the member is valid', async () => {
        sandbox.spy(MembersUtil, 'genderateSendDTMFOptions');
        const members = createMembers({url: url1});

        members.membersCollection.setAll(fakeMembersCollection);
        await members.sendDialPadKey('1', 'test1');
        assert.calledWith(
          MembersUtil.genderateSendDTMFOptions,
          'https://fakeURL.com',
          '1',
          'test1',
          url1
        );
      });

      it('should call the sendDialPadKey method on membersRequest if the member is valid', async () => {
        const members = createMembers({url: url1});

        const {membersRequest} = members;

        assert.exists(membersRequest);
        const sendDialPadKeyspy = sandbox.spy(membersRequest, 'sendDialPadKey');

        members.membersCollection.setAll(fakeMembersCollection);
        await members.sendDialPadKey('1', 'test1');
        assert.calledOnce(sendDialPadKeyspy);
      });
    });

    describe('#cancelPhoneInvite', () => {
      it('should invoke isInvalidInvitee and generateAddMemberOptions from MembersUtil when addMember is called with valid params', async () => {
        sandbox.spy(MembersUtil, 'isInvalidInvitee');
        sandbox.spy(MembersUtil, 'cancelPhoneInviteOptions');

        const members = createMembers({url: url1});

        await members.cancelPhoneInvite({phoneNumber: '+18578675309'});
        assert.calledOnce(MembersUtil.isInvalidInvitee);
        assert.calledOnce(MembersUtil.cancelPhoneInviteOptions);
      });

      it('should throw a rejection if there is no locus url', async () => {
        const members = createMembers({url: false});

        assert.isRejected(members.cancelPhoneInvite({phoneNumber: '+18578675309'}));
      });
    });

    describe('#cancelInviteByMemberId', () => {
      const memberId = uuid.v4();
      it('should invoke cancelInviteByMemberIdOptions from MembersUtil when cancelInviteByMemberId is called with valid params', async () => {
        sandbox.spy(MembersUtil, 'cancelInviteByMemberIdOptions');

        const members = createMembers({url: url1});

        await members.cancelInviteByMemberId({memberId});
        assert.calledOnce(MembersUtil.cancelInviteByMemberIdOptions);
      });

      it('should invoke cancelInviteByMemberIdOptions from MembersUtil when cancelInviteByMemberId is called with isInternalNumber', async () => {
        sandbox.spy(MembersUtil, 'cancelInviteByMemberIdOptions');

        const members = createMembers({url: url1});

        await members.cancelInviteByMemberId({memberId, isInternalNumber: true});
        assert.calledOnce(MembersUtil.cancelInviteByMemberIdOptions);
      });

      it('should throw a rejection if there is no locus url', async () => {
        const members = createMembers({url: false});

        assert.isRejected(members.cancelInviteByMemberId({memberId}));
      });

      it('should throw a rejection if memberId is not provided', async () => {
        const members = createMembers({url: url1});

        assert.isRejected(members.cancelInviteByMemberId({}));
        assert.isRejected(members.cancelInviteByMemberId({memberId: null}));
        assert.isRejected(members.cancelInviteByMemberId({memberId: undefined}));
      });
    });

    describe('#assignRoles', () => {
      const fakeRoles = [
        {type: 'PRESENTER', hasRole: true},
        {type: 'MODERATOR', hasRole: false},
        {type: 'COHOST', hasRole: true},
      ];

      const resolvedValue = 'it worked';

      const genericMessage = 'Generic error from the API';

      const setup = (locusUrl, errorCode) => {
        const members = createMembers({url: locusUrl});

        const spies = {
          generateRoleAssignmentMemberOptions: sandbox.spy(
            MembersUtil,
            'generateRoleAssignmentMemberOptions'
          ),
        };

        if (errorCode) {
          spies.assignRolesMember = sandbox
            .stub(members.membersRequest, 'assignRolesMember')
            .rejects({body: {errorCode}, message: genericMessage});
        } else {
          spies.assignRolesMember = sandbox
            .stub(members.membersRequest, 'assignRolesMember')
            .resolves(resolvedValue);
        }

        return {members, spies};
      };

      const checkInvalid = async (resultPromise, expectedMessage, spies) => {
        await assert.isRejected(resultPromise, ParameterError, expectedMessage);
        assert.notCalled(spies.generateRoleAssignmentMemberOptions);
        assert.notCalled(spies.assignRolesMember);
      };

      const checkError = async (
        error,
        expectedMemberId,
        expectedRoles,
        expectedLocusUrl,
        resultPromise,
        expectedMessage,
        spies
      ) => {
        await assert.isRejected(resultPromise, error, expectedMessage);
        assert.calledOnceWithExactly(
          spies.generateRoleAssignmentMemberOptions,
          expectedMemberId,
          expectedRoles,
          expectedLocusUrl
        );
        assert.calledOnceWithExactly(spies.assignRolesMember, {
          memberId: expectedMemberId,
          roles: expectedRoles,
          locusUrl: expectedLocusUrl,
        });
      };

      const checkValid = async (
        resultPromise,
        spies,
        expectedMemberId,
        expectedRoles,
        expectedLocusUrl
      ) => {
        const resolvedValue = await assert.isFulfilled(resultPromise);
        assert.calledOnceWithExactly(
          spies.generateRoleAssignmentMemberOptions,
          expectedMemberId,
          expectedRoles,
          expectedLocusUrl
        );
        assert.calledOnceWithExactly(spies.assignRolesMember, {
          memberId: expectedMemberId,
          roles: expectedRoles,
          locusUrl: expectedLocusUrl,
        });
        assert.strictEqual(resolvedValue, resolvedValue);
      };

      it('should not make a request if there is no member id', async () => {
        const {members, spies} = setup(url1);

        const resultPromise = members.assignRoles();

        await checkInvalid(
          resultPromise,
          'The member id must be defined to assign the roles to a member.',
          spies
        );
      });

      it('should not make a request if there is no locus url', async () => {
        const {members, spies} = setup();

        const resultPromise = members.assignRoles(uuid.v4());

        await checkInvalid(
          resultPromise,
          'The associated locus url for this meetings members object must be defined.',
          spies
        );
      });

      it('should not make a request if locus throws ReclaimHostNotSupportedError', async () => {
        const memberId = uuid.v4();
        const {members, spies} = setup(url1, 2400127);

        const resultPromise = members.assignRoles(memberId, fakeRoles);

        await checkError(
          ReclaimHostNotSupportedError,
          memberId,
          fakeRoles,
          url1,
          resultPromise,
          'Non converged meetings, PSTN or SIP users in converged meetings are not supported currently.',
          spies
        );
      });

      it('should not make a request if locus throws ReclaimHostNotAllowedError', async () => {
        const memberId = uuid.v4();
        const {members, spies} = setup(url1, 2403135);

        const resultPromise = members.assignRoles(memberId, fakeRoles);

        await checkError(
          ReclaimHostNotAllowedError,
          memberId,
          fakeRoles,
          url1,
          resultPromise,
          'Reclaim Host Role Not Allowed For Other Participants. Participants cannot claim host role in PMR meeting, space instant meeting or escalated instant meeting. However, the original host still can reclaim host role when it manually makes another participant to be the host.',
          spies
        );
      });

      it('should not make a request if locus throws ReclaimHostEmptyWrongKeyError', async () => {
        const memberId = uuid.v4();
        const {members, spies} = setup(url1, 2403136);

        const resultPromise = members.assignRoles(memberId, fakeRoles);

        await checkError(
          ReclaimHostEmptyWrongKeyError,
          memberId,
          fakeRoles,
          url1,
          resultPromise,
          'Host Key Not Specified Or Matched. The original host can reclaim the host role without entering the host key. However, any other person who claims the host role must enter the host key to get it.',
          spies
        );
      });

      it('should not make a request if locus throws ReclaimHostIsHostAlreadyError', async () => {
        const memberId = uuid.v4();
        const {members, spies} = setup(url1, 2409150);

        const resultPromise = members.assignRoles(memberId, fakeRoles);

        await checkError(
          ReclaimHostIsHostAlreadyError,
          memberId,
          fakeRoles,
          url1,
          resultPromise,
          'Participant Having Host Role Already. Participant who sends request to reclaim host role has already a host role.',
          spies
        );
      });

      it('should not make a request if locus throws a different error', async () => {
        const memberId = uuid.v4();
        const {members, spies} = setup(url1, 1234);

        const resultPromise = members.assignRoles(memberId, fakeRoles);

        await checkError(
          {body: {errorCode: 1234}, message: genericMessage},
          memberId,
          fakeRoles,
          url1,
          resultPromise,
          genericMessage,
          spies
        );
      });

      it('should make the correct request when called with roles', async () => {
        const memberId = uuid.v4();
        const {members, spies} = setup(url1);

        const resultPromise = members.assignRoles(memberId, fakeRoles);

        await checkValid(resultPromise, spies, memberId, fakeRoles, url1);
      });
    });

    describe('#raiseOrLowerHand', () => {
      const setup = (locusUrl) => {
        const members = createMembers({url: locusUrl});

        const spies = {
          generateRaiseHandMemberOptions: sandbox.spy(
            MembersUtil,
            'generateRaiseHandMemberOptions'
          ),
          raiseOrLowerHandMember: sandbox.spy(members.membersRequest, 'raiseOrLowerHandMember'),
        };

        return {members, spies};
      };

      const checkInvalid = async (resultPromise, expectedMessage, spies) => {
        await assert.isRejected(resultPromise, ParameterError, expectedMessage);
        assert.notCalled(spies.generateRaiseHandMemberOptions);
        assert.notCalled(spies.raiseOrLowerHandMember);
      };

      const checkValid = async (
        resultPromise,
        spies,
        expectedMemberId,
        expectedRaise,
        expectedLocusUrl
      ) => {
        await assert.isFulfilled(resultPromise);
        assert.calledOnceWithExactly(
          spies.generateRaiseHandMemberOptions,
          expectedMemberId,
          expectedRaise,
          expectedLocusUrl
        );
        assert.calledOnceWithExactly(spies.raiseOrLowerHandMember, {
          memberId: expectedMemberId,
          raised: expectedRaise,
          locusUrl: expectedLocusUrl,
        });
        assert.strictEqual(resultPromise, spies.raiseOrLowerHandMember.getCall(0).returnValue);
      };

      it('should not make a request if there is no member id', async () => {
        const {members, spies} = setup(url1);

        const resultPromise = members.raiseOrLowerHand();

        await checkInvalid(
          resultPromise,
          'The member id must be defined to raise/lower the hand of the member.',
          spies
        );
      });

      it('should not make a request if there is no locus url', async () => {
        const {members, spies} = setup();

        const resultPromise = members.raiseOrLowerHand(uuid.v4());

        await checkInvalid(
          resultPromise,
          'The associated locus url for this meetings members object must be defined.',
          spies
        );
      });

      it('should make the correct request when called with raise as true', async () => {
        const memberId = uuid.v4();
        const {members, spies} = setup(url1);

        const resultPromise = members.raiseOrLowerHand(memberId, true);

        await checkValid(resultPromise, spies, memberId, true, url1);
      });

      it('should make the correct request when called with raise as false', async () => {
        const memberId = uuid.v4();
        const {members, spies} = setup(url1);

        const resultPromise = members.raiseOrLowerHand(memberId, false);

        await checkValid(resultPromise, spies, memberId, false, url1);
      });

      it('should make the correct request when called with raise as default', async () => {
        const memberId = uuid.v4();
        const {members, spies} = setup(url1);

        const resultPromise = members.raiseOrLowerHand(memberId);

        await checkValid(resultPromise, spies, memberId, true, url1);
      });
    });

    describe('#lowerAllHands', () => {
      const setup = (locusUrl) => {
        const members = createMembers({url: locusUrl});

        const spies = {
          generateLowerAllHandsMemberOptions: sandbox.spy(
            MembersUtil,
            'generateLowerAllHandsMemberOptions'
          ),
          lowerAllHandsMember: sandbox.spy(members.membersRequest, 'lowerAllHandsMember'),
        };

        return {members, spies};
      };

      const checkInvalid = async (resultPromise, expectedMessage, spies) => {
        await assert.isRejected(resultPromise, ParameterError, expectedMessage);
        assert.notCalled(spies.generateLowerAllHandsMemberOptions);
        assert.notCalled(spies.lowerAllHandsMember);
      };

      const checkValid = async (
        resultPromise,
        spies,
        expectedRequestingMemberId,
        expectedLocusUrl,
        expectedRoles
      ) => {
        await assert.isFulfilled(resultPromise);
        assert.calledOnceWithExactly(
          spies.generateLowerAllHandsMemberOptions,
          expectedRequestingMemberId,
          expectedLocusUrl,
          expectedRoles
        );
        assert.calledOnceWithExactly(spies.lowerAllHandsMember, {
          requestingParticipantId: expectedRequestingMemberId,
          locusUrl: expectedLocusUrl,
          ...(expectedRoles !== undefined && {roles: expectedRoles}),
        });
        assert.strictEqual(resultPromise, spies.lowerAllHandsMember.getCall(0).returnValue);
      };

      it('should not make a request if there is no requestingMemberId', async () => {
        const {members, spies} = setup(url1);

        const resultPromise = members.lowerAllHands();

        await checkInvalid(
          resultPromise,
          'The requestingMemberId must be defined to lower all hands in a meeting.',
          spies
        );
      });

      it('should not make a request if there is no locus url', async () => {
        const {members, spies} = setup();

        const resultPromise = members.lowerAllHands(uuid.v4());

        await checkInvalid(
          resultPromise,
          'The associated locus url for this meetings members object must be defined.',
          spies
        );
      });

      it('should make the correct request when called with requestingMemberId', async () => {
        const requestingMemberId = uuid.v4();
        const {members, spies} = setup(url1);

        const resultPromise = members.lowerAllHands(requestingMemberId);

        await checkValid(resultPromise, spies, requestingMemberId, url1);
      });

      it('should make the correct request when called with valid requestingMemberId and roles', async () => {
        const requestingMemberId = 'test-member-id';
        const roles = ['panelist', 'attendee'];
        const {members, spies} = setup('test-locus-url');

        const resultPromise = members.lowerAllHands(requestingMemberId, roles);

        await checkValid(resultPromise, spies, requestingMemberId, 'test-locus-url', roles);
      });

      it('should handle an empty roles array correctly', async () => {
        const requestingMemberId = 'test-member-id';
        const roles = [];
        const {members, spies} = setup('test-locus-url');

        const resultPromise = members.lowerAllHands(requestingMemberId, roles);

        await checkValid(resultPromise, spies, requestingMemberId, 'test-locus-url', roles);
      });
    });

    describe('#editDisplayName', () => {
      const setup = (locusUrl) => {
        const members = createMembers({url: locusUrl});

        const spies = {
          generateEditDisplayNameMemberOptions: sandbox.spy(
            MembersUtil,
            'generateEditDisplayNameMemberOptions'
          ),
          editDisplayNameMember: sandbox.spy(members.membersRequest, 'editDisplayNameMember'),
        };

        return {members, spies};
      };

      const checkInvalid = async (resultPromise, expectedMessage, spies) => {
        await assert.isRejected(resultPromise, ParameterError, expectedMessage);
        assert.notCalled(spies.generateEditDisplayNameMemberOptions);
        assert.notCalled(spies.editDisplayNameMember);
      };

      const checkValid = async (
        resultPromise,
        spies,
        expectedMemberId,
        expectedRequestingParticipantId,
        expectedAlias,
        expectedLocusUrl,
        expectedSuffix
      ) => {
        await assert.isFulfilled(resultPromise);
        assert.calledOnceWithExactly(
          spies.generateEditDisplayNameMemberOptions,
          expectedMemberId,
          expectedRequestingParticipantId,
          expectedAlias,
          expectedLocusUrl,
          expectedSuffix
        );
        assert.calledOnceWithExactly(spies.editDisplayNameMember, {
          memberId: expectedMemberId,
          requestingParticipantId: expectedRequestingParticipantId,
          alias: expectedAlias,
          locusUrl: expectedLocusUrl,
          suffix: expectedSuffix,
        });
        assert.strictEqual(resultPromise, spies.editDisplayNameMember.getCall(0).returnValue);
      };

      it('should not make a request if there is no memberId', async () => {
        const {members, spies} = setup(url1);

        const resultPromise = members.editDisplayName();

        await checkInvalid(
          resultPromise,
          'The member id must be defined to edit display name of the member.',
          spies
        );
      });

      it('should not make a request if there is no locus url', async () => {
        const {members, spies} = setup();

        const resultPromise = members.editDisplayName(uuid.v4());

        await checkInvalid(
          resultPromise,
          'The associated locus url for this meetings members object must be defined.',
          spies
        );
      });

      it('should make the correct request when called with respective parameters', async () => {
        const requestingParticipantId = uuid.v4();
        const memberId = uuid.v4();
        const alias = 'aliasName';
        const suffix = 'suffixName';
        const {members, spies} = setup(url1);

        const resultPromise = members.editDisplayName(
          memberId,
          requestingParticipantId,
          alias,
          suffix
        );

        await checkValid(
          resultPromise,
          spies,
          memberId,
          requestingParticipantId,
          alias,
          url1,
          suffix
        );
      });

      it('should make the correct request when called with respective parameters - no suffix', async () => {
        const requestingParticipantId = uuid.v4();
        const memberId = uuid.v4();
        const alias = 'aliasName';
        const {members, spies} = setup(url1);

        const resultPromise = members.editDisplayName(memberId, requestingParticipantId, alias);

        await checkValid(resultPromise, spies, memberId, requestingParticipantId, alias, url1);
      });
    });

    describe('findMemberByCurrentCsi()', () => {
      [
        {description: 'minimum unsigned', csi: 1, statusCsis: [1]},
        {description: 'maximum unsigned', csi: 4294967295, statusCsis: [4294967295]},
        {description: 'low audio', csi: 2, statusCsis: [2]},
        {description: 'exact video', csi: 2276691713, statusCsis: [2276691713]},
        {description: 'corresponding audio', csi: 2276691713, statusCsis: [2276691712]},
        {description: 'corresponding video', csi: 2276691712, statusCsis: [2276691713]},
        {description: 'first speaker view', csi: 2276691715, statusCsis: [2276691713]},
        {description: 'second speaker view', csi: 2276691717, statusCsis: [2276691713]},
        {description: 'third speaker view', csi: 2276691719, statusCsis: [2276691713]},
        {description: 'unchanged stereo view', csi: 2276691721, statusCsis: [2276691721]},
      ].forEach(({description, csi, statusCsis}) => {
        it(`resolves the ${description} CSI from current status`, () => {
          const members = createMembers({url: url1});
          const member = {
            participant: {
              state: 'JOINED',
              status: {csis: statusCsis, videoStatus: 'RECVONLY'},
            },
          };
          members.membersCollection.setAll({unrelated: {participant: {}}, target: member});

          assert.strictEqual(members.findMemberByCurrentCsi(csi), member);
        });
      });

      it('prefers an exact match anywhere in the roster over an audio fallback', () => {
        const members = createMembers({url: url1});
        const audioMember = {participant: {status: {csis: [2276691712]}}};
        const videoMember = {participant: {status: {csis: [2276691713]}}};
        members.membersCollection.setAll({audioMember, videoMember});

        assert.strictEqual(members.findMemberByCurrentCsi(2276691713), videoMember);
      });

      it('does not resolve obsolete device or historical CSIs', () => {
        const members = createMembers({url: url1});
        const member = {
          participant: {
            status: {csis: [2782623489]},
            devices: [{csis: [2426012161]}],
          },
        };
        members.membersCollection.setAll({target: member, empty: {participant: {status: {}}}});
        members.memberIdByHistoryCsi.set(2426012161, 'target');

        assert.strictEqual(members.findMemberByCurrentCsi(2426012161), undefined);
        assert.strictEqual(members.findMemberByCsi(2426012161), member);
      });

      it('does not normalize stereo view as a speaker view', () => {
        const members = createMembers({url: url1});
        members.membersCollection.setAll({
          target: {participant: {status: {csis: [2276691713]}}},
        });

        assert.strictEqual(members.findMemberByCurrentCsi(2276691721), undefined);
      });

      [0, -1, 0x100000000, 1.5, NaN, Infinity, undefined].forEach((csi) => {
        it(`rejects invalid CSI ${csi}`, () => {
          const members = createMembers({url: url1});

          assert.throws(() => members.findMemberByCurrentCsi(csi), ParameterError);
        });
      });
    });

    describe('findMemberByCsi()', () => {
      let members;

      // fake collection that contains all combinations of members data structure (with respect to CSIs)
      const fakeCollection = {
        oneWithoutDevices: {
          participant: {},
        },
        oneWithEmptyDevices: {
          participant: {
            devices: [],
          },
        },
        oneWithDevicesWithoutCsis: {
          participant: {
            devices: [
              {
                url: 'https://fakeURL1.com',
                deviceType: 'SIP',
                state: 'JOINED',
                csis: [],
              },
              {
                url: 'dialout:///fakeagain',
                deviceType: 'PROVISIONAL',
                state: 'JOINED',
              },
            ],
          },
          id: 'abc-123-abc-123',
          status: 'IN_MEETING',
        },
        oneWithSomeCsis: {
          participant: {
            devices: [
              {
                url: 'https://fakeURL2.com',
                deviceType: 'SIP',
                state: 'JOINED',
                csis: [1000, 1001, 1002],
              },
              {
                url: 'https://fakeURL3.com',
                deviceType: 'SIP',
                state: 'JOINED',
                csis: [2000, 2001, 2002],
              },
            ],
          },
        },
      };

      beforeEach(() => {
        members = createMembers({url: url1});
        members.membersCollection.setAll(fakeCollection);
      });

      it('returns undefined if member not found', () => {
        assert.strictEqual(members.findMemberByCsi(123), undefined);
      });

      it('returns correct member when CSI matches the first device', () => {
        assert.strictEqual(members.findMemberByCsi(1001), fakeCollection.oneWithSomeCsis);
      });

      it('returns correct member when CSI matches the second device', () => {
        assert.strictEqual(members.findMemberByCsi(2001), fakeCollection.oneWithSomeCsis);
      });

      it('falls back to memberIdByHistoryCsi when CSI is no longer on the current devices', () => {
        members.memberIdByHistoryCsi.set(9999, 'oneWithDevicesWithoutCsis');
        assert.strictEqual(members.findMemberByCsi(9999), fakeCollection.oneWithDevicesWithoutCsis);
      });

      it('returns undefined when the memberIdByHistoryCsi entry points to a removed member', () => {
        members.memberIdByHistoryCsi.set(8888, 'not-in-collection');
        assert.strictEqual(members.findMemberByCsi(8888), undefined);
      });

      it('prefers a current device match over a memberIdByHistoryCsi match', () => {
        members.memberIdByHistoryCsi.set(1001, 'oneWithDevicesWithoutCsis');
        assert.strictEqual(members.findMemberByCsi(1001), fakeCollection.oneWithSomeCsis);
      });
    });

    describe('memberIdByHistoryCsi tracking', () => {
      let members;

      const participantWithCsis = (id, csis) => ({
        id,
        type: 'USER',
        person: {},
        devices: [{csis}],
      });

      beforeEach(() => {
        sinon.stub(Trigger, 'trigger');
        members = createMembers({url: url1});
      });

      afterEach(() => {
        sinon.restore();
      });

      it('does not populate the map when adding a brand new member', () => {
        members.locusParticipantsUpdate({
          participants: [participantWithCsis('m1', [1000])],
        });
        assert.strictEqual(members.memberIdByHistoryCsi.size, 0);
      });

      it('does not populate the map when devices have not changed between updates', () => {
        const devices = [{csis: [1000]}];

        members.locusParticipantsUpdate({
          participants: [{id: 'm1', type: 'USER', person: {}, devices}],
        });
        members.locusParticipantsUpdate({
          participants: [{id: 'm1', type: 'USER', person: {}, devices}],
        });

        assert.strictEqual(members.memberIdByHistoryCsi.size, 0);
      });

      it('captures previous CSIs into the map when devices change on update', () => {
        members.locusParticipantsUpdate({
          participants: [participantWithCsis('m1', [1000, 1001])],
        });
        members.locusParticipantsUpdate({
          participants: [participantWithCsis('m1', [2000])],
        });

        assert.strictEqual(members.memberIdByHistoryCsi.get(1000), 'm1');
        assert.strictEqual(members.memberIdByHistoryCsi.get(1001), 'm1');
      });

      it('preserves history when a member is removed and re-added (breakout scenario)', () => {
        members.locusParticipantsUpdate({
          participants: [participantWithCsis('m1', [1000])],
        });
        // change devices so previous CSIs are captured into history
        members.locusParticipantsUpdate({
          participants: [participantWithCsis('m1', [2000])],
        });
        // remove the member
        members.locusParticipantsUpdate({
          participants: [],
          removedParticipantIds: ['m1'],
        });

        assert.strictEqual(members.memberIdByHistoryCsi.get(1000), 'm1');

        // re-add the member with brand new CSIs
        members.locusParticipantsUpdate({
          participants: [participantWithCsis('m1', [3000])],
        });

        const member = members.findMemberByCsi(1000);
        assert.isDefined(member);
        assert.strictEqual(member.id, 'm1');
      });

      it("captures the removed member's current CSIs even without a prior device-change update", () => {
        // member is added, then removed in the very next delta without any
        // intermediate device-change update - their current CSIs must still be
        // captured into the history map on removal
        members.locusParticipantsUpdate({
          participants: [participantWithCsis('m1', [1000, 1001])],
        });

        assert.strictEqual(members.memberIdByHistoryCsi.size, 0);

        members.locusParticipantsUpdate({
          participants: [],
          removedParticipantIds: ['m1'],
        });

        assert.strictEqual(members.memberIdByHistoryCsi.get(1000), 'm1');
        assert.strictEqual(members.memberIdByHistoryCsi.get(1001), 'm1');
      });

      it('merges existing history with CSIs captured at removal time', () => {
        members.locusParticipantsUpdate({
          participants: [participantWithCsis('m1', [1000])],
        });
        // device change captures 1000 into history; member now reports 2000
        members.locusParticipantsUpdate({
          participants: [participantWithCsis('m1', [2000])],
        });
        // removal should additionally capture the member's current CSIs (2000)
        members.locusParticipantsUpdate({
          participants: [],
          removedParticipantIds: ['m1'],
        });

        assert.strictEqual(members.memberIdByHistoryCsi.get(1000), 'm1');
        assert.strictEqual(members.memberIdByHistoryCsi.get(2000), 'm1');
      });
    });

    describe('getCsisForMember()', () => {
      let members;

      // fake collection that contains all combinations of members data structure (with respect to CSIs)
      const fakeCollection = {
        oneWithoutParticipant: {
          id: 'oneWithoutParticipant',
        },
        oneWithoutDevices: {
          id: 'oneWithoutDevices',
          participant: {},
        },
        oneWithEmptyDevices: {
          id: 'oneWithEmptyDevices',
          participant: {
            devices: [],
          },
        },
        oneWithDevicesWithoutCsis: {
          id: 'oneWithDevicesWithoutCsis',
          participant: {
            devices: [
              {
                url: 'https://fakeURL1.com',
                deviceType: 'SIP',
                state: 'JOINED',
                mediaSessions: [],
              },
              {
                url: 'dialout:///fakeagain',
                deviceType: 'PROVISIONAL',
                state: 'JOINED',
              },
            ],
          },
          status: 'IN_MEETING',
        },
        oneWithSomeCsis: {
          id: 'oneWithSomeCsis',
          participant: {
            devices: [
              {
                url: 'https://fakeURL2.com',
                deviceType: 'SIP',
                state: 'JOINED',
                mediaSessions: [
                  {mediaType: 'audio', mediaContent: 'main', csi: 1000},
                  {mediaType: 'video', mediaContent: 'main', csi: 1001},
                  {mediaType: 'video', mediaContent: 'content', csi: 1002},
                ],
              },
              {
                url: 'https://fakeURL3.com',
                deviceType: 'SIP',
                state: 'JOINED',
                mediaSessions: [
                  {mediaType: 'audio', mediaContent: 'main', csi: 2000},
                  {mediaType: 'video', mediaContent: 'main', csi: 2001},
                  {mediaType: 'video', mediaContent: 'content', csi: 2002},
                ],
              },
            ],
          },
        },
      };

      beforeEach(() => {
        members = createMembers({url: url1});
        members.membersCollection.setAll(fakeCollection);
      });

      it('returns empty array if member not found', () => {
        assert.deepEqual(members.getCsisForMember('wrong id'), []);
      });

      it('returns empty array if member does not have CSIs', () => {
        assert.deepEqual(members.getCsisForMember('oneWithoutParticipant'), []);
        assert.deepEqual(members.getCsisForMember('oneWithoutDevices'), []);
        assert.deepEqual(members.getCsisForMember('oneWithEmptyDevices'), []);
        assert.deepEqual(members.getCsisForMember('oneWithDevicesWithoutCsis'), []);
      });

      it('returns empty array if mediaType and mediaContent do not match', () => {
        assert.deepEqual(members.getCsisForMember('oneWithSomeCsis', 'audio', 'content'), []);
      });

      it('returns correct CSI values when there is a match', () => {
        assert.deepEqual(
          members.getCsisForMember('oneWithSomeCsis', 'video', 'main'),
          [1001, 2001]
        );
      });
    });

    describe('#moveToLobby', () => {
      const setup = (locusUrl) => {
        const members = createMembers({url: locusUrl});

        const spies = {
          getMoveMemberToLobbyRequestBody: sandbox.spy(
            MembersUtil,
            'getMoveMemberToLobbyRequestBody'
          ),
          moveToLobbyMember: sandbox.spy(members.membersRequest, 'moveToLobbyMember'),
        };

        return {members, spies};
      };

      const checkInvalid = async (resultPromise, expectedMessage, spies) => {
        await assert.isRejected(resultPromise, ParameterError, expectedMessage);
        assert.notCalled(spies.getMoveMemberToLobbyRequestBody);
        assert.notCalled(spies.moveToLobbyMember);
      };

      const checkValid = async (resultPromise, spies, expectedMemberId, expectedLocusUrl) => {
        await assert.isFulfilled(resultPromise);
        assert.calledOnceWithExactly(spies.getMoveMemberToLobbyRequestBody, expectedMemberId);
        assert.calledOnceWithExactly(
          spies.moveToLobbyMember,
          {
            locusUrl: expectedLocusUrl,
            memberId: expectedMemberId,
          },
          {
            moveToLobby: {participantIds: [expectedMemberId]},
          }
        );
        assert.strictEqual(resultPromise, spies.moveToLobbyMember.getCall(0).returnValue);
      };

      it('should not make a request if there is no member id', async () => {
        const {members, spies} = setup(url1);

        const resultPromise = members.moveToLobby();

        await checkInvalid(
          resultPromise,
          'The member id must be defined to move the member to lobby.',
          spies
        );
      });

      it('should not make a request if there is no locus url', async () => {
        const {members, spies} = setup();

        const resultPromise = members.moveToLobby(uuid.v4());

        await checkInvalid(
          resultPromise,
          'The associated locus url for this meetings members object must be defined.',
          spies
        );
      });

      it('should make the correct request when called with valid memberId and locusUrl', async () => {
        const memberId = uuid.v4();
        const {members, spies} = setup(url1);

        const resultPromise = members.moveToLobby(memberId);

        await checkValid(resultPromise, spies, memberId, url1);
      });
    });

    describe('#setMembersUpdateProcessor and #reportMembersUpdated', () => {
      beforeEach(() => {
        sinon.stub(Trigger, 'trigger');
      });

      afterEach(() => {
        sinon.restore();
      });

      it('invokes the registered processor with the delta before emitting members:update', () => {
        const members = createMembers({url: url1});
        const processor = sinon.stub();

        members.setMembersUpdateProcessor(processor);
        members.locusParticipantsUpdate({participants: [], isReplace: false});

        assert.calledOnceWithExactly(processor, {
          delta: {added: [], updated: [], removedIds: []},
          isReplace: false,
        });
        assert.isTrue(processor.calledBefore(Trigger.trigger));
      });

      it('is a no-op when no processor is registered', () => {
        const members = createMembers({url: url1});

        assert.doesNotThrow(() =>
          members.locusParticipantsUpdate({participants: [], isReplace: false})
        );
      });

      it('can clear a previously registered processor', () => {
        const members = createMembers({url: url1});
        const processor = sinon.stub();

        members.setMembersUpdateProcessor(processor);
        members.setMembersUpdateProcessor(undefined);
        members.locusParticipantsUpdate({participants: [], isReplace: false});

        assert.notCalled(processor);
      });

      it('reportMembersUpdated emits members:update with the given members as updated', () => {
        const members = createMembers({url: url1});
        const updatedMembers = [{id: 'm1'}, {id: 'm2'}];

        members.reportMembersUpdated(updatedMembers);

        assert.calledOnceWithExactly(
          Trigger.trigger,
          members,
          {file: 'members', function: 'reportMembersUpdated'},
          EVENT_TRIGGERS.MEMBERS_UPDATE,
          {
            delta: {added: [], updated: updatedMembers, removedIds: []},
            full: members.membersCollection.getAll(),
            isReplace: false,
          }
        );
      });

      it('reportMembersUpdated is a no-op for an empty list', () => {
        const members = createMembers({url: url1});

        members.reportMembersUpdated([]);

        assert.notCalled(Trigger.trigger);
      });
    });
  });
});
