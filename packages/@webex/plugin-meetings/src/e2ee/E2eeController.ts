/*!
 * Copyright (c) 2015-2026 Cisco Systems, Inc. See LICENSE file.
 */

import type {IdentityProvider} from '@webex/internal-plugin-identity';

import TypedEventsScope from '../common/events/typed-events-scope';
import LoggerProxy from '../common/logs/logger-proxy';
import Metrics from '../metrics';
import BEHAVIORAL_METRICS from '../metrics/constants';
import {EVENT_TRIGGERS} from '../constants';
import MLS, {type MLSEvent, type MLSEventMap} from './mls';
import MediaEncryptionService from './MediaEncryptionService';
import E2eeSignaling from './E2eeSignaling';
import MemberMLSReconciler from './MemberMLSReconciler';
import {MEDIA_SERVICE_DEVICE_TYPE, DEFAULT_SFRAME_CIPHER_SUITE} from './constants';
import MeetingsUtil from '../meetings/util';
import type WasmLoader from '../common/wasm-loader';
import {E2eeState} from './types';
import MediaKeyManager from './MediaKeyManager';
import type {
  E2eeControllerEvent,
  E2eeControllerEventMap,
  E2eeMeetingContext,
  E2eeRosterMember,
} from './types';
import type {ModuleInstance} from './wasm';

const TRIGGER_SCOPE = {file: 'e2ee/E2eeController', function: 'e2ee'};

type FatalE2eeState = typeof E2eeState.Failed | typeof E2eeState.Evicted;

/**
 * Per-meeting E2EE controller (owned by Meeting as `this.e2ee`). It orchestrates the MLS engine, the
 * signaling adapter and the HTTP transport for one meeting, exposes the security code, media-service
 * presence and lifecycle state, and re-emits E2EE events on the meeting. Its start() is a no-op
 * unless the meeting requires E2EE (a V2/zero-trust meeting) and E2EE is enabled and supported.
 */
export default class E2eeController extends TypedEventsScope<E2eeControllerEventMap> {
  private readonly context: E2eeMeetingContext;

  private readonly webex: any;

  private readonly wasmLoader: WasmLoader;

  private readonly wasmUrl: string;

  private readonly identityProvider: IdentityProvider;

  private mlsSession?: MLS;

  private signaling?: E2eeSignaling;

  private reconciler?: MemberMLSReconciler;

  private sessionUnsubscribers: Array<() => void> = [];

  private currentState: E2eeState = E2eeState.Disabled;

  private securityCode?: string;

  private sframeCipher?: string;

  private readonly mediaServiceUrls = new Set<string>(); // todo: remove this as part of SPARK-876976 work

  private readonly mediaKeyManager = new MediaKeyManager();

  // Incremented by every start() and cleanupSession(); an in-flight start() whose attempt is no
  // longer the latest was cancelled during teardown and must not continue.
  private startAttempt = 0;

  /**
   * @param {Object} deps
   * @param {E2eeMeetingContext} deps.context - The meeting data and operations used by E2EE.
   * @param {Object} deps.webex - The parent webex instance.
   * @param {WasmLoader} deps.wasmLoader - Shared (pre-warmed) WASM loader.
   * @param {string} deps.wasmUrl - URL of the E2EE WASM module.
   * @param {IdentityProvider} deps.identityProvider - Shared identity/credential provider.
   */
  constructor({
    context,
    webex,
    wasmLoader,
    wasmUrl,
    identityProvider,
  }: {
    context: E2eeMeetingContext;
    webex: any;
    wasmLoader: WasmLoader;
    wasmUrl: string;
    identityProvider: IdentityProvider;
  }) {
    super();
    this.context = context;
    this.webex = webex;
    this.wasmLoader = wasmLoader;
    this.wasmUrl = wasmUrl;
    this.identityProvider = identityProvider;

    if (MeetingsUtil.isE2eeEnabledAndSupported(this.webex?.config)) {
      // Created eagerly (not on join) and registered as the Members pre-emit processor, so member
      // verification is stamped into every members:update - even for member changes outside a
      // joined meeting. Roster-driven verification changes are reported back through Members too.
      this.reconciler = new MemberMLSReconciler({
        membersCollection: context.members.membersCollection,
        reportMembersUpdated: (members) => context.members.reportMembersUpdated(members),
      });
      context.members.setMembersUpdateProcessor((payload) =>
        this.reconciler?.processMembersUpdate(payload)
      );
    }
  }

  /**
   * @returns {E2eeState} the current E2EE lifecycle state.
   */
  get state(): E2eeState {
    return this.currentState;
  }

  /**
   * @internal
   * @returns {boolean} whether the MLS roster contains a media service currently considered untrusted.
   */
  get hasUntrustedMediaServices(): boolean {
    // For now, assume every media service is untrusted. Determining which services are trusted is
    // tracked by SPARK-863974.
    return this.mediaServiceUrls.size > 0;
  }

  /**
   * @returns {string|undefined} the meeting security code, once available.
   */
  getSecurityCode(): string | undefined {
    return this.securityCode;
  }

  /**
   * @returns {string|undefined} the SFrame cipher suite protecting media (e.g. 'AES_256_GCM_SHA512_128'),
   * available once the MLS session has joined and cleared when it ends.
   */
  getSframeCipher(): string | undefined {
    return this.sframeCipher;
  }

  /**
   * @internal
   * @returns {boolean} whether this meeting requires E2EE media encryption.
   */
  get requiresMediaEncryption(): boolean {
    return this.required();
  }

  /**
   * Attaches the current multistream media connection to the key manager.
   * @param {any} connection
   * @internal
   * @returns {void}
   */
  setMediaConnection(connection?: any): void {
    this.mediaKeyManager.setConnection(connection);
  }

  /**
   * Refreshes the LLM channel used for MLS signaling after Meeting changes its channel.
   * @internal
   * @returns {void}
   */
  llmChannelChanged(): void {
    this.signaling?.setLlmChannel(this.context.getLlmChannel());
  }

  /**
   * @returns {boolean} whether this meeting requires an MLS join (V2/zero-trust) and E2EE is enabled.
   */
  private required(): boolean {
    const locusInfo = this.context.getLocusInfo();

    return (
      MeetingsUtil.isE2eeEnabledAndSupported(this.webex?.config) &&
      !!locusInfo?.info?.isV2E2EEncrypted &&
      !!locusInfo?.info?.mediaEncryptionGroupUrl
    );
  }

  /**
   * Starts the MLS session for this meeting. Idempotent and self-guarded: a no-op unless the
   * meeting requires E2EE, and while a session is already starting or running. Never rejects —
   * failures transition to the `failed` state and emit an E2EE failure event. Calling it again
   * from `failed` or `evicted` retries with a fresh MLS session.
   * @internal
   * @returns {Promise<void>}
   */
  async start(): Promise<void> {
    if (
      this.currentState === E2eeState.Initializing ||
      this.currentState === E2eeState.Joining ||
      this.currentState === E2eeState.Joined
    ) {
      LoggerProxy.logger.info(
        `e2ee: E2eeController#start --> ignoring, already in state: ${this.currentState}`
      );

      return;
    }
    if (!this.required()) {
      LoggerProxy.logger.info(
        'e2ee: E2eeController#start --> not required for this meeting, skipping'
      );

      return;
    }

    LoggerProxy.logger.info('e2ee: E2eeController#start --> starting E2EE session');
    this.startAttempt += 1;
    const attempt = this.startAttempt;
    const isCancelled = () => attempt !== this.startAttempt;
    // Awaits a startup step, then aborts start() (via the catch below) if stop() ran meanwhile.
    const step = async <T>(promise: Promise<T>): Promise<T> => {
      const result = await promise;

      if (isCancelled()) {
        throw new Error('E2EE start cancelled');
      }

      return result;
    };

    this.setState(E2eeState.Initializing);

    try {
      const {device} = this.webex.internal;
      const [module, credentials] = await step(
        Promise.all([
          this.wasmLoader.get<ModuleInstance>(this.wasmUrl),
          this.identityProvider.getCredentials(device.userId),
        ])
      );

      const httpClient = new MediaEncryptionService({
        webexRequest: this.webex.request.bind(this.webex),
      });
      const session = new MLS({
        httpClient,
        module,
      });
      const mediaEncryptionGroupUrl = this.context.getLocusInfo()?.info?.mediaEncryptionGroupUrl;

      if (!mediaEncryptionGroupUrl) {
        throw new Error('Meeting locus has no media encryption group URL');
      }

      this.mlsSession = session;
      this.setupMlsSessionListeners(session);

      session.initialize({
        participantId: device.userId,
        deviceUrl: device.url,
        deviceType: this.webex.config.meetings.deviceType,
        correlationId: this.context.getCorrelationId(),
        displayName: this.getSelfDisplayName(),
        serviceUrl: mediaEncryptionGroupUrl,
        credentials,
        trustAnchors: this.identityProvider.getTrustAnchors(),
      });

      this.signaling = new E2eeSignaling({
        llm: this.context.getLlmChannel(),
        mercury: this.webex.internal.mercury,
        getLocusUrl: () => this.context.getLocusInfo()?.url,
        session,
      });
      this.signaling.start();

      this.setState(E2eeState.Joining);
      session.join();
    } catch (error) {
      if (isCancelled()) {
        LoggerProxy.logger.info(
          'e2ee: E2eeController#start --> cancelled by stop() during startup'
        );

        return;
      }

      LoggerProxy.logger.error(`e2ee: E2eeController#start --> failed to start E2EE: ${error}`);
      this.handleFatal(E2eeState.Failed, 'startFailed', {
        errorMessage: error?.message ?? String(error),
      });
    }
  }

  /**
   * Tears down the MLS session and resets state, cancelling a start() that is still in progress.
   * Idempotent.
   * @internal
   * @returns {Promise<void>}
   */
  async stop(): Promise<void> {
    if (this.currentState === E2eeState.Disabled) {
      // E2EE was never started (not required for this meeting, or still pre-join). Nothing to tear
      // down, and we stay silent so callers can invoke stop() unconditionally without log noise.
      return;
    }

    LoggerProxy.logger.info('e2ee: E2eeController#stop --> stopping E2EE session');
    this.cleanupSession();
    this.setState(E2eeState.Left);
  }

  /**
   * @param {MLS} session
   * @returns {void}
   */
  private setupMlsSessionListeners(session: MLS): void {
    const subscribe = <K extends MLSEvent>(
      event: K,
      listener: (payload: MLSEventMap[K]) => void
    ) => {
      session.on(event, listener);
      this.sessionUnsubscribers.push(() => session.off(event, listener));
    };

    subscribe('joinSuccess', ({securityCode, sframe, key}) => {
      this.mediaKeyManager.handleJoinSuccess(sframe, key);
      this.securityCode = securityCode;
      this.emitE2eeEvent(EVENT_TRIGGERS.MEETING_E2EE_SECURITY_CODE_UPDATED, {securityCode});
      this.setSframeCipher(DEFAULT_SFRAME_CIPHER_SUITE);
    });

    subscribe('newKey', (key) => this.mediaKeyManager.handleNewKey(key));
    subscribe('useKey', ({epoch}) => this.mediaKeyManager.handleUseKey(epoch));
    subscribe('purgeKeys', ({epoch}) => this.mediaKeyManager.handlePurgeBefore(epoch));

    subscribe('securityCodeChanged', ({code}) => {
      this.securityCode = code;
      this.emitE2eeEvent(EVENT_TRIGGERS.MEETING_E2EE_SECURITY_CODE_UPDATED, {securityCode: code});
    });

    subscribe('rosterAdded', (added) => {
      this.reconciler?.applyRosterAdded(added);
      this.updateFromRoster({added, removed: []});
    });
    subscribe('rosterRemoved', ({urls}) => {
      this.reconciler?.applyRosterRemoved(urls);
      this.updateFromRoster({added: [], removed: urls});
    });

    subscribe('joinFailure', ({reason, message}) =>
      this.deferFatal(
        session,
        E2eeState.Failed,
        reason,
        message === undefined ? {} : {errorMessage: message}
      )
    );
    subscribe('mediaEncryptionServiceFailure', ({errorCode, message}) =>
      this.deferFatal(session, E2eeState.Failed, 'mediaEncryptionServiceFailure', {
        errorCode,
        errorMessage: message,
      })
    );
    subscribe('evicted', () => this.deferFatal(session, E2eeState.Evicted, 'evicted'));
  }

  /**
   * Defers teardown until the WASM callback that emitted the event has returned.
   * @param {MLS} session
   * @param {E2eeState.Failed|E2eeState.Evicted} state
   * @param {string} reason
   * @param {Object} [details]
   * @returns {void}
   */
  private deferFatal(
    session: MLS,
    state: FatalE2eeState,
    reason: string,
    details: {errorCode?: number; errorMessage?: string} = {}
  ): void {
    Promise.resolve().then(() => {
      if (this.mlsSession !== session) {
        return;
      }

      this.handleFatal(state, reason, details);
    });
  }

  /**
   * Updates media-service presence and MLS-join completion from roster changes. MLS join is
   * complete only once our own device URL appears in the roster.
   * @param {Object} rosterChanges
   * @param {E2eeRosterMember[]} rosterChanges.added
   * @param {string[]} rosterChanges.removed
   * @returns {void}
   */
  private updateFromRoster({added, removed}: {added: E2eeRosterMember[]; removed: string[]}): void {
    const hadMediaServices = this.mediaServiceUrls.size > 0;
    let ownDeviceAdded = false;

    for (const member of added) {
      if (member.deviceType === MEDIA_SERVICE_DEVICE_TYPE) {
        this.mediaServiceUrls.add(member.deviceUrl);
      }

      if (member.deviceUrl === this.webex.internal.device.url) {
        ownDeviceAdded = true;
      }
    }

    for (const url of removed) {
      this.mediaServiceUrls.delete(url);
    }

    const hasMediaServices = this.mediaServiceUrls.size > 0;

    if (hasMediaServices !== hadMediaServices) {
      this.emitE2eeEvent(EVENT_TRIGGERS.MEETING_E2EE_MEDIA_SERVICES_CHANGED, {hasMediaServices});
    }

    if (this.currentState === E2eeState.Joining && ownDeviceAdded) {
      this.setState(E2eeState.Joined);
    }
  }

  /**
   * @param {E2eeState.Failed|E2eeState.Evicted} state
   * @param {string} reason
   * @param {Object} [details] - Extra diagnostics included only in the behavioral metric.
   * @param {number} [details.errorCode] - Media-encryption service error code.
   * @param {string} [details.error] - Error message.
   * @returns {void}
   */
  private handleFatal(
    state: FatalE2eeState,
    reason: string,
    details: {errorCode?: number; errorMessage?: string} = {}
  ): void {
    LoggerProxy.logger.error(
      `e2ee: E2eeController --> fatal E2EE error: state=${state} reason=${reason} details=`,
      details
    );
    Metrics.sendBehavioralMetric(BEHAVIORAL_METRICS.E2EE_FAILURE, {
      correlation_id: this.context.getCorrelationId(),
      state,
      reason,
      ...details,
    });
    this.cleanupSession();
    this.setState(state);
    this.emitE2eeEvent(EVENT_TRIGGERS.MEETING_E2EE_FAILURE, {reason, ...details});
  }

  /**
   * Stops signaling, detaches session listeners, leaves the MLS group, and resets roster state.
   * @returns {void}
   */
  private cleanupSession(): void {
    this.startAttempt += 1;
    this.mediaKeyManager.clear();

    try {
      this.signaling?.stop();
    } catch (error) {
      LoggerProxy.logger.warn(`e2ee: E2eeController --> error stopping signaling: ${error}`);
    }
    this.signaling = undefined;

    this.sessionUnsubscribers.forEach((unsubscribe) => {
      try {
        unsubscribe();
      } catch (error) {
        LoggerProxy.logger.warn(`e2ee: E2eeController --> error removing MLS listener: ${error}`);
      }
    });
    this.sessionUnsubscribers = [];

    const hadMediaServices = this.mediaServiceUrls.size > 0;

    this.mediaServiceUrls.clear();

    const {mlsSession} = this;

    this.mlsSession = undefined;

    try {
      mlsSession?.leave();
    } catch (error) {
      LoggerProxy.logger.warn(`e2ee: E2eeController --> error leaving MLS session: ${error}`);
    }

    try {
      mlsSession?.cleanUp();
    } catch (error) {
      LoggerProxy.logger.warn(`e2ee: E2eeController --> error cleaning up MLS session: ${error}`);
    }

    try {
      this.reconciler?.reset();
    } catch (error) {
      LoggerProxy.logger.warn(
        `e2ee: E2eeController --> error resetting member verification: ${error}`
      );
    }

    if (hadMediaServices) {
      this.emitE2eeEvent(EVENT_TRIGGERS.MEETING_E2EE_MEDIA_SERVICES_CHANGED, {
        hasMediaServices: false,
      });
    }
  }

  /**
   * Clears a security code that is no longer valid for the current MLS session.
   * @returns {void}
   */
  private clearSecurityCode(): void {
    if (this.securityCode === undefined) {
      return;
    }

    this.securityCode = undefined;
    this.emitE2eeEvent(EVENT_TRIGGERS.MEETING_E2EE_SECURITY_CODE_UPDATED, {
      securityCode: undefined,
    });
  }

  /**
   * Updates the SFrame cipher and emits an event when it changes.
   * @param {string|undefined} sframeCipher
   * @returns {void}
   */
  private setSframeCipher(sframeCipher: string | undefined): void {
    if (this.sframeCipher === sframeCipher) {
      return;
    }

    this.sframeCipher = sframeCipher;
    this.emitE2eeEvent(EVENT_TRIGGERS.MEETING_E2EE_SFRAME_CIPHER_UPDATED, {sframeCipher});
  }

  /**
   * @returns {string} the self participant's display name, or '' if unavailable.
   */
  private getSelfDisplayName(): string {
    return this.context.members.membersCollection.get(this.context.members.selfId)?.name ?? '';
  }

  /**
   * @param {E2eeState} state
   * @returns {void}
   */
  private setState(state: E2eeState): void {
    if (this.currentState === state) {
      return;
    }

    if (state === E2eeState.Failed || state === E2eeState.Evicted || state === E2eeState.Left) {
      this.clearSecurityCode();
      this.setSframeCipher(undefined);
    }

    LoggerProxy.logger.info(
      `e2ee: E2eeController --> state changed: ${this.currentState} -> ${state}`
    );
    this.currentState = state;
    this.emitE2eeEvent(EVENT_TRIGGERS.MEETING_E2EE_STATE_CHANGED, {state});
  }

  private emitE2eeEvent<K extends E2eeControllerEvent>(
    event: K,
    payload: E2eeControllerEventMap[K]
  ): void {
    LoggerProxy.logger.info(`e2ee: E2eeController --> emitting event: ${event}`);
    this.emit(TRIGGER_SCOPE, event, payload);
  }
}
