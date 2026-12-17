import type {
  ClientEvent as RawClientEvent,
  Event as RawEvent,
  MediaQualityEvent as RawMediaQualityEvent,
  FeatureEvent as RawFeatureEvent,
} from '@webex/event-dictionary-ts';

export type Event = Omit<RawEvent, 'event'> & {
  event: RawClientEvent | RawMediaQualityEvent | RawFeatureEvent;
};

export type ClientEventError = NonNullable<RawClientEvent['errors']>[0];

export type EnvironmentType = NonNullable<RawEvent['origin']['environment']>;

export type NewEnvironmentType = NonNullable<RawEvent['origin']['newEnvironment']>;

export type ClientLaunchMethodType = NonNullable<
  RawEvent['origin']['clientInfo']
>['clientLaunchMethod'];

export type ClientUserNameInput = NonNullable<RawClientEvent['userNameInput']>;

export type ClientEmailInput = NonNullable<RawClientEvent['emailInput']>;

export type PrivacyAndSecurityPermission = NonNullable<
  RawClientEvent['privacyAndSecurityPermission']
>;

export type PrivacyAndSecurityPermissionResource = keyof PrivacyAndSecurityPermission;

export type PrivacyAndSecurityPermissionState =
  PrivacyAndSecurityPermission[PrivacyAndSecurityPermissionResource];

export type BrowserLaunchMethodType = NonNullable<
  RawEvent['origin']['clientInfo']
>['browserLaunchMethod'];

export type MetricEventProduct = 'webex' | 'wxcc_desktop' | 'wxcc_crm' | 'wxcc_sdk';

export type MetricEventAgent = 'user' | 'browser' | 'system' | 'sdk' | 'redux' | 'service' | 'api';

export type MetricEventVerb =
  | 'abort'
  | 'accept'
  | 'activate'
  | 'apply'
  | 'answer'
  | 'authorize'
  | 'build'
  | 'cancel'
  | 'change'
  | 'click'
  | 'close'
  | 'complete'
  | 'connect'
  | 'create'
  | 'deactivate'
  | 'decrypt'
  | 'delete'
  | 'deliver'
  | 'destroy'
  | 'disable'
  | 'disconnect'
  | 'dismiss'
  | 'display'
  | 'download'
  | 'edit'
  | 'enable'
  | 'encrypt'
  | 'end'
  | 'expire'
  | 'fail'
  | 'fetch'
  | 'fire'
  | 'generate'
  | 'get'
  | 'hide'
  | 'hover'
  | 'ignore'
  | 'initialize'
  | 'initiate'
  | 'invalidate'
  | 'join'
  | 'list'
  | 'load'
  | 'login'
  | 'logout'
  | 'notify'
  | 'offer'
  | 'open'
  | 'press'
  | 'receive'
  | 'refer'
  | 'refresh'
  | 'register'
  | 'release'
  | 'reload'
  | 'reject'
  | 'request'
  | 'reset'
  | 'resize'
  | 'respond'
  | 'retry'
  | 'revoke'
  | 'save'
  | 'search'
  | 'select'
  | 'send'
  | 'set'
  | 'sign'
  | 'start'
  | 'submit'
  | 'switch'
  | 'sync'
  | 'toggle'
  | 'transfer'
  | 'unregister'
  | 'update'
  | 'upload'
  | 'use'
  | 'validate'
  | 'view'
  | 'visit'
  | 'wait'
  | 'warn'
  | 'exit';

export type MetricEventJoinFlowVersion = 'Other' | 'NewFTE';
export type MetricEventMeetingJoinPhase = 'pre-join' | 'join' | 'in-meeting';

export type ClientType = NonNullable<RawEvent['origin']['clientInfo']>['clientType'];
export type SubClientType = NonNullable<RawEvent['origin']['clientInfo']>['subClientType'];
export type NetworkType = NonNullable<RawEvent['origin']>['networkType'];

export type SubmitClientEventOptions = {
  meetingId?: string;
  mediaConnections?: any[];
  rawError?: any;
  correlationId?: string;
  sessionCorrelationId?: string;
  preLoginId?: string;
  environment?: EnvironmentType;
  newEnvironmentType?: NewEnvironmentType;
  clientLaunchMethod?: ClientLaunchMethodType;
  browserLaunchMethod?: BrowserLaunchMethodType;
  webexConferenceIdStr?: string;
  globalMeetingId?: string;
  locusCluster?: string;
  joinFlowVersion?: MetricEventJoinFlowVersion;
  meetingJoinPhase?: MetricEventMeetingJoinPhase;
  triggeredTime?: string;
  emailInput?: ClientEmailInput;
  userNameInput?: ClientUserNameInput;
  vendorId?: string;
};

export type AuthClientEventOptions = SubmitClientEventOptions & {
  diagnosticType: 'auth';
  correlationId: string;
  clientType?: ClientType;
  subClientType?: SubClientType;
  networkType?: NetworkType;
};

export type SubmitMQEOptions = {
  meetingId: string;
  mediaConnections?: any[];
  networkType?: Event['origin']['networkType'];
  webexConferenceIdStr?: string;
  globalMeetingId?: string;
};

export const LOCUS_SYNC_LATENCY_EVENT_NAMES = [
  'internal.client.locus.sync.start',
  'internal.client.locus.hashtree.request',
  'internal.client.locus.hashtree.response',
  'internal.client.locus.sync.request',
  'internal.client.locus.sync.response',
  'internal.client.locus.sync.message.received',
] as const;

export type LocusSyncLatencyEventName = (typeof LOCUS_SYNC_LATENCY_EVENT_NAMES)[number];

export type InternalEvent = {
  name:
    | 'internal.client.meetinginfo.request'
    | 'internal.client.meetinginfo.response'
    | 'internal.register.device.request'
    | 'internal.register.device.response'
    | 'internal.reset.join.latencies'
    | 'internal.host.meeting.participant.admitted'
    | 'internal.client.meeting.interstitial-window.showed'
    | 'internal.client.interstitial-window.click.joinbutton'
    | 'internal.client.add-media.turn-discovery.start'
    | 'internal.client.add-media.turn-discovery.end'
    | 'internal.client.share.initiated'
    | 'internal.client.share.stopped'
    | LocusSyncLatencyEventName;

  payload?: never;
  options?: never;
};

export interface ClientEvent {
  name: RawClientEvent['name'];
  payload?: RawClientEvent;
  options?: SubmitClientEventOptions;
}

export interface DeviceContext {
  app: {version: string};
  device: {id: string};
  locale: string;
  os: {
    name: string;
    version: string;
  };
}

export type MetricType = 'behavioral' | 'operational' | 'business';

export type Table = 'wbxapp_callend_metrics' | 'business_metrics' | 'business_ucf' | 'default';

type InternalEventPayload = string | number | boolean;
export type EventPayload = Record<string, InternalEventPayload>;
export type BehavioralEventPayload = EventPayload; // for compatibilty, can be remove after wxcc-desktop did change their imports.

export interface BusinessEventPayload {
  metricName: string;
  timestamp: number;
  context: DeviceContext;
  browserDetails: object;
  value: EventPayload;
}

export interface BusinessEvent {
  type: string[];
  eventPayload: BusinessEventPayload;
}

export interface TaggedEvent {
  context: DeviceContext;
  metricName: string;
  tags: EventPayload;
  timestamp: number;
  type: [MetricType];
}

export type BehavioralEvent = TaggedEvent;
export type OperationalEvent = TaggedEvent;

export interface FeatureEvent {
  name: RawFeatureEvent['name'];
  payload?: RawFeatureEvent;
  options?: SubmitClientEventOptions;
}

export interface MediaQualityEvent {
  name: RawMediaQualityEvent['name'];
  payload?: RawMediaQualityEvent;
  options: SubmitMQEOptions;
}

export type RecursivePartial<T> = {
  [P in keyof T]?: T[P] extends (infer U)[]
    ? RecursivePartial<U>[]
    : T[P] extends object
    ? RecursivePartial<T[P]>
    : T[P];
};

export type MetricEventNames =
  | InternalEvent['name']
  | ClientEvent['name']
  | BehavioralEvent['metricName']
  | OperationalEvent['metricName']
  | BusinessEvent['eventPayload']['metricName']
  | FeatureEvent['name']
  | MediaQualityEvent['name'];

export type ClientInfo = NonNullable<RawEvent['origin']['clientInfo']>;

export type ClientSubServiceType = NonNullable<ClientEvent['payload']>['webexSubServiceType'];
export type ClientEventPayload = RecursivePartial<ClientEvent['payload']>;
export type ClientEventLeaveReason = NonNullable<ClientEvent['payload']>['leaveReason'];
export type ClientEventPayloadError = NonNullable<ClientEvent['payload']>['errors'];

export type ClientFeatureEventPayload = RecursivePartial<FeatureEvent['payload']>;

export type MediaQualityEventAudioSetupDelayPayload = NonNullable<
  MediaQualityEvent['payload']
>['audioSetupDelay'];
export type MediaQualityEventVideoSetupDelayPayload = NonNullable<
  MediaQualityEvent['payload']
>['videoSetupDelay'];

export type SubmitMQEPayload = RecursivePartial<MediaQualityEvent['payload']> & {
  intervals: NonNullable<MediaQualityEvent['payload']>['intervals'];
};

export type SubmitInternalEvent = (args: {
  name: InternalEvent['name'];
  payload?: RecursivePartial<InternalEvent['payload']>;
  options?: any;
}) => void;

export type SubmitBehavioralEvent = (args: {
  product: MetricEventProduct;
  agent: MetricEventAgent;
  target: string;
  verb: MetricEventVerb;
  payload?: EventPayload;
}) => void;

export type SubmitClientEventArgs = {
  name: ClientEvent['name'];
  payload?: ClientEventPayload;
  options?: (SubmitClientEventOptions & {diagnosticType?: undefined}) | AuthClientEventOptions;
};

type AuthLoginInfo = NonNullable<RawClientEvent['loginInfo']>;

export type AuthClientEventContext = Pick<RawClientEvent, 'oauthProvider' | 'telemetryOptOut'> & {
  correlationId: string;
  preLoginId?: string;
  loginInfo: AuthLoginInfo & Required<Pick<AuthLoginInfo, 'loginType'>>;
  markAsTestEvent?: boolean;
};

export type AuthClientEventFailure = {
  statusCode?: unknown;
  fatal: ClientEventError['fatal'];
  errorDescription: NonNullable<ClientEventError['errorDescription']>;
  category?: ClientEventError['category'];
};

export type SubmitAuthClientEventArgs = Pick<SubmitClientEventArgs, 'name' | 'payload'> & {
  context?: AuthClientEventContext;
  failure?: AuthClientEventFailure;
  triggeredTime?: AuthClientEventOptions['triggeredTime'];
};

export type LegacyClientEventArgs = Omit<SubmitClientEventArgs, 'options'> & {
  options?: SubmitClientEventOptions & {diagnosticType?: undefined};
};

export type SubmitClientEvent = {
  (args: SubmitClientEventArgs): Promise<any>;
  // Parameters<SubmitClientEvent> reads the last signature.
  // Keep the legacy arguments so Call Analyzer callers can supply a correlation ID later.
  (args: LegacyClientEventArgs): Promise<any>;
};

export type SubmitOperationalEvent = (args: {
  name: OperationalEvent['metricName'];
  payload: EventPayload;
}) => void;

export type SubmitBusinessEvent = (args: {
  name: OperationalEvent['metricName'];
  payload: EventPayload;
  metadata?: EventPayload;
  table?: Table;
}) => void;

export type SubmitMQE = (args: {
  name: MediaQualityEvent['name'];
  payload: SubmitMQEPayload;
  options: any;
}) => void;

export type BuildClientEventFetchRequestOptions = SubmitClientEvent;

export type PreComputedLatencies =
  | 'internal.client.pageJMT'
  | 'internal.download.time'
  | 'internal.get.cluster.time'
  | 'internal.click.to.interstitial'
  | 'internal.click.to.interstitial.with.user.delay'
  | 'internal.click.to.interstitial.for.client.jmt'
  | 'internal.refresh.captcha.time'
  | 'internal.exchange.ci.token.time'
  | 'internal.get.u2c.time'
  | 'internal.call.init.join.req'
  | 'internal.other.app.api.time'
  | 'internal.api.fetch.intelligence.models'
  | 'internal.client.locus.sync.random.backoff';

export interface IdType {
  meetingId?: string;
  callId?: string;
}

export interface IMetricsAttributes {
  type: string;
  version: string;
  userId: string;
  correlationId: string;
  connectionId: string;
  data: any[];
  meetingId?: string;
  callId?: string;
}

export interface DelayedClientEvent {
  name: ClientEvent['name'];
  payload?: RecursivePartial<ClientEvent['payload']>;
  options?: SubmitClientEventOptions;
}

export type SubmitFeatureEvent = (args: {
  name: FeatureEvent['name'];
  payload?: RecursivePartial<FeatureEvent['payload']>;
  options?: SubmitClientEventOptions;
}) => Promise<any>;

export interface DelayedClientFeatureEvent {
  name: FeatureEvent['name'];
  payload?: RecursivePartial<FeatureEvent['payload']>;
  options?: SubmitClientEventOptions;
}
