/* eslint-disable consistent-return */
import Mercury from '@webex/internal-plugin-mercury';

import {
  LLM,
  DATA_CHANNEL_WITH_JWT_TOKEN,
  AWARE_DATA_CHANNEL,
  SUBSCRIPTION_AWARE_SUBCHANNELS_PARAM,
} from './constants';
import {
  getRegistrationFailure,
  isBrowserOffline,
  isQualifyingSetupFailure,
  REASSIGNMENT_COOLDOWN,
  REASSIGNMENT_REQUEST_TIMEOUT,
  REGISTRATION_NOT_FOUND,
  SETUP_FAILURE_THRESHOLD,
  waitForRecovery,
} from './llm-recovery';
import {
  ILLMChannel,
  DataChannelTokenType,
  LLMChannelOptions,
  RegisterAndConnectTiming,
} from './llm.types';

type Assignment = {webSocketUrl: string; binding: string};
type PendingAssignment = Assignment & {connectUrl: string; attemptId?: number};
type Recovery = {
  locusUrl: string;
  datachannelUrl: string;
  failures: number;
  lookupRequired: boolean;
  lookupNotBefore: number;
  registrationRetry: 'available' | 'retrying404' | 'stopped';
  reconnectScheduled?: boolean;
  activeUrl?: string;
  pending?: PendingAssignment;
};

type AttemptKind = 'initial' | 'reconnect' | 'shutdown';
type UrlSelectionContext = {attemptId: number; kind: AttemptKind; signal: AbortSignal};
type AttemptOutcome = {
  attemptId: number;
  kind: AttemptKind;
  phase: 'preparation' | 'setup' | 'authorized';
  status: 'authorized' | 'failed' | 'cancelled' | 'superseded';
  code?: number;
  destinationRejected?: boolean;
};

export const config = {
  llm: {
    /**
     * Milliseconds between pings sent up the socket
     * @type {number}
     */
    pingInterval: process.env.MERCURY_PING_INTERVAL || 15000,
    /**
     * Milliseconds to wait for a pong before declaring the connection dead
     * @type {number}
     */
    pongTimeout: process.env.MERCURY_PONG_TIMEOUT || 14000,
    /**
     * Maximum milliseconds between connection attempts
     * @type {Number}
     */
    backoffTimeMax: process.env.MERCURY_BACKOFF_TIME_MAX || 32000,
    /**
     * Initial milliseconds between connection attempts
     * @type {Number}
     */
    backoffTimeReset: process.env.MERCURY_BACKOFF_TIME_RESET || 1000,
    /**
     * Milliseconds to wait for a close frame before declaring the socket dead and
     * discarding it
     * @type {[type]}
     */
    forceCloseDelay: process.env.MERCURY_FORCE_CLOSE_DELAY || 2000,
  },
};

/**
 * LLMChannel — a single WebSocket connection to the LLM data channel.
 *
 * Created via `webex.internal.llm.createChannel()`. The caller owns the
 * channel and is responsible for its lifecycle (connect, disconnect, cleanup).
 * Multiple LLMChannels can exist simultaneously for different meetings.
 */
export default class LLMChannel extends (Mercury as any) implements ILLMChannel {
  namespace = LLM;

  private readonly enableFailover: boolean;
  private recovery?: Recovery;
  private lookupInFlight?: Promise<void>;
  private webSocketUrl?: string;
  private binding?: string;
  private locusUrl?: string;
  private datachannelUrl?: string;
  private datachannelToken?: string;
  private refreshHandler?: () => Promise<{
    body: {datachannelToken: string; datachannelTokenType: DataChannelTokenType};
  }>;

  /** In-flight connection promise for deduplication. */
  private connectingPromise?: Promise<RegisterAndConnectTiming | void>;

  /**
   * @param {object} [attributes] - Mercury model attributes.
   * @param {LLMChannelOptions} [options] - Settings for this LLM channel.
   */
  constructor(attributes?: object, options?: LLMChannelOptions) {
    super(attributes, options);
    this.enableFailover = options?.enableFailover === true;
  }

  /**
   * Check if a connection is currently in progress.
   * @returns {boolean} True if connecting
   */
  public isConnecting(): boolean {
    return !!(
      this.connectingPromise ||
      this.recovery?.reconnectScheduled ||
      (this.connecting && this.webSocketUrl)
    );
  }

  /**
   * Check whether the current registration stopped automatic retries.
   * @returns {boolean} True after a terminal response, even if Mercury has finished reconnecting.
   */
  public isRegistrationRetryStopped(): boolean {
    return this.activeRecovery?.registrationRetry === 'stopped';
  }

  /**
   * Register to the websocket
   * @param {string} llmSocketUrl
   * @param {string} datachannelToken
   * @param {object} [recoveryRequest]
   * @returns {Promise<object>} Promise resolving to {webSocketUrl, binding}
   */
  private register = async (
    llmSocketUrl: string,
    datachannelToken?: string,
    recoveryRequest?: {signal: AbortSignal; beforeRequest: () => void}
  ): Promise<Assignment> => {
    const isDataChannelTokenEnabled = await this.isDataChannelTokenEnabled();

    recoveryRequest?.beforeRequest();
    const token = recoveryRequest ? this.datachannelToken : datachannelToken;

    return this.request({
      method: 'POST',
      url: llmSocketUrl,
      body: {deviceUrl: this.webex.internal.device.url},
      headers: isDataChannelTokenEnabled && token ? {'Data-Channel-Auth-Token': token} : {},
      ...(recoveryRequest && {
        isLlmReassignment: true,
        signal: recoveryRequest.signal,
        // The browser request transport uses its own timeout to abort a stalled POST.
        timeout: REASSIGNMENT_REQUEST_TIMEOUT,
      }),
    })
      .then((res: {body: Assignment}) => res.body)
      .catch((error: any) => {
        if (!recoveryRequest) {
          this.logger.error(`Error connecting to websocket for : ${error}`);
        }
        throw error;
      });
  };

  /**
   * @returns {Recovery | undefined} Policy state for the current registration endpoints.
   */
  private get activeRecovery(): Recovery | undefined {
    const {recovery} = this;

    if (recovery?.datachannelUrl === this.datachannelUrl && recovery?.locusUrl === this.locusUrl) {
      return recovery;
    }

    return undefined;
  }

  /**
   * @param {Recovery} recovery - The affected Data Channel.
   * @param {AbortSignal} signal - The current Mercury attempt's signal.
   * @returns {Promise<void>} Readiness to start a lookup.
   */
  private waitForReassignment(recovery: Recovery, signal: AbortSignal): Promise<void> {
    if (signal.aborted || this.activeRecovery !== recovery) return Promise.resolve();
    // Keep the stopped recovery associated with this channel so a repeated meeting update
    // with the same URLs does not start another registration.
    if (recovery.registrationRetry === 'stopped') return waitForRecovery(signal, 'cancel');

    // A timed-out request can still be settling in the HTTP pipeline.
    let wait = this.lookupInFlight;
    const delay = recovery.lookupNotBefore - Date.now();

    if (!wait && isBrowserOffline()) wait = waitForRecovery(signal, 'online');
    if (!wait && delay > 0) wait = waitForRecovery(signal, delay);

    return wait ? wait.then(() => this.waitForReassignment(recovery, signal)) : Promise.resolve();
  }

  /**
   * @param {Recovery} recovery - The affected Data Channel.
   * @param {AbortSignal} signal - The current Mercury attempt's signal.
   * @returns {Promise<PendingAssignment>} The prepared assignment.
   */
  private async lookupAssignment(
    recovery: Recovery,
    signal: AbortSignal
  ): Promise<PendingAssignment> {
    try {
      const assignment = await this.register(recovery.datachannelUrl, undefined, {
        signal,
        beforeRequest: () => {
          if (signal.aborted || this.activeRecovery !== recovery || isBrowserOffline()) {
            throw new Error('LLM reassignment is no longer ready');
          }
          recovery.lookupNotBefore = Date.now() + REASSIGNMENT_COOLDOWN;
          this.logger.info('llm#lookupAssignment --> Requesting a fresh LLM assignment');
        },
      });
      const aware = await this.isDataChannelTokenEnabled();

      if (signal.aborted || this.activeRecovery !== recovery) {
        throw new Error('LLM reassignment cancelled');
      }
      const webSocketUrl = assignment?.webSocketUrl;
      const binding = assignment?.binding;

      if (typeof webSocketUrl !== 'string' || !webSocketUrl.trim() || typeof binding !== 'string') {
        throw new Error('LLM reassignment response is incomplete');
      }
      const pending: PendingAssignment = {
        webSocketUrl,
        binding,
        connectUrl: aware
          ? LLMChannel.buildUrlWithAwareSubchannels(webSocketUrl, AWARE_DATA_CHANNEL)
          : webSocketUrl,
      };
      recovery.pending = pending;
      recovery.lookupRequired = false;
      recovery.registrationRetry = 'available';

      return pending;
    } catch (error) {
      if (!signal.aborted && this.activeRecovery === recovery) {
        const {retryAt, statusCode} = getRegistrationFailure(error);

        recovery.lookupNotBefore = Math.max(recovery.lookupNotBefore, retryAt);
        if (statusCode === 404 && recovery.registrationRetry === 'available') {
          // The next lookup reuses this URL and waits for the current cooldown. The exact
          // additional delay for a 404 has not been agreed.
          recovery.registrationRetry = 'retrying404';
        } else if (statusCode === 403 || statusCode === 404 || statusCode === 410) {
          recovery.registrationRetry = 'stopped';
          this.logger.info('llm#lookupAssignment --> Stopped automatic registration retries');
        }
      }
      throw error;
    }
  }

  /**
   * @param {UrlSelectionContext} context - The current Mercury attempt.
   * @returns {object|string|undefined} A selection, optionally deferred until a lookup is allowed.
   */
  protected _resolveConnectionAttemptUrl({attemptId, kind, signal}: UrlSelectionContext) {
    const recovery = this.activeRecovery;

    if (!recovery) return undefined;
    if (kind === 'shutdown' && this.connected) return recovery.activeUrl;
    if (!recovery.lookupRequired) {
      if (recovery.pending) {
        recovery.pending.attemptId = attemptId;

        return recovery.pending.connectUrl;
      }

      return recovery.activeUrl;
    }

    return {
      ready: this.waitForReassignment(recovery, signal),
      resolveUrl: async () => {
        if (signal.aborted || this.activeRecovery !== recovery) {
          throw new Error('LLM reassignment cancelled');
        }
        const lookup = this.lookupAssignment(recovery, signal);
        const settled = lookup.then(
          () => undefined,
          () => undefined
        );

        this.lookupInFlight = settled;
        try {
          const pending = await lookup;
          if (signal.aborted || this.activeRecovery !== recovery) {
            throw new Error('LLM reassignment cancelled');
          }
          pending.attemptId = attemptId;

          return pending.connectUrl;
        } finally {
          if (this.lookupInFlight === settled) this.lookupInFlight = undefined;
        }
      },
    };
  }

  /**
   * @param {AttemptOutcome} outcome - Mercury's terminal outcome for one attempt.
   * @returns {boolean} Whether to retry after discarding a rejected assignment.
   */
  protected _onConnectionAttemptOutcome({
    attemptId,
    kind,
    phase,
    status,
    code,
    destinationRejected,
  }: AttemptOutcome) {
    const recovery = this.activeRecovery;

    if (!recovery) return false;
    if (status === 'authorized') {
      recovery.failures = 0;
      const {pending} = recovery;

      if (pending?.attemptId === attemptId) {
        this.webSocketUrl = pending.webSocketUrl;
        this.binding = pending.binding;
        recovery.activeUrl = pending.connectUrl;
        recovery.pending = undefined;
        this.logger.info(
          'llm#onConnectionAttemptOutcome --> Authorized the returned LLM assignment'
        );
      }

      return false;
    }
    const isReconnectingToActiveAssignment =
      kind === 'reconnect' && !recovery.pending && Boolean(recovery.activeUrl);

    if (
      destinationRejected &&
      (recovery.pending?.attemptId === attemptId || isReconnectingToActiveAssignment)
    ) {
      recovery.pending = undefined;
      recovery.lookupRequired = true;

      return true;
    }
    // Healthy active sockets are left alone while Mercury tries a speculative replacement.
    if (status !== 'failed' || phase !== 'setup' || (kind === 'shutdown' && this.connected)) {
      return false;
    }

    recovery.failures = isQualifyingSetupFailure(code) ? recovery.failures + 1 : 0;
    if (code === REGISTRATION_NOT_FOUND || recovery.failures >= SETUP_FAILURE_THRESHOLD) {
      recovery.lookupRequired = true;
    }

    return false;
  }

  /**
   * @param {object} event - An established socket's close details.
   * @param {number} [event.code] - The close code seen by Mercury.
   * @param {string} [event.webSocketUrl] - The current Mercury route.
   * @returns {boolean} Whether this channel takes over reconnecting.
   */
  protected _onEstablishedSocketClose({
    code,
    webSocketUrl,
  }: {
    code?: number;
    webSocketUrl?: string;
  }) {
    const recovery = this.activeRecovery;

    if (!recovery || code !== REGISTRATION_NOT_FOUND) return false;

    recovery.lookupRequired = true;
    recovery.reconnectScheduled = true;

    // Let Mercury finish processing the old socket before starting a new attempt.
    Promise.resolve()
      .then(() => {
        if (this.activeRecovery !== recovery) return;
        recovery.reconnectScheduled = false;

        return this._reconnect(webSocketUrl);
      })
      .catch(() => this.logger.warn('llm: could not start LLM reassignment'));

    return true;
  }

  /**
   * Register and connect to the websocket.
   * Reuses an in-progress connection. For the same URLs, it resolves immediately if the
   * channel is connected or its registration retries have stopped.
   * @param {string} locusUrl
   * @param {string} datachannelUrl
   * @param {string} datachannelToken
   * @returns {Promise<RegisterAndConnectTiming | void>}
   */
  public registerAndConnect = (
    locusUrl: string,
    datachannelUrl: string,
    datachannelToken?: string
  ): Promise<RegisterAndConnectTiming | void> => {
    // Deduplicate concurrent calls while a connection is in-flight
    if (this.connectingPromise) {
      return this.connectingPromise;
    }

    // Reuse the current registration while connected or after its retry policy stopped it.
    if (this.datachannelUrl === datachannelUrl && this.locusUrl === locusUrl) {
      if (this.isConnected() || this.isRegistrationRetryStopped()) {
        return Promise.resolve();
      }
      if (this._connectPromise) {
        return this._connectPromise;
      }
    }

    const previousLocusUrl = this.locusUrl;
    const previousDatachannelUrl = this.datachannelUrl;
    const tokenBeforeRegistration = this.datachannelToken;
    const urlsChanged = previousLocusUrl !== locusUrl || previousDatachannelUrl !== datachannelUrl;
    let registrationPrepared = false;

    this.locusUrl = locusUrl;
    this.datachannelUrl = datachannelUrl;
    const registerStart = performance.now();

    const connectionPromise: Promise<RegisterAndConnectTiming | void> = this.register(
      datachannelUrl,
      datachannelToken
    )
      .then(async ({webSocketUrl, binding}) => {
        // Check if this operation was invalidated by a disconnect
        if (this.connectingPromise !== connectionPromise) {
          return;
        }

        const clientLLMDatachannelResponseTime = Math.round(performance.now() - registerStart);
        const isDataChannelTokenEnabled = await this.isDataChannelTokenEnabled();

        // Check again after async operation - disconnect may have run during the await
        if (this.connectingPromise !== connectionPromise) {
          return;
        }

        if (!webSocketUrl) {
          throw new Error('LLM registration did not return a WebSocket URL');
        }
        const connectUrl = isDataChannelTokenEnabled
          ? LLMChannel.buildUrlWithAwareSubchannels(webSocketUrl, AWARE_DATA_CHANNEL)
          : webSocketUrl;

        const connectStart = performance.now();
        let preparedUrl: string | undefined;

        try {
          if (urlsChanged && (this.connected || this.connecting || this.getSocket())) {
            // Mercury can reject a service-returned URL if HA cannot resolve its catalog route.
            // Check that before taking a working registration offline.
            preparedUrl = await this._prepareUrl(connectUrl);
            if (this.connectingPromise !== connectionPromise) {
              return;
            }
            if (!preparedUrl) {
              throw new Error('LLM registration WebSocket URL could not be resolved');
            }

            await this._disconnect({code: 1000, reason: 'LLM registration changed'});
            if (this.connectingPromise !== connectionPromise) {
              return;
            }
          }

          registrationPrepared = true;
          this.webSocketUrl = webSocketUrl;
          this.binding = binding;
          if (this.enableFailover) {
            if (datachannelToken && this.datachannelToken === tokenBeforeRegistration) {
              this.datachannelToken = datachannelToken;
            }
            this.recovery = {
              locusUrl,
              datachannelUrl,
              failures: 0,
              lookupRequired: false,
              lookupNotBefore: 0,
              registrationRetry: 'available',
            };
          }
          await this._connect(connectUrl, false, {preparedUrl});
        } catch (error) {
          // Registration succeeded; connection preparation or connect failed. Attach its time so
          // callers don't misreport a websocket failure as a registration that never completed.
          // @ts-ignore
          error.timing = {clientLLMDatachannelResponseTime};
          throw error;
        }

        if (this.connectingPromise !== connectionPromise) {
          return;
        }

        const clientLLMWebSocketConnectTime = Math.round(performance.now() - connectStart);

        return {clientLLMDatachannelResponseTime, clientLLMWebSocketConnectTime};
      })
      .catch((error) => {
        if (this.connectingPromise === connectionPromise && !registrationPrepared) {
          this.locusUrl = previousLocusUrl;
          this.datachannelUrl = previousDatachannelUrl;
        }
        throw error;
      })
      .finally(() => {
        // Only clear if this operation is still current
        if (this.connectingPromise === connectionPromise) {
          this.connectingPromise = undefined;
        }
      });

    this.connectingPromise = connectionPromise;

    return this.connectingPromise;
  };

  /**
   * Tells if LLM socket is connected
   * @returns {boolean} connected
   */
  public isConnected = (): boolean => this.connected;

  /**
   * Tells if LLM socket is binding
   * @returns {string | undefined} binding
   */
  public getBinding = (): string | undefined => this.binding;

  /**
   * Get Locus URL for the connection
   * @returns {string | undefined} locus Url
   */
  public getLocusUrl = (): string | undefined => this.locusUrl;

  /**
   * Get data channel URL for the connection
   * @returns {string | undefined} data channel Url
   */
  public getDatachannelUrl = (): string | undefined => this.datachannelUrl;

  /**
   * Get data channel token for this connection.
   * @returns {string | undefined}
   */
  public getDatachannelToken = (): string | undefined => this.datachannelToken;

  /**
   * Store the data channel token for this connection.
   * @param {string} token
   * @returns {void}
   */
  public setDatachannelToken = (token: string): void => {
    this.datachannelToken = token;
  };

  /**
   * Clear the data channel token for this connection.
   * @returns {void}
   */
  public clearDatachannelToken = (): void => {
    this.datachannelToken = undefined;
  };

  /**
   * Set the handler used to refresh the DataChannel token.
   * @param {function} handler
   * @returns {void}
   */
  public setRefreshHandler = (
    handler: () => Promise<{
      body: {datachannelToken: string; datachannelTokenType: DataChannelTokenType};
    }>
  ): void => {
    this.refreshHandler = handler;
  };

  /**
   * Refresh the data channel token using the injected handler.
   * @returns {Promise<object | null>}
   */
  public async refreshDataChannelToken() {
    if (!this.refreshHandler) {
      this.logger.warn(
        'llm#refreshDataChannelToken --> LLM refreshHandler is not set, skipping token refresh'
      );

      return null;
    }

    try {
      return await this.refreshHandler();
    } catch (error: any) {
      this.logger.warn(
        `llm#refreshDataChannelToken --> DataChannel token refresh failed: ${
          error?.message || error
        }`
      );

      return null;
    }
  }

  /**
   * Disconnects the WebSocket and clears all connection state.
   * Overrides Mercury's disconnect to also clear LLM-specific state.
   * Clears connectingPromise first to invalidate any in-flight operations,
   * then clears state before calling super.disconnect(). This ensures:
   * 1. Stale register() responses won't overwrite state (they check promise identity)
   * 2. No deadlock with Mercury's _connectWithBackoff() (we don't await connectingPromise)
   * 3. State is cleared before 'disconnected' event fires
   * @param {object} [options]
   * @returns {Promise<void>}
   */
  public async disconnect(options?: {code: number; reason: string}): Promise<void> {
    // Clear connectingPromise first to invalidate any in-flight operations.
    // Their promise identity checks will detect they've been superseded.
    this.connectingPromise = undefined;
    this.recovery = undefined;

    // Clear LLM-specific state before Mercury emits 'disconnected'
    this.webSocketUrl = undefined;
    this.binding = undefined;
    this.locusUrl = undefined;
    this.datachannelUrl = undefined;
    this.datachannelToken = undefined;
    this.refreshHandler = undefined;

    await super.disconnect(options);
  }

  /**
   * Matches a request URL to a stored datachannel registration URL.
   * Host can differ (e.g. rewritten by hostmap interceptor), so we first
   * try full URL prefix and then fall back to pathname prefix.
   * @param {string} requestUrl
   * @param {string} registrationUrl
   * @returns {boolean}
   */
  public static matchesDatachannelRequestUrl(requestUrl: string, registrationUrl: string): boolean {
    if (!requestUrl || !registrationUrl) {
      return false;
    }

    if (requestUrl.startsWith(registrationUrl)) {
      return true;
    }

    try {
      const request = new URL(requestUrl);
      const registration = new URL(registrationUrl);

      return request.pathname.startsWith(registration.pathname);
    } catch (error) {
      return false;
    }
  }

  /**
   * Returns true if the data channel token feature flag is enabled.
   * @returns {Promise<boolean>}
   */
  public isDataChannelTokenEnabled(): Promise<boolean> {
    // @ts-ignore
    return this.webex.internal.feature.getFeature('developer', DATA_CHANNEL_WITH_JWT_TOKEN);
  }

  /**
   * Builds a WebSocket URL with the `subscriptionAwareSubchannels` query parameter.
   * @param {string} baseUrl
   * @param {string[]} subchannels
   * @returns {string}
   */
  public static buildUrlWithAwareSubchannels = (baseUrl: string, subchannels: string[]) => {
    const urlObj = new URL(baseUrl);
    urlObj.searchParams.set(SUBSCRIPTION_AWARE_SUBCHANNELS_PARAM, subchannels.join(','));

    return urlObj.toString();
  };
}
