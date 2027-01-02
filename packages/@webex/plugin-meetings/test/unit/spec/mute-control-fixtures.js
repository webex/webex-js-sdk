/* eslint-env mocha */
import {assert} from '@webex/test-helper-chai';
import sinon from 'sinon';
import {assertMuteMeetingRoles, deleteScheduledMuteMeeting} from '../../utils/mute-controls';

const makeMeeting = (roles) => ({
  locusInfo: {
    self: {controls: {role: {roles: roles.map((type) => ({type, hasRole: true}))}}},
    parsedLocus: {self: {roles}},
  },
  userDisplayHints: ['MUTE_OTHER'],
  state: 'IDLE',
  joinedWith: {state: 'JOINED'},
});

describe('mute-control meeting fixtures', () => {
  describe('role checks', () => {
    it('uses parsed roles when the raw Locus self DTO has no top-level roles', () => {
      const host = makeMeeting(['MODERATOR']);
      const attendee = makeMeeting(['ATTENDEE']);
      assert.isUndefined(host.locusInfo.self.roles);
      assertMuteMeetingRoles(host, attendee);
    });

    [
      {name: 'a non-host', hostRoles: ['ATTENDEE'], attendeeRoles: ['ATTENDEE']},
      {
        name: 'an attendee who is also host',
        hostRoles: ['MODERATOR'],
        attendeeRoles: ['MODERATOR'],
      },
      {name: 'a cohost', hostRoles: ['MODERATOR'], attendeeRoles: ['ATTENDEE', 'COHOST']},
    ].forEach(({name, hostRoles, attendeeRoles}) => {
      it(`rejects ${name}`, () => {
        assert.throws(() =>
          assertMuteMeetingRoles(makeMeeting(hostRoles), makeMeeting(attendeeRoles))
        );
      });
    });

    it('accepts joined attendees when Locus does not expose the attendee role', () => {
      assertMuteMeetingRoles(makeMeeting(['MODERATOR']), makeMeeting([]));
    });

    it('rejects an attendee who has not joined', () => {
      const attendee = makeMeeting([]);
      attendee.joinedWith.state = 'LEFT';
      assert.throws(
        () => assertMuteMeetingRoles(makeMeeting(['MODERATOR']), attendee),
        /must be joined/
      );
    });

    it('rejects a host without mute-other capability', () => {
      const host = makeMeeting(['MODERATOR']);
      host.userDisplayHints = [];
      assert.throws(
        () => assertMuteMeetingRoles(host, makeMeeting(['ATTENDEE'])),
        /mute-other capability/
      );
    });
  });

  describe('scheduled meeting cleanup', () => {
    let clock;
    let webex;
    let hostMeeting;
    const inProgress = () =>
      Object.assign(new Error('Meeting is in progress.'), {
        statusCode: 403,
        body: {message: 'Meeting is in progress.'},
      });

    beforeEach(() => {
      clock = sinon.useFakeTimers();
      webex = {request: sinon.stub().resolves({})};
      hostMeeting = {joinedWith: {state: 'JOINED'}, endMeetingForAll: sinon.stub().resolves()};
    });
    afterEach(() => clock.restore());

    it('ends the joined host before deleting the encoded schedule ID', async () => {
      await deleteScheduledMuteMeeting(webex, 'series/test', hostMeeting);

      assert.calledOnceWithExactly(hostMeeting.endMeetingForAll);
      assert.callOrder(hostMeeting.endMeetingForAll, webex.request);
      assert.calledOnceWithExactly(webex.request, {
        method: 'DELETE',
        service: 'hydra',
        resource: 'meetings/series%2Ftest',
      });
    });

    [undefined, {joinedWith: {state: 'LEFT'}}, {joinedWith: {state: 'IDLE'}}].forEach((host) => {
      it(`deletes without ending a host whose device state is ${host?.joinedWith?.state}`, async () => {
        await deleteScheduledMuteMeeting(webex, 'fixture-id', host);
        assert.calledOnce(webex.request);
      });
    });

    it('retries only the in-progress conflict after end until deletion succeeds', async () => {
      webex.request.onFirstCall().rejects(inProgress());
      const cleanup = deleteScheduledMuteMeeting(webex, 'fixture-id', hostMeeting);
      await clock.tickAsync(0);
      assert.calledOnce(webex.request);
      await clock.tickAsync(999);
      assert.calledOnce(webex.request);
      await clock.tickAsync(1);
      await cleanup;

      assert.calledTwice(webex.request);
      assert.calledOnceWithExactly(hostMeeting.endMeetingForAll);
      assert.equal(clock.countTimers(), 0);
    });

    it('propagates the original conflict after the 30-second deadline', async () => {
      const error = inProgress();
      webex.request.rejects(error);
      const rejected = assert.isRejected(
        deleteScheduledMuteMeeting(webex, 'fixture-id', hostMeeting),
        error
      );
      await clock.tickAsync(0);
      await clock.tickAsync(29999);
      assert.equal(webex.request.callCount, 30);
      await clock.tickAsync(1);
      await rejected;

      assert.equal(webex.request.callCount, 31);
      assert.equal(clock.countTimers(), 0);
    });

    it('propagates an end-for-all failure without deleting', async () => {
      const error = new Error('synthetic end failure');
      hostMeeting.endMeetingForAll.rejects(error);
      await assert.isRejected(deleteScheduledMuteMeeting(webex, 'fixture-id', hostMeeting), error);
      assert.notCalled(webex.request);
      assert.equal(clock.countTimers(), 0);
    });

    [
      {statusCode: 403, body: {message: 'Missing required scope'}},
      {statusCode: 502, body: {message: 'Meeting is in progress.'}},
      {statusCode: 403},
    ].forEach((details) => {
      it(`propagates unrelated deletion errors without retry (${JSON.stringify(
        details
      )})`, async () => {
        const error = Object.assign(new Error('synthetic delete error'), details);
        webex.request.rejects(error);
        await assert.isRejected(
          deleteScheduledMuteMeeting(webex, 'fixture-id', hostMeeting),
          error
        );
        assert.calledOnce(webex.request);
        assert.equal(clock.countTimers(), 0);
      });
    });
  });
});
