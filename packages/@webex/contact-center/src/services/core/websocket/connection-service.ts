import {EventEmitter} from 'events';
import isEqual from 'lodash/isEqual';
import type {WebexSDK, RegionRecoveryState} from '../../../types';
import type {MultiRegionSettings, WelcomeResponse} from '../../config/types';
import type {RecoveryFailure} from '../types';
import MetricsManager from '../../../metrics/MetricsManager';
import {METRIC_EVENT_NAMES} from '../../../metrics/constants';
import {WebSocketManager} from './WebSocketManager';
import LoggerProxy from '../../../logger-proxy';
import {
  ConnectionServiceOptions,
  ConnectionLostDetails,
  ConnectionProp,
  SessionRestoreRequest,
} from './types';
import {
  LOST_CONNECTION_RECOVERY_TIMEOUT,
  WS_DISCONNECT_ALLOWED,
  CONNECTIVITY_CHECK_INTERVAL,
  METHODS,
  RECOVERY_EVENTS,
} from '../constants';
import {CONNECTION_SERVICE_FILE} from '../../../constants';
import {SubscribeRequest} from '../../../types';
import {API_AI_ASSISTANT, POST_AUTH, SUBSCRIBE_API, WCC_API_GATEWAY} from '../../constants';
import {
  isRecord,
  getSubscriptionMismatchReason,
  getSubscriptionEffectiveRegion,
  getRegionalServiceUrl,
  normalizeRecoveryFailure,
  normalizeRegionSwitch,
  sanitizeForObservability,
} from '../Utils';

const REGION_SETTLE_DELAY_MS = 50000;
const REGION_RETRY_DELAYS_MS = [100000, 60000, REGION_SETTLE_DELAY_MS];

export class ConnectionService extends EventEmitter {
  private connectionProp: ConnectionProp = {
    lostConnectionRecoveryTimeout: LOST_CONNECTION_RECOVERY_TIMEOUT,
  };

  private wsDisconnectAllowed = WS_DISCONNECT_ALLOWED;
  private reconnectingTimer: ReturnType<typeof setTimeout>;
  private restoreTimer: ReturnType<typeof setTimeout>;
  private isConnectionLost: boolean;
  private isRestoreFailed: boolean;
  private isKeepAlive: boolean;
  private reconnectInterval: ReturnType<typeof setInterval>;
  private pending = false;
  private isStopped = false;
  private webex: WebexSDK;
  private webSocketManager: WebSocketManager;
  private subscribeRequest: SubscribeRequest;
  private regionRecoveryTimer?: ReturnType<typeof setTimeout>;
  private lastSwitchTrackingId?: string;
  private multiRegionSettings?: MultiRegionSettings;
  private regionState?: RegionRecoveryState;
  private sessionRestoreRequest?: SessionRestoreRequest;
  private regionalServiceNames = new Set<string>();

  constructor(options: ConnectionServiceOptions) {
    super();
    this.webex = options.webex;
    this.webSocketManager = options.webSocketManager;
    this.subscribeRequest = options.subscribeRequest;

    this.isConnectionLost = false;
    this.isRestoreFailed = false;
    this.isKeepAlive = false;

    this.setupEventListeners();
  }

  public async connect(attempt = 0): Promise<WelcomeResponse> {
    const initialRegistration = !this.pending && attempt === 0;
    const initialRetryDelays = initialRegistration ? [1000, 2000, 4000, 8000] : undefined;
    const options = {
      body: this.subscribeRequest,
      resource: SUBSCRIBE_API,
      ...(initialRegistration && {reportPostauthCatalogAuthFailure: true}),
    };
    /* eslint-disable no-await-in-loop -- Subscribe conflicts must be retried serially. */
    for (;;) {
      try {
        return await this.webSocketManager.initWebSocket(options);
      } catch (error) {
        if (!getSubscriptionMismatchReason(error)) throw error;
        // A region mismatch can outlast the ordinary reconnect deadline.
        clearTimeout(this.restoreTimer);
        this.restoreTimer = undefined;
        this.publishRegionState({status: 'recovering', reason: 'region-mismatch'});
        const base = initialRetryDelays?.shift();
        if (initialRetryDelays && base === undefined) throw error;
        if (await this.refreshRegionRouting(error)) this.emit(RECOVERY_EVENTS.STARTED);
        // Established sessions keep their existing ordinary or regional retry driver.
        if (!initialRetryDelays) throw error;
        const delay = Math.floor(base * (1 + 0.5 * Math.random()));
        this.publishRegionState({
          status: 'recovering',
          reason: 'region-mismatch',
          retryAfterMs: delay,
        });
        await new Promise<void>((resolve) => {
          setTimeout(resolve, delay);
        });
      }
    }
    /* eslint-enable no-await-in-loop */
  }

  private async refreshRegionRouting(error: unknown): Promise<boolean> {
    const services = this.webex.internal.services;
    const previousGateway = services.get(WCC_API_GATEWAY);
    const regionFailover =
      getSubscriptionMismatchReason(error) === 'REGION_MISMATCH_REGION_FAILOVER';
    if (!regionFailover) await services.updateServices({forceRefresh: true});
    const region = getSubscriptionEffectiveRegion(error);
    if (regionFailover && !region) return false;
    const overrides = services.list
      ? services.list(false, 'override')
      : Object.fromEntries(
          services
            ._getCatalog()
            .serviceGroups.override.map((service) => [service.serviceName, service.get()])
        );
    const discovered = services.list ? services.list(false, POST_AUTH) : undefined;
    let changed = false;
    [WCC_API_GATEWAY, API_AI_ASSISTANT].forEach((name) => {
      // Application overrides stay fixed; only entries installed here follow another switch.
      if (overrides[name] && !this.regionalServiceNames.has(name)) return;
      const current = discovered
        ? discovered[name] ?? services.get(name)
        : services.get(name, POST_AUTH);
      const hosts = services.list
        ? Object.values(services._hostCatalog ?? {})
            .flat()
            .filter(({id}) => id.endsWith(`:${name}`))
            .map(({host}) => host)
        : services._services
            .filter(({serviceName}) => serviceName === name)
            .flatMap(({serviceUrls}) => serviceUrls.map(({baseUrl}) => new URL(baseUrl).host));
      const next = region ? getRegionalServiceUrl(current, region, hosts) : current;
      if (next !== current) {
        if (overrides[name] !== next) changed = true;
        overrides[name] = next;
        this.regionalServiceNames.add(name);
      } else if (this.regionalServiceNames.delete(name)) {
        delete overrides[name];
        changed = true;
      }
    });
    // Keep overrides only while the catalogue still needs a regional correction.
    if (changed)
      await services.updateCatalog(
        'override',
        services.list
          ? {serviceLinks: overrides, hostCatalog: {}}
          : {
              services: Object.entries(overrides).map(([serviceName, baseUrl]) => ({
                id: serviceName,
                serviceName,
                serviceUrls: [{baseUrl, priority: 1}],
              })),
            }
      );

    const gateway = services.get(WCC_API_GATEWAY);

    return Boolean(
      gateway && previousGateway && new URL(gateway).host !== new URL(previousGateway).host
    );
  }

  public setRecoverySettings(settings?: MultiRegionSettings): void {
    this.multiRegionSettings = settings;
  }

  public endRegistration(): void {
    this.stop();
    this.lastSwitchTrackingId = undefined;
    this.multiRegionSettings = undefined;
    this.regionState = undefined;
  }

  public getRecoveryState(): RegionRecoveryState | undefined {
    return this.regionState;
  }

  public isRecovering(): boolean {
    return Boolean(this.regionRecoveryTimer);
  }

  public stationLoggedOut(): void {
    if (this.isRecovering()) this.reset();
    if (this.regionState?.status !== 'unavailable') this.regionState = undefined;
  }

  public handleReconnectFailed = (error: unknown): void => {
    const failure = normalizeRecoveryFailure(error);
    if (failure.reason === 'RECOVERY_INTERRUPTED') return;
    let reason: RegionRecoveryState['reason'];
    if (failure.status === 401 || failure.status === 403) reason = 'authentication-failed';
    else if (this.regionState?.status === 'recovering') reason = 'recovery-failed';
    else return;
    this.stop();
    this.webSocketManager.close(false, 'recoveryFailed');
    this.emit(RECOVERY_EVENTS.STARTED);
    this.publishRegionState({status: 'unavailable', reason, autoAvailable: undefined});
  };

  public publishRegionState(state: RegionRecoveryState): void {
    const {trackingId, operation, scope, autoAvailable} = this.regionState ?? {};
    const retained = {
      ...(trackingId ? {trackingId, operation, scope} : {}),
      ...(autoAvailable && state.status === 'ready' ? {autoAvailable} : {}),
      ...state,
    };
    delete retained.homeRegion;
    const homeRegion = this.multiRegionSettings?.homeRegion;
    const snapshot = Object.freeze({
      ...retained,
      ...(homeRegion ? {homeRegion} : {}),
    });
    if (isEqual(snapshot, this.regionState)) return;
    this.regionState = snapshot;
    this.emit(RECOVERY_EVENTS.STATE_CHANGED, snapshot);
  }

  public recordRecoveryDiagnostic(
    stage: string,
    outcome: string,
    attempt: number,
    startedAt: number,
    failure?: RecoveryFailure
  ): void {
    const elapsedMs = Math.max(0, Date.now() - startedAt);
    const [id, trackingId] = [failure?.id, failure?.trackingId].map((value) => {
      const identifier = sanitizeForObservability(value);

      return /^[A-Za-z0-9_.:-]+$/.test(identifier) ? identifier : undefined;
    });
    const payload = {
      stage,
      outcome,
      attempt,
      elapsedMs,
      ...(failure?.status !== undefined ? {status: failure.status} : {}),
      ...(failure?.reasonCode !== undefined ? {reasonCode: failure.reasonCode} : {}),
      ...(id ? {id} : {}),
      ...(trackingId ? {trackingId} : {}),
    };
    LoggerProxy.info('Region recovery', {
      module: CONNECTION_SERVICE_FILE,
      method: METHODS.RECORD_RECOVERY_DIAGNOSTIC,
      data: payload,
    });
    let metric: METRIC_EVENT_NAMES | undefined;
    if (stage === 'admission') {
      if (outcome === 'succeeded') metric = METRIC_EVENT_NAMES.REGION_RECOVERY_SUCCESS;
      else if (outcome === 'retrying' || outcome === 'terminal')
        metric = METRIC_EVENT_NAMES.REGION_RECOVERY_FAILED;
    } else if (stage === 'reload') {
      if (outcome === 'succeeded') metric = METRIC_EVENT_NAMES.STATION_RELOGIN_SUCCESS;
      else if (['retrying', 'terminal', 'failed'].includes(outcome))
        metric = METRIC_EVENT_NAMES.STATION_RELOGIN_FAILED;
    }
    if (metric)
      MetricsManager.getInstance({webex: this.webex}).trackEvent(metric, payload, ['operational']);
  }

  public handleRegionSwitch(payload: Record<string, unknown>): void {
    const event = normalizeRegionSwitch(payload);
    if (!event) return;
    const startedAt = Date.now();
    if (
      event.orgId !== this.webex.credentials.getOrgId() ||
      !this.multiRegionSettings ||
      this.lastSwitchTrackingId === event.trackingId
    ) {
      this.recordRecoveryDiagnostic('ignored-event', 'dropped', 0, startedAt, {
        trackingId: event.trackingId,
      });

      return;
    }
    this.lastSwitchTrackingId = event.trackingId;
    this.stop();
    this.emit(RECOVERY_EVENTS.STARTED);
    this.regionState = undefined;
    this.webSocketManager.close(false, 'regionRecovery');
    const context = {trackingId: event.trackingId, ...event.data};
    if (!this.multiRegionSettings.multiRegionEnabled) {
      this.publishRegionState({status: 'unavailable', reason: 'not-eligible', ...context});

      return;
    }
    this.publishRegionState({status: 'recovering', reason: 'region-switch', ...context});
    this.recoverRegion();
  }

  private getRegionRetryDelay(attempt: number): number {
    const base =
      this.regionState?.scope === 'ORG'
        ? REGION_SETTLE_DELAY_MS
        : REGION_RETRY_DELAYS_MS[Math.min(attempt, REGION_RETRY_DELAYS_MS.length) - 1];

    return Math.floor(base * (1 + 0.5 * Math.random()));
  }

  private recoverRegion(attempt = 1): void {
    const delay = this.getRegionRetryDelay(attempt);
    const startedAt = Date.now();
    this.regionRecoveryTimer = setTimeout(async () => {
      const welcomeStartedAt = Date.now();
      const request = {attempt, startedAt};
      this.sessionRestoreRequest = request;
      try {
        await this.connect(attempt);
        if (this.sessionRestoreRequest !== request) return;
        this.recordRecoveryDiagnostic('welcome', 'succeeded', attempt, welcomeStartedAt);
        this.emit(RECOVERY_EVENTS.SESSION_RESTORE_REQUIRED, request);
      } catch (error) {
        this.sessionRestoreFailed(request, error);
      }
    }, delay);
    this.recordRecoveryDiagnostic('scheduled-wait', 'waiting', attempt, startedAt);
    this.publishRegionState({status: 'recovering', reason: 'region-switch', retryAfterMs: delay});
  }

  public sessionRestored(request: SessionRestoreRequest, state: RegionRecoveryState): boolean {
    if (this.sessionRestoreRequest !== request) return false;
    if (!this.webSocketManager.hasUsableSocket()) {
      this.sessionRestoreFailed(request, new Error('WebSocket closed'));

      return false;
    }
    this.recordRecoveryDiagnostic('admission', 'succeeded', request.attempt, request.startedAt);
    this.reset();
    this.publishRegionState(state);

    return true;
  }

  public sessionRestoreFailed(request: SessionRestoreRequest, error: unknown): void {
    if (this.sessionRestoreRequest !== request) return;
    this.sessionRestoreRequest = undefined;
    const failure = normalizeRecoveryFailure(error);
    const terminal =
      failure.status === 401 || failure.status === 403 || this.webSocketManager.hasUsableSocket();
    this.recordRecoveryDiagnostic(
      'admission',
      terminal ? 'terminal' : 'retrying',
      request.attempt,
      request.startedAt,
      failure
    );
    if (terminal) this.handleReconnectFailed(error);
    else this.recoverRegion(request.attempt + 1);
  }

  private setupEventListeners() {
    this.webSocketManager.on('message', this.onPing);
    this.webSocketManager.on('socketClose', this.onSocketClose);
  }

  private dispatchConnectionEvent(socketReconnected = false): void {
    const event: ConnectionLostDetails = {
      isConnectionLost: this.isConnectionLost,
      isRestoreFailed: this.isRestoreFailed,
      isSocketReconnected: socketReconnected,
      isKeepAlive: this.isKeepAlive,
    };
    this.webSocketManager.handleConnectionLost(event);
    LoggerProxy.info(`Dispatching connection event`, {
      module: CONNECTION_SERVICE_FILE,
      method: METHODS.DISPATCH_CONNECTION_EVENT,
    });
    this.emit('connectionLost', event);
  }

  private handleConnectionLost = (): void => {
    this.isConnectionLost = true;
    this.dispatchConnectionEvent();
  };

  private handleRestoreFailed = (): void => {
    if (this.reconnectInterval || !this.webSocketManager.hasUsableSocket()) {
      this.pending = false;
      this.stop();
      this.webSocketManager.close(false, 'Restore watchdog expired');
    } else {
      // An admitted socket can still deliver a late keepalive without a reconnect.
      this.restoreTimer = undefined;
      this.webSocketManager.shouldReconnect = false;
    }
    this.isRestoreFailed = true;
    this.isConnectionLost = true;
    this.dispatchConnectionEvent();
  };

  private updateConnectionData = (): void => {
    this.isRestoreFailed = false;
    this.isConnectionLost = false;
  };

  public setConnectionProp(prop: ConnectionProp): void {
    this.connectionProp = prop;
  }

  private startConnectionTimers(): void {
    this.reconnectingTimer = setTimeout(this.handleConnectionLost, this.wsDisconnectAllowed);
    this.restoreTimer = setTimeout(
      this.handleRestoreFailed,
      this.connectionProp && this.connectionProp.lostConnectionRecoveryTimeout
    );
  }

  public reset(socketReconnected = false): void {
    this.stop();
    this.isStopped = false;
    this.webSocketManager.shouldReconnect = true;
    this.updateConnectionData();
    this.setupEventListeners();
    if (this.webSocketManager.hasUsableSocket()) {
      this.startConnectionTimers();
      if (socketReconnected) this.dispatchConnectionEvent(true);
    } else this.onSocketClose();
  }

  public stop(): void {
    clearTimeout(this.regionRecoveryTimer);
    this.regionRecoveryTimer = undefined;
    this.sessionRestoreRequest = undefined;
    this.isStopped = true;
    clearInterval(this.reconnectInterval);
    clearTimeout(this.reconnectingTimer);
    clearTimeout(this.restoreTimer);
    this.reconnectInterval = undefined;
    this.reconnectingTimer = undefined;
    this.restoreTimer = undefined;
    const pending = this.pending;
    this.pending = false;
    this.webSocketManager.off('message', this.onPing);
    this.webSocketManager.off('socketClose', this.onSocketClose);
    if (pending) this.webSocketManager.close(false, 'Recovery cancelled');
  }

  private onPing = (event: unknown): void => {
    if (this.isStopped || this.pending) return;
    let parsedEvent: unknown;
    try {
      parsedEvent = JSON.parse(event as string);
    } catch (error) {
      LoggerProxy.error(`onPing failed to parse payload: ${(error as Error)?.message}`, {
        module: CONNECTION_SERVICE_FILE,
        method: METHODS.ON_PING,
      });

      return;
    }
    if (!isRecord(parsedEvent)) {
      LoggerProxy.error(`onPing received non-object payload, ignoring`, {
        module: CONNECTION_SERVICE_FILE,
        method: METHODS.ON_PING,
      });

      return;
    }
    if (this.reconnectingTimer) {
      clearTimeout(this.reconnectingTimer);
    }
    if (this.restoreTimer) {
      clearTimeout(this.restoreTimer);
    }
    this.isKeepAlive = parsedEvent.keepalive === 'true';

    if ((this.isConnectionLost && !this.isRestoreFailed) || this.isKeepAlive) {
      this.updateConnectionData();
      this.dispatchConnectionEvent();
    }

    this.startConnectionTimers();
  };

  private handleSocketClose = async (): Promise<void> => {
    if (this.pending) return;
    LoggerProxy.info(`event=socketConnectionRetry | Trying to reconnect to websocket`, {
      module: CONNECTION_SERVICE_FILE,
      method: METHODS.HANDLE_SOCKET_CLOSE,
    });
    this.pending = true;
    try {
      const onlineStatus = navigator.onLine;
      if (onlineStatus) {
        await this.connect();
        if (!this.pending) return;
        if (!this.webSocketManager.hasUsableSocket()) throw new Error('WebSocket closed');
        this.pending = false;
        this.reset(true);
      } else {
        throw new Error('event=socketConnectionRetry | browser network not available');
      }
    } catch (error) {
      if (!this.pending) return;
      this.pending = false;
      if (!this.webSocketManager.shouldReconnect) {
        this.stop();

        return;
      }
      // Keep transient failures on the existing ordinary reconnect interval after a 409.
      const {status} = normalizeRecoveryFailure(error);
      if (!status || getSubscriptionMismatchReason(error) || status === 429 || status >= 500)
        return;
      this.handleReconnectFailed(error);
    }
  };

  private onSocketClose = (): void => {
    if (this.isStopped) return;
    if (!this.webSocketManager.shouldReconnect) {
      this.stop();

      return;
    }
    if (this.pending) return;
    clearTimeout(this.reconnectingTimer);
    this.isConnectionLost = true;
    if (!this.restoreTimer)
      this.restoreTimer = setTimeout(
        this.handleRestoreFailed,
        this.connectionProp && this.connectionProp.lostConnectionRecoveryTimeout
      );
    if (!this.reconnectInterval)
      this.reconnectInterval = setInterval(this.handleSocketClose, CONNECTIVITY_CHECK_INTERVAL);
    this.dispatchConnectionEvent();
  };
}
