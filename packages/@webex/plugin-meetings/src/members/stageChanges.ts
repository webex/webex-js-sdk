import {isEqual} from 'lodash';
import type {Participant} from '../member/types';

export type StageRelevantChanges = {
  participantIds: string[];
  panelistDemotedIds: string[];
};

/**
 * Matches the participant-level panelist/moderator role controls, not media direction.
 * @param {Participant} participant
 * @returns {boolean}
 */
export function isStagePanelist(participant: Participant): boolean {
  return !!participant.controls?.role?.roles?.some(
    ({type, hasRole}: {type: string; hasRole: boolean}) =>
      hasRole && (type === 'PANELIST' || type === 'MODERATOR')
  );
}

/**
 * Uses device intent even when the observing participant is absent from the roster.
 * @param {Participant} participant
 * @param {boolean} joinedOnly
 * @returns {boolean}
 */
function areAllDevicesPaired(participant: Participant, joinedOnly = false): boolean {
  const devices = participant.devices ?? [];

  return (
    devices.length > 0 &&
    devices.every(
      (device) =>
        (joinedOnly && device.state !== 'JOINED') ||
        (device.state === 'JOINED' && device.intent?.type === 'OBSERVE') ||
        device.multiMicPairingType === 'MANUAL' ||
        device.multiMicPairingType === 'ULTRASOUND' ||
        device.multiMicPairingType === 'BLUETOOTH'
    )
  );
}

/**
 * Resolves lobby state through the same WAIT/OBSERVE device intents as desktop.
 * @param {Participant} participant
 * @param {Map<string, Participant>} participants
 * @param {Set<Participant>} visited
 * @returns {boolean}
 */
function isWaiting(
  participant: Participant,
  participants: Map<string, Participant>,
  visited = new Set<Participant>()
): boolean {
  if (participant.state !== 'IDLE' || visited.has(participant)) {
    return false;
  }
  visited.add(participant);

  return (participant.devices ?? []).some((device) => {
    const {intent} = device;

    if (
      device.state === 'IDLE' &&
      intent?.type === 'WAIT' &&
      intent.associatedWith === participant.url
    ) {
      return true;
    }

    if (intent?.type !== 'OBSERVE') {
      return false;
    }

    const observed = [...participants.values()].find(({url}) => url === intent.associatedWith);

    return !!observed && isWaiting(observed, participants, visited);
  });
}

/**
 * Identifies desktop-equivalent triggers. Consumers must still test entry eligibility.
 * @param {Map<string, Participant>} previous
 * @param {Map<string, Participant>} current
 * @returns {StageRelevantChanges}
 */
export function getStageRelevantChanges(
  previous: Map<string, Participant>,
  current: Map<string, Participant>
): StageRelevantChanges {
  const participantIds: string[] = [];
  const panelistDemotedIds: string[] = [];

  previous.forEach((participant, id) => {
    if (!current.has(id) && (participant.state === 'JOINED' || isWaiting(participant, previous))) {
      participantIds.push(id);
    }
  });

  current.forEach((participant, id) => {
    const old = previous.get(id);
    const joined = participant.state === 'JOINED';
    const oldJoined = old?.state === 'JOINED';
    const devices = participant.devices ?? [];
    const oldDevices = old?.devices ?? [];
    const paired = areAllDevicesPaired(participant, true);

    if (
      (oldJoined && !joined) ||
      (joined && (!old || old.isRemoved) && !areAllDevicesPaired(participant)) ||
      (oldJoined &&
        joined &&
        (areAllDevicesPaired(old, true) !== paired ||
          devices.length !== oldDevices.length ||
          devices.some((device, index) => !isEqual(device.csis, oldDevices[index]?.csis))))
    ) {
      participantIds.push(id);
    }

    if (old && isStagePanelist(old) && !isStagePanelist(participant)) {
      panelistDemotedIds.push(id);
    }
  });

  return {participantIds, panelistDemotedIds};
}
