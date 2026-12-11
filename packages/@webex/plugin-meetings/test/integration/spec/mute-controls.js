/* eslint-env mocha */
/* eslint prefer-arrow-callback: 0 */
import {assert} from '@webex/test-helper-chai';
import {skipInNode} from '@webex/test-helper-mocha';
import sinon from 'sinon';
import {v4 as uuid} from 'uuid';
import {createCameraStream, createMicrophoneStream} from '@webex/plugin-meetings';
import {DISPLAY_HINTS, EVENT_TRIGGERS, LOCUSINFO, SELF_ROLES} from '../../../dist/constants';

import testUtils from '../../utils/testUtils';
import integrationTestUtils from '../../utils/integrationTestUtils';
import webexTestUsers from '../../utils/webex-test-users';

require('dotenv').config();

const OBSERVATION_TIME = 2000;

skipInNode(describe)('plugin-meetings', () => {
  describe('meeting mute controls', function () {
    this.timeout(integrationTestUtils.MEDIA_TEST_TIMEOUT);
    let host;
    let attendee;

    before('provision a meeting host and attendee', async () => {
      const users = await webexTestUsers.generateTestUsers({
        count: 2,
        config: {postProvisionScopes: 'meeting:schedules_read meeting:schedules_write'},
      });
      [host, attendee] = users;
    });

    [false, true].forEach((moderatedUnmuteMode) => {
      describe(moderatedUnmuteMode ? 'moderated unmute' : 'request to unmute', () => {
        let scheduled;
        let hostMeeting;
        let attendeeMeeting;
        let streams = [];

        before('create and verify the required meeting mode', async () => {
          const start = new Date(Date.now() + 60000);
          const end = new Date(start.getTime() + 3600000);
          let response;
          try {
            response = await host.webex.request({
              method: 'POST',
              service: 'hydra',
              resource: 'meetings',
              body: {
                title: `SDK mute controls ${uuid()}`,
                password: `Sdk9!${uuid().replace(/-/g, '').slice(0, 11)}`,
                start: start.toISOString(),
                end: end.toISOString(),
                sendEmail: false,
                enabledAutoRecordMeeting: false,
                allowAnyUserToBeCoHost: false,
                allowFirstUserToBeCoHost: false,
                audioConnectionOptions: {
                  audioConnectionType: 'webexAudio',
                  allowHostToUnmuteParticipants: moderatedUnmuteMode,
                  allowAttendeeToUnmuteSelf: true,
                  muteAttendeeUponEntry: false,
                },
              },
            });
          } catch (error) {
            throw new Error(
              'Mute-control fixtures require meeting:schedules_read/write on the test OAuth client ' +
                `and a licensed Meetings host (scheduling status ${error.statusCode || 'unknown'}).`
            );
          }
          scheduled = response.body;
          assert.exists(scheduled.id, 'Scheduling must return an ID so the meeting can be deleted');
          const {body: details} = await host.webex.request({
            method: 'GET',
            service: 'hydra',
            resource: `meetings/${encodeURIComponent(scheduled.id)}`,
          });
          assert.strictEqual(
            details.audioConnectionOptions?.allowHostToUnmuteParticipants,
            moderatedUnmuteMode,
            'The test site must support the requested host-unmute setting; it must not be ignored'
          );
          assert.isString(details.webLink, 'Scheduling must return a join link');

          hostMeeting = await host.webex.meetings.create(details.webLink);
          attendeeMeeting = await attendee.webex.meetings.create(details.webLink);
          // These disposable test participants explicitly join the known meeting mode.
          // The fake-device browser launcher supplies their microphone permission.
          await hostMeeting.join();
          await attendeeMeeting.join();

          for (const meeting of [hostMeeting, attendeeMeeting]) {
            assert.equal(
              meeting.type,
              'MEETING',
              'Mute-control tests require a MEETING, not a CALL'
            );
            assert.strictEqual(meeting.meetingInfo.moderatedUnmuteMode, moderatedUnmuteMode);
            assert.notInclude(
              meeting.userDisplayHints,
              DISPLAY_HINTS.SHOW_POST_MEETING_DATA_CONSENT_PROMPT,
              'This non-recording fixture must not require unresolved post-meeting data consent'
            );
          }
          assert.include(
            hostMeeting.locusInfo.self.roles,
            SELF_ROLES.MODERATOR,
            'The scheduling user must be the host'
          );
          assert.include(
            attendeeMeeting.locusInfo.self.roles,
            SELF_ROLES.ATTENDEE,
            'The other user must be an attendee'
          );
          assert.notInclude(attendeeMeeting.locusInfo.self.roles, SELF_ROLES.COHOST);
          assert.include(
            hostMeeting.userDisplayHints,
            'MUTE_OTHER',
            'The host must have mute-other capability'
          );

          const mediaResults = await testUtils.settlePromises(
            [
              [host, hostMeeting],
              [attendee, attendeeMeeting],
            ].map(async ([user, meeting]) => {
              const microphone = await createMicrophoneStream();
              streams.push(microphone);
              const camera = await createCameraStream();
              streams.push(camera);
              await integrationTestUtils.addMedia({...user, meeting}, {microphone, camera});
            })
          );
          const failedMedia = mediaResults.find((result) => result.status === 'rejected');
          if (failedMedia) throw failedMedia.reason;
        });

        after('leave and delete the disposable meeting', async () => {
          const results = await testUtils.settlePromises(
            [attendeeMeeting, hostMeeting]
              .filter(Boolean)
              .map((meeting) => Promise.resolve().then(() => meeting.leave()))
          );
          results.push(
            ...(await testUtils.settlePromises(
              streams.map((stream) => Promise.resolve().then(() => stream.stop()))
            ))
          );
          streams = [];
          if (scheduled?.id) {
            results.push(
              ...(await testUtils.settlePromises([
                host.webex.request({
                  method: 'DELETE',
                  service: 'hydra',
                  resource: `meetings/${encodeURIComponent(scheduled.id)}`,
                }),
              ]))
            );
          }
          const failed = results.find((result) => result.status === 'rejected');
          if (failed) throw failed.reason;
        });

        it('keeps a host-muted microphone closed until the appropriate unmute action', async () => {
          const microphone = attendeeMeeting.mediaProperties.audioStream;
          const requested = sinon.spy();
          const unmuted = sinon.spy();
          const required = sinon.spy();
          attendeeMeeting.on(EVENT_TRIGGERS.MEETING_SELF_REQUESTED_TO_UNMUTE, requested);
          attendeeMeeting.on(EVENT_TRIGGERS.MEETING_SELF_UNMUTED_BY_OTHERS, unmuted);
          attendeeMeeting.locusInfo.on(LOCUSINFO.EVENTS.LOCAL_UNMUTE_REQUIRED, required);
          try {
            const muted = testUtils.waitForEvents([
              {
                scope: attendeeMeeting,
                event: EVENT_TRIGGERS.MEETING_SELF_MUTED_BY_OTHERS,
              },
            ]);
            await Promise.all([muted, hostMeeting.mute(attendeeMeeting.members.selfId, true)]);
            assert.isTrue(microphone.muted);
            assert.isTrue(attendeeMeeting.audio.isMuted());

            const expectedEvent = moderatedUnmuteMode
              ? EVENT_TRIGGERS.MEETING_SELF_UNMUTED_BY_OTHERS
              : EVENT_TRIGGERS.MEETING_SELF_REQUESTED_TO_UNMUTE;
            const notification = testUtils.waitForEvents([
              {scope: attendeeMeeting, event: expectedEvent},
            ]);
            // The web client uses this SDK call for both actions. Locus chooses
            // request-to-unmute versus explicit unmute from the meeting mode.
            await Promise.all([
              notification,
              hostMeeting.mute(attendeeMeeting.members.selfId, false),
            ]);

            if (moderatedUnmuteMode) {
              assert.calledOnce(required);
              assert.calledOnce(unmuted);
              assert.notCalled(requested);
              await testUtils.waitForCondition(
                () => !attendeeMeeting.audio.isMuted(),
                10000,
                'The attendee mute state did not settle after unmute'
              );
              assert.isFalse(microphone.muted);
              assert.isFalse(attendeeMeeting.audio.isMuted());
            } else {
              await testUtils.waitUntil(OBSERVATION_TIME);
              assert.calledOnce(requested);
              assert.notCalled(required);
              assert.notCalled(unmuted);
              assert.isTrue(microphone.muted);
              assert.isTrue(attendeeMeeting.audio.isMuted());

              const rosterUpdate = testUtils.waitForEvents([
                {
                  scope: hostMeeting.members,
                  event: 'members:update',
                  match: (event) =>
                    event.delta.updated.some(
                      (member) =>
                        member.id === attendeeMeeting.members.selfId &&
                        member.isAudioMuted === false
                    ),
                },
              ]);
              microphone.setUserMuted(false);
              await rosterUpdate;
              await testUtils.waitForCondition(
                () => !attendeeMeeting.audio.isMuted(),
                10000,
                'The attendee mute state did not settle after unmute'
              );
              assert.isFalse(microphone.muted);
              assert.isFalse(attendeeMeeting.audio.isMuted());
              assert.notCalled(unmuted);
            }
          } finally {
            attendeeMeeting.off(EVENT_TRIGGERS.MEETING_SELF_REQUESTED_TO_UNMUTE, requested);
            attendeeMeeting.off(EVENT_TRIGGERS.MEETING_SELF_UNMUTED_BY_OTHERS, unmuted);
            attendeeMeeting.locusInfo.off(LOCUSINFO.EVENTS.LOCAL_UNMUTE_REQUIRED, required);
          }
        });

        if (!moderatedUnmuteMode) {
          it("requests unmute without overriding the attendee's own mute", async () => {
            const microphone = attendeeMeeting.mediaProperties.audioStream;
            const rosterMuted = testUtils.waitForEvents([
              {
                scope: hostMeeting.members,
                event: 'members:update',
                match: (event) =>
                  event.delta.updated.some(
                    (member) =>
                      member.id === attendeeMeeting.members.selfId && member.isAudioMuted === true
                  ),
              },
            ]);
            microphone.setUserMuted(true);
            await rosterMuted;

            const unmuted = sinon.spy();
            attendeeMeeting.on(EVENT_TRIGGERS.MEETING_SELF_UNMUTED_BY_OTHERS, unmuted);
            try {
              const requested = testUtils.waitForEvents([
                {
                  scope: attendeeMeeting,
                  event: EVENT_TRIGGERS.MEETING_SELF_REQUESTED_TO_UNMUTE,
                },
              ]);
              await Promise.all([
                requested,
                hostMeeting.mute(attendeeMeeting.members.selfId, false),
              ]);
              await testUtils.waitUntil(OBSERVATION_TIME);

              assert.notCalled(unmuted);
              assert.isTrue(microphone.muted);
              assert.isTrue(attendeeMeeting.audio.isMuted());
            } finally {
              attendeeMeeting.off(EVENT_TRIGGERS.MEETING_SELF_UNMUTED_BY_OTHERS, unmuted);
            }
          });
        }
      });
    });
  });
});
