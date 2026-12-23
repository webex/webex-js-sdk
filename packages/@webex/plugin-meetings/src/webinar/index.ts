/*!
 * Copyright (c) 2015-2023 Cisco Systems, Inc. See LICENSE file.
 */
import {WebexPlugin, config} from '@webex/webex-core';
import uuid from 'uuid';
import {get} from 'lodash';
import {DataChannelTokenType, type LLMRegistrationRecovery} from '@webex/internal-plugin-llm';
import type LLMChannel from '@webex/internal-plugin-llm';
import {
  _ID_,
  EVENT_TRIGGERS,
  HEADERS,
  HTTP_VERBS,
  MEETINGS,
  SELF_ROLES,
  SHARE_STATUS,
  DEFAULT_LARGE_SCALE_WEBINAR_ATTENDEE_SEARCH_LIMIT,
  LOCUS_LLM_EVENT,
} from '../constants';
import Trigger from '../common/events/trigger-proxy';

import WebinarCollection from './collection';
import LoggerProxy from '../common/logs/logger-proxy';
import MeetingUtil from '../meeting/util';
import {sanitizeParams} from './utils';

/**
 * @class Webinar
 */
const Webinar = WebexPlugin.extend({
  namespace: MEETINGS,
  collections: {
    webinar: WebinarCollection,
  },

  props: {
    locusUrl: 'string', // appears current webinar's locus url
    webcastInstanceUrl: 'string', // current webinar's webcast instance url
    canManageWebcast: 'boolean', // appears the ability to manage webcast
    selfIsPanelist: 'boolean', // self is panelist
    selfIsAttendee: 'boolean', // self is attendee
    practiceSessionEnabled: 'boolean', // practice session enabled
    meetingId: 'string',
  },

  /**
   * LLM channel for practice session, owned by this webinar instance.
   * @private
   * @type {LLMChannel|undefined}
   */
  _practiceSessionLLMChannel: undefined as LLMChannel | undefined,

  _practiceSessionChannelCleanup: undefined as Promise<void> | undefined,
  _practiceSessionRegistrationRecoveries: undefined as
    | Map<string, LLMRegistrationRecovery>
    | undefined,
  _updatePSDataChannelSequence: 0,
  _practiceSessionLLMChannelSelected: false,
  _pendingMainLLMConsumerHandoff: undefined as {restoreAnnotation: boolean} | undefined,

  /**
   * Pending practice session datachannel token, saved from join response.
   * Used when creating the practice session LLM channel.
   * @private
   * @type {string|undefined}
   */
  _pendingPracticeSessionDatachannelToken: undefined as string | undefined,

  /**
   * Retire the practice channel on meeting teardown.
   * @param {object} options Teardown options.
   * @param {boolean} options.preserveRegistrationRecovery Keep policy and selection while leave is pending.
   * @returns {Promise<void>} The practice channel cleanup.
   */
  cleanUp({preserveRegistrationRecovery = false} = {}) {
    this._updatePSDataChannelSequence += 1;
    this._pendingPracticeSessionDatachannelToken = undefined;
    this.clearPendingMainLLMConsumerHandoff();
    if (!preserveRegistrationRecovery) this.clearRegistrationRecovery();

    // Disconnect errors are logged by cleanupPSDataChannel. Meeting teardown continues.
    return this.cleanupPSDataChannel({preserveBindings: true}).catch(() => undefined);
  },

  /**
   * Forget practice registration state after confirmed departure.
   * @returns {void}
   */
  clearRegistrationRecovery() {
    this._practiceSessionRegistrationRecoveries?.clear();
    this._practiceSessionLLMChannelSelected = false;
  },

  /**
   * Update the current locus url of the webinar
   * @param {string} locusUrl
   * @returns {void}
   */
  locusUrlUpdate(locusUrl) {
    this.set('locusUrl', locusUrl);
  },

  /**
   * Update the current webcast instance url of the meeting
   * @param {object} payload
   * @returns {void}
   */
  updateWebcastUrl(payload) {
    this.set('webcastInstanceUrl', get(payload, 'resources.webcastInstance.url'));
  },

  /**
   * Update whether self has capability to manage start/stop webcast (only host can manage it)
   * @param {boolean} canManageWebcast
   * @returns {void}
   */
  updateCanManageWebcast(canManageWebcast) {
    this.set('canManageWebcast', canManageWebcast);
  },

  /**
   * Updates user roles and manages associated state transitions
   * @param {object} payload
   * @param {string[]} payload.oldRoles - Previous roles of the user
   * @param {string[]} payload.newRoles - New roles of the user
   * @returns {{isPromoted: boolean, isDemoted: boolean}} Role transition states
   */
  updateRoleChanged(payload) {
    const oldRoles = get(payload, 'oldRoles', []);
    const newRoles = get(payload, 'newRoles', []);

    const isPromoted =
      oldRoles.includes(SELF_ROLES.ATTENDEE) && newRoles.includes(SELF_ROLES.PANELIST);
    const isDemoted =
      (oldRoles.includes(SELF_ROLES.PANELIST) && newRoles.includes(SELF_ROLES.ATTENDEE)) ||
      (!oldRoles.includes(SELF_ROLES.ATTENDEE) && newRoles.includes(SELF_ROLES.ATTENDEE)); // for attendee just join meeting case
    this.set('selfIsPanelist', newRoles.includes(SELF_ROLES.PANELIST));
    this.set('selfIsAttendee', newRoles.includes(SELF_ROLES.ATTENDEE));
    this.updateCanManageWebcast(newRoles.includes(SELF_ROLES.MODERATOR));
    this.updateStatusByRole({isPromoted, isDemoted});

    return {isPromoted, isDemoted};
  },

  /**
   * Resolves the meeting associated with this webinar instance, guarded against the
   * meetingId pointer drifting onto an unrelated transient meeting (e.g. an inbound
   * 1:1 call) that may exist in the meeting collection. Returns the meeting only when
   * its locusUrl matches this webinar's tracked locusUrl. Returns undefined (with a
   * warning) when the meeting cannot be resolved or when the webinar's locusUrl has
   * not been initialized yet — callers must treat this as "no owned meeting" rather
   * than fall through to an unvalidated lookup.
   * @returns {object|undefined}
   */
  getValidatedWebinarMeeting() {
    const meeting = this.webex.meetings.getMeetingByType(_ID_, this.meetingId);

    if (!meeting) {
      return undefined;
    }

    if (!this.locusUrl) {
      LoggerProxy.logger.warn(
        `Webinar:index#getValidatedWebinarMeeting --> skipping; webinar locusUrl is not yet initialized for meetingId ${this.meetingId}`
      );

      return undefined;
    }

    if (meeting.locusUrl !== this.locusUrl) {
      LoggerProxy.logger.warn(
        `Webinar:index#getValidatedWebinarMeeting --> skipping; meeting ${this.meetingId} locusUrl ${meeting.locusUrl} does not match webinar locusUrl ${this.locusUrl}`
      );

      return undefined;
    }

    return meeting;
  },

  /**
   * should join practice session data channel or not
   * @param {Object} {isPromoted: boolean, isDemoted: boolean}} Role transition states
   * @returns {void}
   */
  updateStatusByRole({isPromoted, isDemoted}) {
    const meeting = this.getValidatedWebinarMeeting();

    if (
      (isDemoted && meeting?.shareStatus === SHARE_STATUS.WHITEBOARD_SHARE_ACTIVE) ||
      isPromoted
    ) {
      // attendees in webinar should subscribe streaming for whiteboard sharing
      // while panelist still need subscribe native mode so trigger force update here
      meeting?.locusInfo?.updateMediaShares(meeting?.locusInfo?.mediaShares, true);
    }

    this.updatePSDataChannel();
  },

  /**
   * should join practice session data channel or not
   * @returns {boolean}
   */
  isJoinPracticeSessionDataChannel() {
    return this.selfIsPanelist && this.practiceSessionEnabled;
  },

  /**
   * Returns the practice session LLM channel binding, if connected.
   * @returns {string|undefined}
   */
  getPracticeSessionBinding() {
    return this._practiceSessionLLMChannel?.getBinding();
  },

  /**
   * Returns whether the practice session LLM channel is connected.
   * @returns {boolean}
   */
  isPracticeSessionLLMChannelConnected() {
    return this._practiceSessionLLMChannel?.isConnected() ?? false;
  },

  /**
   * Reports whether the practice session owns caption and annotation delivery.
   * Selection survives reconnecting or replacing the practice socket.
   * @returns {boolean} Whether practice owns the LLM event consumers.
   */
  isPracticeSessionLLMChannelSelected() {
    return this._practiceSessionLLMChannelSelected;
  },

  /**
   * Returns the practice session LLM channel's locus URL, if available.
   * @returns {string|undefined}
   */
  getPracticeSessionLocusUrl() {
    return this._practiceSessionLLMChannel?.getLocusUrl();
  },

  /**
   * Stores the practice session datachannel token for later use when
   * creating the practice session LLM channel.
   * @param {string} token - The datachannel token to store
   * @returns {void}
   */
  setPracticeSessionDatachannelToken(token: string) {
    this._pendingPracticeSessionDatachannelToken = token;
  },

  /**
   * Disconnects the practice session LLM channel and cleans up listeners.
   * @param {object} [options] Cleanup settings.
   * @param {boolean} [options.preserveBindings] Keep consumers on the practice session during replacement.
   * @returns {Promise<void>}
   */
  async cleanupPSDataChannel({preserveBindings = false} = {}) {
    // Remove pending online listener if any
    if (this._pendingOnlineListener) {
      const meeting = this.getValidatedWebinarMeeting();
      meeting?.llmChannel?.off('online', this._pendingOnlineListener);
      this._pendingOnlineListener = null;
    }

    const sequence = this._updatePSDataChannelSequence;
    const meeting = this.getValidatedWebinarMeeting();
    const channel = this._practiceSessionLLMChannel;

    if (channel && !this._practiceSessionChannelCleanup) {
      this._practiceSessionChannelCleanup = channel
        .disconnect({code: 3050, reason: 'done (permanent)'})
        .catch((error) => {
          LoggerProxy.logger.error(
            'Webinar:index#cleanupPSDataChannel --> Failed to disconnect practice session LLM channel',
            error
          );
          throw error;
        })
        .finally(() => {
          if (meeting) {
            channel.off('event:relay.event', meeting.processRelayEvent);
            channel.off(LOCUS_LLM_EVENT, meeting.processLocusLLMEvent);
            channel.off('online', meeting.handleLLMOnline);
          }
          if (this._practiceSessionLLMChannel === channel) {
            this._practiceSessionLLMChannel = undefined;
          }
          this._practiceSessionChannelCleanup = undefined;
        });
    }

    try {
      await this._practiceSessionChannelCleanup;
    } finally {
      if (
        !preserveBindings &&
        !this._practiceSessionLLMChannel &&
        sequence === this._updatePSDataChannelSequence
      ) {
        this._pendingMainLLMConsumerHandoff = {
          restoreAnnotation: Boolean(
            channel ||
              this._practiceSessionLLMChannelSelected ||
              this._pendingMainLLMConsumerHandoff?.restoreAnnotation
          ),
        };
        this._practiceSessionLLMChannelSelected = false;
        await this.restoreMainLLMConsumersAfterReconnect();
      }
    }
  },

  /**
   * Clears a deferred handoff once the main or practice setup owns the consumer binding.
   * @internal
   * @returns {void}
   */
  clearPendingMainLLMConsumerHandoff() {
    this._pendingMainLLMConsumerHandoff = undefined;
  },

  /**
   * Returns annotation and Voicea to the authorized main channel after practice ends.
   * If main is offline, its next authorization can complete the pending handoff.
   * A new practice setup takes over the consumers only after it authorizes.
   * @internal
   * @returns {Promise<void>}
   */
  async restoreMainLLMConsumersAfterReconnect() {
    const handoff = this._pendingMainLLMConsumerHandoff;

    if (
      !handoff ||
      this._practiceSessionLLMChannelSelected ||
      this._practiceSessionLLMChannel ||
      this._practiceSessionChannelCleanup
    ) {
      return;
    }

    const meeting = this.getValidatedWebinarMeeting();
    const mainChannel = meeting?.getActiveMainLLMChannel();

    if (!mainChannel) return;

    this.clearPendingMainLLMConsumerHandoff();

    if (handoff.restoreAnnotation) meeting.annotation.registerChannel(mainChannel);
    if (meeting.voiceaChannel) {
      await meeting.voiceaChannel.switchLLMChannel(mainChannel);
      if (
        !this._practiceSessionLLMChannelSelected &&
        meeting.getActiveMainLLMChannel() === mainChannel
      ) {
        meeting.startTranscriptionIfNeeded();
      }
    }
  },

  /**
   * Gets a practice-session token without committing it before the caller checks ownership.
   * @param {object} meeting Validated owning meeting.
   * @param {string} [cachedToken] Token from the same registration.
   * @returns {Promise<string|undefined>} The practice-session token.
   */
  async ensurePracticeSessionDatachannelToken(meeting, cachedToken?: string) {
    // @ts-ignore
    const isDataChannelTokenEnabled = await this.webex.internal.llm.isDataChannelTokenEnabled();

    if (!isDataChannelTokenEnabled) return undefined;

    const token = this._pendingPracticeSessionDatachannelToken ?? cachedToken;

    if (token) return token;

    try {
      const response = await meeting.refreshDataChannelToken(DataChannelTokenType.PracticeSession);

      return response?.body?.datachannelToken;
    } catch (error) {
      LoggerProxy.logger.warn(
        `Webinar:index#ensurePracticeSessionDatachannelToken --> failed to proactively refresh practice-session token: ${
          error?.message || String(error)
        }`
      );

      return undefined;
    }
  },

  /**
   * Connects practice session LLM channel. Creates a new channel if needed.
   * Will disconnect if the meeting has ended or is no longer in practice session mode.
   * Waits for the main channel before the practice session first connects.
   * @returns {Promise}
   */
  async updatePSDataChannel() {
    this._updatePSDataChannelSequence += 1;
    const invocationSequence = this._updatePSDataChannelSequence;

    const meeting = this.getValidatedWebinarMeeting();

    if (meeting?.isLLMRecoveryStopped) return undefined;

    const isPracticeSession = meeting?.isJoined() && this.isJoinPracticeSessionDataChannel();

    if (!isPracticeSession) {
      await this.cleanupPSDataChannel();

      return undefined;
    }

    // @ts-ignore - Fix type
    const {url = undefined, info: {practiceSessionDatachannelUrl = undefined} = {}} =
      meeting?.locusInfo || {};

    const existingChannel = this._practiceSessionLLMChannel;

    if (!url || !practiceSessionDatachannelUrl) {
      // Consumers can still select practice while its replacement has no channel.
      if (
        existingChannel ||
        this._pendingOnlineListener ||
        this._practiceSessionLLMChannelSelected
      ) {
        await this.cleanupPSDataChannel();
      }

      return undefined;
    }

    const sameRegistration =
      existingChannel &&
      url === existingChannel.getLocusUrl() &&
      practiceSessionDatachannelUrl === existingChannel.getDatachannelUrl();
    const isCurrentUpdate = () =>
      invocationSequence === this._updatePSDataChannelSequence &&
      !meeting.isLLMRecoveryStopped &&
      meeting.isJoined() &&
      this.isJoinPracticeSessionDataChannel() &&
      meeting.locusInfo?.url === url &&
      meeting.locusInfo?.info?.practiceSessionDatachannelUrl === practiceSessionDatachannelUrl;

    if (
      sameRegistration &&
      !this._practiceSessionChannelCleanup &&
      (existingChannel.isConnected() ||
        existingChannel.isConnecting() ||
        existingChannel.isRegistrationRetryStopped())
    ) {
      return undefined;
    }

    const previousToken = sameRegistration ? existingChannel.getDatachannelToken() : undefined;

    if (existingChannel || this._practiceSessionChannelCleanup) {
      await this.cleanupPSDataChannel({preserveBindings: true});
      if (!isCurrentUpdate()) return undefined;
    }

    // Initial practice setup waits for main. Recovery of a selected practice session is independent.
    // Subscribe before checking isConnected(), since missed online events are not replayed.
    if (
      !this._practiceSessionLLMChannelSelected &&
      !this._pendingOnlineListener &&
      meeting.llmChannel
    ) {
      const onDefaultSessionConnected = () => {
        this._pendingOnlineListener = null;
        meeting.llmChannel?.off('online', onDefaultSessionConnected);
        this.updatePSDataChannel();
      };
      this._pendingOnlineListener = onDefaultSessionConnected;
      meeting.llmChannel.on('online', onDefaultSessionConnected);
    }

    if (!this._practiceSessionLLMChannelSelected && !meeting.llmChannel?.isConnected()) {
      LoggerProxy.logger.info(
        'Webinar:index#updatePSDataChannel --> default session not yet connected, deferring practice session connect.'
      );

      return undefined;
    }

    // Default session is already connected — cancel the pending listener and proceed
    if (this._pendingOnlineListener) {
      meeting.llmChannel.off('online', this._pendingOnlineListener);
      this._pendingOnlineListener = null;
    }

    const refreshedToken = await this.ensurePracticeSessionDatachannelToken(meeting, previousToken);

    if (!isCurrentUpdate()) return undefined;

    const practiceSessionDatachannelToken =
      this._pendingPracticeSessionDatachannelToken ?? refreshedToken ?? previousToken;

    // Retain the same registration's cooldown and retry state across channel replacement.
    this._practiceSessionRegistrationRecoveries ??= new Map<string, LLMRegistrationRecovery>();
    const recoveries = this._practiceSessionRegistrationRecoveries;
    let registrationRecovery = recoveries.get(practiceSessionDatachannelUrl);

    if (!registrationRecovery) {
      registrationRecovery = {
        datachannelUrl: practiceSessionDatachannelUrl,
        lookupNotBefore: 0,
        registrationRetry: 'available',
      };
      recoveries.set(practiceSessionDatachannelUrl, registrationRecovery);
    }

    // @ts-ignore - Fix type
    const psChannel: LLMChannel = this.webex.internal.llm.createChannel({
      enableFailover: true,
      registrationRecovery,
    });
    const ownsChannel = () =>
      !meeting.isLLMRecoveryStopped &&
      this._practiceSessionLLMChannel === psChannel &&
      !this._practiceSessionChannelCleanup;

    this._practiceSessionLLMChannel = psChannel;
    psChannel.setRefreshHandler(() =>
      meeting.refreshDataChannelToken(DataChannelTokenType.PracticeSession)
    );

    if (practiceSessionDatachannelToken) {
      psChannel.setDatachannelToken(practiceSessionDatachannelToken);
      this._pendingPracticeSessionDatachannelToken = undefined;
    }

    return psChannel
      .registerAndConnect(url, practiceSessionDatachannelUrl, practiceSessionDatachannelToken)
      .then(async (registerAndConnectResult) => {
        if (!ownsChannel()) {
          // A channel already disconnected by cleanup has no registration URL.
          if (psChannel.getDatachannelUrl()) {
            psChannel.disconnect({code: 3050, reason: 'replaced'}).catch(() => {});
          }

          return undefined;
        }
        if (psChannel.isRegistrationRetryStopped()) return undefined;

        // Register event listeners on the practice session channel
        psChannel.off('event:relay.event', meeting.processRelayEvent);
        psChannel.on('event:relay.event', meeting.processRelayEvent);
        psChannel.off(LOCUS_LLM_EVENT, meeting.processLocusLLMEvent);
        psChannel.on(LOCUS_LLM_EVENT, meeting.processLocusLLMEvent);
        psChannel.off('online', meeting.handleLLMOnline);
        psChannel.on('online', meeting.handleLLMOnline);

        // Keep consumers assigned to practice across later recovery and replacement.
        this._practiceSessionLLMChannelSelected = true;
        this.clearPendingMainLLMConsumerHandoff();
        meeting.annotation.registerChannel(psChannel);

        // Switch meeting's voicea channel to use the PS LLM connection.
        // The reconciler pattern preserves caption state and handles all timing.
        // transcription is always initialized (reset to initial shape, never null).
        if (meeting.voiceaChannel) {
          await meeting.voiceaChannel.switchLLMChannel(psChannel);
          if (!ownsChannel()) return undefined;
          meeting.startTranscriptionIfNeeded();
        }

        LoggerProxy.logger.info(
          'Webinar:index#updatePSDataChannel --> enabled to receive relay events for practice session!'
        );

        return Promise.resolve(registerAndConnectResult);
      })
      .catch((error) => {
        if (!ownsChannel()) return undefined;

        this._practiceSessionLLMChannel = undefined;
        throw error;
      });
  },

  /**
   * start or stop practice session for webinar
   * @param {boolean} enabled
   * @returns {Promise}
   */
  setPracticeSessionState(enabled) {
    const meeting = this.getValidatedWebinarMeeting();

    return this.request({
      method: HTTP_VERBS.PATCH,
      uri: `${this.locusUrl}/controls`,
      body: {
        practiceSession: {
          enabled,
        },
      },
    })
      .then((response) => {
        MeetingUtil.updateLocusFromApiResponse(meeting, response);

        return response;
      })
      .catch((error) => {
        LoggerProxy.logger.error('Meeting:webinar#setPracticeSessionState failed', error);
        throw error;
      });
  },

  /**
   * update practice session status
   * @param {object} payload
   * @returns {void}
   */
  updatePracticeSessionStatus(payload) {
    this.set('practiceSessionEnabled', !!payload?.enabled);
    this.updatePSDataChannel().then(() => {});
  },

  /**
   * start webcast mode for webinar
   * @param {object} meeting
   * @param {object} layout
   * @returns {Promise}
   */
  async startWebcast(meeting, layout) {
    if (!meeting) {
      LoggerProxy.logger.error(
        `Meeting:webinar#startWebcast failed --> meeting parameter : ${meeting}`
      );
      throw new Error('Meeting parameter does not meet expectations');
    }

    return this.request({
      method: HTTP_VERBS.PUT,
      uri: `${this.webcastInstanceUrl}/streaming`,
      headers: {
        authorization: await this.webex.credentials.getUserToken(),
        trackingId: `${config.trackingIdPrefix}_${uuid.v4().toString()}`,
        [HEADERS.CONTENT_TYPE]: HEADERS.CONTENT_TYPE_VALUE.APPLICATION_JSON,
      },
      body: {
        action: 'start',
        meetingInfo: {
          locusId: meeting.locusId,
          correlationId: meeting.correlationId,
        },
        layout,
      },
    }).catch((error) => {
      LoggerProxy.logger.error('Meeting:webinar#startWebcast failed', error);
      throw error;
    });
  },

  /**
   * stop webcast mode for webinar
   * @returns {Promise}
   */
  async stopWebcast() {
    return this.request({
      method: HTTP_VERBS.PUT,
      uri: `${this.webcastInstanceUrl}/streaming`,
      headers: {
        authorization: await this.webex.credentials.getUserToken(),
        trackingId: `${config.trackingIdPrefix}_${uuid.v4().toString()}`,
        [HEADERS.CONTENT_TYPE]: HEADERS.CONTENT_TYPE_VALUE.APPLICATION_JSON,
      },
      body: {
        action: 'stop',
      },
    }).catch((error) => {
      LoggerProxy.logger.error('Meeting:webinar#stopWebcast failed', error);
      throw error;
    });
  },

  /**
   * query webcast layout for webinar
   * @returns {Promise}
   */
  async queryWebcastLayout() {
    return this.request({
      method: HTTP_VERBS.GET,
      uri: `${this.webcastInstanceUrl}/layout`,
      headers: {
        authorization: await this.webex.credentials.getUserToken(),
        trackingId: `${config.trackingIdPrefix}_${uuid.v4().toString()}`,
      },
    }).catch((error) => {
      LoggerProxy.logger.error('Meeting:webinar#queryWebcastLayout failed', error);
      throw error;
    });
  },

  /**
   * update webcast layout for webinar
   * @param {object} layout
   * @returns {Promise}
   */
  async updateWebcastLayout(layout) {
    return this.request({
      method: HTTP_VERBS.PUT,
      uri: `${this.webcastInstanceUrl}/layout`,
      headers: {
        authorization: await this.webex.credentials.getUserToken(),
        trackingId: `${config.trackingIdPrefix}_${uuid.v4().toString()}`,
        [HEADERS.CONTENT_TYPE]: HEADERS.CONTENT_TYPE_VALUE.APPLICATION_JSON,
      },
      body: {
        videoLayout: layout.videoLayout,
        contentLayout: layout.contentLayout,
        syncStageLayout: layout.syncStageLayout,
        syncStageInMeeting: layout.syncStageInMeeting,
      },
    }).catch((error) => {
      LoggerProxy.logger.error('Meeting:webinar#updateWebcastLayout failed', error);
      throw error;
    });
  },

  /**
   * view all webcast attendees
   * @returns {Promise}
   */
  async viewAllWebcastAttendees() {
    return this.request({
      method: HTTP_VERBS.GET,
      uri: `${this.webcastInstanceUrl}/attendees`,
      headers: {
        authorization: await this.webex.credentials.getUserToken(),
        trackingId: `${config.trackingIdPrefix}_${uuid.v4().toString()}`,
      },
    }).catch((error) => {
      LoggerProxy.logger.error('Meeting:webinar#viewAllWebcastAttendees failed', error);
      throw error;
    });
  },

  /**
   * search webcast attendees by query string
   * @param {string} queryString
   * @returns {Promise}
   */
  async searchWebcastAttendees(queryString = '') {
    return this.request({
      method: HTTP_VERBS.GET,
      uri: `${this.webcastInstanceUrl}/attendees?keyword=${encodeURIComponent(queryString)}`,
      headers: {
        authorization: await this.webex.credentials.getUserToken(),
        trackingId: `${config.trackingIdPrefix}_${uuid.v4().toString()}`,
      },
    }).catch((error) => {
      LoggerProxy.logger.error('Meeting:webinar#searchWebcastAttendees failed', error);
      throw error;
    });
  },

  /**
   * expel webcast attendee by participantId
   * @param {string} participantId
   * @returns {Promise}
   */
  async expelWebcastAttendee(participantId) {
    return this.request({
      method: HTTP_VERBS.DELETE,
      uri: `${this.webcastInstanceUrl}/attendees/${participantId}`,
      headers: {
        authorization: await this.webex.credentials.getUserToken(),
        trackingId: `${config.trackingIdPrefix}_${uuid.v4().toString()}`,
      },
    }).catch((error) => {
      LoggerProxy.logger.error('Meeting:webinar#expelWebcastAttendee failed', error);
      throw error;
    });
  },

  /**
   * search large scale webinar attendees
   * @param {object} payload
   * @param {string} payload.queryString
   * @param {number} payload.limit
   * @param {string} payload.next
   * @returns {Promise}
   */
  async searchLargeScaleWebinarAttendees(payload) {
    const meeting = this.getValidatedWebinarMeeting();
    if (!meeting) {
      LoggerProxy.logger.error(
        'Meeting:webinar5k#searchLargeScaleWebinarAttendees failed --> webinar meeting could not be validated'
      );
      throw new Error('Meeting:webinar5k#Webinar meeting is not resolvable for the current locus');
    }

    const rawParams = {
      search_text: payload?.queryString,
      limit: payload?.limit ?? DEFAULT_LARGE_SCALE_WEBINAR_ATTENDEE_SEARCH_LIMIT,
      next: payload?.next,
    };
    const attendeeSearchUrl = meeting?.locusInfo?.links?.resources?.attendeeSearch?.url;
    if (!attendeeSearchUrl) {
      LoggerProxy.logger.error(
        'Meeting:webinar5k#searchLargeScaleWebinarAttendees failed --> attendee search url unavailable'
      );
      throw new Error('Meeting:webinar5k#Attendee search url is not available');
    }

    return this.request({
      method: HTTP_VERBS.GET,
      uri: `${attendeeSearchUrl}?${new URLSearchParams(sanitizeParams(rawParams)).toString()}`,
      headers: {
        authorization: await this.webex.credentials.getUserToken(),
        trackingId: `${config.trackingIdPrefix}_${uuid.v4().toString()}`,
      },
    }).catch((error) => {
      LoggerProxy.logger.error('Meeting:webinar5k#searchLargeScaleWebinarAttendees failed', error);
      throw error;
    });
  },
});

export default Webinar;
