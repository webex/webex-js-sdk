/**
 * @module CCPlugin
 * @packageDocumentation
 * Contact Center Plugin module that provides functionality for managing contact center agents,
 * handling tasks, and interacting with contact center services. This module enables integration
 * with Webex Contact Center features through the WebexSDK.
 */

import {WebexPlugin} from '@webex/webex-core';
import EventEmitter from 'events';
import {v4 as uuidv4} from 'uuid';
import {
  SetStateResponse,
  CCPluginConfig,
  IContactCenter,
  WebexSDK,
  LoginOption,
  AgentLogin,
  AgentProfileUpdate,
  StationLoginResponse,
  StationLogoutResponse,
  BuddyAgentsResponse,
  BuddyAgents,
  SubscribeRequest,
  UploadLogsResponse,
  UpdateDeviceTypeResponse,
  GenericError,
  ConfigFlags,
  WellnessBreakEvent,
  WellnessBreakNotificationAction,
  WELLNESS_BREAK_NOTIFICATION_ACTIONS,
  VoiceConnectionState,
  VOICE_CONNECTION_ERROR,
} from './types';
import {
  READY,
  CC_FILE,
  EMPTY_STRING,
  OUTDIAL_DIRECTION,
  ATTRIBUTES,
  OUTDIAL_MEDIA_TYPE,
  OUTBOUND_TYPE,
  UNKNOWN_ERROR,
  MERCURY_DISCONNECTED_SUCCESS,
  METHODS,
  WELLNESS_BREAK_HANDLER,
  DEFAULT_VOICE_CONNECTION_STATE,
  REGION_RECOVERY_EVENTS,
  WSS_DISCONNECT_REASON,
} from './constants';
import {AGENT_STATE_AVAILABLE, AGENT_STATE_AVAILABLE_ID} from './services/config/constants';
import {AGENT, RTD_SUBSCRIBE_API, WCC_API_GATEWAY, WEB_RTC_PREFIX} from './services/constants';
import Services from './services';
import WebexRequest from './services/core/WebexRequest';
import LoggerProxy from './logger-proxy';
import {
  StateChange,
  Logout,
  StateChangeSuccess,
  AGENT_EVENTS,
  ChannelType,
  ChannelStates,
  ChannelStateChangeSuccess,
  ReloginSuccess,
  type StationLoginSuccess,
} from './services/agent/types';
import {seedChannelStates, withPrimaryChannelState} from './services/agent/Utils';
import {AGENT_CHANNEL_EVENTS, RECOVERY_EVENTS} from './services/core/constants';
import {
  getErrorDetails,
  getStationRecoveryFailureCategory,
  isRecord,
  isValidDialNumber,
  sanitizeForObservability,
  createRegionRecoveryError,
  normalizeRecoveryFailure,
} from './services/core/Utils';
import {
  Profile,
  WelcomeEvent,
  CC_EVENTS,
  VOICE_CONNECTION_EVENTS,
  OutdialAniEntriesResponse,
  OutdialAniParams,
  Entity,
  SYSTEM_EVENTS,
} from './services/config/types';
import {ConnectionLostDetails, SessionRestoreRequest} from './services/core/websocket/types';
import TaskManager from './services/task/TaskManager';
import WebCallingService from './services/WebCallingService';
import AnswerCallOnWebexService from './services/AnswerCallOnWebexService';
import WebexCrossClientService from './services/WebexCrossClientService';
import WxAppTelephonyMercurySync from './services/WxAppTelephonyMercurySync';
import {logWxAppSessionReadiness} from './services/wxAppDiagnosticLogging';
import {
  ITask,
  TASK_EVENTS,
  TaskResponse,
  DialerPayload,
  PreviewContactPayload,
} from './services/task/types';
import MetricsManager from './metrics/MetricsManager';
import {METRIC_EVENT_NAMES} from './metrics/constants';
import {Failure} from './services/core/GlobalTypes';
import {EntryPoint} from './services/EntryPoint';
import {AddressBook} from './services/AddressBook';
import {Queue} from './services/Queue';
import {ApiAIAssistant} from './services/ApiAiAssistant';
import {UserPreference} from './services/UserPreference';
import type {
  RegionRecoveryState,
  EntryPointListResponse,
  EntryPointSearchParams,
  ContactServiceQueuesResponse,
  ContactServiceQueueSearchParams,
} from './types';

/**
 * Typed allow-list of server-controlled websocket event names this SDK re-emits verbatim.
 * Guards against emitting an arbitrary/unknown `data.type` supplied by the websocket payload.
 * @ignore
 */
const CC_EVENT_ALLOW_LIST = new Set<string>(Object.values(CC_EVENTS));
const STATION_RELOAD_RETRY_DELAYS_MS = [2000, 4000, 8000];

/**
 * The main Contact Center plugin class that enables integration with Webex Contact Center.
 *
 * @class ContactCenter
 * @extends WebexPlugin
 * @implements IContactCenter
 * @description
 * Features:
 *
 * 1. Session Management:
 *   - {@link register} - Initialize and register SDK with contact center
 *   - {@link deregister} - Cleanup and disconnect SDK resources
 *
 * 2. Agent Login/Logout:
 *   - {@link stationLogin} - Login with browser or desk phone
 *   - {@link stationLogout} - Logout from current station
 *   - {@link updateAgentProfile} - Update device type and settings
 *
 * 3. Agent State Control:
 *   - {@link setAgentState} - Change agent availability, with channel selection in granular sessions
 *
 * 4. Task Management:
 *   - Inbound task handling via events
 *   - {@link startOutdial} - Make outbound calls
 *
 * 5. Routing & Distribution:
 *   - {@link getQueues} - Get available queues for routing
 *   - {@link getBuddyAgents} - Get available buddy agents
 *
 * 6. Diagnostics:
 *   - {@link uploadLogs} - Upload logs for troubleshooting
 *
 *  * Key Events:
 * - Agent State Events:
 *   - `agent:stateChange` - Agent state changed (emitted for both local and remote changes)
 *   - `agent:stateChangeSuccess` - Confirmed state updates, including individual channel updates
 *   - `agent:stateChangeFailed` - State change failure notifications, including channel failures
 *
 * - Session Events:
 *   - `agent:stationLoginSuccess` - Agent login was successful
 *   - `agent:stationLoginFailed` - Agent login failed
 *   - `agent:reloginSuccess` - Agent station state was restored
 *   - `agent:logoutSuccess` - Agent logout was successful
 *   - `agent:logoutFailed` - Agent logout failed
 *
 * - Task Events:
 *   - `task:incoming` - New task is being offered
 *   - `task:hydrate` - Task data has been updated
 *   - `task:established` - Task/call has been connected
 *   - `task:ended` - Task/call has ended
 *   - `task:error` - An error occurred during task handling
 *   - `task:campaignPreviewReservation` - Campaign preview contact offered to agent
 *
 * @public
 *
 * @example
 * ```typescript
 * import Webex from 'webex';
 *
 * // Initialize SDK with access token
 * const webex = new Webex({
 *   credentials: 'YOUR_ACCESS_TOKEN'
 * });
 *
 * // Get Contact Center plugin instance
 * const cc = webex.cc;
 *
 * // Setup event handlers
 * cc.on('agent:stateChangeSuccess', (event) => {
 *   console.log('Agent state changed:', event.channelStates ?? event.subStatus);
 * });
 *
 * cc.on('task:incoming', (task) => {
 *   console.log('New task received:', task.interactionId);
 * });
 *
 * // Initialize agent session
 * async function initializeAgent() {
 *   try {
 *     // Register with contact center
 *     const profile = await cc.register();
 *
 *     // Login with browser-based calling
 *     await cc.stationLogin({
 *       teamId: profile.teams[0].id,
 *       loginOption: 'BROWSER'
 *     });
 *
 *     // Set agent to Available state
 *     await cc.setAgentState({
 *       state: 'Available',
 *       auxCodeId: '0'
 *     });
 *
 *     console.log('Station initialized');
 *   } catch (error) {
 *     console.error('Initialization failed:', error);
 *     await cc.uploadLogs();  // Upload logs for troubleshooting
 *   }
 * }
 *
 * initializeAgent();
 * ```
 *
 * @public
 */

export default class ContactCenter extends WebexPlugin implements IContactCenter {
  /**
   * The plugin's unique namespace identifier in the Webex SDK.
   * Used to access the plugin via webex.cc
   * @type {string}
   * @public
   */
  namespace = 'cc';

  /**
   * Plugin configuration settings including connection and authentication options
   * @type {CCPluginConfig}
   * @private
   */
  private $config: CCPluginConfig;

  /**
   * Reference to the parent Webex SDK instance
   * Used to access core Webex functionality and credentials
   * @type {WebexSDK}
   * @private
   */
  private $webex: WebexSDK;

  /**
   * Event emitter for handling internal plugin events
   * Manages event subscriptions and notifications
   * @type {EventEmitter}
   * @private
   */
  private eventEmitter: EventEmitter;

  /**
   * Agent's profile and configuration data
   * Includes capabilities, teams, settings, and current state
   * @type {Profile}
   * @private
   */
  private agentConfig: Profile;

  /**
   * Service for managing browser-based calling (WebRTC)
   * Handles audio/video streaming and device management
   * @type {WebCallingService}
   * @private
   */
  private webCallingService: WebCallingService;

  /**
   * REST telephony for wxApp thick-client answer (WXCC-6026)
   * @private
   */
  private answerCallOnWebexService: AnswerCallOnWebexService;

  /**
   * usersub cross-client state for Webex App toast suppression
   * @private
   */
  private webexCrossClientService: WebexCrossClientService;

  /**
   * Mercury telephony mute sync for wxApp thick-client answer
   * @private
   */
  private wxAppTelephonyMercurySync: WxAppTelephonyMercurySync;

  /** True when wxApp mute sync opened Mercury (Extension/DN-only profiles). */
  private wxAppMercuryConnectedByCc = false;

  /** True when wxApp mute sync registered the Webex device. */
  private wxAppDeviceRegisteredByCc = false;

  private static readonly WXAPP_FALSE_PUBLISH_RETRY_DELAY_MS = 30_000;
  private static readonly WXAPP_FALSE_PUBLISH_MAX_RETRIES = 3;
  private wxAppFalsePublishRetryTimer?: ReturnType<typeof setTimeout>;

  /**
   * Core service managers for Contact Center operations
   * Includes agent, connection, and configuration services
   * @type {Services}
   * @private
   */
  private services: Services;

  /**
   * Service for making authenticated HTTP requests to Webex APIs
   * Handles request/response lifecycle and error handling
   * @type {WebexRequest}
   * @private
   */
  private webexRequest: WebexRequest;

  /**
   * Manager for handling contact center tasks (calls, chats, etc.)
   * Coordinates task lifecycle events and state
   * @type {TaskManager}
   * @private
   */
  private taskManager: TaskManager;

  /**
   * Manager for tracking and reporting SDK metrics and analytics
   * Monitors performance, errors, and usage patterns
   * @type {MetricsManager}
   * @private
   */
  private metricsManager: MetricsManager;

  /**
   * V2 sessions: state of every channel with capacity, emitted as `channelStates`.
   * @private
   */
  private channelStates: ChannelStates = {};

  /**
   * Routing version of the current station session, as desktop pins it: set from the
   * login (profile flag) and from the relogin notification type. Unset follows the profile.
   * @private
   */
  private routingSessionV2?: boolean;

  /** Current login/relogin session used for agent-scoped wellness validation. */
  private currentAgentSessionId?: string;

  /** Registered-session cache for the system WellbeingBreak idle code. */
  private wellbeingBreakIdleCode?: Entity;

  /** Registration generation that owns discovery and wellness idle-code lookups. */
  private wellnessRegistrationGeneration = 0;
  private rtdSubscriptionStarted = false;
  private pendingAutoAvailable = false;

  /** Stops transports and clears registration state. */
  private terminateRegistration(): void {
    this.cancelAutoAvailable();
    this.wellnessRegistrationGeneration += 1;
    if (this.agentConfig) this.agentConfig.isAgentLoggedIn = false;
    this.wellbeingBreakIdleCode = undefined;
    this.services.connectionService.endRegistration();
    this.pauseRtd('registrationEnded');
    this.services.webSocketManager.close(false, 'registrationEnded');
    this.removeEventListeners();
    if (this.agentConfig?.agentId) this.taskManager.invalidateRegionalTasks();
  }

  /**
   * Routing version for logout, state change, and reload.
   * The pin wins once login or a relogin notification has set it; otherwise the profile flag.
   * @private
   */
  private usesV2Session(): boolean {
    return this.routingSessionV2 ?? this.agentConfig?.manageChannelAvailability === true;
  }

  /**
   * Ends the V2 session state: channel map and routing pin.
   * @private
   */
  private resetV2Session(): void {
    this.channelStates = {};
    this.routingSessionV2 = undefined;
  }

  private async stationLoginInternal(data: AgentLogin): Promise<StationLoginSuccess> {
    const deviceId = this.getDeviceId(data.loginOption, data.dialNumber);

    return this.services.agent.stationLogin({
      useV2: this.agentConfig?.manageChannelAvailability,
      data: {
        // BROWSER DN must be webrtc-{agentId} so VPOP/RTMS do not treat a bare UUID as PSTN.
        dialNumber: data.loginOption === LoginOption.BROWSER ? deviceId : data.dialNumber,
        teamId: data.teamId,
        deviceType: data.loginOption,
        isExtension: data.loginOption === LoginOption.EXTENSION,
        deviceId,
        roles: [AGENT],
        teamName: EMPTY_STRING,
        siteId: EMPTY_STRING,
        usesOtherDN: false,
        auxCodeId: EMPTY_STRING,
      },
    });
  }

  private configureStationCalling(loginOption: LoginOption): void {
    this.webCallingService.setLoginOption(loginOption);
    this.webCallingService.setBrowserVoiceRequired(this.isBrowserVoiceRequired(loginOption));
  }

  private async initializeWebCalling(loginOption: LoginOption): Promise<void> {
    this.configureStationCalling(loginOption);

    if (this.isBrowserVoiceRequired(loginOption)) {
      await this.webCallingService.registerWebCallingLine();
    } else if (
      this.agentConfig.webRtcEnabled &&
      loginOption === LoginOption.BROWSER &&
      this.isWebRTCRegistrationDisabled()
    ) {
      LoggerProxy.info(
        'Skipping web calling line registration because disableWebRTCRegistration is enabled',
        {
          module: CC_FILE,
          method: METHODS.STATION_LOGIN,
        }
      );
    }
  }

  private clearStationSession(): void {
    this.cancelAutoAvailable();
    if (this.agentConfig) this.agentConfig.isAgentLoggedIn = false;
    this.updateWellnessSession();
    this.services.connectionService.stationLoggedOut();
  }

  private updateWellnessSession(agentSessionId?: string): void {
    this.currentAgentSessionId = agentSessionId;
  }

  /**
   * API instance for managing Webex Contact Center entry points
   * Provides functionality to fetch entry points with caching support
   * @type {EntryPoint}
   * @public
   * @example
   * ```typescript
   * const cc = webex.cc;
   * await cc.register();
   * await cc.stationLogin({ teamId: 'team123', loginOption: 'BROWSER' });
   *
   * // Access EntryPointRecord
   * const response = await cc.entryPoint.getEntryPoints({
   *   page: 0,
   *   pageSize: 50
   * });
   * ```
   */
  private entryPoint: EntryPoint;

  /**
   * API instance for managing Webex Contact Center address book contacts
   * Provides functionality to fetch address book entries with caching support
   * @type {AddressBook}
   * @public
   * @example
   * ```typescript
   * const cc = webex.cc;
   * await cc.register();
   * await cc.stationLogin({ teamId: 'team123', loginOption: 'BROWSER' });
   *
   * // Access AddressBook API
   * const response = await cc.addressBook.getEntries({
   *   page: 0,
   *   pageSize: 25
   * });
   * ```
   */
  public addressBook: AddressBook;

  /**
   * API instance for managing Webex Contact Center queues
   * Provides functionality to fetch queues with caching support
   * @type {Queue}
   * @public
   * @example
   * ```typescript
   * const cc = webex.cc;
   * await cc.register();
   * await cc.stationLogin({ teamId: 'team123', loginOption: 'BROWSER' });
   *
   * // Access Queue API
   * const response = await cc.queue.getQueues({
   *   page: 0,
   *   pageSize: 50
   * });
   *
   * // Filter queues by specific criteria
   * const filteredQueues = await cc.queue.getQueues({
   *   filter: 'id=="queue-id-123"'
   * });
   * ```
   */
  public queue: Queue;

  /**
   * API instance for managing Webex Contact Center user preferences
   * Provides functionality to get, create, update, and delete user preferences
   * @type {UserPreference}
   * @public
   * @example
   * ```typescript
   * const cc = webex.cc;
   * await cc.register();
   * await cc.stationLogin({ teamId: 'team123', loginOption: 'BROWSER' });
   *
   * // Get user preferences for current user
   * const preferences = await cc.userPreference.getUserPreference();
   *
   * // Create new user preferences
   * const newPrefs = await cc.userPreference.createUserPreference({
   *   userId: 'user123',
   *   preferences: { e911Reminder: true }
   * });
   *
   * // Update user preferences
   * const updatedPrefs = await cc.userPreference.updateUserPreference('user123', {
   *   preferences: { e911Reminder: false }
   * });
   *
   * // Delete user preferences
   * await cc.userPreference.deleteUserPreference('user123');
   * ```
   */
  public userPreference: UserPreference;

  /**
   * API instance for AI Assistant operations such as transcript controls.
   * @type {ApiAIAssistant}
   * @public
   */
  public apiAIAssistant: ApiAIAssistant;

  /**
   * Logger utility for Contact Center plugin
   * Provides consistent logging across the plugin
   * @type {LoggerProxy}
   * @public
   */
  public LoggerProxy = LoggerProxy;

  /**
   * @ignore
   * Creates an instance of ContactCenter plugin
   * @param {any[]} args Arguments passed to plugin constructor
   */
  constructor(...args) {
    super(...args);

    this.eventEmitter = new EventEmitter();
    // @ts-ignore
    this.$webex = this.webex;

    this.$webex.once(READY, () => {
      // @ts-ignore
      this.$config = this.config;
      this.validatePluginConfig();

      /**
       * This is used for handling the async requests by sending webex.request and wait for corresponding websocket event.
       */
      this.webexRequest = WebexRequest.getInstance({
        webex: this.$webex,
      });

      this.services = Services.getInstance({
        webex: this.$webex,
        connectionConfig: this.getConnectionConfig(),
      });

      this.webCallingService = new WebCallingService(this.$webex);
      this.webCallingService.on(
        VOICE_CONNECTION_EVENTS.STATE_CHANGE,
        this.handleVoiceConnectionStateChange
      );
      this.answerCallOnWebexService = new AnswerCallOnWebexService(this.$webex);
      this.webexCrossClientService = new WebexCrossClientService(this.$webex);
      this.wxAppTelephonyMercurySync = new WxAppTelephonyMercurySync(this.$webex);
      this.apiAIAssistant = new ApiAIAssistant(this.$webex, () => ({
        isWellnessBreakEnabled: this.agentConfig?.isWellnessBreakEnabled === true,
        agentId: this.agentConfig?.agentId,
        agentSessionId: this.currentAgentSessionId,
      }));
      this.metricsManager = MetricsManager.getInstance({webex: this.$webex});
      this.taskManager = TaskManager.getTaskManager(
        this.apiAIAssistant,
        this.services.contact,
        this.webCallingService,
        this.services.webSocketManager,
        this.services.rtdWebSocketManager
      );
      this.taskManager.setAnswerCallOnWebexService(this.answerCallOnWebexService);

      // Initialize API instances
      // will have future function for indivdual fetch etc so better be in an object
      this.entryPoint = new EntryPoint(this.$webex);
      this.addressBook = new AddressBook(this.$webex, () => this.agentConfig?.addressBookId);
      this.queue = new Queue(this.$webex);
      this.userPreference = new UserPreference(this.$webex, () => this.agentConfig?.agentId);
      LoggerProxy.initialize(this.$webex.logger);
    });
  }

  /**
   * Handles incoming task events and triggers appropriate notifications
   * @private
   * @param {ITask} task The incoming task object containing task details
   */
  private handleIncomingTask = (task: ITask) => {
    // @ts-ignore
    this.trigger(TASK_EVENTS.TASK_INCOMING, task);
  };

  private handleVoiceConnectionStateChange = (state: VoiceConnectionState): void => {
    // WebexPlugin exposes `trigger` at runtime, though it is missing from its TypeScript types.
    // @ts-ignore
    this.trigger(VOICE_CONNECTION_EVENTS.STATE_CHANGE, state);
    this.requestAutoAvailable();
  };

  /**
   * Handles task hydration events for updating task data
   * @private
   * @param {ITask} task The task object to be hydrated with additional data
   */
  private handleTaskHydrate = (task: ITask) => {
    // @ts-ignore
    this.trigger(TASK_EVENTS.TASK_HYDRATE, task);
  };

  /**
   * Handles multi-login hydrate events for SDK instances without Mobius registration
   * @private
   * @param {ITask} task The task object associated with the multi-login hydrate
   */
  private handleTaskMultiLoginHydrate = (task: ITask) => {
    // @ts-ignore
    this.trigger(TASK_EVENTS.TASK_MULTI_LOGIN_HYDRATE, task);
  };

  /**
   * Handles task merged events when tasks are combined eg: EPDN merge/transfer
   * @private
   * @param {ITask} task The task object that has been merged
   */
  private handleTaskMerged = (task: ITask) => {
    // @ts-ignore
    this.trigger(TASK_EVENTS.TASK_MERGED, task);
  };

  /**
   * Handles campaign preview reservation events when a contact is offered to the agent
   * @private
   * @param {ITask} task The campaign reservation task
   */
  private handleCampaignPreviewReservation = (task: ITask) => {
    // @ts-ignore
    this.trigger(TASK_EVENTS.TASK_CAMPAIGN_PREVIEW_RESERVATION, task);
  };

  private trackInvalidWellnessEvent(reason: string): void {
    this.metricsManager.trackEvent(
      METRIC_EVENT_NAMES.AI_ASSISTANT_WELLNESS_EVENT_INVALID,
      {reason},
      ['operational']
    );
  }

  private normalizeWellnessBreakEvent(payload: Record<string, unknown>): WellnessBreakEvent | null {
    if (this.agentConfig?.isWellnessBreakEnabled !== true) {
      this.trackInvalidWellnessEvent('wellness_disabled');

      return null;
    }

    const notificationData = isRecord(payload.data) ? payload.data : null;
    const notificationDetails =
      notificationData && isRecord(notificationData.notifDetails)
        ? notificationData.notifDetails
        : null;
    const sessionData =
      notificationData && isRecord(notificationData.data) ? notificationData.data : null;
    const actionEvent = notificationDetails?.actionEvent;

    if (
      payload.type !== WELLNESS_BREAK_HANDLER ||
      notificationData?.notifType !== WELLNESS_BREAK_HANDLER ||
      typeof actionEvent !== 'string'
    ) {
      this.trackInvalidWellnessEvent('malformed_wellness_event');

      return null;
    }

    if (
      !Object.values(WELLNESS_BREAK_NOTIFICATION_ACTIONS).includes(
        actionEvent as WellnessBreakNotificationAction
      )
    ) {
      this.trackInvalidWellnessEvent('unknown_wellness_action');

      return null;
    }

    const agentId = notificationData.agentId;
    const eventOrgId = notificationData.orgId;
    const sessionOrgId = sessionData?.orgId;
    const envelopeOrgId = payload.orgId;
    const agentSessionId = sessionData?.agentSessionId;
    const currentOrgId = this.$webex.credentials.getOrgId();

    if (
      typeof agentId !== 'string' ||
      typeof eventOrgId !== 'string' ||
      typeof sessionOrgId !== 'string' ||
      typeof envelopeOrgId !== 'string' ||
      typeof agentSessionId !== 'string' ||
      !agentId ||
      !eventOrgId ||
      !sessionOrgId ||
      !envelopeOrgId ||
      !agentSessionId
    ) {
      this.trackInvalidWellnessEvent('missing_wellness_identity');

      return null;
    }

    if (
      agentId !== this.agentConfig?.agentId ||
      eventOrgId !== currentOrgId ||
      sessionOrgId !== currentOrgId ||
      envelopeOrgId !== currentOrgId
    ) {
      this.trackInvalidWellnessEvent('mismatched_wellness_identity');

      return null;
    }

    const interactionValue = sessionData.interactionId ?? sessionData.InteractionId;
    const actionText = notificationDetails.actionText;
    const trackingId = payload.trackingId;

    return {
      agentId,
      orgId: currentOrgId,
      agentSessionId,
      actionEvent: actionEvent as WellnessBreakNotificationAction,
      ...(typeof actionText === 'string' ? {actionText} : {}),
      ...(typeof interactionValue === 'string' ? {interactionId: interactionValue} : {}),
      ...(typeof trackingId === 'string' ? {trackingId} : {}),
    };
  }

  private handleWellnessBreakWebsocketPayload(payload: Record<string, unknown>): boolean {
    if (payload.type !== WELLNESS_BREAK_HANDLER) {
      return false;
    }

    const wellnessEvent = this.normalizeWellnessBreakEvent(payload);
    if (wellnessEvent) {
      // @ts-ignore - WebexPlugin emit is available at runtime but absent from its declaration.
      this.emit(CC_EVENTS.WELLNESS_BREAK, wellnessEvent);
    }

    return true;
  }

  private pauseRtd(reason?: string): void {
    const wasStarted = this.rtdSubscriptionStarted;
    this.rtdSubscriptionStarted = false;
    const manager = this.services.rtdWebSocketManager;
    manager.off('message', this.handleRTDWebsocketMessage);
    if (wasStarted || reason) manager.close(false, reason ?? 'regionRecovery');
    if (wasStarted) this.taskManager.clearAISummaryState();
  }

  private handleRTDWebsocketClose = (): void => {
    this.rtdSubscriptionStarted = false;
    this.services.rtdWebSocketManager.off('message', this.handleRTDWebsocketMessage);
  };

  private initializeRTDWebSocket(): void {
    /**
     * RTD websocket currently supports realtime transcripts and suggested responses.
     * Extend this condition when additional AI RTD features are introduced.
     * Wellness break notifications also arrive on this websocket.
     */
    if (this.rtdSubscriptionStarted) return;
    if (
      this.agentConfig.aiFeature?.realtimeTranscripts?.enable ||
      this.agentConfig.aiFeature?.suggestedResponses?.enable ||
      this.agentConfig.aiFeature?.generatedSummaries?.wrapUpSummariesEnabled === true ||
      this.agentConfig.aiFeature?.generatedSummaries?.consultTransferSummariesEnabled === true ||
      this.agentConfig.isWellnessBreakEnabled
    ) {
      this.rtdSubscriptionStarted = true;
      LoggerProxy.info('Connecting to RTD websocket', {
        module: CC_FILE,
        method: METHODS.CONNECT_WEBSOCKET,
      });

      this.services.rtdWebSocketManager
        .initWebSocket({
          body: this.getConnectionConfig(),
          resource: RTD_SUBSCRIBE_API,
        })
        .then(() => {
          LoggerProxy.log('RTD websocket connected successfully', {
            module: CC_FILE,
            method: METHODS.CONNECT_WEBSOCKET,
          });
          this.services.rtdWebSocketManager.on('message', this.handleRTDWebsocketMessage);
        })
        .catch((error) => {
          this.rtdSubscriptionStarted = false;
          LoggerProxy.error(`Error connecting to RTD websocket ${error}`, {
            module: CC_FILE,
            method: METHODS.CONNECT_WEBSOCKET,
          });
        });
    }
  }

  private handleRTDWebsocketMessage = (event: string) => {
    let payload: unknown;
    try {
      payload = JSON.parse(event);
    } catch {
      // TaskManager retains its existing malformed RTD message handling.
    }

    if (isRecord(payload) && this.handleWellnessBreakWebsocketPayload(payload)) {
      return;
    }

    this.taskManager.handleRealtimeWebsocketEvent(event);
  };

  /**
   * Sets up event listeners for incoming tasks and task hydration
   * Subscribes to task events from the task manager
   * @private
   */
  private incomingTaskListener() {
    this.taskManager.on(TASK_EVENTS.TASK_INCOMING, this.handleIncomingTask);
    this.taskManager.on(TASK_EVENTS.TASK_HYDRATE, this.handleTaskHydrate);
    this.taskManager.on(TASK_EVENTS.TASK_MULTI_LOGIN_HYDRATE, this.handleTaskMultiLoginHydrate);
    this.taskManager.on(TASK_EVENTS.TASK_MERGED, this.handleTaskMerged);
    this.taskManager.on(
      TASK_EVENTS.TASK_CAMPAIGN_PREVIEW_RESERVATION,
      this.handleCampaignPreviewReservation
    );
  }

  /**
   * Initializes the Contact Center SDK by setting up the web socket connections.
   * This method must be called before performing any agent operations such as login, state change, or handling tasks.
   *
   * @returns {Promise<Profile>} Agent profile information after successful registration.
   * The returned `Profile` object contains details such as:
   * - `agentId`: The unique identifier for the agent.
   * - `defaultDn`: The default dial number associated with the agent.
   * - `teams`: Array of teams the agent belongs to.
   * - `webRtcEnabled`: Indicates if WebRTC (browser calling) is enabled.
   * - `loginVoiceOptions`: Supported login options for the agent (e.g., BROWSER, EXTENSION).
   * - `manageChannelAvailability`: Whether the agent profile enables Granular Agent State.
   * - ...and other agent configuration details.
   *
   * If your application restores station state, attach `agent:reloginSuccess` before registration.
   *
   * @throws {Error} If registration fails.
   *
   * @public
   * @example
   * ```typescript
   * import Webex from 'webex';
   *
   * const webex = Webex.init({ credentials: 'YOUR_ACCESS_TOKEN' });
   * const cc = webex.cc;
   *
   * // Register the SDK and fetch agent profile
   * const profile = await cc.register();
   *
   * console.log('Agent ID:', profile.agentId);
   * console.log('Default DN:', profile.defaultDn);
   * console.log('Teams:', profile.teams.map(t => t.id));
   * console.log('WebRTC Enabled:', profile.webRtcEnabled);
   * console.log('Supported Login Options:', profile.loginVoiceOptions);
   *
   * // Now you can proceed with station login, state changes, etc.
   * await cc.stationLogin({ teamId: profile.teams[0].id, loginOption: 'BROWSER' });
   * ```
   */
  public async register(): Promise<Profile> {
    this.terminateRegistration();
    const registrationGeneration = this.wellnessRegistrationGeneration;
    LoggerProxy.log('Starting CC SDK registration', {
      module: CC_FILE,
      method: METHODS.REGISTER,
    });
    try {
      this.metricsManager.timeEvent([
        METRIC_EVENT_NAMES.WEBSOCKET_REGISTER_SUCCESS,
        METRIC_EVENT_NAMES.WEBSOCKET_REGISTER_FAILED,
      ]);
      const services = this.$webex.internal?.services;
      if (services?.ensurePostauthService) {
        await services.ensurePostauthService(WCC_API_GATEWAY);
        if (registrationGeneration !== this.wellnessRegistrationGeneration) {
          return Promise.reject(createRegionRecoveryError('RECOVERY_INTERRUPTED'));
        }
      }

      this.setupEventListeners();
      this.services.webSocketManager.on('message', this.handleWebsocketMessage);

      const resp = await this.connectWebsocket();
      // Ensure 'dn' is always populated from 'defaultDn'
      resp.dn = resp.defaultDn;
      this.metricsManager.trackEvent(
        METRIC_EVENT_NAMES.WEBSOCKET_REGISTER_SUCCESS,
        {
          ...MetricsManager.getCommonTrackingFieldForAQMResponse(resp),
          deviceType: resp.deviceType || EMPTY_STRING,
        },
        ['operational']
      );

      LoggerProxy.log(`CC SDK registration completed successfully with agentId: ${resp.agentId}`, {
        module: CC_FILE,
        method: METHODS.REGISTER,
      });

      // Registration can silently restore a station session without emitting a
      // relogin event. Project the active session for consumers that must
      // recover session-scoped state after a page refresh.
      return resp.isAgentLoggedIn && this.currentAgentSessionId
        ? {...resp, agentSessionId: this.currentAgentSessionId}
        : resp;
    } catch (error) {
      if (registrationGeneration !== this.wellnessRegistrationGeneration) {
        throw createRegionRecoveryError('RECOVERY_INTERRUPTED');
      }

      this.services.connectionService.stop();
      this.services.webSocketManager.close(false, 'registrationFailed');
      this.pauseRtd();
      if (this.services.connectionService.getRecoveryState()?.status === 'recovering')
        this.services.connectionService.handleReconnectFailed(error);
      this.removeEventListeners();
      this.services.connectionService.setRecoverySettings();
      this.metricsManager.trackEvent(
        METRIC_EVENT_NAMES.WEBSOCKET_REGISTER_FAILED,
        {
          orgId: error.orgId,
        },
        ['operational']
      );
      LoggerProxy.error(`Error during register: ${error}`, {
        module: CC_FILE,
        method: METHODS.REGISTER,
      });
      this.webexRequest.uploadLogs({
        correlationId: error?.trackingId,
      });

      throw error;
    }
  }

  /**
   * Unregisters the Contact Center SDK by closing all web socket connections, removing event listeners,
   * and cleaning up internal state.
   *
   * @remarks
   * This method only disconnects the SDK from the backend and cleans up resources. It does NOT perform a station logout
   * (i.e., the agent remains logged in to the contact center unless you explicitly call {@link stationLogout}).
   * Use this when you want to fully tear down the SDK instance, such as during application shutdown or user sign-out.
   *
   * @returns {Promise<void>} Resolves when deregistration and cleanup are complete.
   * @throws {Error} If deregistration fails.
   *
   * @public
   * @example
   * // Typical usage: clean up SDK before application exit or user logout
   * import Webex from 'webex';
   *
   * const webex = Webex.init({ credentials: 'YOUR_ACCESS_TOKEN' });
   * const cc = webex.cc;
   *
   * await cc.register();
   * await cc.stationLogin({ teamId: 'team123', loginOption: 'BROWSER' });
   * // ... perform agent operations ...
   *
   * // If you want to log out the agent as well, call:
   * // await cc.stationLogout({ logoutReason: 'User signed out' });
   * // On application shutdown or user sign-out:
   * await cc.deregister();
   *

   */
  public async deregister(): Promise<void> {
    this.resetV2Session();
    this.terminateRegistration();
    this.updateWellnessSession();
    try {
      this.metricsManager.timeEvent([
        METRIC_EVENT_NAMES.WEBSOCKET_DEREGISTER_SUCCESS,
        METRIC_EVENT_NAMES.WEBSOCKET_DEREGISTER_FAIL,
      ]);

      this.taskManager.clearAISummaryState();

      const {publishError: wxAppPublishError} = await this.teardownWxAppLocalState({
        clearInitFlag: true,
      });

      if (
        this.agentConfig?.webRtcEnabled &&
        this.agentConfig.loginVoiceOptions.includes(LoginOption.BROWSER)
      ) {
        if (this.$webex.internal.mercury.connected) {
          this.$webex.internal.mercury.off('online');
          this.$webex.internal.mercury.off('offline');
          await this.$webex.internal.mercury.disconnect();
          // @ts-ignore
          await this.$webex.internal.device.unregister();
          LoggerProxy.log(MERCURY_DISCONNECTED_SUCCESS, {
            module: CC_FILE,
            method: METHODS.DEREGISTER,
          });
        }
      }

      this.agentConfig = null;

      if (wxAppPublishError) {
        throw wxAppPublishError;
      }

      LoggerProxy.log('Deregistered successfully', {
        module: CC_FILE,
        method: METHODS.DEREGISTER,
      });

      this.metricsManager.trackEvent(METRIC_EVENT_NAMES.WEBSOCKET_DEREGISTER_SUCCESS, {}, [
        'operational',
      ]);
    } catch (error) {
      this.metricsManager.trackEvent(
        METRIC_EVENT_NAMES.WEBSOCKET_DEREGISTER_FAIL,
        {
          error: error.message || UNKNOWN_ERROR,
        },
        ['operational']
      );

      LoggerProxy.error(`Error during deregister: ${error}`, {
        module: CC_FILE,
        method: METHODS.DEREGISTER,
      });

      throw error;
    }
  }

  /**
   * Returns the list of buddy agents who are in the given user state and media type based on their agent profile settings
   * @param {BuddyAgents} data The data required to fetch buddy agents
   * @returns {Promise<BuddyAgentsResponse>} A promise resolving to the buddy agents information
   * @throws {Error} If fetching buddy agents fails
   * @example
   * ```typescript
   * // Get list of available agents for consultation or transfer
   * const cc = webex.cc;
   *
   * // First ensure you're registered and logged in
   * await cc.register();
   * await cc.stationLogin({ teamId: 'team123', loginOption: 'BROWSER' });
   *
   * // Get buddy agents filtered by state and media type
   * const response = await cc.getBuddyAgents({
   *   state: 'Available',     // Filter by agent state ('Available', 'Idle', etc.)
   *   mediaType: 'telephony'  // Filter by media type ('telephony', 'chat', 'email', 'social')
   * });
   *
   * // Process the buddy agents list
   * if (response.data.agentList.length > 0) {
   *   const buddyAgents = response.data.agentList;
   *   console.log(`Found ${buddyAgents.length} available agents`);
   *
   *   // Access agent details
   *   buddyAgents.forEach(agent => {
   *     console.log(`Agent ID: ${agent.agentId}`);
   *     console.log(`Name: ${agent.firstName} ${agent.lastName}`);
   *     console.log(`State: ${agent.state}`);
   *     console.log(`Team: ${agent.teamName}`);
   *   });
   * }
   * ```
   */
  public async getBuddyAgents(data: BuddyAgents): Promise<BuddyAgentsResponse> {
    const {action, state, mediaType = 'telephony'} = data;
    const buddyAgentState = state ?? (action === 'Transfer' ? AGENT_STATE_AVAILABLE : undefined);

    LoggerProxy.info('Fetching buddy agents', {
      module: CC_FILE,
      method: METHODS.GET_BUDDY_AGENTS,
    });
    try {
      this.metricsManager.timeEvent([
        METRIC_EVENT_NAMES.FETCH_BUDDY_AGENTS_SUCCESS,
        METRIC_EVENT_NAMES.FETCH_BUDDY_AGENTS_FAILED,
      ]);
      const resp = await this.services.agent.buddyAgents({
        data: {
          agentProfileId: this.agentConfig.agentProfileID,
          mediaType,
          ...(buddyAgentState ? {state: buddyAgentState} : {}),
        },
      });

      this.metricsManager.trackEvent(
        METRIC_EVENT_NAMES.FETCH_BUDDY_AGENTS_SUCCESS,
        {
          ...MetricsManager.getCommonTrackingFieldForAQMResponse(resp),
          mediaType,
          buddyAgentState,
          buddyAgentCount: resp.data.agentList.length,
        },
        ['operational']
      );

      LoggerProxy.log(`Successfully retrieved ${resp.data.agentList.length} buddy agents`, {
        module: CC_FILE,
        method: METHODS.GET_BUDDY_AGENTS,
        trackingId: resp.trackingId,
      });

      return resp;
    } catch (error) {
      const failureResp = error.details as Failure;

      this.metricsManager.trackEvent(
        METRIC_EVENT_NAMES.FETCH_BUDDY_AGENTS_FAILED,
        {
          ...MetricsManager.getCommonTrackingFieldForAQMResponseFailed(failureResp),
          mediaType,
          buddyAgentState,
        },
        ['operational']
      );
      const {error: detailedError} = getErrorDetails(error, METHODS.GET_BUDDY_AGENTS, CC_FILE);
      throw detailedError;
    }
  }

  /**
   * Connects to the websocket and fetches the agent profile
   * @returns {Promise<Profile>} Agent profile information
   * @throws {Error} If connection fails or profile cannot be fetched
   * @private
   */
  private async connectWebsocket() {
    LoggerProxy.log('Connecting to websocket', {
      module: CC_FILE,
      method: METHODS.CONNECT_WEBSOCKET,
    });

    try {
      const data = (await this.services.connectionService.connect()) as WelcomeEvent;
      const agentId = data.agentId;
      const orgId = this.$webex.credentials.getOrgId();
      this.agentConfig = await this.services.config.getAgentConfig(orgId, agentId);
      this.services.connectionService.setRecoverySettings(this.agentConfig.multiRegionSettings);
      // Keep recovery settings private when register() returns this profile.
      delete this.agentConfig.multiRegionSettings;
      this.agentConfig.orgId = orgId;
      this.taskManager.registerIncomingCallEvent();

      LoggerProxy.log(`Agent config is fetched successfully`, {
        module: CC_FILE,
        method: METHODS.CONNECT_WEBSOCKET,
      });

      const configFlags: ConfigFlags = {
        isEndTaskEnabled: this.agentConfig.isEndTaskEnabled,
        isEndConsultEnabled: this.agentConfig.isEndConsultEnabled,
        webRtcEnabled: this.agentConfig.webRtcEnabled,
        autoWrapup: this.agentConfig.wrapUpData?.wrapUpProps?.autoWrapup ?? false,
        aiFeature: this.agentConfig.aiFeature,
        consultTransfer: {
          allowConsultToQueue: this.agentConfig.allowConsultToQueue,
          accessQueue: this.agentConfig.accessQueue,
          accessEntryPoint: this.agentConfig.accessEntryPoint,
          accessBuddyTeam: this.agentConfig.accessBuddyTeam,
        },
        enableWxBetterTogether: this.isWxBetterTogetherEnabled(),
        getWxAppUsersubPublished: () => this.webexCrossClientService.isAnswerCallsStateActive(),
      };
      this.taskManager.setConfigFlags(configFlags);
      // TODO: Make profile a singleton to make it available throughout app/sdk so we dont need to inject info everywhere
      this.taskManager.setWrapupData(this.agentConfig.wrapUpData);
      this.taskManager.setAgentId(this.agentConfig.agentId);
      this.taskManager.setAgentName(this.agentConfig.agentName);
      this.taskManager.setWebRtcEnabled(this.agentConfig.webRtcEnabled);
      this.apiAIAssistant.setAIFeatureFlags(this.agentConfig.aiFeature);
      this.wellbeingBreakIdleCode = undefined;
      this.updateWellnessSession();

      if (
        this.agentConfig.loginVoiceOptions.some((loginOption) =>
          this.isBrowserVoiceRequired(loginOption)
        )
      ) {
        try {
          await this.$webex.internal.mercury.connect();
          LoggerProxy.log('Authentication: webex.internal.mercury.connect successful', {
            module: CC_FILE,
            method: METHODS.CONNECT_WEBSOCKET,
          });
        } catch (error) {
          LoggerProxy.error(`Error occurred during mercury.connect() ${error}`, {
            module: CC_FILE,
            method: METHODS.CONNECT_WEBSOCKET,
          });
        }
      } else if (this.isWebRTCRegistrationDisabled()) {
        LoggerProxy.info(
          'Skipping Mobius registration because disableWebRTCRegistration is enabled',
          {
            module: CC_FILE,
            method: METHODS.CONNECT_WEBSOCKET,
          }
        );
      }

      if (!this.services.webSocketManager.hasUsableSocket())
        throw new Error('WebSocket disconnected during registration');
      if (this.$config && this.$config.allowAutomatedRelogin) {
        await this.silentRelogin('initial-login');
      } else {
        LoggerProxy.log('Skipping silent relogin: allowAutomatedRelogin is disabled', {
          module: CC_FILE,
          method: METHODS.CONNECT_WEBSOCKET,
        });
      }

      this.services.connectionService.reset();
      if (
        this.services.connectionService.getRecoveryState()?.status === 'recovering' &&
        !this.agentConfig?.isAgentLoggedIn
      ) {
        this.services.connectionService.publishRegionState({
          status: 'stationLoginRequired',
          reason: 'region-mismatch',
        });
      }
      this.initializeRTDWebSocket();

      return this.agentConfig;
    } catch (error) {
      if (error?.name === 'AbortError') throw createRegionRecoveryError('RECOVERY_INTERRUPTED');
      this.updateWellnessSession();
      LoggerProxy.error(`Error during register: ${error}`, {
        module: CC_FILE,
        method: METHODS.CONNECT_WEBSOCKET,
      });

      throw error;
    }
  }

  /**
   * Performs agent login with specified credentials and device type
   * @param {AgentLogin} data Login parameters including teamId, loginOption and dialNumber
   * @returns {Promise<StationLoginResponse>} Login details, including optional `channelStates`
   * for a granular station session.
   * @throws {Error} If login fails
   * @public
   * @example
   * ```typescript
   * const cc = webex.cc;
   * await cc.register();
   *
   * // Primary usage: using Promise response
   * try {
   *   const response = await cc.stationLogin({
   *     teamId: 'team123',
   *     loginOption: 'EXTENSION',
   *     dialNumber: '1002'
   *   });
   *   console.log('Login successful:', response);
   * } catch (error) {
   *   console.error('Login failed:', error);
   * }
   *
   * // Optional: Also listen for events elsewhere in your application
   * // cc.on('agent:stationLoginSuccess', (data) => { ... });
   * // cc.on('agent:stationLoginFailed', (error) => { ... });
   * ```
   */
  public async stationLogin(data: AgentLogin): Promise<StationLoginResponse> {
    const manual =
      this.services.connectionService.getRecoveryState()?.status === 'stationLoginRequired';
    const loggerContext = {module: CC_FILE, method: METHODS.STATION_LOGIN};

    try {
      LoggerProxy.log(
        `Starting agent station login | loginOption: ${data?.loginOption} teamId: ${data?.teamId}`,
        loggerContext
      );
      this.metricsManager.timeEvent([
        METRIC_EVENT_NAMES.STATION_LOGIN_SUCCESS,
        METRIC_EVENT_NAMES.STATION_LOGIN_FAILED,
      ]);

      const dialPlanEntries = this.agentConfig?.dialPlan?.dialPlanEntity ?? [];
      if (data.loginOption === LoginOption.AGENT_DN) {
        LoggerProxy.log(
          `Validating dial number | dialPlanEnabled: ${!!this.agentConfig
            ?.dialPlan} | dialPlanEntryCount: ${dialPlanEntries.length}`,
          loggerContext
        );

        if (!isValidDialNumber(data.dialNumber, dialPlanEntries)) {
          LoggerProxy.log(
            `Dial number validation failed | dialNumber: ${data.dialNumber} | dialPlanEntryCount: ${dialPlanEntries.length}`,
            loggerContext
          );
          const error = new Error('INVALID_DIAL_NUMBER');
          // @ts-ignore - adding custom key to the error object
          error.details = {data: {reason: 'INVALID_DIAL_NUMBER'}} as Failure;

          throw error;
        }
      }

      const resp = await this.stationLoginInternal(data);
      this.updateWellnessSession(resp.data.agentSessionId);
      Object.assign(this.agentConfig, {
        currentTeamId: resp.data.teamId || this.agentConfig.currentTeamId,
        lastStateAuxCodeId: resp.data.auxCodeId,
        lastStateChangeTimestamp: resp.data.lastStateChangeTimestamp,
        lastIdleCodeChangeTimestamp: resp.data.lastIdleCodeChangeTimestamp ?? undefined,
        isAgentLoggedIn: true,
        deviceType: data.loginOption,
      });
      if (data.loginOption !== LoginOption.BROWSER) {
        this.agentConfig.defaultDn = data.dialNumber;
        this.agentConfig.dn = data.dialNumber;
      }
      if (manual && data.loginOption === LoginOption.BROWSER) {
        this.configureStationCalling(data.loginOption);
        this.webCallingService.ensureWebCallingLine();
      } else {
        await this.initializeWebCalling(data.loginOption);
      }
      const {channelsMap, ...loginData} = resp.data;
      const seeded = seedChannelStates(
        channelsMap,
        loginData.subStatus,
        loginData.auxCodeId,
        this.agentConfig?.manageChannelAvailability
      );
      this.channelStates = seeded.channelStates;
      const response = {
        ...loginData,
        mmProfile: {
          chat: channelsMap.chat?.length,
          email: channelsMap.email?.length,
          social: channelsMap.social?.length,
          telephony: channelsMap.telephony?.length,
        },
        notifsTrackingId: resp.trackingId,
        ...seeded.payload,
      };

      this.metricsManager.trackEvent(
        METRIC_EVENT_NAMES.STATION_LOGIN_SUCCESS,
        {
          ...MetricsManager.getCommonTrackingFieldForAQMResponse(resp),
          loginType: data.loginOption,
          status: resp.data.status,
          type: resp.data.type,
          roles: resp.data.roles?.join(',') || EMPTY_STRING,
        },
        ['behavioral', 'business', 'operational']
      );

      LoggerProxy.log(
        `Agent station login completed successfully agentId: ${resp.data.agentId} loginOption: ${data.loginOption} teamId: ${data.teamId}`,
        {
          module: CC_FILE,
          method: METHODS.STATION_LOGIN,
          trackingId: resp.trackingId,
        }
      );

      await this.ensureWxAppPostStationLogin();
      this.services.connectionService.publishRegionState({
        status: 'ready',
        reason: manual ? 'region-switch' : 'initial-login',
      });

      return response;
    } catch (error) {
      const failure = error.details as Failure;
      this.metricsManager.trackEvent(
        METRIC_EVENT_NAMES.STATION_LOGIN_FAILED,
        {
          ...MetricsManager.getCommonTrackingFieldForAQMResponseFailed(failure),
          loginType: data.loginOption,
        },
        ['behavioral', 'business', 'operational']
      );
      error.loginOption = data.loginOption;
      const {error: detailedError} = getErrorDetails(error, METHODS.STATION_LOGIN, CC_FILE);

      throw detailedError;
    }
  }

  /**
   * Performs a station logout operation for the agent
   * @remarks
   * A logout operation cannot happen if the agent is in an interaction or haven't logged in yet.
   * @param {Logout} data Logout parameters with logoutReason - a string explaining why the agent is logging out
   * @returns {Promise<StationLogoutResponse>} Response indicating logout status
   * @throws {Error} If logout fails
   * @public
   * @example
   * ```typescript
   * // Basic logout
   * try {
   *   await cc.stationLogout({
   *     logoutReason: 'End of shift'
   *   });
   *   console.log('Logged out successfully');
   * } catch (error) {
   *   console.error('Logout failed:', error);
   * }
   * ```
   */
  public async stationLogout(data: Logout): Promise<StationLogoutResponse> {
    LoggerProxy.info('Starting agent station logout', {
      module: CC_FILE,
      method: METHODS.STATION_LOGOUT,
    });
    try {
      this.metricsManager.timeEvent([
        METRIC_EVENT_NAMES.STATION_LOGOUT_SUCCESS,
        METRIC_EVENT_NAMES.STATION_LOGOUT_FAILED,
      ]);
      const logoutResponse = this.services.agent.logout({
        data,
        useV2: this.usesV2Session(),
      });

      const resp = await logoutResponse;
      if (this.agentConfig?.isAgentLoggedIn) this.clearStationSession();

      this.metricsManager.trackEvent(
        METRIC_EVENT_NAMES.STATION_LOGOUT_SUCCESS,
        {
          ...MetricsManager.getCommonTrackingFieldForAQMResponse(resp),
          logoutReason: sanitizeForObservability(data.logoutReason),
        },
        ['behavioral', 'business', 'operational']
      );

      if (this.webCallingService) {
        await this.webCallingService.deregisterWebCallingLine();
      }

      await this.teardownWxAppLocalState();
      this.updateWellnessSession();
      this.resetV2Session();

      LoggerProxy.log(`Agent station logout completed successfully`, {
        module: CC_FILE,
        method: METHODS.STATION_LOGOUT,
        trackingId: resp.trackingId,
      });

      return resp;
    } catch (error) {
      const failure = error.details as Failure;
      this.metricsManager.trackEvent(
        METRIC_EVENT_NAMES.STATION_LOGOUT_FAILED,
        {
          ...MetricsManager.getCommonTrackingFieldForAQMResponseFailed(failure),
          logoutReason: sanitizeForObservability(data.logoutReason),
        },
        ['behavioral', 'business', 'operational']
      );
      const {error: detailedError} = getErrorDetails(error, METHODS.STATION_LOGOUT, CC_FILE);
      throw detailedError;
    }
  }

  /**
   * Gets the device ID based on login option and dial number
   * @param {string} loginOption The login option (BROWSER, EXTENSION, etc)
   * @param {string} dialNumber The dial number if applicable
   * @returns {string} The device ID
   * @private
   */
  private getDeviceId(loginOption: string, dialNumber: string): string {
    if (loginOption === LoginOption.EXTENSION || loginOption === LoginOption.AGENT_DN) {
      return dialNumber;
    }

    return WEB_RTC_PREFIX + this.agentConfig.agentId;
  }

  /**
   * Changes the agent's availability. Use `auxCodeId: '0'` for Available, or a configured
   * idle reason code ID for an Idle state.
   *
   * In a granular (V2) session, pass `channelType` to target specific channels; omitting it (or
   * passing an empty array) targets every known channel. A classic (V1) session ignores
   * `channelType` and always changes the single agent-level state.
   *
   * The returned promise settles on the first channel's outcome — resolving on its success or
   * rejecting on its failure (or timeout). In a granular session the remaining channels report
   * asynchronously, so also subscribe to `agent:stateChangeSuccess` and `agent:stateChangeFailed`
   * to receive each channel's result, including those delivered after the promise settles. Event
   * callbacks receive the payload directly; read `payload.channelStates` from success events to
   * keep a per-channel display current.
   *
   * @param {StateChange} data State change parameters including the new state
   * @returns {Promise<SetStateResponse>} Resolves with the confirmed state details under `data`
   * @throws {Error} If the change fails, including `NO_ACTIVE_CHANNELS` when a granular request
   * has no targetable channels, or `BROWSER_VOICE_NOT_READY` when required browser voice is
   * unavailable for an Available request.
   * @public
   * @example
   * ```typescript
   * const cc = webex.cc;
   *
   * cc.on('agent:stateChangeSuccess', (payload) => {
   *   console.log('State updated:', payload.channelStates ?? payload.subStatus);
   * });
   * cc.on('agent:stateChangeFailed', (payload) => {
   *   console.error('State change failed:', payload);
   * });
   *
   * await cc.register();
   * await cc.stationLogin({teamId: 'team123', loginOption: 'BROWSER'});
   *
   * try {
   *   await cc.setAgentState({
   *     state: 'Available',
   *     auxCodeId: '0',
   *     // In a granular session, add channelType: ['chat'] to target assigned Chat channels.
   *   });
   * } catch (error) {
   *   console.error('State change request rejected:', error);
   * }
   * ```
   */
  public async setAgentState(data: StateChange): Promise<SetStateResponse> {
    LoggerProxy.info('Setting agent state', {
      module: CC_FILE,
      method: METHODS.SET_AGENT_STATE,
    });
    try {
      this.metricsManager.timeEvent([
        METRIC_EVENT_NAMES.AGENT_STATE_CHANGE_SUCCESS,
        METRIC_EVENT_NAMES.AGENT_STATE_CHANGE_FAILED,
      ]);
      // A V2 session always routes to the V2 endpoint and targets channels; omitting
      // channelType targets every known channel. A V2 session never falls back to the V1
      // /state request (desktop skips the change when it has no channels), so reject when
      // none can be targeted rather than silently sending a request the pin does not use.
      let channelType: ChannelType[] | undefined;
      if (this.usesV2Session()) {
        const requested = data.channelType?.length
          ? data.channelType
          : (Object.keys(this.channelStates) as ChannelType[]);
        if (!requested.length) {
          const validationError = new Error('NO_ACTIVE_CHANNELS') as GenericError;
          validationError.details = {
            type: 'SDK_VALIDATION_ERROR',
            orgId: this.$webex.credentials.getOrgId(),
            trackingId: EMPTY_STRING,
            data: {reason: 'NO_ACTIVE_CHANNELS'},
          };
          throw validationError;
        }
        channelType = requested;
      }
      if (
        data.state === AGENT_STATE_AVAILABLE &&
        (!channelType || channelType.includes('telephony')) &&
        this.webCallingService?.isBrowserVoiceRequired() &&
        !this.webCallingService.isVoiceReady()
      ) {
        const error = new Error(VOICE_CONNECTION_ERROR.NOT_READY) as GenericError;
        error.details = {
          type: 'SDK_VALIDATION_ERROR',
          orgId: this.$webex.credentials.getOrgId(),
          trackingId: EMPTY_STRING,
          data: {reason: VOICE_CONNECTION_ERROR.NOT_READY},
        };
        throw error;
      }
      const {channelType: ignoredChannelType, ...v1Data} = data;
      let agentStatusResponse: StateChangeSuccess;
      if (channelType) {
        // V2: resolves on the first channel notification (like V1 and the desktop plan SDK);
        // every channel notification is emitted independently as agent:stateChangeSuccess.
        const channelResponse = await this.services.agent.stateChangeV2({
          data: {
            channelType,
            state: data.state,
            auxCodeId: data.auxCodeId,
            // Desktop always sends reason, including "" for an agent-picked change.
            reason: data.lastStateChangeReason ?? '',
            agentId: data.agentId || this.agentConfig.agentId,
          },
        });
        agentStatusResponse = {
          ...channelResponse,
          data: this.buildV1StateChange(channelResponse, this.channelStates),
        } as StateChangeSuccess;
      } else {
        agentStatusResponse = await this.services.agent.stateChange({
          data: {...v1Data, agentId: data.agentId || this.agentConfig.agentId},
        });
      }

      this.metricsManager.trackEvent(
        METRIC_EVENT_NAMES.AGENT_STATE_CHANGE_SUCCESS,
        {
          ...MetricsManager.getCommonTrackingFieldForAQMResponse(agentStatusResponse),
          requestedState: data.state,
          teamId: this.agentConfig?.teams[0]?.id ?? EMPTY_STRING,
          status: agentStatusResponse.data?.status,
          subStatus: agentStatusResponse.data?.subStatus,
          auxCodeId: data.auxCodeId,
          lastStateChangeReason: sanitizeForObservability(data.lastStateChangeReason),
        },
        ['behavioral', 'business', 'operational']
      );

      LoggerProxy.log(
        `Agent state changed successfully to auxCodeId: ${agentStatusResponse.data.auxCodeId}`,
        {
          module: CC_FILE,
          method: METHODS.SET_AGENT_STATE,
          trackingId: agentStatusResponse.trackingId,
        }
      );

      return agentStatusResponse;
    } catch (error) {
      const failure = error.details as Failure;
      this.metricsManager.trackEvent(
        METRIC_EVENT_NAMES.AGENT_STATE_CHANGE_FAILED,
        {
          ...MetricsManager.getCommonTrackingFieldForAQMResponseFailed(failure),
          state: data.state,
          auxCodeId: data.auxCodeId,
          lastStateChangeReason: sanitizeForObservability(data.lastStateChangeReason),
        },
        ['behavioral', 'business', 'operational']
      );
      const {error: detailedError} = getErrorDetails(error, METHODS.SET_AGENT_STATE, CC_FILE);
      throw detailedError;
    }
  }

  /**
   * Returns the system-managed `WellbeingBreak` idle code for the current registration.
   * The value is fetched outside Desktop Profile filtering and cached until deregistration.
   * @returns The normalized system idle-code entity
   * @throws Structured Contact Center error when wellness is disabled or the code is unavailable
   * @example
   * const idleCode = await webex.cc.getWellbeingBreakIdleCode();
   * @public
   */
  public async getWellbeingBreakIdleCode(): Promise<Entity> {
    const method = METHODS.GET_WELLBEING_BREAK_IDLE_CODE;
    try {
      if (!this.agentConfig?.isWellnessBreakEnabled) {
        const validationError = new Error('WELLNESS_BREAK_NOT_ENABLED') as GenericError;
        validationError.details = {
          type: 'SDK_VALIDATION_ERROR',
          orgId: this.$webex.credentials.getOrgId(),
          trackingId: EMPTY_STRING,
          data: {reason: 'WELLNESS_BREAK_NOT_ENABLED'},
        };
        throw validationError;
      }

      if (this.wellbeingBreakIdleCode) {
        return this.wellbeingBreakIdleCode;
      }

      this.metricsManager.timeEvent([
        METRIC_EVENT_NAMES.WELLBEING_BREAK_IDLE_CODE_FETCH_SUCCESS,
        METRIC_EVENT_NAMES.WELLBEING_BREAK_IDLE_CODE_FETCH_FAILED,
      ]);
      const registrationGeneration = this.wellnessRegistrationGeneration;
      const orgId = this.$webex.credentials.getOrgId();
      const idleCode = await this.services.config.getWellbeingBreakIdleCode(orgId);

      if (
        registrationGeneration !== this.wellnessRegistrationGeneration ||
        orgId !== this.$webex.credentials.getOrgId() ||
        !this.agentConfig?.isWellnessBreakEnabled
      ) {
        const staleRegistrationError = new Error(
          'WELLNESS_BREAK_REGISTRATION_CHANGED'
        ) as GenericError;
        staleRegistrationError.details = {
          type: 'SDK_VALIDATION_ERROR',
          orgId,
          trackingId: EMPTY_STRING,
          data: {reason: 'WELLNESS_BREAK_REGISTRATION_CHANGED'},
        };
        throw staleRegistrationError;
      }

      this.wellbeingBreakIdleCode = idleCode;
      this.metricsManager.trackEvent(
        METRIC_EVENT_NAMES.WELLBEING_BREAK_IDLE_CODE_FETCH_SUCCESS,
        {},
        ['operational']
      );

      return idleCode;
    } catch (error) {
      this.metricsManager.trackEvent(
        METRIC_EVENT_NAMES.WELLBEING_BREAK_IDLE_CODE_FETCH_FAILED,
        {reason: error instanceof Error ? error.message : UNKNOWN_ERROR},
        ['operational']
      );
      const {error: detailedError} = getErrorDetails(error, method, CC_FILE);
      throw detailedError;
    }
  }

  /**
   * Returns the current browser voice connection state.
   * Subscribe to `voice:connectionStateChange` to receive updates. The snapshot keeps line
   * registration separate from Mobius socket connectivity and does not represent the Contact
   * Center WebSocket connection.
   *
   * @returns {VoiceConnectionState} Current browser voice status and underlying connection states
   * @fires voice:connectionStateChange When browser voice availability changes
   * @public
   * @example
   * ```typescript
   * cc.on('voice:connectionStateChange', onVoiceStateChange);
   * const state = cc.getVoiceConnectionState();
   * ```
   */
  public getVoiceConnectionState(): VoiceConnectionState {
    const state = this.webCallingService?.getVoiceConnectionState();

    return state ?? {...DEFAULT_VOICE_CONNECTION_STATE};
  }

  /**
   * Processes incoming websocket messages and emits corresponding events
   * Handles various event types including agent state changes, login events,
   * and other agent-related notifications
   * @private
   * @param {string} event The raw websocket event message
   */
  private handleWebsocketMessage = (event: string) => {
    let eventData;
    try {
      eventData = JSON.parse(event);
    } catch {
      LoggerProxy.warn('Failed to parse WebSocket message', {
        module: CC_FILE,
        method: METHODS.HANDLE_WEBSOCKET_MESSAGE,
      });

      return;
    }
    if (eventData.type === SYSTEM_EVENTS.SYSTEM_REGION_SWITCH) {
      this.services.connectionService.handleRegionSwitch(eventData);

      return;
    }
    if (eventData.type === CC_EVENTS.AGENT_MULTI_LOGIN) this.terminateRegistration();
    if (
      eventData.data?.type === CC_EVENTS.AGENT_LOGOUT_SUCCESS &&
      this.currentAgentSessionId &&
      eventData.data.agentSessionId === this.currentAgentSessionId &&
      eventData.data.orgId === this.agentConfig?.orgId &&
      eventData.data.agentId === this.agentConfig?.agentId
    ) {
      // Reset the routing pin before clearStationSession() clears currentAgentSessionId,
      // otherwise the later AGENT_LOGOUT_SUCCESS session-id guard can no longer match and
      // the pin would stay attached to the ended session.
      this.resetV2Session();
      this.clearStationSession();
    }
    // Re-emit all the events related to agent except keep-alives. Only event names present in
    // the typed CC_EVENTS allow-list are emitted; unknown/server-injected types are ignored.
    if (
      !eventData.keepalive &&
      eventData.data &&
      eventData.data.type &&
      CC_EVENT_ALLOW_LIST.has(eventData.data.type)
    ) {
      // @ts-ignore
      this.emit(eventData.data.type, eventData.data);
    }

    if (!eventData.type) {
      return;
    }

    LoggerProxy.log(
      `Received event: ${sanitizeForObservability(eventData?.data?.type ?? eventData.type)}`,
      {
        module: CC_FILE,
        method: METHODS.HANDLE_WEBSOCKET_MESSAGE,
      }
    );

    // Emit metrics for all websocket events except keepalive and welcome
    const topLevelType = eventData.type;
    const nestedType = eventData?.data?.type;
    if (topLevelType !== CC_EVENTS.WELCOME && eventData.keepalive !== 'true') {
      const metricsPayload: Record<string, any> = {
        ws_event_type: sanitizeForObservability(nestedType || topLevelType),
        top_level_type: sanitizeForObservability(topLevelType),
        has_data: Boolean(eventData.data),
      };
      this.metricsManager.trackEvent(METRIC_EVENT_NAMES.WEBSOCKET_EVENT_RECEIVED, metricsPayload, [
        'operational',
      ]);
    }

    if (this.handleWellnessBreakWebsocketPayload(eventData)) {
      return;
    }

    switch (eventData.type) {
      case CC_EVENTS.AGENT_MULTI_LOGIN:
        if (
          eventData.data?.type === 'AgentMultiLoginCloseSession' &&
          (!eventData.data.agentSessionId ||
            eventData.data.agentSessionId === this.currentAgentSessionId)
        ) {
          this.updateWellnessSession();
          this.resetV2Session();
        }
        // @ts-ignore
        this.emit(AGENT_EVENTS.AGENT_MULTI_LOGIN, eventData.data);
        break;
      case CC_EVENTS.AGENT_STATE_CHANGE:
        // @ts-ignore
        this.emit(AGENT_EVENTS.AGENT_STATE_CHANGE, eventData.data);
        break;
      default:
        break;
    }

    if (!(eventData.data && eventData.data.type)) {
      return;
    }

    switch (eventData.data.type) {
      case CC_EVENTS.AGENT_STATION_LOGIN_SUCCESS: {
        const {channelsMap, ...loginData} = eventData.data;
        this.routingSessionV2 = this.agentConfig?.manageChannelAvailability;
        this.updateWellnessSession(loginData.agentSessionId);
        if (!this.services.connectionService.isRecovering()) {
          this.webCallingService.setLoginOption(loginData.deviceType as LoginOption);
          if (
            loginData.deviceType === LoginOption.EXTENSION ||
            loginData.deviceType === LoginOption.AGENT_DN
          )
            this.webCallingService.setBrowserVoiceRequired(false);
        }
        const loginSeeded = seedChannelStates(
          channelsMap,
          loginData.subStatus,
          loginData.auxCodeId,
          this.agentConfig?.manageChannelAvailability
        );
        this.channelStates = loginSeeded.channelStates;
        const stationLoginData = {
          ...loginData,
          mmProfile: {
            chat: channelsMap.chat?.length,
            email: channelsMap.email?.length,
            social: channelsMap.social?.length,
            telephony: channelsMap.telephony?.length,
          },
          notifsTrackingId: eventData.trackingId,
          ...loginSeeded.payload,
        };
        // @ts-ignore
        this.emit(AGENT_EVENTS.AGENT_STATION_LOGIN_SUCCESS, stationLoginData);
        break;
      }
      case CC_EVENTS.AGENT_RELOGIN_SUCCESS:
      case AGENT_CHANNEL_EVENTS.AGENT_CHANNEL_RELOGIN_SUCCESS: {
        // The notification type pins the session version, whichever reload URL was called.
        this.routingSessionV2 =
          eventData.data.type === AGENT_CHANNEL_EVENTS.AGENT_CHANNEL_RELOGIN_SUCCESS;
        const {channelsMap, agentChannelStateDetailMap, ...loginData} = eventData.data;
        this.updateWellnessSession(loginData.agentSessionId);
        if (!this.routingSessionV2) {
          // A V1 relogin owns no channel map; drop any stale V2 map so it matches the pin.
          this.channelStates = {};
        } else if (agentChannelStateDetailMap) {
          this.channelStates = {...agentChannelStateDetailMap};
        } else {
          // Defensive: a V2 relogin is contracted to carry agentChannelStateDetailMap, but if a
          // runtime payload omits it (e.g. a fresh instance recovering an existing V2 session),
          // seed from channelsMap like login so the pinned session still has channels and a later
          // setAgentState is not left with an empty map that would wrongly reject NO_ACTIVE_CHANNELS.
          // Preserve any existing per-channel details (pendingIdle, timestamps, stateChangeReason
          // that silentRelogin relies on) and only seed channels that are actually missing.
          const seededChannelStates = seedChannelStates(
            channelsMap,
            loginData.subStatus ?? EMPTY_STRING,
            loginData.auxCodeId ?? EMPTY_STRING,
            true
          ).channelStates;
          this.channelStates = {...seededChannelStates, ...this.channelStates};
        }
        // Shape the payload from the pinned version (the notification type), not from the
        // presence of a detail map: a V2 relogin without a detail map still reuses the
        // existing channel map and keeps channelStates/channelsMap (see AGENT-R-010).
        const stationReLoginData = {
          ...(this.routingSessionV2
            ? withPrimaryChannelState(loginData, this.channelStates)
            : loginData),
          ...(this.routingSessionV2
            ? {
                type: CC_EVENTS.AGENT_RELOGIN_SUCCESS,
                channelStates: {...this.channelStates},
                channelsMap,
              }
            : {}),
          mmProfile: {
            chat: channelsMap.chat?.length,
            email: channelsMap.email?.length,
            social: channelsMap.social?.length,
            telephony: channelsMap.telephony?.length,
          },
          notifsTrackingId: eventData.trackingId,
        };
        // @ts-ignore
        this.emit(AGENT_EVENTS.AGENT_RELOGIN_SUCCESS, stationReLoginData);
        break;
      }
      case CC_EVENTS.AGENT_STATE_CHANGE_SUCCESS:
        // @ts-ignore
        this.emit(AGENT_EVENTS.AGENT_STATE_CHANGE_SUCCESS, eventData.data);
        break;
      case CC_EVENTS.AGENT_STATE_CHANGE_FAILED:
        // @ts-ignore
        this.emit(AGENT_EVENTS.AGENT_STATE_CHANGE_FAILED, eventData.data);
        break;
      case AGENT_CHANNEL_EVENTS.AGENT_CHANNEL_STATE_CHANGED:
        this.handleChannelStateChanged(eventData);
        break;
      case AGENT_CHANNEL_EVENTS.AGENT_CHANNEL_STATE_CHANGE_FAILED:
        // A V1-pinned session ignores V2 channel notifications (as handleChannelStateChanged
        // does), and supervisor sessions also receive other agents' channel notifications.
        if (
          this.routingSessionV2 === false ||
          (eventData.data.agentId && eventData.data.agentId !== this.agentConfig?.agentId)
        ) {
          break;
        }
        // @ts-ignore
        this.emit(AGENT_EVENTS.AGENT_STATE_CHANGE_FAILED, {
          ...eventData.data,
          type: CC_EVENTS.AGENT_STATE_CHANGE_FAILED,
          notifsTrackingId: eventData.trackingId,
        });
        break;
      case CC_EVENTS.AGENT_STATION_LOGIN_FAILED:
        // @ts-ignore
        this.emit(AGENT_EVENTS.AGENT_STATION_LOGIN_FAILED, eventData.data);
        break;
      case CC_EVENTS.AGENT_LOGOUT_SUCCESS:
        if (
          !eventData.data.agentSessionId ||
          eventData.data.agentSessionId === this.currentAgentSessionId
        ) {
          this.updateWellnessSession();
          this.resetV2Session();
        }
        // @ts-ignore
        this.emit(AGENT_EVENTS.AGENT_LOGOUT_SUCCESS, eventData.data);
        break;
      case CC_EVENTS.AGENT_LOGOUT_FAILED:
        // @ts-ignore
        this.emit(AGENT_EVENTS.AGENT_LOGOUT_FAILED, eventData.data);
        break;
      case CC_EVENTS.AGENT_DN_REGISTERED:
        // @ts-ignore
        this.emit(AGENT_EVENTS.AGENT_DN_REGISTERED, eventData.data);
        break;
      default:
        break;
    }
  };

  /**
   * Checks whether Mobius/WebRTC registration should be skipped by config
   * @returns {boolean} True when browser WebRTC registration is disabled
   * @private
   */
  private isWebRTCRegistrationDisabled(): boolean {
    return this.$config?.disableWebRTCRegistration === true;
  }

  /**
   * Determines whether this local login should register a browser voice line.
   * @param {LoginOption} loginOption Login device selected for this station login
   * @returns {boolean} True when browser WebRTC registration is enabled
   * @private
   */
  private isBrowserVoiceRequired(loginOption: LoginOption): boolean {
    return (
      loginOption === LoginOption.BROWSER &&
      this.agentConfig?.webRtcEnabled === true &&
      !this.isWebRTCRegistrationDisabled()
    );
  }

  /**
   * Validates contact-center plugin configuration before service initialization
   * @private
   */
  private validatePluginConfig(): void {
    if (
      this.$config?.disableWebRTCRegistration === true &&
      this.$config?.allowMultiLogin === false
    ) {
      throw new Error(
        'Invalid Contact Center configuration: disableWebRTCRegistration cannot be true when allowMultiLogin is false. Enable allowMultiLogin or allow WebRTC registration so an SDK instance can receive Mobius/WebRTC task events.'
      );
    }
  }

  /**
   * Whether wxApp thick-client answer is enabled for this SDK instance.
   * @public
   */
  public isWxBetterTogetherEnabled(): boolean {
    return this.$config?.enableWxBetterTogether === true;
  }

  /**
   * Current station login option (Extension, Dial Number, or Browser/Desktop).
   * Prefer webCallingService — updated on every stationLogin before wxApp hooks run.
   * @private
   */
  private getCurrentStationLoginOption(): LoginOption | undefined {
    return this.webCallingService?.loginOption ?? this.agentConfig?.deviceType;
  }

  /**
   * wxApp thick-client answer is supported for Extension and Dial Number station login only —
   * not Browser/Desktop (WebRTC) login.
   * @private
   */
  private assertWxAppStationLoginSupportedForEnable(): void {
    const loginOption = this.getCurrentStationLoginOption();
    if (loginOption !== LoginOption.EXTENSION && loginOption !== LoginOption.AGENT_DN) {
      throw new Error(
        'setManageWebexCallingInWxcc requires EXTENSION or AGENT_DN station login. Complete station login before enabling.'
      );
    }
  }

  /**
   * Clears runtime wxApp config after logout/deregister so stale flags do not apply on relogin.
   * @private
   */
  private resetEnableWxBetterTogetherConfig(): void {
    if (this.$config) {
      this.$config.enableWxBetterTogether = false;
    }
    this.taskManager.applyEnableWxBetterTogether(false);
  }

  /**
   * Runtime enable/disable for wxApp Better Together (toast suppression + Mercury mute sync).
   *
   * **Phase 1 (WXCC-6026 / MMT): NOT part of the public host contract.**
   * Hosts must set `webexConfig.cc.enableWxBetterTogether` before `webex.init()` / `cc.register()`.
   * To change the flag after the SDK is initialized, re-init the SDK with the updated config.
   *
   * **Supported public read API:** {@link isWxBetterTogetherEnabled}.
   * **Supported telephony API:** unified `task.accept()`, `task.decline()`, `task.toggleMute()`,
   * `task.transmitDtmf()` — SDK routes wxApp calls internally when the init flag is active.
   *
   * **Production lifecycle does not call this method.** Station login, silent relogin, logout,
   * and deregister use {@link ensureWxAppPostStationLogin} and {@link teardownWxAppLocalState}
   * (usersub publish + Mercury subscribe/unsubscribe based on the init flag).
   *
   * This setter remains as a **private implementation** for Phase 2 runtime toggle and unit tests.
   * It updates `$config.enableWxBetterTogether`, TaskManager flags, cross-client usersub
   * (`answer-calls-on-wxcc`), and Mercury mute sync; rolls back config on publish/connect failure.
   *
   * @param enabled - `true` to enable wxApp answer + usersub suppression; `false` to disable and tear down.
   * @throws When enabling without login, on unsupported BROWSER station login, or when usersub/Mercury init fails.
   * @internal
   * @see enableWxBetterTogether (CCPluginConfig init flag)
   * @see ensureWxAppPostStationLogin
   * @see teardownWxAppLocalState
   */
  private async setManageWebexCallingInWxcc(enabled: boolean): Promise<void> {
    if (enabled && !this.$webex.internal.device?.userId) {
      throw new Error('Cannot publish answer-calls-on-wxcc: user is not logged in');
    }

    if (enabled) {
      this.assertWxAppStationLoginSupportedForEnable();
    }

    const previousEnabled = this.isWxBetterTogetherEnabled();

    if (this.$config) {
      this.$config.enableWxBetterTogether = enabled;
    }

    this.taskManager.applyEnableWxBetterTogether(enabled);

    let publishedEnable = false;

    try {
      if (enabled) {
        await this.ensureWxAppMercuryAndSubscribe();
        await this.publishAnswerOnWebexCrossClientState(true);
        publishedEnable = true;
        this.taskManager.syncWxAppMuteFromCallDetailsForAllTasks();
        this.taskManager.refreshWxAppOfferObservabilityForAllTasks();
      } else {
        await this.publishAnswerOnWebexCrossClientState(false);
        this.wxAppTelephonyMercurySync.unsubscribe();
        await this.releaseWxAppMercuryResources();
      }
    } catch (error) {
      if (publishedEnable) {
        await this.revertWxAppCrossClientPublish();
      } else if (enabled) {
        this.wxAppTelephonyMercurySync.unsubscribe();
        await this.releaseWxAppMercuryResources();
      }

      if (this.$config) {
        this.$config.enableWxBetterTogether = previousEnabled;
      }
      this.taskManager.applyEnableWxBetterTogether(previousEnabled);
      throw error;
    }
  }

  private getWxAppTelephonyTaskType(): 'Voice' | 'WebRTC' | 'unknown' {
    const loginOption = this.getCurrentStationLoginOption();

    if (loginOption === LoginOption.BROWSER) {
      return 'WebRTC';
    }

    if (loginOption === LoginOption.EXTENSION || loginOption === LoginOption.AGENT_DN) {
      return 'Voice';
    }

    return 'unknown';
  }

  private async ensureWxAppPostStationLogin(): Promise<void> {
    const loginOption = this.getCurrentStationLoginOption();
    const flagEnabled = this.isWxBetterTogetherEnabled();
    const telephonyTaskType = this.getWxAppTelephonyTaskType();

    if (loginOption === LoginOption.BROWSER) {
      if (flagEnabled) {
        logWxAppSessionReadiness({
          enableWxBetterTogether: true,
          loginOption,
          wxAppHooksApplied: false,
          usersubPublished: false,
          mercurySubscribed: false,
          telephonyTaskType,
          skipReason: 'unsupported_browser_login',
        });

        this.metricsManager.trackEvent(
          METRIC_EVENT_NAMES.WXAPP_SESSION_SKIPPED,
          {
            loginOption,
            enableWxBetterTogether: true,
            skipReason: 'unsupported_browser_login',
          },
          ['operational', 'behavioral']
        );
      }

      return;
    }

    let publishedEnable = false;
    let wxAppInitStage: 'mercury' | 'publish' = 'mercury';

    try {
      if (flagEnabled) {
        this.metricsManager.timeEvent([
          METRIC_EVENT_NAMES.WXAPP_SESSION_INIT_SUCCESS,
          METRIC_EVENT_NAMES.WXAPP_SESSION_INIT_FAILED,
        ]);

        await this.ensureWxAppMercuryAndSubscribe();
        wxAppInitStage = 'publish';
        await this.publishAnswerOnWebexCrossClientState(true);
        publishedEnable = true;
        this.taskManager.syncWxAppMuteFromCallDetailsForAllTasks();
        this.taskManager.refreshWxAppOfferObservabilityForAllTasks();

        const mercurySubscribed = this.wxAppTelephonyMercurySync.isSubscribed();
        const usersubPublished = this.webexCrossClientService.isAnswerCallsStateActive();

        logWxAppSessionReadiness({
          enableWxBetterTogether: true,
          loginOption,
          wxAppHooksApplied: true,
          usersubPublished,
          mercurySubscribed,
          telephonyTaskType,
        });

        const sessionInitReady = mercurySubscribed && usersubPublished;

        if (sessionInitReady) {
          this.metricsManager.trackEvent(
            METRIC_EVENT_NAMES.WXAPP_SESSION_INIT_SUCCESS,
            {
              loginOption,
              enableWxBetterTogether: true,
              usersubPublished,
              mercurySubscribed,
              telephonyTaskType,
            },
            ['operational', 'behavioral']
          );
        } else {
          this.metricsManager.trackEvent(
            METRIC_EVENT_NAMES.WXAPP_SESSION_INIT_FAILED,
            {
              loginOption,
              enableWxBetterTogether: true,
              usersubPublished,
              mercurySubscribed,
              telephonyTaskType,
              skipReason: !usersubPublished ? 'usersub_not_published' : 'mercury_not_subscribed',
            },
            ['operational', 'behavioral']
          );
        }
      } else {
        await this.ensureWxAppDeviceRegistered();
        await this.publishAnswerOnWebexCrossClientState(false, {force: true});
        this.webexCrossClientService.teardown();
        this.wxAppTelephonyMercurySync.unsubscribe();
        await this.releaseWxAppMercuryResources();

        logWxAppSessionReadiness({
          enableWxBetterTogether: false,
          loginOption,
          wxAppHooksApplied: true,
          usersubPublished: false,
          mercurySubscribed: false,
          telephonyTaskType,
          skipReason: 'flag_disabled',
        });

        this.metricsManager.trackEvent(
          METRIC_EVENT_NAMES.WXAPP_SESSION_SKIPPED,
          {loginOption, enableWxBetterTogether: false, skipReason: 'flag_disabled'},
          ['operational', 'behavioral']
        );
      }
    } catch (error) {
      LoggerProxy.error(`Failed to initialize wxApp post-station-login: ${error}`, {
        module: CC_FILE,
        method: METHODS.STATION_LOGIN,
      });

      if (flagEnabled) {
        const sessionInitFailureReason =
          wxAppInitStage === 'mercury' ? 'mercury_subscribe_failed' : 'publish_failed';

        this.metricsManager.trackEvent(
          METRIC_EVENT_NAMES.WXAPP_SESSION_INIT_FAILED,
          {
            loginOption,
            enableWxBetterTogether: true,
            usersubPublished: this.webexCrossClientService.isAnswerCallsStateActive(),
            mercurySubscribed: this.wxAppTelephonyMercurySync.isSubscribed(),
            telephonyTaskType,
            skipReason: sessionInitFailureReason,
            error: error instanceof Error ? error.toString() : String(error),
          },
          ['operational', 'behavioral']
        );

        logWxAppSessionReadiness({
          enableWxBetterTogether: true,
          loginOption,
          wxAppHooksApplied: false,
          usersubPublished: this.webexCrossClientService.isAnswerCallsStateActive(),
          mercurySubscribed: this.wxAppTelephonyMercurySync.isSubscribed(),
          telephonyTaskType,
          skipReason: sessionInitFailureReason,
        });

        if (publishedEnable) {
          await this.revertWxAppCrossClientPublish();
        } else {
          this.wxAppTelephonyMercurySync.unsubscribe();
          await this.releaseWxAppMercuryResources();
        }
        this.resetEnableWxBetterTogetherConfig();
      } else {
        this.scheduleForcedFalsePublishRetry();
      }
    }
  }

  private clearWxAppFalsePublishRetryTimer(): void {
    if (this.wxAppFalsePublishRetryTimer) {
      clearTimeout(this.wxAppFalsePublishRetryTimer);
      this.wxAppFalsePublishRetryTimer = undefined;
    }
  }

  private scheduleForcedFalsePublishRetry(retryAttempt = 0): void {
    this.scheduleFalsePublishRetry(retryAttempt, {requireDisabled: true});
  }

  /**
   * Retries compensating false publish after rollback failure, regardless of enabled flag.
   * @private
   */
  private scheduleCompensatingFalsePublishRetry(retryAttempt = 0): void {
    this.scheduleFalsePublishRetry(retryAttempt);
  }

  private scheduleFalsePublishRetry(
    retryAttempt = 0,
    options: {requireDisabled?: boolean} = {}
  ): void {
    if (retryAttempt >= ContactCenter.WXAPP_FALSE_PUBLISH_MAX_RETRIES) {
      return;
    }

    if (options?.requireDisabled && this.isWxBetterTogetherEnabled()) {
      return;
    }

    this.clearWxAppFalsePublishRetryTimer();

    this.wxAppFalsePublishRetryTimer = setTimeout(async () => {
      this.wxAppFalsePublishRetryTimer = undefined;

      if (options?.requireDisabled && this.isWxBetterTogetherEnabled()) {
        return;
      }

      if (
        !options?.requireDisabled &&
        this.isWxBetterTogetherEnabled() &&
        this.webexCrossClientService.isAnswerCallsStateActive()
      ) {
        return;
      }

      try {
        await this.ensureWxAppDeviceRegistered();
        await this.publishAnswerOnWebexCrossClientState(false, {force: true});
        this.webexCrossClientService.teardown();
        this.wxAppTelephonyMercurySync.unsubscribe();
        await this.releaseWxAppMercuryResources();
      } catch (retryError) {
        LoggerProxy.error(
          `Failed to retry forced answer-calls-on-wxcc false publish: ${retryError}`,
          {
            module: CC_FILE,
            method: METHODS.SET_MANAGE_WEBEX_CALLING_IN_WXCC,
          }
        );
        this.scheduleFalsePublishRetry(retryAttempt + 1, options);
      }
    }, ContactCenter.WXAPP_FALSE_PUBLISH_RETRY_DELAY_MS);
  }

  /**
   * Best-effort rollback when usersub true was published but wxApp setup did not complete.
   * @private
   */
  private async revertWxAppCrossClientPublish(): Promise<void> {
    try {
      await this.publishAnswerOnWebexCrossClientState(false, {force: true});
    } catch (error) {
      LoggerProxy.error(
        `Failed to publish compensating answer-calls-on-wxcc false during wxApp rollback: ${error}`,
        {
          module: CC_FILE,
          method: METHODS.SET_MANAGE_WEBEX_CALLING_IN_WXCC,
        }
      );
      this.scheduleCompensatingFalsePublishRetry();
    }

    this.webexCrossClientService.teardown();
    this.wxAppTelephonyMercurySync.unsubscribe();
    await this.releaseWxAppMercuryResources();
  }

  private async ensureWxAppDeviceRegistered(): Promise<void> {
    const device = this.$webex.internal.device;

    if (device && !device.registered && device.register) {
      await device.register();
      this.wxAppDeviceRegisteredByCc = true;
      LoggerProxy.log('WxApp: device registered for cross-client publish', {
        module: CC_FILE,
        method: METHODS.ENSURE_WXAPP_MERCURY_CONNECTED,
      });
    }
  }

  private async ensureWxAppMercuryConnected(): Promise<void> {
    const mercury = this.$webex.internal.mercury;

    await this.ensureWxAppDeviceRegistered();

    if (mercury && !mercury.connected) {
      await mercury.connect();
      this.wxAppMercuryConnectedByCc = true;
      LoggerProxy.log('WxApp mute sync: mercury connected', {
        module: CC_FILE,
        method: METHODS.ENSURE_WXAPP_MERCURY_CONNECTED,
      });
    }
  }

  /**
   * Disconnects Mercury and unregisters the device when wxApp mute sync opened them.
   * @private
   */
  private async releaseWxAppMercuryResources(): Promise<void> {
    const mercury = this.$webex.internal.mercury;
    const device = this.$webex.internal.device;

    if (this.wxAppMercuryConnectedByCc && mercury?.connected) {
      try {
        await mercury.disconnect();
        this.wxAppMercuryConnectedByCc = false;
        LoggerProxy.log('WxApp mute sync: mercury disconnected', {
          module: CC_FILE,
          method: METHODS.ENSURE_WXAPP_MERCURY_CONNECTED,
        });
      } catch (error) {
        LoggerProxy.error(`Failed to disconnect wxApp Mercury: ${error}`, {
          module: CC_FILE,
          method: METHODS.ENSURE_WXAPP_MERCURY_CONNECTED,
        });
      }
    }

    if (this.wxAppDeviceRegisteredByCc && device?.registered && device.unregister) {
      try {
        // @ts-ignore
        await device.unregister();
        this.wxAppDeviceRegisteredByCc = false;
        LoggerProxy.log('WxApp mute sync: device unregistered', {
          module: CC_FILE,
          method: METHODS.ENSURE_WXAPP_MERCURY_CONNECTED,
        });
      } catch (error) {
        LoggerProxy.error(`Failed to unregister wxApp device: ${error}`, {
          module: CC_FILE,
          method: METHODS.ENSURE_WXAPP_MERCURY_CONNECTED,
        });
      }
    } else if (this.wxAppDeviceRegisteredByCc) {
      this.wxAppDeviceRegisteredByCc = false;
    }
  }

  /**
   * Clears wxApp runtime state and feature-owned resources. Publish failures are logged;
   * optional rethrow for deregister when callers need to surface usersub errors.
   * @private
   */
  private async teardownWxAppLocalState(options?: {
    rethrowPublishError?: boolean;
    clearInitFlag?: boolean;
  }): Promise<{publishError?: unknown}> {
    this.clearWxAppFalsePublishRetryTimer();
    let publishError: unknown;

    try {
      const shouldForceFalsePublish =
        this.isWxBetterTogetherEnabled() || this.webexCrossClientService.isAnswerCallsStateActive();

      await this.publishAnswerOnWebexCrossClientState(false, {
        force: shouldForceFalsePublish,
      });
    } catch (error) {
      publishError = error;
      LoggerProxy.error(
        `Failed to publish answer-calls-on-wxcc false during wxApp teardown: ${error}`,
        {
          module: CC_FILE,
          method: METHODS.SET_MANAGE_WEBEX_CALLING_IN_WXCC,
        }
      );
    }

    this.webexCrossClientService.teardown();
    this.wxAppTelephonyMercurySync.unsubscribe();
    await this.releaseWxAppMercuryResources();

    if (options?.clearInitFlag) {
      this.resetEnableWxBetterTogetherConfig();
    }

    if (publishError) {
      this.scheduleCompensatingFalsePublishRetry();
    }

    if (options?.rethrowPublishError && publishError) {
      throw publishError;
    }

    return {publishError: publishError ?? undefined};
  }

  private async ensureWxAppMercuryAndSubscribe(): Promise<void> {
    if (!this.isWxBetterTogetherEnabled()) {
      return;
    }

    if (this.getCurrentStationLoginOption() === LoginOption.BROWSER) {
      return;
    }

    const agentId = this.agentConfig?.agentId;
    if (!agentId) {
      LoggerProxy.error('Cannot subscribe wxApp mute sync: agentId unavailable', {
        module: CC_FILE,
        method: METHODS.SYNC_WXAPP_MUTE_FROM_MERCURY,
      });

      this.metricsManager.trackEvent(
        METRIC_EVENT_NAMES.WXAPP_MERCURY_SUBSCRIBE_FAILED,
        {error: 'agentId unavailable', mercurySubscribed: false},
        ['operational', 'behavioral']
      );

      return;
    }

    try {
      await this.ensureWxAppMercuryConnected();
      this.wxAppTelephonyMercurySync.subscribe(agentId, (callId, muted) => {
        this.taskManager.applyWxAppMuteStateFromSync(callId, muted);
      });
    } catch (error) {
      LoggerProxy.error(`Failed to ensure wxApp Mercury mute sync: ${error}`, {
        module: CC_FILE,
        method: METHODS.SYNC_WXAPP_MUTE_FROM_MERCURY,
      });
      this.metricsManager.trackEvent(
        METRIC_EVENT_NAMES.WXAPP_MERCURY_SUBSCRIBE_FAILED,
        {
          error: error instanceof Error ? error.toString() : String(error),
          mercurySubscribed: false,
        },
        ['operational', 'behavioral']
      );
      this.wxAppTelephonyMercurySync.unsubscribe();
      await this.releaseWxAppMercuryResources();
      throw error;
    }
  }

  private async publishAnswerOnWebexCrossClientState(
    enable: boolean,
    options?: {force?: boolean}
  ): Promise<void> {
    if (enable && !this.isWxBetterTogetherEnabled()) {
      return;
    }

    if (!enable && !options?.force && !this.webexCrossClientService.isAnswerCallsStateActive()) {
      return;
    }

    const userId = this.$webex.internal.device?.userId;
    if (!userId) {
      if (enable && this.isWxBetterTogetherEnabled()) {
        this.metricsManager.trackEvent(
          METRIC_EVENT_NAMES.WXAPP_USERSUB_PUBLISH_FAILED,
          {
            enableWxBetterTogether: true,
            usersubPublished: this.webexCrossClientService.isAnswerCallsStateActive(),
            skipReason: 'user_id_unavailable',
            error: 'User ID is unavailable for cross-client publish',
          },
          ['operational', 'behavioral']
        );
      }

      return;
    }

    await this.webexCrossClientService.setManageWebexCallingInWxcc(enable, {
      userId,
      trackPublishMetrics: true,
    });

    if (enable) {
      this.clearWxAppFalsePublishRetryTimer();
    }
  }

  /**
   * Initializes event listeners for the Contact Center service
   * Sets up handlers for connection state changes and other core events
   * @private
   */
  private setupEventListeners() {
    this.services.rtdWebSocketManager.on('socketClose', this.handleRTDWebsocketClose);
    this.services.connectionService.on('connectionLost', this.handleConnectionLost);
    this.services.connectionService.on(RECOVERY_EVENTS.STARTED, this.prepareRegionRecovery);
    this.services.connectionService.on(
      RECOVERY_EVENTS.SESSION_RESTORE_REQUIRED,
      this.handleSessionRestoreRequired
    );
    this.services.connectionService.on(
      RECOVERY_EVENTS.STATE_CHANGED,
      this.handleRecoveryStateChange
    );
    this.incomingTaskListener();
  }

  private removeEventListeners(): void {
    this.taskManager.off(TASK_EVENTS.TASK_INCOMING, this.handleIncomingTask);
    this.taskManager.off(TASK_EVENTS.TASK_HYDRATE, this.handleTaskHydrate);
    this.taskManager.off(TASK_EVENTS.TASK_MULTI_LOGIN_HYDRATE, this.handleTaskMultiLoginHydrate);
    this.taskManager.off(TASK_EVENTS.TASK_MERGED, this.handleTaskMerged);
    this.taskManager.off(
      TASK_EVENTS.TASK_CAMPAIGN_PREVIEW_RESERVATION,
      this.handleCampaignPreviewReservation
    );
    this.taskManager.unregisterIncomingCallEvent();

    this.services.webSocketManager.off('message', this.handleWebsocketMessage);
    this.services.rtdWebSocketManager.off('socketClose', this.handleRTDWebsocketClose);
    this.services.connectionService.off('connectionLost', this.handleConnectionLost);
    this.services.connectionService.off(RECOVERY_EVENTS.STARTED, this.prepareRegionRecovery);
    this.services.connectionService.off(
      RECOVERY_EVENTS.SESSION_RESTORE_REQUIRED,
      this.handleSessionRestoreRequired
    );
    this.services.connectionService.off(
      RECOVERY_EVENTS.STATE_CHANGED,
      this.handleRecoveryStateChange
    );
  }

  private prepareRegionRecovery = (): void => {
    this.cancelAutoAvailable();
    if (this.agentConfig?.isAgentLoggedIn) {
      this.pauseRtd();
      this.taskManager.invalidateRegionalTasks();
    }
  };

  private handleRecoveryStateChange = (state: RegionRecoveryState): void => {
    // @ts-ignore
    this.trigger(REGION_RECOVERY_EVENTS.STATE_CHANGE, state);
  };

  private handleSessionRestoreRequired = async (request: SessionRestoreRequest): Promise<void> => {
    const connection = this.services.connectionService;
    try {
      const state = await this.silentRelogin('region-switch');
      if (connection.sessionRestored(request, state)) {
        this.initializeRTDWebSocket();
        this.requestAutoAvailable();
      }
    } catch (error) {
      connection.sessionRestoreFailed(request, error);
    }
  };

  private cancelAutoAvailable(): void {
    if (!this.pendingAutoAvailable) return;
    this.pendingAutoAvailable = false;
    const state = this.services.connectionService.getRecoveryState();
    if (state?.status === 'ready')
      this.services.connectionService.publishRegionState({...state, autoAvailable: 'cancelled'});
  }

  private async requestAutoAvailable(): Promise<void> {
    const connection = this.services.connectionService;
    const state = connection.getRecoveryState();
    const channelType = this.usesV2Session()
      ? (Object.keys(this.channelStates) as ChannelType[]).filter(
          (channel) => this.channelStates[channel]?.stateChangeReason === WSS_DISCONNECT_REASON
        )
      : undefined;
    if (
      !this.pendingAutoAvailable ||
      state?.status !== 'ready' ||
      ((!channelType || channelType.includes('telephony')) &&
        this.webCallingService.isBrowserVoiceRequired() &&
        !this.webCallingService.isVoiceReady())
    )
      return;
    if (channelType?.length === 0) {
      this.cancelAutoAvailable();

      return;
    }
    this.pendingAutoAvailable = false;
    connection.publishRegionState({...state, autoAvailable: 'requesting'});
    const startedAt = Date.now();
    let outcome: 'succeeded' | 'failed' = 'succeeded';
    try {
      const result = (await this.setAgentState({
        state: AGENT_STATE_AVAILABLE,
        auxCodeId: AGENT_STATE_AVAILABLE_ID,
        lastStateChangeReason: WSS_DISCONNECT_REASON,
        ...(channelType ? {agentId: this.agentConfig.agentId, channelType} : {}),
      })) as StateChangeSuccess;
      Object.assign(this.agentConfig, {
        lastStateAuxCodeId: AGENT_STATE_AVAILABLE_ID,
        lastStateChangeTimestamp: result.data.lastStateChangeTimestamp,
        lastIdleCodeChangeTimestamp: result.data.lastIdleCodeChangeTimestamp ?? undefined,
      });
    } catch {
      outcome = 'failed';
    }
    connection.recordRecoveryDiagnostic('auto-available', outcome, 1, startedAt);
    connection.publishRegionState({...connection.getRecoveryState(), autoAvailable: outcome});
  }

  /**
   * Returns the connection configuration
   * @returns {SubscribeRequest} Connection configuration
   * @private
   */
  private getConnectionConfig(): SubscribeRequest {
    return {
      force: this.$config?.force ?? true,
      isKeepAliveEnabled: this.$config?.isKeepAliveEnabled ?? false,
      clientType: this.$config?.clientType ?? 'WebexCCSDK',
      allowMultiLogin: this.$config?.allowMultiLogin ?? true,
    };
  }

  /**
   * Handles connection lost events and reconnection attempts
   * @param {ConnectionLostDetails} msg Connection lost details
   * @private
   */
  private handleConnectionLost = async (msg: ConnectionLostDetails): Promise<void> => {
    if (msg.isConnectionLost) {
      this.cancelAutoAvailable();
      // TODO: Emit an event saying connection is lost
      LoggerProxy.log('event=handleConnectionLost | Connection lost', {
        module: CC_FILE,
        method: METHODS.HANDLE_CONNECTION_LOST,
      });
    } else if (msg.isSocketReconnected) {
      // TODO: Emit an event saying connection is re-estabilished
      LoggerProxy.log(
        'event=handleConnectionReconnect | Connection reconnected attempting to request silent relogin',
        {module: CC_FILE, method: METHODS.HANDLE_CONNECTION_LOST}
      );
      const connection = this.services.connectionService;
      if (
        this.$config?.allowAutomatedRelogin &&
        this.agentConfig?.isAgentLoggedIn !== false &&
        connection.getRecoveryState()?.status !== 'stationLoginRequired'
      ) {
        try {
          await this.silentRelogin();
          this.initializeRTDWebSocket();
        } catch (error) {
          const failure = normalizeRecoveryFailure(error);
          if (
            failure.status === 401 ||
            failure.status === 403 ||
            connection.getRecoveryState()?.status === 'recovering'
          )
            connection.handleReconnectFailed(error);
        }
      } else if (connection.getRecoveryState()?.status === 'recovering') {
        connection.publishRegionState({
          status: 'stationLoginRequired',
          reason: this.$config?.allowAutomatedRelogin
            ? 'session-restore-failed'
            : 'automatic-relogin-disabled',
        });
        this.initializeRTDWebSocket();
      }
    }
  };

  /**
   * V2: maps one `AgentChannelStateChanged` notification to the V1 `StateChangeSuccess` data
   * shape, lifting the nested `agentChannelStateDetail` and attaching the channel-states snapshot.
   * @private
   */
  private buildV1StateChange(
    eventData: ChannelStateChangeSuccess,
    channelStates: ChannelStates
  ): StateChangeSuccess['data'] {
    const {agentChannelStateDetail: rawDetail, ...rest} = eventData.data;
    // One channel object feeds both views. The flat V1 fields below are that object's
    // released names, and channelStates[channelType] is the same object.
    const detail = {
      ...rawDetail,
      auxCodeId: rawDetail.auxCodeId ?? EMPTY_STRING,
      stateChangeReason: rawDetail.stateChangeReason ?? EMPTY_STRING,
    };

    return {
      ...rest,
      type: CC_EVENTS.AGENT_STATE_CHANGE_SUCCESS,
      subStatus: (detail.agentState ?? rest.subStatus) as StateChangeSuccess['data']['subStatus'],
      auxCodeId: detail.auxCodeId,
      lastStateChangeTimestamp: detail.stateChangeTimestamp,
      lastIdleCodeChangeTimestamp: detail.lastIdleCodeChangeTimestamp,
      lastStateChangeReason: detail.stateChangeReason,
      channelStates: {...channelStates, [rest.channelType]: detail},
      notifsTrackingId: eventData.trackingId,
    } as StateChangeSuccess['data'];
  }

  /**
   * V2: handles one channel notification. Updates the channel map and emits
   * `agent:stateChangeSuccess`. Each channel notification is emitted independently; the
   * `setAgentState` request promise is settled by the AQM layer on the first notification.
   * @private
   */
  private handleChannelStateChanged(eventData: ChannelStateChangeSuccess): void {
    const {data} = eventData;
    // Supervisor sessions also receive other agents' channel notifications.
    // A V1 pin ignores channel notifications, matching desktop's session pin.
    if (data.agentId !== this.agentConfig?.agentId || this.routingSessionV2 === false) {
      return;
    }
    const stateChange = this.buildV1StateChange(eventData, this.channelStates);
    this.channelStates = stateChange.channelStates ?? this.channelStates;
    // @ts-ignore
    this.emit(AGENT_EVENTS.AGENT_STATE_CHANGE_SUCCESS, stateChange);
  }

  private async restoreStationSession(
    regional: boolean
  ): Promise<ReloginSuccess | StationLoginSuccess | undefined> {
    const connection = this.services.connectionService;
    const profile = this.agentConfig;
    const canRestoreStation = Boolean(
      profile?.isAgentLoggedIn &&
        profile.currentTeamId &&
        profile.deviceType &&
        (profile.deviceType === LoginOption.BROWSER || profile.dn)
    );
    let stage: 'reload' | 'fallback' | 'post1035' = 'reload';
    let reloads = 0;
    let response: ReloginSuccess | StationLoginSuccess;
    const manager = this.services.webSocketManager;
    while (!regional || manager.hasUsableSocket()) {
      const diagnosticStage = stage === 'fallback' ? 'fallback-login' : 'reload';
      const attempt = stage === 'fallback' ? 1 : reloads + 1;
      const startedAt = Date.now();
      try {
        if (stage === 'reload') reloads += 1;
        if (stage === 'fallback') {
          if (!canRestoreStation) break;
          // eslint-disable-next-line no-await-in-loop -- A fallback is dispatched at most once.
          response = await this.stationLoginInternal({
            teamId: profile.currentTeamId,
            loginOption: profile.deviceType,
            dialNumber: profile.dn,
          });
        } else {
          // eslint-disable-next-line no-await-in-loop -- Reloads use a bounded serial budget.
          const reloaded = await this.services.agent.reload({
            useV2: this.usesV2Session(),
          });
          const data = reloaded.data as ReloginSuccess['data'];
          // Use the version from the notification that actually resolved the reload, not the
          // pin: the backend may answer either URL with either relogin type, and reading the
          // response keeps normalization correct without relying on the pin being set first.
          const reloadedV2 =
            reloaded.data.type === AGENT_CHANNEL_EVENTS.AGENT_CHANNEL_RELOGIN_SUCCESS;
          response = {
            ...reloaded,
            data: reloadedV2 ? withPrimaryChannelState(data, this.channelStates) : data,
          };
        }
        if (regional)
          connection.recordRecoveryDiagnostic(diagnosticStage, 'succeeded', attempt, startedAt);
        break;
      } catch (error) {
        if (regional && !manager.hasUsableSocket())
          throw createRegionRecoveryError('RECOVERY_INTERRUPTED');
        const failure = normalizeRecoveryFailure(error);
        const category = getStationRecoveryFailureCategory(failure);
        if (!regional && stage === 'reload' && (category !== 'fallback' || !canRestoreStation))
          throw error;
        const retryDelay =
          regional && stage === 'reload' && category === 'transient'
            ? STATION_RELOAD_RETRY_DELAYS_MS[reloads - 1]
            : undefined;
        const retrying =
          category !== 'auth' &&
          (stage === 'reload' || (stage === 'fallback' && category === 'exists'));
        if (regional)
          connection.recordRecoveryDiagnostic(
            diagnosticStage,
            retrying ? 'retrying' : 'failed',
            attempt,
            startedAt,
            failure
          );
        if (category === 'auth') throw error;
        if (!retrying) break;
        if (stage === 'fallback') stage = 'post1035';
        else if (retryDelay === undefined) stage = 'fallback';
        if (retryDelay !== undefined) {
          // eslint-disable-next-line no-await-in-loop -- Station retries are serial.
          await new Promise<void>((resolve) => {
            setTimeout(resolve, retryDelay);
          });
        }
      }
    }
    if (!response) return undefined;
    const {data} = response;
    this.updateWellnessSession(data.agentSessionId);
    Object.assign(this.agentConfig, {
      currentTeamId: data.teamId || profile.currentTeamId,
      lastStateAuxCodeId: data.auxCodeId,
      lastStateChangeTimestamp: data.lastStateChangeTimestamp,
      lastIdleCodeChangeTimestamp: data.lastIdleCodeChangeTimestamp ?? undefined,
      isAgentLoggedIn: true,
    });
    let loginOption = profile.deviceType;
    let dialNumber = profile.dn;
    if (data.type !== CC_EVENTS.AGENT_STATION_LOGIN_SUCCESS) {
      loginOption = data.deviceType as LoginOption;
      dialNumber = data.dn || data.dialNumber;
      if (!loginOption) {
        if (data.isExtension === true) loginOption = LoginOption.EXTENSION;
        else if (dialNumber === `${WEB_RTC_PREFIX}${data.agentId}`)
          loginOption = LoginOption.BROWSER;
        else if (dialNumber && data.isExtension === false) loginOption = LoginOption.AGENT_DN;
        else loginOption = profile.deviceType;
      }
      if (!dialNumber && profile.deviceType === loginOption) dialNumber = profile.dn;
    }
    if (loginOption) {
      this.configureStationCalling(loginOption);
      this.agentConfig.deviceType = loginOption;
      if (loginOption !== LoginOption.BROWSER) {
        this.agentConfig.defaultDn = dialNumber;
        this.agentConfig.dn = dialNumber;
      }
      if (loginOption === LoginOption.BROWSER && (regional || stage !== 'reload'))
        this.webCallingService.ensureWebCallingLine();
      else await this.handleDeviceType(loginOption);
    }
    await this.ensureWxAppPostStationLogin();

    return response;
  }

  /** Restores station state for registration, ordinary reconnect, or regional recovery. */
  private async silentRelogin(
    context: 'initial-login' | 'reconnect' | 'region-switch' = 'reconnect'
  ): Promise<RegionRecoveryState> {
    const regional = context === 'region-switch';
    if (regional && !this.agentConfig?.isAgentLoggedIn)
      return {status: 'stationLoginRequired', reason: 'region-switch'};
    if (regional && !this.$config?.allowAutomatedRelogin)
      return {status: 'stationLoginRequired', reason: 'automatic-relogin-disabled'};
    LoggerProxy.log('Starting silent relogin process', {
      module: CC_FILE,
      method: METHODS.SILENT_RELOGIN,
    });

    try {
      const reLoginResponse = await this.restoreStationSession(
        regional || this.services.connectionService.getRecoveryState()?.status === 'recovering'
      );
      if (!reLoginResponse) {
        const state: RegionRecoveryState = {
          status: 'stationLoginRequired',
          reason: 'session-restore-failed',
        };
        if (!regional) this.services.connectionService.publishRegionState(state);

        return state;
      }

      const {data} = reLoginResponse;
      const state: RegionRecoveryState = {
        status: 'ready',
        reason: context,
      };

      if (
        this.usesV2Session()
          ? Object.values(this.channelStates).some(
              (channel) => channel.stateChangeReason === WSS_DISCONNECT_REASON
            )
          : data.type === CC_EVENTS.AGENT_RELOGIN_SUCCESS &&
            data.lastStateChangeReason === WSS_DISCONNECT_REASON
      ) {
        this.pendingAutoAvailable = true;
        state.autoAvailable =
          (!this.usesV2Session() ||
            this.channelStates.telephony?.stateChangeReason === WSS_DISCONNECT_REASON) &&
          this.webCallingService.isBrowserVoiceRequired() &&
          !this.webCallingService.isVoiceReady()
            ? 'waitingForVoice'
            : 'requesting';
      }
      if (!regional) {
        this.services.connectionService.publishRegionState(state);
        await this.requestAutoAvailable();
      }

      LoggerProxy.log(
        `Silent relogin process completed successfully with login Option: ${this.agentConfig.deviceType} teamId: ${reLoginResponse.data.teamId}`,
        {
          module: CC_FILE,
          method: METHODS.SILENT_RELOGIN,
          trackingId: reLoginResponse.trackingId,
        }
      );

      return state;
    } catch (error) {
      if (regional) throw error;
      const {reason, error: detailedError} = getErrorDetails(
        error,
        METHODS.SILENT_RELOGIN,
        CC_FILE
      );
      if (reason === 'AGENT_NOT_FOUND') {
        LoggerProxy.log('Agent not found during relogin, handling silently', {
          module: CC_FILE,
          method: METHODS.SILENT_RELOGIN,
        });

        return {status: 'stationLoginRequired', reason: 'session-restore-failed'};
      }
      // Keep the structured HTTP classification across the public Error translation.
      const {status} = normalizeRecoveryFailure(error);
      if (status !== undefined) Object.assign(detailedError, {statusCode: status});
      throw detailedError;
    }
  }

  /**
   * Handles device type specific configuration and setup
   * Registers browser Calling when needed for the selected device type
   * @param {LoginOption} deviceType The type of device being used for login
   * @returns {Promise<void>}
   * @private
   */
  private async handleDeviceType(deviceType: LoginOption): Promise<void> {
    switch (deviceType) {
      case LoginOption.BROWSER:
        if (this.isWebRTCRegistrationDisabled()) {
          LoggerProxy.info(
            'Skipping web calling line registration because disableWebRTCRegistration is enabled',
            {
              module: CC_FILE,
              method: METHODS.HANDLE_DEVICE_TYPE,
            }
          );
          break;
        }
        try {
          await this.webCallingService.registerWebCallingLine();
        } catch (error) {
          LoggerProxy.error(`Error registering web calling line: ${error}`, {
            module: CC_FILE,
            method: METHODS.HANDLE_DEVICE_TYPE,
          });
          throw error;
        }
        break;
      case LoginOption.AGENT_DN:
      case LoginOption.EXTENSION:
        break;
      default:
        LoggerProxy.error(`Unsupported device type: ${deviceType}`, {
          module: CC_FILE,
          method: METHODS.HANDLE_DEVICE_TYPE,
        });
        throw new Error(`Unsupported device type: ${deviceType}`);
    }
  }

  /**
   * Makes an outbound call to a specified phone number.
   *
   * @param {string} destination - The phone number to dial (e.g., '+1234567890').
   * @param {string} origin - The contact center number that will be used while making a call to the customer.
   * Should include country code and be in E.164 format.
   * @returns {Promise<TaskResponse>} Resolves with the task response containing:
   *   - interactionId: Unique identifier for the outbound call
   *   - taskId: Identifier for the task instance
   *   - data: Task details including state, queue info, and media properties
   * @throws {Error} If the outdial operation fails:
   *   - "Agent not configured for outbound calls" if isOutboundEnabledForAgent is false
   *   - "Invalid phone number format" if destination is not in E.164 format
   *   - "Agent not in Available state" if agent's state is not Available
   * @public
   * @example
   * ```typescript
   * // Initialize and prepare agent
   * const cc = webex.cc;
   * await cc.register();
   * await cc.stationLogin({
   *   teamId: 'team123',
   *   loginOption: 'BROWSER'
   * });
   *
   * // Set Available state before outbound call
   * await cc.setAgentState({
   *   state: 'Available',
   *   auxCodeId: '0'
   * });
   *
   * // Make outbound call with full error handling
   * try {
   *   // Verify agent is properly configured for outdial
   *   if (!cc.agentConfig.isOutboundEnabledForAgent) {
   *     throw new Error('Agent not configured for outbound calls');
   *   }
   *
   *   // Start the outbound call
   *   const destination = '+1234567890';
   *   const task = await cc.startOutdial(destination, origin);
   *
   *   // Listen for all relevant task events
   *   task.on('task:ringing', () => {
   *     console.log('Call is ringing');
   *     updateCallStatus('Ringing...');
   *   });
   *
   *   task.on('task:established', () => {
   *     console.log('Call connected');
   *     updateCallStatus('Connected');
   *     enableCallControls(); // Show mute, hold, transfer buttons
   *   });
   *
   *   task.on('task:hold', () => {
   *     console.log('Call placed on hold');
   *     updateCallStatus('On Hold');
   *   });
   *
   *   task.on('task:error', (error) => {
   *     console.error('Call error:', error);
   *     updateCallStatus('Error');
   *     showErrorDialog(error.message);
   *   });
   *
   *   task.on('task:ended', () => {
   *     console.log('Call ended');
   *     updateCallStatus('Call Ended');
   *     resetCallControls();
   *
   *     // Handle wrap-up if required
   *     if (task.data.wrapUpRequired) {
   *       showWrapupForm();
   *     }
   *   });
   *
   *   // Example call control usage
   *   function handleMuteToggle() {
   *     await task.toggleMute();
   *   }
   *
   *   function handleHoldToggle() {
   *     if (task.data.isOnHold) {
   *       await task.resume();
   *     } else {
   *       await task.hold();
   *     }
   *   }
   *
   *   async function handleTransfer() {
   *     // Get available queues for transfer
   *     const queues = await cc.getQueues();
   *
   *     // Transfer to first available queue
   *     if (queues.length > 0) {
   *       await task.transfer({
   *         to: queues[0].queueId,
   *         destinationType: 'QUEUE'
   *       });
   *     }
   *   }
   *
   * } catch (error) {
   *   console.error('Outdial failed:', error);
   *   showErrorNotification('Failed to place call: ' + error.message);
   * }
   * ```
   */
  public async startOutdial(destination: string, origin: string): Promise<TaskResponse> {
    LoggerProxy.info('Starting outbound dial', {
      module: CC_FILE,
      method: METHODS.START_OUTDIAL,
    });
    try {
      this.metricsManager.timeEvent([
        METRIC_EVENT_NAMES.TASK_OUTDIAL_SUCCESS,
        METRIC_EVENT_NAMES.TASK_OUTDIAL_FAILED,
      ]);

      // Construct the outdial payload.
      const outDialPayload: DialerPayload = {
        destination,
        origin,
        entryPointId: this.agentConfig.outDialEp,
        direction: OUTDIAL_DIRECTION,
        attributes: ATTRIBUTES,
        mediaType: OUTDIAL_MEDIA_TYPE,
        outboundType: OUTBOUND_TYPE,
      };

      const result = await this.services.dialer.startOutdial({data: outDialPayload});

      this.metricsManager.trackEvent(
        METRIC_EVENT_NAMES.TASK_OUTDIAL_SUCCESS,
        {
          ...MetricsManager.getCommonTrackingFieldForAQMResponse(result),
          destination,
          origin,
          mediaType: OUTDIAL_MEDIA_TYPE,
        },
        ['behavioral', 'business', 'operational']
      );

      LoggerProxy.log(`Outbound dial completed successfully`, {
        module: CC_FILE,
        method: METHODS.START_OUTDIAL,
        trackingId: result.trackingId,
        interactionId: result.data?.interactionId,
      });

      return result;
    } catch (error) {
      const failure = error.details as Failure;
      this.metricsManager.trackEvent(
        METRIC_EVENT_NAMES.TASK_OUTDIAL_FAILED,
        {
          ...MetricsManager.getCommonTrackingFieldForAQMResponseFailed(failure),
          destination,
          origin,
          mediaType: OUTDIAL_MEDIA_TYPE,
        },
        ['behavioral', 'business', 'operational']
      );
      const {error: detailedError} = getErrorDetails(error, METHODS.START_OUTDIAL, CC_FILE);
      throw detailedError;
    }
  }

  /**
   * Accepts a campaign preview contact, initiating the outbound call.
   *
   * When a campaign manager reserves a contact for an agent, the agent receives an
   * `AgentOfferCampaignReservation` event. The agent can then accept the preview contact
   * to initiate the outbound call.
   *
   * @param {PreviewContactPayload} payload - The preview contact payload containing interactionId and campaignId (campaign name, not UUID).
   * @returns {Promise<TaskResponse>} Promise resolving with agent contact on success.
   * @throws {Error} If the operation fails (network error, customer unavailable, etc.)
   *
   * @example
   * ```typescript
   * webex.cc.on('task:campaignPreviewReservation', async (task) => {
   *   const { interactionId } = task.data;
   *   // campaignId is the campaign name (e.g. "MyCampaign"), not a UUID
   *   const campaignId = task.data.interaction.callProcessingDetails.campaignId;
   *
   *   const result = await webex.cc.acceptPreviewContact({ interactionId, campaignId });
   * });
   * ```
   */
  public async acceptPreviewContact(payload: PreviewContactPayload): Promise<TaskResponse> {
    LoggerProxy.info('Accepting campaign preview contact', {
      module: CC_FILE,
      method: METHODS.ACCEPT_PREVIEW_CONTACT,
    });
    try {
      this.metricsManager.timeEvent([
        METRIC_EVENT_NAMES.CAMPAIGN_PREVIEW_ACCEPT_SUCCESS,
        METRIC_EVENT_NAMES.CAMPAIGN_PREVIEW_ACCEPT_FAILED,
      ]);

      const result = await this.services.dialer.acceptPreviewContact({data: payload});

      this.metricsManager.trackEvent(
        METRIC_EVENT_NAMES.CAMPAIGN_PREVIEW_ACCEPT_SUCCESS,
        {
          ...MetricsManager.getCommonTrackingFieldForAQMResponse(result),
          interactionId: payload.interactionId,
          campaignId: payload.campaignId,
        },
        ['behavioral', 'business', 'operational']
      );

      LoggerProxy.log('Campaign preview contact accepted successfully', {
        module: CC_FILE,
        method: METHODS.ACCEPT_PREVIEW_CONTACT,
        trackingId: result.trackingId,
        interactionId: payload.interactionId,
      });

      return result;
    } catch (error) {
      const failure = error.details as Failure;
      this.metricsManager.trackEvent(
        METRIC_EVENT_NAMES.CAMPAIGN_PREVIEW_ACCEPT_FAILED,
        {
          ...MetricsManager.getCommonTrackingFieldForAQMResponseFailed(failure),
          interactionId: payload.interactionId,
          campaignId: payload.campaignId,
        },
        ['behavioral', 'business', 'operational']
      );
      const {error: detailedError} = getErrorDetails(
        error,
        METHODS.ACCEPT_PREVIEW_CONTACT,
        CC_FILE
      );
      throw detailedError;
    }
  }

  /**
   * Skips a campaign preview contact, requesting the next contact from the campaign.
   *
   * When a campaign manager reserves a contact for an agent, the agent receives an
   * `AgentOfferCampaignReservation` event. Instead of accepting, the agent can skip the
   * preview contact to move to the next contact in the campaign.
   *
   * @param {PreviewContactPayload} payload - The preview contact payload containing interactionId and campaignId (campaign name, not UUID).
   * @returns {Promise<TaskResponse>} Promise resolving with agent contact on success.
   * @throws {Error} If the operation fails (network error, etc.)
   *
   * @example
   * ```typescript
   * webex.cc.on('task:campaignPreviewReservation', async (task) => {
   *   const { interactionId } = task.data;
   *   const campaignId = task.data.interaction.callProcessingDetails.campaignId;
   *
   *   const result = await webex.cc.skipPreviewContact({ interactionId, campaignId });
   * });
   * ```
   */
  public async skipPreviewContact(payload: PreviewContactPayload): Promise<TaskResponse> {
    const task = this.taskManager.getTask(payload.interactionId);
    if (task?.data?.interaction?.callProcessingDetails?.campaignPreviewSkipDisabled === 'true') {
      LoggerProxy.warn('Skip action is disabled for this campaign preview contact', {
        module: CC_FILE,
        method: METHODS.SKIP_PREVIEW_CONTACT,
        interactionId: payload.interactionId,
      });
      throw new Error('Skip action is disabled for this campaign preview contact');
    }

    LoggerProxy.info('Skipping campaign preview contact', {
      module: CC_FILE,
      method: METHODS.SKIP_PREVIEW_CONTACT,
    });
    try {
      this.metricsManager.timeEvent([
        METRIC_EVENT_NAMES.CAMPAIGN_PREVIEW_SKIP_SUCCESS,
        METRIC_EVENT_NAMES.CAMPAIGN_PREVIEW_SKIP_FAILED,
      ]);

      const result = await this.services.dialer.skipPreviewContact({data: payload});

      this.metricsManager.trackEvent(
        METRIC_EVENT_NAMES.CAMPAIGN_PREVIEW_SKIP_SUCCESS,
        {
          ...MetricsManager.getCommonTrackingFieldForAQMResponse(result),
          interactionId: payload.interactionId,
          campaignId: payload.campaignId,
        },
        ['behavioral', 'business', 'operational']
      );

      LoggerProxy.log('Campaign preview contact skipped successfully', {
        module: CC_FILE,
        method: METHODS.SKIP_PREVIEW_CONTACT,
        trackingId: result.trackingId,
        interactionId: payload.interactionId,
      });

      return result;
    } catch (error) {
      const failure = error.details as Failure;
      this.metricsManager.trackEvent(
        METRIC_EVENT_NAMES.CAMPAIGN_PREVIEW_SKIP_FAILED,
        {
          ...MetricsManager.getCommonTrackingFieldForAQMResponseFailed(failure),
          interactionId: payload.interactionId,
          campaignId: payload.campaignId,
        },
        ['behavioral', 'business', 'operational']
      );
      const {error: detailedError} = getErrorDetails(error, METHODS.SKIP_PREVIEW_CONTACT, CC_FILE);
      throw detailedError;
    }
  }

  /**
   * Removes a campaign preview contact from the campaign list entirely.
   *
   * When a campaign manager reserves a contact for an agent, the agent receives an
   * `AgentOfferCampaignReservation` event. Instead of accepting or skipping, the agent can
   * remove the preview contact to permanently take it out of the campaign contact list.
   *
   * @param {PreviewContactPayload} payload - The preview contact payload containing interactionId and campaignId (campaign name, not UUID).
   * @returns {Promise<TaskResponse>} Promise resolving with agent contact on success.
   * @throws {Error} If the operation fails (network error, etc.)
   *
   * @example
   * ```typescript
   * webex.cc.on('task:campaignPreviewReservation', async (task) => {
   *   const { interactionId } = task.data;
   *   const campaignId = task.data.interaction.callProcessingDetails.campaignId;
   *
   *   const result = await webex.cc.removePreviewContact({ interactionId, campaignId });
   * });
   * ```
   */
  public async removePreviewContact(payload: PreviewContactPayload): Promise<TaskResponse> {
    const task = this.taskManager.getTask(payload.interactionId);
    if (task?.data?.interaction?.callProcessingDetails?.campaignPreviewRemoveDisabled === 'true') {
      LoggerProxy.warn('Remove action is disabled for this campaign preview contact', {
        module: CC_FILE,
        method: METHODS.REMOVE_PREVIEW_CONTACT,
        interactionId: payload.interactionId,
      });
      throw new Error('Remove action is disabled for this campaign preview contact');
    }

    LoggerProxy.info('Removing campaign preview contact', {
      module: CC_FILE,
      method: METHODS.REMOVE_PREVIEW_CONTACT,
    });
    try {
      this.metricsManager.timeEvent([
        METRIC_EVENT_NAMES.CAMPAIGN_PREVIEW_REMOVE_SUCCESS,
        METRIC_EVENT_NAMES.CAMPAIGN_PREVIEW_REMOVE_FAILED,
      ]);

      const result = await this.services.dialer.removePreviewContact({data: payload});

      this.metricsManager.trackEvent(
        METRIC_EVENT_NAMES.CAMPAIGN_PREVIEW_REMOVE_SUCCESS,
        {
          ...MetricsManager.getCommonTrackingFieldForAQMResponse(result),
          interactionId: payload.interactionId,
          campaignId: payload.campaignId,
        },
        ['behavioral', 'business', 'operational']
      );

      LoggerProxy.log('Campaign preview contact removed successfully', {
        module: CC_FILE,
        method: METHODS.REMOVE_PREVIEW_CONTACT,
        trackingId: result.trackingId,
        interactionId: payload.interactionId,
      });

      return result;
    } catch (error) {
      const failure = error.details as Failure;
      this.metricsManager.trackEvent(
        METRIC_EVENT_NAMES.CAMPAIGN_PREVIEW_REMOVE_FAILED,
        {
          ...MetricsManager.getCommonTrackingFieldForAQMResponseFailed(failure),
          interactionId: payload.interactionId,
          campaignId: payload.campaignId,
        },
        ['behavioral', 'business', 'operational']
      );
      const {error: detailedError} = getErrorDetails(
        error,
        METHODS.REMOVE_PREVIEW_CONTACT,
        CC_FILE
      );
      throw detailedError;
    }
  }

  /**
   * Fetches outdial ANI (Automatic Number Identification) entries for an outdial ANI ID.
   *
   * This method retrieves the list of phone numbers that can be used as caller ID when making
   * outbound calls. The ANI data is associated with an outdial ANI ID and can be filtered
   * and paginated as needed.
   *
   * @param {string} outdialANI - The outdial ANI ID to fetch ANI data for
   * @param {number} [page] - Optional page number for pagination (0-based)
   * @param {number} [pageSize] - Optional number of items per page
   * @param {string} [search] - Optional search term to filter results by name or number
   * @param {string} [filter] - Optional filter string
   * @param {string} [attributes] - Optional attributes to include in response
   * @returns {Promise<OutdialAniEntriesResponse>} Promise resolving to outdial ANI response containing:
   *   - data: Array of ANI entries with number and name
   *   - meta: Pagination metadata
   * @throws {Error} If the operation fails or agent is not registered
   * @public
   * @example
   * ```typescript
   * const cc = webex.cc;
   * await cc.register();
   *
   * // Get agent profile to obtain outdial ANI ID
   * const agentProfile = cc.agentConfig;
   * const outdialANI = agentProfile.outdialANIId;
   *
   * // Basic usage - get all ANI data for an outdial ANI ID
   * const aniData = await cc.getOutdialAniEntries({ outdialANI });
   *
   * // With pagination and search
   * const paginatedAni = await cc.getOutdialAniEntries({
   *   outdialANI,
   *   page: 0,
   *   pageSize: 50,
   *   search: '555' // search for numbers containing '555'
   * });
   *
   * // Process the results
   * paginatedAni.forEach(ani => {
   *   console.log(`ANI: ${ani.number} - ${ani.name}`);
   * });
   * ```
   */
  public async getOutdialAniEntries(params: OutdialAniParams): Promise<OutdialAniEntriesResponse> {
    const {outdialANI, page, pageSize, search, filter, attributes} = params;

    LoggerProxy.info('Fetching outdial ANI entries', {
      module: CC_FILE,
      method: METHODS.GET_OUTDIAL_ANI_ENTRIES,
    });

    const orgId = this.$webex.credentials.getOrgId();

    if (!orgId) {
      LoggerProxy.error('Org ID not found.', {
        module: CC_FILE,
        method: METHODS.GET_OUTDIAL_ANI_ENTRIES,
      });

      throw new Error('Org ID not found.');
    }

    try {
      const result = await this.services.config.getOutdialAniEntries(orgId, {
        outdialANI,
        page,
        pageSize,
        search,
        filter,
        attributes,
      });

      this.metricsManager.trackEvent(
        METRIC_EVENT_NAMES.OUTDIAL_ANI_EP_FETCH_SUCCESS,
        {
          outdialANI,
          resultCount: result?.length || 0,
        },
        ['behavioral', 'business', 'operational']
      );

      LoggerProxy.log(`Successfully retrieved outdial ANI entries for ANI ID ${outdialANI}`, {
        module: CC_FILE,
        method: METHODS.GET_OUTDIAL_ANI_ENTRIES,
      });

      return result;
    } catch (error) {
      const failure = error.details as Failure;
      this.metricsManager.trackEvent(
        METRIC_EVENT_NAMES.OUTDIAL_ANI_EP_FETCH_FAILED,
        {
          ...MetricsManager.getCommonTrackingFieldForAQMResponseFailed(failure),
          outdialANI,
          error,
        },
        ['behavioral', 'business', 'operational']
      );

      LoggerProxy.error(
        `Failed to fetch outdial ANI entries for ANI ID ${outdialANI} due to: ${error}`,
        {
          module: CC_FILE,
          method: METHODS.GET_OUTDIAL_ANI_ENTRIES,
          trackingId: failure.trackingId,
        }
      );

      const {error: detailedError} = getErrorDetails(
        error,
        METHODS.GET_OUTDIAL_ANI_ENTRIES,
        CC_FILE
      );
      throw detailedError;
    }
  }

  /**
   * Uploads logs to help troubleshoot SDK issues.
   *
   * This method collects the current SDK logs including network requests, WebSocket
   * messages, and client-side events, then securely submits them to Webex's diagnostics
   * service. The returned tracking ID, feedbackID can be provided to Webex support for faster
   * issue resolution.
   * @returns Promise<UploadLogsResponse> Resolves with the upload logs response
   * @throws Error If the upload fails
   * @public
   * @example
   * ```typescript
   * const cc = webex.cc;
   * try {
   *   await cc.register();
   * } catch (error) {
   *   console.error('Error:', error);
   *   const result = await cc.uploadLogs();
   *   console.log('Logs uploaded. Tracking ID:', result.trackingId);
   * }
   * ```
   */
  public async uploadLogs(): Promise<UploadLogsResponse> {
    return this.webexRequest.uploadLogs();
  }

  /**
   * Updates the agent device type and login configuration.
   * Use this method to change how an agent connects to the contact center system (e.g., switching from browser-based calling to a desk phone extension).
   * Change to any field of the profile is allowed;
   *
   * @param {AgentDeviceUpdate} data Configuration containing:
   *   - loginOption: New device type ('BROWSER', 'EXTENSION', 'AGENT_DN')
   *   - dialNumber: Required phone number when using EXTENSION or AGENT_DN
   *   - teamId: Optional team ID (defaults to current team if not specified)
   * @returns Promise<UpdateDeviceTypeResponse> Resolves with the device type update response
   * @throws Error If the update fails
   * @example
   * ```typescript
   * const cc = webex.cc;
   *
   * // Switch from browser to extension
   * try {
   *   await cc.updateAgentProfile({
   *     loginOption: 'EXTENSION',
   *     dialNumber: '1234',      // Required for EXTENSION
   *     teamId: 'currentTeam'    // Optional: uses current team if not specified
   *   });
   * } catch (error) {
   *   console.error('Failed to update device:', error.message);
   * }
   * ```
   * @public
   */
  public async updateAgentProfile(data: AgentProfileUpdate): Promise<UpdateDeviceTypeResponse> {
    this.metricsManager.timeEvent([
      METRIC_EVENT_NAMES.AGENT_DEVICE_TYPE_UPDATE_SUCCESS,
      METRIC_EVENT_NAMES.AGENT_DEVICE_TYPE_UPDATE_FAILED,
    ]);

    const trackingId = `WX_CC_SDK_${uuidv4()}`;

    LoggerProxy.info(`starting profile update`, {
      module: CC_FILE,
      method: METHODS.UPDATE_AGENT_PROFILE,
      trackingId,
    });

    try {
      await this.stationLogout({
        logoutReason: 'User requested agent profile update',
      });

      const loginPayload: AgentLogin = {
        teamId: data.teamId,
        loginOption: data.loginOption,
        dialNumber: data.dialNumber,
      };

      const resp = await this.stationLogin(loginPayload);

      this.metricsManager.trackEvent(
        METRIC_EVENT_NAMES.AGENT_DEVICE_TYPE_UPDATE_SUCCESS,
        {
          ...MetricsManager.getCommonTrackingFieldForAQMResponse(resp),
          loginType: data.loginOption,
        },
        ['behavioral', 'business', 'operational']
      );

      LoggerProxy.log(
        `profile updated successfully with ${loginPayload.loginOption} teamId: ${loginPayload.teamId}`,
        {
          module: CC_FILE,
          method: METHODS.UPDATE_AGENT_PROFILE,
          trackingId,
        }
      );

      const deviceTypeUpdateResponse: UpdateDeviceTypeResponse = {
        ...resp,
        type: 'AgentDeviceTypeUpdateSuccess',
      };

      return deviceTypeUpdateResponse;
    } catch (error) {
      const failure = (error as GenericError).details as Failure;
      this.metricsManager.trackEvent(
        METRIC_EVENT_NAMES.AGENT_DEVICE_TYPE_UPDATE_FAILED,
        {
          ...MetricsManager.getCommonTrackingFieldForAQMResponseFailed(failure),
          loginType: data.loginOption,
        },
        ['behavioral', 'business', 'operational']
      );

      LoggerProxy.error(`error updating profile: ${error}`, {
        module: CC_FILE,
        method: METHODS.UPDATE_AGENT_PROFILE,
        trackingId,
      });
      throw error;
    }
  }

  /**
   * Returns paginated entry points using the EntryPoint service defaults.
   * Existing request parameters can override those defaults.
   * @public
   */
  public async getEntryPoints(
    params: EntryPointSearchParams = {}
  ): Promise<EntryPointListResponse> {
    return this.entryPoint.getEntryPoints(params);
  }

  /**
   * Returns paginated contact service queues using the Queue service defaults.
   * Existing request parameters can override those defaults.
   * @public
   */
  public async getQueues(
    params: ContactServiceQueueSearchParams = {}
  ): Promise<ContactServiceQueuesResponse> {
    return this.queue.getQueues(params);
  }
}
