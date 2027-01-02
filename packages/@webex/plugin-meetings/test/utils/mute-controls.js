import {assert} from '@webex/test-helper-chai';
import {SELF_ROLES} from '../../dist/constants';
import testUtils from './testUtils';

// LocusInfo.self is the raw DTO. The normalized role array lives in parsedLocus.self.
export const assertMuteMeetingRoles = (hostMeeting, attendeeMeeting) => {
  const hostRoles = hostMeeting.locusInfo.parsedLocus.self?.roles;
  const attendeeRoles = attendeeMeeting.locusInfo.parsedLocus.self?.roles;
  assert.isArray(hostRoles, 'The scheduling user must have parsed roles');
  assert.isArray(attendeeRoles, 'The attendee must have parsed roles');
  assert.include(hostRoles, SELF_ROLES.MODERATOR, 'The scheduling user must be the host');
  assert.equal(attendeeMeeting.joinedWith?.state, 'JOINED', 'The attendee must be joined');
  // Locus exposes ATTENDEE for converged webinars, not ordinary meetings.
  assert.notInclude(attendeeRoles, SELF_ROLES.MODERATOR, 'The attendee must not be the host');
  assert.notInclude(attendeeRoles, SELF_ROLES.COHOST);
  assert.include(
    hostMeeting.userDisplayHints,
    'MUTE_OTHER',
    'The host must have mute-other capability'
  );
};

// Leaving does not end a scheduled meeting. End it as host, then retry only the
// known deletion conflict while the scheduling service catches up with Locus.
export const deleteScheduledMuteMeeting = async (webex, meetingId, hostMeeting) => {
  if (hostMeeting?.joinedWith?.state === 'JOINED') {
    await hostMeeting.endMeetingForAll();
  }
  const deadline = new Date().getTime() + 30000;
  const remove = async () => {
    try {
      await webex.request({
        method: 'DELETE',
        service: 'hydra',
        resource: `meetings/${encodeURIComponent(meetingId)}`,
      });
    } catch (error) {
      if (
        error.statusCode !== 403 ||
        error.body?.message !== 'Meeting is in progress.' ||
        new Date().getTime() >= deadline
      ) {
        throw error;
      }
      await testUtils.waitUntil(1000);
      await remove();
    }
  };
  await remove();
};
