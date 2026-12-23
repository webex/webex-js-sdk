import {assert} from '@webex/test-helper-chai';
import {getStageRelevantChanges} from '@webex/plugin-meetings/src/members/stageChanges';

describe('members stage-relevant changes', () => {
  const id = 'a91febaf-2611-37d0-8824-4057bfb08041';
  const participant = (overrides = {}) => ({
    id,
    state: 'JOINED',
    devices: [{state: 'JOINED', csis: [1000, 1001]}],
    status: {csis: [1000, 1001], videoStatus: 'SENDRECV'},
    controls: {role: {roles: [{type: 'PANELIST', hasRole: true}]}},
    ...overrides,
  });
  const map = (value) => new Map(value ? [[id, value]] : []);

  [
    {description: 'leaving', next: participant({state: 'LEFT'})},
    {description: 'moving to the lobby', next: participant({state: 'IDLE'})},
    {description: 'roster removal', next: undefined},
    {description: 'device removal', next: participant({devices: []})},
    {
      description: 'device CSI change',
      next: participant({devices: [{state: 'JOINED', csis: [2000, 2001]}]}),
    },
    {
      description: 'pairing without a resolved endpoint',
      next: participant({
        devices: [{state: 'JOINED', csis: [1000, 1001], intent: {type: 'OBSERVE'}}],
      }),
    },
    {
      description: 'MultiMic manual pairing',
      next: participant({
        devices: [{state: 'JOINED', csis: [1000, 1001], multiMicPairingType: 'MANUAL'}],
      }),
    },
    {
      description: 'MultiMic ultrasound pairing',
      next: participant({
        devices: [{state: 'JOINED', csis: [1000, 1001], multiMicPairingType: 'ULTRASOUND'}],
      }),
    },
    {
      description: 'MultiMic Bluetooth pairing',
      next: participant({
        devices: [{state: 'JOINED', csis: [1000, 1001], multiMicPairingType: 'BLUETOOTH'}],
      }),
    },
  ].forEach(({description, next}) => {
    it(`requests an eligibility test after ${description}`, () => {
      assert.deepEqual(getStageRelevantChanges(map(participant()), map(next)), {
        participantIds: [id],
        panelistDemotedIds: [],
      });
    });
  });

  [
    {
      description: 'camera mute',
      next: participant({status: {csis: [1000, 1001], videoStatus: 'RECVONLY'}}),
    },
    {description: 'name change', next: participant({person: {name: 'Renamed'}})},
    {description: 'identical update', next: participant()},
    {
      description: 'device direction change',
      next: participant({
        devices: [{state: 'JOINED', csis: [1000, 1001], mediaSessions: [{direction: 'inactive'}]}],
      }),
    },
    {
      description: 'paired relation without an OBSERVE intent',
      next: participant({
        devices: [{state: 'JOINED', csis: [1000, 1001], intents: [{type: 'OBSERVE'}]}],
      }),
    },
  ].forEach(({description, next}) => {
    it(`does not request an eligibility test for ${description}`, () => {
      assert.deepEqual(getStageRelevantChanges(map(participant()), map(next)), {
        participantIds: [],
        panelistDemotedIds: [],
      });
    });
  });

  it('distinguishes demotion from other participant changes', () => {
    const demoted = participant({controls: {role: {roles: [{type: 'PANELIST', hasRole: false}]}}});
    assert.deepEqual(getStageRelevantChanges(map(participant()), map(demoted)), {
      participantIds: [],
      panelistDemotedIds: [id],
    });
    assert.deepEqual(getStageRelevantChanges(map(demoted), map(participant())), {
      participantIds: [],
      panelistDemotedIds: [],
    });
  });

  it('keeps moderators eligible after panelist role loss', () => {
    const moderator = participant({
      controls: {role: {roles: [{type: 'MODERATOR', hasRole: true}]}},
    });
    assert.deepEqual(getStageRelevantChanges(map(participant()), map(moderator)), {
      participantIds: [],
      panelistDemotedIds: [],
    });
  });

  it('requests a test when an unpaired device appears or returns', () => {
    const paired = participant({
      devices: [{state: 'JOINED', csis: [1000, 1001], intent: {type: 'OBSERVE'}}],
    });
    [map(), map(paired), map(participant({isRemoved: true}))].forEach((previous) => {
      assert.deepEqual(getStageRelevantChanges(previous, map(participant())), {
        participantIds: [id],
        panelistDemotedIds: [],
      });
    });
  });

  it('does not request a test when an added participant has only paired devices', () => {
    assert.deepEqual(
      getStageRelevantChanges(
        map(),
        map(
          participant({
            devices: [{state: 'JOINED', intent: {type: 'OBSERVE'}}],
          })
        )
      ),
      {participantIds: [], panelistDemotedIds: []}
    );
  });

  it('checks all devices for newly joined participants, but only joined devices for existing participants', () => {
    const joined = participant({
      devices: [
        {state: 'JOINED', intent: {type: 'OBSERVE'}},
        {state: 'IDLE', intent: {type: 'OBSERVE'}},
      ],
    });

    assert.deepEqual(getStageRelevantChanges(map(), map(joined)), {
      participantIds: [id],
      panelistDemotedIds: [],
    });
    assert.deepEqual(getStageRelevantChanges(map(joined), map(joined)), {
      participantIds: [],
      panelistDemotedIds: [],
    });
  });

  [
    {description: 'waiting participant', waiting: true, deviceState: 'IDLE', expected: [id]},
    {description: 'idle invited participant', waiting: false, deviceState: 'IDLE', expected: []},
    {description: 'non-idle waiting device', waiting: true, deviceState: 'LEFT', expected: []},
  ].forEach(({description, waiting, deviceState, expected}) => {
    it(`classifies removal of an ${description}`, () => {
      const previous = participant({
        state: 'IDLE',
        url: 'https://locus.example/participants/one',
        devices: [
          {
            state: deviceState,
            intent: {
              type: waiting ? 'WAIT' : 'JOIN',
              associatedWith: 'https://locus.example/participants/one',
            },
          },
        ],
      });

      assert.deepEqual(getStageRelevantChanges(map(previous), map()), {
        participantIds: expected,
        panelistDemotedIds: [],
      });
    });
  });

  it('resolves waiting through paired endpoints and rejects circular observing relations', () => {
    const one = participant({
      state: 'IDLE',
      url: 'https://locus.example/participants/one',
      devices: [
        {intent: {type: 'OBSERVE', associatedWith: 'https://locus.example/participants/two'}},
      ],
    });
    const two = participant({
      id: 'paired',
      state: 'IDLE',
      url: 'https://locus.example/participants/two',
      devices: [
        {
          state: 'IDLE',
          intent: {type: 'WAIT', associatedWith: 'https://locus.example/participants/two'},
        },
      ],
    });

    assert.deepEqual(
      getStageRelevantChanges(
        new Map([
          [id, one],
          ['paired', two],
        ]),
        map()
      ),
      {
        participantIds: [id, 'paired'],
        panelistDemotedIds: [],
      }
    );

    two.devices = [{intent: {type: 'OBSERVE', associatedWith: one.url}}];
    assert.deepEqual(
      getStageRelevantChanges(
        new Map([
          [id, one],
          ['paired', two],
        ]),
        map()
      ),
      {
        participantIds: [],
        panelistDemotedIds: [],
      }
    );
  });
});
