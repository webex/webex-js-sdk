import {CONTENT, FLOOR_ACTION, WHITEBOARD, _IN_MEETING_, _JOINED_, _USER_} from '../constants';
import type Meeting from './index';
import {
  requireWhiteboardStartTarget,
  WhiteboardError,
  type WhiteboardPresentation,
  type WhiteboardSharingAdapter,
  type WhiteboardSnapshot,
} from './whiteboard';

interface CreatedBoard {
  channelUrl: string;
  kmsResourceUrl: string;
}

type WhiteboardSharingOptions =
  | {localPilot: true}
  | {localPilot: false; isEditorAvailable(): boolean};

/**
 * @param {unknown} error A Board request failure.
 * @returns {number | undefined} The HTTP status for a definitive refusal.
 */
function boardRejectionStatus(error: unknown): number | undefined {
  const {statusCode} = (error || {}) as {statusCode?: number};

  return statusCode && [400, 401, 403, 404, 422].includes(statusCode) ? statusCode : undefined;
}

/**
 * Uses the existing Board and Locus services. Hosted Start can replace the current presentation
 * with a single grant. Stop requests release of the meeting's active whiteboard floor.
 * @param {Meeting} meeting The selected meeting.
 * @param {Function} getSnapshot Read the latest presentation and presenting device.
 * @param {WhiteboardSharingOptions} options Current deployment capabilities.
 * @returns {WhiteboardSharingAdapter} Operations scoped to this meeting.
 * @internal
 */
export default function createWhiteboardSharing(
  meeting: Meeting,
  getSnapshot: () => WhiteboardSnapshot,
  options: WhiteboardSharingOptions
): WhiteboardSharingAdapter {
  const {localPilot} = options;
  const supportsContentReplacement = !localPilot;
  const boards = new Map<string, CreatedBoard>();
  const attemptedCreations = new Set<string>();
  const attemptedGrants = new Set<string>();
  const startedBoardUrls = new Set<string>();

  /** @returns {Array} The current raw Locus media shares. */
  function mediaShares() {
    const shares = meeting.locusInfo?.mediaShares;

    if (!Array.isArray(shares)) throw new WhiteboardError('WHITEBOARD_STATE_UNAVAILABLE');

    return shares;
  }

  /**
   * Reject pending and active floors, including presentations whose owner is unknown.
   * @param {object} share The raw Locus media share.
   * @returns {boolean} Whether the share is idle.
   */
  function isIdle(share: {floor?: {disposition?: string | null} | null} | undefined) {
    return Boolean(
      share &&
        (share.floor == null ||
          share.floor.disposition === null ||
          share.floor.disposition === FLOOR_ACTION.RELEASED)
    );
  }

  /**
   * Checks for a regular meeting whose joined participants are distinct signed-in users.
   * @returns {boolean} Whether the meeting is in scope for the localhost test.
   */
  function isTestMeeting(): boolean {
    if (meeting.conversationUrl || meeting.joinedWith?.state !== _JOINED_) {
      return false;
    }
    const members = Object.values(meeting.getMembers().membersCollection.getAll()).filter(
      (member) => member.status === _IN_MEETING_
    );
    const identities = members.map(({participant}) => {
      if (participant?.type !== _USER_ || participant.guest || participant.resourceGuest) {
        return undefined;
      }

      return participant.identity || participant.person?.id;
    });

    return (
      members.some(({id}) => id === meeting.selfId) &&
      identities.every((identity) => typeof identity === 'string' && identity) &&
      new Set(identities).size === members.length
    );
  }

  /**
   * Re-read the participants and verify the expected presentation before using the floor.
   * @param {AbortSignal} signal The current SDK operation signal.
   * @param {WhiteboardPresentation | null} expectedShare Captured whiteboard, if replacing.
   * @returns {object} The available whiteboard floor.
   */
  function requireMeetingFloor(
    signal: AbortSignal,
    expectedShare: WhiteboardPresentation | null = null
  ) {
    if (signal.aborted) throw new WhiteboardError('WHITEBOARD_ABORTED');
    if (options.localPilot === true) {
      if (!isTestMeeting()) throw new WhiteboardError('WHITEBOARD_TEST_MEETING_REQUIRED');
    } else if (meeting.conversationUrl || !options.isEditorAvailable()) {
      throw new WhiteboardError('WHITEBOARD_UNAVAILABLE');
    }
    requireWhiteboardStartTarget(getSnapshot(), expectedShare, supportsContentReplacement);
    const shares = mediaShares();
    const whiteboard = shares.find(({name}) => name === WHITEBOARD);
    const content = shares.find(({name}) => name === CONTENT);
    const matchingFloor = expectedShare
      ? whiteboard?.floor?.disposition === FLOOR_ACTION.GRANTED &&
        whiteboard.resourceUrl === expectedShare.boardUrl
      : isIdle(whiteboard);

    const canUseContentFloor =
      isIdle(content) ||
      (supportsContentReplacement && content?.floor?.disposition === FLOOR_ACTION.GRANTED);

    // Two-way Locus can keep the old floor granted while another board is linking.
    if (!whiteboard?.url || whiteboard.requestedResource || !matchingFloor || !canUseContentFloor) {
      throw new WhiteboardError('WHITEBOARD_CONFLICT');
    }

    return whiteboard;
  }

  /**
   * Checks whether the captured floor can still be released.
   * @param {WhiteboardPresentation} share The current whiteboard presentation.
   * @returns {object | undefined} The releasable whiteboard floor.
   */
  function releasableFloor(share: WhiteboardPresentation) {
    const inScope = localPilot
      ? startedBoardUrls.has(share.boardUrl) && isTestMeeting()
      : !meeting.conversationUrl;

    if (!inScope) return undefined;

    const shares = meeting.locusInfo?.mediaShares;

    if (!Array.isArray(shares)) return undefined;

    const whiteboard = shares.find(({name}) => name === WHITEBOARD);
    const content = shares.find(({name}) => name === CONTENT);

    return whiteboard?.url &&
      whiteboard.resourceUrl === share.boardUrl &&
      whiteboard.floor?.disposition === FLOOR_ACTION.GRANTED &&
      !whiteboard.requestedResource &&
      isIdle(content)
      ? whiteboard
      : undefined;
  }

  /**
   * @param {unknown} error Request failure from Locus.
   * @returns {boolean} Whether Locus definitively rejected the floor request.
   */
  function floorRequestRejected(error: unknown): boolean {
    const {statusCode} = (error || {}) as {statusCode?: number};

    return Boolean(statusCode && [400, 401, 403, 404, 409, 412, 422].includes(statusCode));
  }

  return {
    supportsContentReplacement,
    supportsWhiteboardReplacement: true,
    canStart: () => localPilot || !meeting.conversationUrl,
    async create({title, operationId, expectedShare}, signal) {
      requireMeetingFloor(signal, expectedShare);
      const webex = meeting.getWebexObject();
      const {board, encryption, services} = webex.internal;

      if (typeof board?.createChannel !== 'function') {
        throw new WhiteboardError('WHITEBOARD_UNAVAILABLE');
      }
      const properties: {darkTheme: boolean; name?: string; nameEncryptionKeyUrl?: string} = {
        darkTheme: false,
      };

      if (title) {
        const [key] = await encryption.kms.createUnboundKeys({count: 1});

        properties.name = await encryption.encryptText(key.uri, title);
        properties.nameEncryptionKeyUrl = key.uri;
      }
      requireMeetingFloor(signal, expectedShare);
      attemptedCreations.add(operationId);
      let created: {channelUrl: string; kmsResourceUrl: string};

      try {
        created = await board.createChannel(
          {},
          {
            properties,
            format: {version: 'v7', capabilities: []},
          }
        );
      } catch (error) {
        const statusCode = boardRejectionStatus(error);

        if (statusCode) {
          attemptedCreations.delete(operationId);
          throw new WhiteboardError('WHITEBOARD_CREATE_REJECTED', {statusCode});
        }
        throw error;
      }
      const url = new URL(created?.channelUrl);

      if (
        url.protocol !== 'https:' ||
        url.username ||
        url.password ||
        url.search ||
        url.hash ||
        !/\/channels\/[^/%\\]+$/.test(url.pathname) ||
        services.getServiceFromUrl(url.href)?.name !== 'board' ||
        typeof created.kmsResourceUrl !== 'string' ||
        !created.kmsResourceUrl
      ) {
        throw new WhiteboardError('WHITEBOARD_OPERATION_FAILED');
      }
      const saved = {channelUrl: url.href, kmsResourceUrl: created.kmsResourceUrl};

      boards.set(operationId, saved);
      attemptedCreations.delete(operationId);

      return {boardUrl: saved.channelUrl};
    },

    async recoverCreation(operationId, signal) {
      if (signal.aborted) throw new WhiteboardError('WHITEBOARD_ABORTED');
      const board = boards.get(operationId);

      if (board) return {status: 'created', boardUrl: board.channelUrl};

      return {status: attemptedCreations.has(operationId) ? 'unknown' : 'not-created'};
    },

    async prepare({boardUrl, operationId, expectedShare}, signal) {
      requireMeetingFloor(signal, expectedShare);
      const board = boards.get(operationId);

      if (board?.channelUrl !== boardUrl) throw new WhiteboardError('WHITEBOARD_OPERATION_FAILED');
      if (attemptedGrants.has(operationId)) {
        throw new WhiteboardError('WHITEBOARD_OUTCOME_UNKNOWN', {stage: 'authorize'});
      }
      const webex = meeting.getWebexObject();
      const {kms} = webex.internal.encryption;
      const request = await kms.prepareRequest({
        method: 'create',
        uri: '/authorizations',
        resourceUri: board.kmsResourceUrl,
        anonymous: 1,
      });

      requireMeetingFloor(signal, expectedShare);
      attemptedGrants.add(operationId);
      let response;

      try {
        response = await webex.request({
          uri: `${board.channelUrl}/sharePolicies/transcoder`,
          method: 'PUT',
          body: {kmsMessage: request.wrapped},
        });
      } catch (error) {
        const statusCode = boardRejectionStatus(error);

        if (statusCode) {
          attemptedGrants.delete(operationId);
          throw new WhiteboardError('WHITEBOARD_OPERATION_FAILED', {
            stage: 'authorize',
            statusCode,
          });
        }
        throw new WhiteboardError('WHITEBOARD_OUTCOME_UNKNOWN', {stage: 'authorize'});
      }
      let authorizations;

      try {
        ({authorizations} = await kms.decryptKmsMessage(response.body.kmsResponse));
      } catch {
        throw new WhiteboardError('WHITEBOARD_OUTCOME_UNKNOWN', {stage: 'authorize'});
      }
      const authorization =
        Array.isArray(authorizations) && authorizations.length === 1
          ? authorizations[0]
          : undefined;
      const {authId, bearer} = authorization || {};

      if (typeof authId !== 'string' || !authId) {
        throw new WhiteboardError('WHITEBOARD_OUTCOME_UNKNOWN', {stage: 'authorize'});
      }

      return {
        resourceToken: typeof bearer === 'string' ? bearer : undefined,
        async revokeOwnedGrants() {
          const current = mediaShares().find(({name}) => name === WHITEBOARD);
          const differentBoardGranted =
            current?.floor?.disposition === FLOOR_ACTION.GRANTED &&
            current.resourceUrl &&
            current.resourceUrl !== board.channelUrl;

          if (
            current?.requestedResource?.url === board.channelUrl ||
            (!isIdle(current) && !differentBoardGranted)
          ) {
            throw new WhiteboardError('WHITEBOARD_CLEANUP_FAILED');
          }
          await kms.removeAuthorization({authId, kroUri: board.kmsResourceUrl});
          startedBoardUrls.delete(board.channelUrl);
          attemptedGrants.delete(operationId);
        },
      };
    },

    async start({boardUrl, resourceToken, memberId, deviceId, operationId, expectedShare}, signal) {
      let whiteboard: ReturnType<typeof requireMeetingFloor>;

      try {
        whiteboard = requireMeetingFloor(signal, expectedShare);
      } catch (error) {
        if (signal.aborted) throw error;

        return 'rejected';
      }

      if (
        memberId !== meeting.selfId ||
        deviceId !== meeting.deviceUrl ||
        boards.get(operationId)?.channelUrl !== boardUrl
      ) {
        return 'rejected';
      }
      // Locus handles presentation replacement as part of the grant.
      if (localPilot) startedBoardUrls.add(boardUrl);
      try {
        await meeting.meetingRequest.changeMeetingFloor({
          disposition: FLOOR_ACTION.GRANTED,
          personUrl: meeting.locusInfo.self.url,
          deviceUrl: deviceId,
          uri: whiteboard.url,
          resourceUrl: boardUrl,
          resourceToken,
          skipLocusRetry: true,
        });
      } catch (error) {
        if (!floorRequestRejected(error)) throw error;
        startedBoardUrls.delete(boardUrl);

        return 'rejected';
      }

      return 'accepted';
    },
    canStopShare: (share) => !!releasableFloor(share),
    async stop({share, memberId, deviceId}, signal) {
      if (signal.aborted) throw new WhiteboardError('WHITEBOARD_ABORTED');

      const current = getSnapshot();

      if (
        current.status !== 'ready' ||
        current.hasContentShare ||
        current.memberId !== memberId ||
        current.deviceId !== deviceId ||
        current.share?.boardUrl !== share.boardUrl ||
        current.share.memberId !== memberId ||
        current.share.deviceId !== deviceId
      ) {
        return 'rejected';
      }

      const whiteboard = releasableFloor(share);

      if (!whiteboard) return 'rejected';

      // Locus releases the whiteboard active when it processes this request. The checks above
      // apply to the latest state observed by this SDK and cannot bind a request already in flight.
      try {
        await meeting.meetingRequest.changeMeetingFloor({
          disposition: FLOOR_ACTION.RELEASED,
          personUrl: meeting.locusInfo.self.url,
          deviceUrl: deviceId,
          uri: whiteboard.url,
          resourceUrl: share.boardUrl,
          skipLocusRetry: true,
        });
      } catch (error) {
        if (!floorRequestRejected(error)) throw error;

        return 'rejected';
      }

      return 'accepted';
    },
  };
}
