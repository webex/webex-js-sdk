const OPEN_TIMEOUT_MS = 20_000;
const EXIT_TIMEOUT_MS = 2_000;
const HOST_REQUEST_TIMEOUT_MS = 20_000;
const MAX_HOST_REQUESTS = 32;
const MAX_BUFFERED_HOST_MESSAGES = 1024;
const MAX_BUFFERED_HOST_MESSAGE_LENGTH = 1_048_576;
const clippingOverflow = new Set(['hidden', 'clip', 'scroll', 'auto']);
const usedFrames = new WeakSet<HTMLIFrameElement>();

/**
 * Builds the hosted editor URL from the SDK service catalog.
 * @param {unknown} serviceUrl The discovered whiteboard editor base URL.
 * @returns {URL | undefined} A URL on the supported production editor origin.
 * @internal
 */
export function resolveHostedWhiteboardEditorUrl(serviceUrl: unknown): URL | undefined {
  if (typeof serviceUrl !== 'string' || !serviceUrl) return undefined;

  let url: URL;

  try {
    url = new URL(serviceUrl);
  } catch {
    return undefined;
  }

  if (
    url.protocol !== 'https:' ||
    url.origin !== 'https://whiteboard.webex.com' ||
    url.username ||
    url.password ||
    url.search ||
    url.hash
  ) {
    return undefined;
  }
  url.pathname = `${url.pathname.replace(/\/+$/, '')}/webview.html`;
  url.searchParams.set('iframe', 'true');

  return url;
}

const hostRequestMethods = [
  'whiteboard.getContent',
  'whiteboard.addContents',
  'whiteboard.publishRealtimeMessage',
  'whiteboard.getFeatureToggles',
  'whiteboard.getCapability',
  'whiteboard.getPeople',
] as const;

/** @internal */
export type WhiteboardHostRequestMethod = (typeof hostRequestMethods)[number];

/** @internal */
export type WhiteboardMercuryState = 'offline' | 'online' | 'terminal';

/** @internal */
export interface WhiteboardHostNetworking {
  handleRequest(
    method: WhiteboardHostRequestMethod,
    params: unknown,
    signal: AbortSignal
  ): Promise<unknown>;
  subscribe(
    onMessage: (message: string) => void,
    onMercuryState?: (state: WhiteboardMercuryState) => void
  ): () => void | Promise<void>;
}

/** @internal */
export interface WhiteboardEditorDeployment {
  url: string;
  origin: string;
  getContext(boardUrl: string, signal: AbortSignal): Promise<Readonly<Record<string, unknown>>>;
  hostNetworking: WhiteboardHostNetworking;
}

/** @internal */
export type WhiteboardEditorOpenStage =
  | 'editor-connect'
  | 'editor-context'
  | 'editor-render'
  | 'board-access'
  | 'board-registration'
  | 'board-realtime-route'
  | 'board-realtime-busy'
  | 'board-realtime'
  | 'board-content';

/** @internal */
export class WhiteboardEditorOpenError extends Error {
  readonly stage: WhiteboardEditorOpenStage;

  readonly statusCode?: number;

  /**
   * @param {WhiteboardEditorOpenStage} stage The failed Open stage.
   * @param {number} [statusCode] A service failure status, without the response.
   */
  constructor(stage: WhiteboardEditorOpenStage, statusCode?: number) {
    super('The whiteboard editor could not be opened.');
    this.name = 'WhiteboardEditorOpenError';
    this.stage = stage;
    if (
      typeof statusCode === 'number' &&
      Number.isInteger(statusCode) &&
      statusCode >= 400 &&
      statusCode <= 599
    ) {
      this.statusCode = statusCode;
    }
  }
}

type FrameState = 'idle' | 'opening' | 'open' | 'closing' | 'closed';
type BrowserWindow = NonNullable<Document['defaultView']>;
type RequestId = string | number;
type HostRequest = {
  method: WhiteboardHostRequestMethod;
  abort: AbortController;
  timer: number;
  mercuryGeneration: number;
};

/**
 * Checks whether the app supplied a connected iframe that the SDK can navigate.
 *
 * @param {HTMLIFrameElement} iframe The app-owned iframe.
 * @returns {boolean} Whether this is a fresh blank iframe.
 */
export function isBlankWhiteboardFrame(iframe: HTMLIFrameElement): boolean {
  const host = iframe?.ownerDocument?.defaultView;

  return Boolean(
    host &&
      iframe instanceof host.HTMLIFrameElement &&
      iframe.isConnected &&
      iframe.contentWindow &&
      !usedFrames.has(iframe) &&
      !iframe.hasAttribute('src') &&
      !iframe.hasAttribute('srcdoc')
  );
}

/**
 * Checks for layout and visibility through the iframe's composed ancestors.
 *
 * @param {HTMLIFrameElement} iframe The app-owned iframe.
 * @returns {boolean} Whether the iframe can be measured and rendered.
 */
export function isWhiteboardFrameVisible(iframe: HTMLIFrameElement): boolean {
  const host = iframe?.ownerDocument?.defaultView;

  if (!host || !iframe.isConnected) {
    return false;
  }

  for (let element: Element | null = iframe; element; ) {
    const style = host.getComputedStyle(element);

    if (
      element.hasAttribute('hidden') ||
      style.display === 'none' ||
      style.visibility === 'hidden' ||
      style.visibility === 'collapse' ||
      style.opacity === '0' ||
      style.getPropertyValue('content-visibility') === 'hidden'
    ) {
      return false;
    }

    const clipsWidth = clippingOverflow.has(style.overflowX || style.overflow);
    const clipsHeight = clippingOverflow.has(style.overflowY || style.overflow);

    if (style.display !== 'contents' && (clipsWidth || clipsHeight)) {
      const bounds = element.getBoundingClientRect();

      if ((clipsWidth && bounds.width <= 0) || (clipsHeight && bounds.height <= 0)) {
        return false;
      }
    }

    const root = element.getRootNode();

    element =
      element.assignedSlot ||
      element.parentElement ||
      (root instanceof host.ShadowRoot ? root.host : null);
  }

  const bounds = iframe.getBoundingClientRect();

  return bounds.width > 0 && bounds.height > 0;
}

/**
 * @param {unknown} value Untrusted message or context.
 * @returns {boolean} Whether its properties can be checked.
 */
function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * @param {unknown} value An untrusted JSON-RPC ID.
 * @returns {boolean} Whether the ID can be used to correlate a reply.
 */
function isRequestId(value: unknown): value is RequestId {
  return typeof value === 'string' || (typeof value === 'number' && Number.isFinite(value));
}

/**
 * Copies only primitive fields defined by one part of the host context protocol.
 * @param {unknown} source The supplied context object or a nested object.
 * @param {string[]} keys The allowed field names.
 * @param {string} type The expected primitive type.
 * @returns {Record<string, unknown>} The permitted fields.
 */
function projectContextFields(
  source: unknown,
  keys: readonly string[],
  type: 'string' | 'boolean' | 'number'
): Record<string, unknown> {
  const fields: Record<string, unknown> = {};

  if (isRecord(source)) {
    keys.forEach((key) => {
      if (typeof source[key] === type) fields[key] = source[key];
    });
  }

  return fields;
}

/**
 * Projects the host-networking wire context without credentials or raw Board metadata.
 * @param {Record<string, unknown>} context The approved host context.
 * @param {string} boardUrl The authorized Board service reference.
 * @returns {Record<string, unknown>} The host networking wire context.
 */
function projectHostContext(
  context: Readonly<Record<string, unknown>>,
  boardUrl: string
): Record<string, unknown> {
  const {boardChannel, userId} = context;

  if (
    typeof userId !== 'string' ||
    !userId.trim() ||
    !isRecord(boardChannel) ||
    boardChannel.channelUrl !== boardUrl ||
    !isRecord(boardChannel.format)
  ) {
    throw new Error('The approved host context is incomplete.');
  }

  const {version, capabilities} = boardChannel.format;

  if (
    typeof version !== 'string' ||
    !Array.isArray(capabilities) ||
    !capabilities.every((capability: unknown) => typeof capability === 'string')
  ) {
    throw new Error('The approved host board format is unavailable.');
  }

  return {
    userId,
    ...projectContextFields(
      context,
      [
        'userName',
        'userEmail',
        'boardName',
        'containerType',
        'containerVersion',
        'containerUserAgent',
      ],
      'string'
    ),
    ...projectContextFields(context, ['isInteractive', 'isMLSMeeting'], 'boolean'),
    locusUrl: '',
    meetingNumber: '',
    boardChannel: {
      channelUrl: boardUrl,
      format: {version, capabilities: [...capabilities]},
      ...projectContextFields(boardChannel, ['type', 'creatorId'], 'string'),
      ...projectContextFields(boardChannel, ['createdTime'], 'number'),
    },
    telemetry: projectContextFields(context.telemetry, ['sessionId', 'deviceUserId'], 'string'),
    config: projectContextFields(context.config, ['logLevel'], 'string'),
    adminToggles: projectContextFields(
      context.adminToggles,
      ['disableSystemClipboard', 'disablePdfDownload', 'disablePdfDownloadExternalUsers'],
      'boolean'
    ),
  };
}

/**
 * Owns the Warhol protocol and one navigation of a caller-owned iframe.
 *
 * @internal
 */
export default class WhiteboardFrame {
  private readonly iframe: HTMLIFrameElement;

  private readonly boardUrl: string;

  private readonly deployment: WhiteboardEditorDeployment;

  private state: FrameState = 'idle';

  private host?: BrowserWindow;

  private frameWindow?: Window;

  private navigation?: URL;

  private navigationLoaded = false;

  private contextRequest?: AbortController;

  private contextSent = false;

  private hostUnsubscribe?: () => void | Promise<void>;

  private hostRetiring?: Promise<void>;

  private readonly hostRequests = new Map<RequestId, HostRequest>();

  private hostContentLoaded = false;

  private hostRequestReceived = false;

  private hostMercuryGeneration = 0;

  private bufferedHostActivity: string[] = [];

  private bufferedHostActivityLength = 0;

  private boardLoaded = false;

  private rendererLoaded = false;

  private frameObserver?: MutationObserver;

  private timer?: number;

  private opening?: Promise<void>;

  private pendingOpen?: {resolve: () => void; reject: (error: Error) => void};

  private closing?: Promise<void>;

  private resolveClose?: (retirement?: Promise<void>) => void;

  private drainingReplacementSaves = false;

  private exitReceived = false;

  /**
   * @param {HTMLIFrameElement} iframe The app-owned iframe.
   * @param {string} boardUrl The authorized Board service reference.
   * @param {WhiteboardEditorDeployment} deployment The independently approved editor deployment.
   */
  constructor(iframe: HTMLIFrameElement, boardUrl: string, deployment: WhiteboardEditorDeployment) {
    this.iframe = iframe;
    this.boardUrl = boardUrl;
    this.deployment = deployment;
  }

  /** @returns {boolean} Whether this frame can still serve the open board. */
  public get isOpen(): boolean {
    return this.state === 'open' && this.ownsNavigation();
  }

  /**
   * Navigates the frame and waits for both board and renderer readiness.
   *
   * @returns {Promise<void>}
   */
  public open(): Promise<void> {
    if (this.state === 'closing' || this.state === 'closed') {
      return Promise.reject(new WhiteboardEditorOpenError('editor-connect'));
    }
    if (this.opening) {
      return this.opening;
    }

    this.opening = new Promise((resolve, reject) => {
      this.pendingOpen = {resolve, reject};

      try {
        const host = this.iframe?.ownerDocument?.defaultView;
        const frameWindow = this.iframe?.contentWindow;

        if (
          !host ||
          !frameWindow ||
          !isBlankWhiteboardFrame(this.iframe) ||
          !isWhiteboardFrameVisible(this.iframe)
        ) {
          this.fail('editor-connect');

          return;
        }

        const url = new URL(this.deployment.url);

        if (
          url.protocol !== 'https:' ||
          url.origin !== this.deployment.origin ||
          url.username ||
          url.password ||
          url.hash
        ) {
          this.fail('editor-connect');

          return;
        }

        this.state = 'opening';
        this.host = host;
        this.navigation = url;
        this.frameWindow = frameWindow;
        host.addEventListener('message', this.handleMessage);
        this.iframe.addEventListener('load', this.handleFrameLoad);
        this.timer = host.setTimeout(() => this.failOpenTimeout(), OPEN_TIMEOUT_MS);
        usedFrames.add(this.iframe);
        // The editor validates the embedding origin. Keep the app's URL path out of its referrer.
        this.iframe.referrerPolicy = 'origin';
        this.iframe.setAttribute('src', url.href);
        this.frameWindow = this.iframe.contentWindow ?? frameWindow;
        this.observeFrame(host);
      } catch {
        this.fail('editor-connect');
      }
    });

    return this.opening;
  }

  /** @returns {void} Retires the session if the iframe loads another document. */
  private handleFrameLoad = (): void => {
    // WindowProxy and src stay the same when the editor reloads its own document.
    if (this.navigationLoaded) {
      this.fail(this.pendingOpenStage());

      return;
    }
    this.navigationLoaded = true;
  };

  /**
   * Cancels a pending Open and requests a bounded local editor exit.
   *
   * @param {boolean} drainReplacementSaves Whether a confirmed board switch allows final saves.
   * @returns {Promise<void>}
   */
  public close(drainReplacementSaves = false): Promise<void> {
    if (this.closing) {
      if (!drainReplacementSaves && this.drainingReplacementSaves) this.release();

      return this.closing;
    }
    if (this.state === 'closed') {
      return this.hostRetiring ?? Promise.resolve();
    }

    this.closing = new Promise((resolve) => {
      this.resolveClose = resolve;
    });
    this.drainingReplacementSaves = drainReplacementSaves && this.isOpen && !!this.hostUnsubscribe;
    this.state = 'closing';
    if (this.drainingReplacementSaves) this.cancelHostRequests(true);
    else this.stopHostNetworking();
    this.rejectOpen(new Error('The whiteboard was closed before opening.'));
    this.clearTimer();
    if (!this.contextSent) {
      this.contextRequest?.abort();
    }

    const {host} = this;

    if (!this.contextSent || !host || !this.ownsNavigation()) {
      this.release();

      return this.closing;
    }

    this.timer = host.setTimeout(() => this.release(), EXIT_TIMEOUT_MS);
    try {
      this.post({method: 'whiteboard.exitRequested'});
    } catch {
      this.release();
    }

    return this.closing;
  }

  /**
   * @param {BrowserWindow} host The iframe owner window at navigation.
   * @returns {void}
   */
  private observeFrame(host: BrowserWindow): void {
    this.frameObserver = new host.MutationObserver((records) => {
      if (records.some((record) => record.type === 'attributes')) {
        // The app supplied a different navigation. It now owns the frame source.
        this.navigation = undefined;
      }
      if (!this.ownsNavigation()) {
        this.fail(this.pendingOpenStage());
      }
    });
    this.frameObserver.observe(this.iframe, {attributes: true, attributeFilter: ['src', 'srcdoc']});

    let node: Node | null = this.iframe;

    while (node) {
      const parent: Node | null =
        node.parentNode || (node instanceof host.ShadowRoot ? node.host : null);

      if (parent) {
        this.frameObserver.observe(parent, {childList: true});
      }
      node = parent;
    }
  }

  /** @returns {boolean} Whether the app still has the SDK's current navigation. */
  private ownsNavigation(): boolean {
    return Boolean(
      this.navigation &&
        this.frameWindow &&
        this.iframe.isConnected &&
        this.iframe.ownerDocument.defaultView === this.host &&
        this.iframe.contentWindow === this.frameWindow &&
        this.iframe.getAttribute('src') === this.navigation.href &&
        !this.iframe.hasAttribute('srcdoc')
    );
  }

  /**
   * Accepts only the expected message types from the current approved frame.
   *
   * @param {MessageEvent} event Incoming browser message.
   * @returns {void}
   */
  private handleMessage = (event: MessageEvent): void => {
    const {host} = this;

    if (
      !host ||
      event.origin !== this.navigation?.origin ||
      event.source !== this.frameWindow ||
      !this.ownsNavigation()
    ) {
      return;
    }

    const message: unknown = event.data;

    if (!isRecord(message) || message.jsonrpc !== '2.0') {
      return;
    }

    if (
      message.method === 'whiteboard.exit' &&
      this.contextSent &&
      isRequestId(message.id) &&
      isRecord(message.params) &&
      Number.isFinite(message.params.code)
    ) {
      try {
        this.post({id: message.id, result: null});
      } catch {
        // Local cleanup still runs if the frame cannot receive its reply.
      }
      this.exitReceived = true;
      if (!this.drainingReplacementSaves || !this.hostRequests.size) this.fail('editor-render');

      return;
    }
    if (message.method === 'whiteboard.abort' || message.method === 'whiteboard.onLoadFailed') {
      this.fail(this.pendingOpenStage());

      return;
    }
    const method = hostRequestMethods.find((candidate) => candidate === message.method);

    if (method && isRequestId(message.id)) {
      this.handleHostRequest(method, message.id, message.params);

      return;
    }
    if (this.state !== 'opening') {
      return;
    }

    switch (message.method) {
      case 'whiteboard.ready':
      case 'whiteboard.iframeReady':
        if (!this.contextRequest) {
          this.contextRequest = new host.AbortController();
          this.sendContext(this.contextRequest.signal);
        }
        break;
      case 'whiteboard.onLoadComplete':
        if (this.contextSent && isRequestId(message.id)) {
          this.handleBoardLoaded(message.id, message.params);
        }
        break;
      case 'whiteboard.onWhiteboardLoaded':
        if (this.contextSent) {
          this.rendererLoaded = true;
          this.resolveOpenIfReady();
        }
        break;
      default:
        break;
    }
  };

  /**
   * Sends an approved context once to the still-current frame.
   *
   * @param {AbortSignal} signal The current authorization attempt's signal.
   * @returns {Promise<void>}
   */
  private async sendContext(signal: AbortSignal): Promise<void> {
    try {
      const context = await this.deployment.getContext(this.boardUrl, signal);

      if (signal.aborted || this.state !== 'opening' || !this.ownsNavigation()) {
        return;
      }
      if (!isRecord(context)) {
        this.fail('board-access');

        return;
      }

      const wireContext = projectHostContext(context, this.boardUrl);

      this.contextSent = true;
      this.post({
        method: 'whiteboard.setWebexContext',
        params: {
          ...wireContext,
          boardUrl: this.boardUrl,
          loadAction: 'open',
          useHostNetworking: true,
          useLiveAnnotationBoard: false,
        },
      });
      const unsubscribe = this.deployment.hostNetworking.subscribe(
        this.sendHostActivity,
        this.sendHostMercuryState
      );

      if (this.hostBridgeIsActive()) this.hostUnsubscribe = unsubscribe;
      else this.retireHostSubscription(unsubscribe);
    } catch (error) {
      if (!signal.aborted && this.state === 'opening') {
        this.fail(this.contextSent ? 'editor-connect' : 'board-access', error);
      }
    }
  }

  /** @returns {boolean} Whether this frame still has its host networking context. */
  private hostBridgeIsActive(): boolean {
    return (
      this.contextSent &&
      (this.state === 'opening' || this.state === 'open') &&
      this.ownsNavigation()
    );
  }

  /**
   * @param {WhiteboardHostRequestMethod} method The allowlisted method.
   * @returns {boolean} Whether this editor can still issue the request or receive its result.
   */
  private canServeHostRequest(method: WhiteboardHostRequestMethod): boolean {
    return (
      this.hostBridgeIsActive() ||
      (this.drainingReplacementSaves &&
        method === 'whiteboard.addContents' &&
        this.ownsNavigation())
    );
  }

  /**
   * Routes one supported, correlated request to the board's authenticated host session.
   * @param {WhiteboardHostRequestMethod} method The known Warhol method.
   * @param {RequestId} id The request ID.
   * @param {unknown} params The method parameters to validate in the adapter.
   * @returns {void}
   */
  private handleHostRequest(method: WhiteboardHostRequestMethod, id: RequestId, params: unknown) {
    const {host} = this;

    if (
      !host ||
      this.exitReceived ||
      !this.canServeHostRequest(method) ||
      this.hostRequests.has(id)
    ) {
      return;
    }
    this.hostRequestReceived = true;
    if (
      method === 'whiteboard.getContent' &&
      Array.from(this.hostRequests.values()).some((request) => request.method === method)
    ) {
      this.postHostResponse(method, id, {
        error: {code: -32000, message: 'A whiteboard snapshot is already pending.'},
      });

      return;
    }
    if (this.hostRequests.size >= MAX_HOST_REQUESTS) {
      this.postHostResponse(method, id, {
        error: {code: -32000, message: 'Too many whiteboard requests are pending.'},
      });
      if (method === 'whiteboard.getContent' && this.state === 'opening') {
        this.fail('board-content');
      }

      return;
    }

    if (method === 'whiteboard.getContent') this.hostContentLoaded = false;

    const abort = new host.AbortController();
    const timer = host.setTimeout(() => {
      this.finishHostRequest(id, abort, {
        error: {code: -32000, message: 'The whiteboard request timed out.'},
      });
      abort.abort();
    }, HOST_REQUEST_TIMEOUT_MS);

    this.hostRequests.set(id, {
      method,
      abort,
      timer,
      mercuryGeneration: this.hostMercuryGeneration,
    });
    Promise.resolve()
      .then(() => {
        if (!abort.signal.aborted && this.canServeHostRequest(method)) {
          return this.deployment.hostNetworking.handleRequest(method, params, abort.signal);
        }

        return undefined;
      })
      .then(
        (result) => this.finishHostRequest(id, abort, {result: result ?? null}),
        (error: unknown) =>
          this.finishHostRequest(
            id,
            abort,
            {error: {code: -32000, message: 'The whiteboard request failed.'}},
            error
          )
      );
  }

  /**
   * Completes a request only while it still belongs to this frame.
   * @param {RequestId} id The request ID.
   * @param {AbortController} abort The matching operation.
   * @param {Record<string, unknown>} response The result or safe error.
   * @param {unknown} [error] An internal failure to classify without exposing its details.
   * @returns {void}
   */
  private finishHostRequest(
    id: RequestId,
    abort: AbortController,
    response: Record<string, unknown>,
    error?: unknown
  ): void {
    const request = this.hostRequests.get(id);

    if (request?.abort !== abort) return;

    this.hostRequests.delete(id);
    this.host?.clearTimeout(request.timer);
    this.postHostResponse(request.method, id, response);
    if (this.drainingReplacementSaves && this.exitReceived && !this.hostRequests.size) {
      this.release();
    }
    if (
      request.method !== 'whiteboard.getContent' ||
      this.hostContentLoaded ||
      !this.hostBridgeIsActive()
    ) {
      return;
    }
    if ('error' in response) {
      if (this.state === 'opening') this.fail('board-content', error);

      return;
    }
    if (request.mercuryGeneration !== this.hostMercuryGeneration) return;

    // The frame must apply the persisted snapshot before any live activity.
    this.hostContentLoaded = true;
    const buffered = this.bufferedHostActivity;

    this.bufferedHostActivity = [];
    this.bufferedHostActivityLength = 0;
    buffered.forEach(this.sendHostActivity);
  }

  /**
   * @param {WhiteboardHostRequestMethod} method The request that produced the response.
   * @param {RequestId} id The request ID.
   * @param {Record<string, unknown>} response The result or safe error.
   * @returns {void}
   */
  private postHostResponse(
    method: WhiteboardHostRequestMethod,
    id: RequestId,
    response: Record<string, unknown>
  ): void {
    if (!this.canServeHostRequest(method)) return;

    try {
      this.post({id, ...response});
    } catch {
      this.fail('editor-render');
    }
  }

  /**
   * @param {string} message The incoming activity for this board.
   * @returns {void}
   */
  private sendHostActivity = (message: string): void => {
    if (typeof message !== 'string' || !this.hostBridgeIsActive()) return;

    if (!this.hostContentLoaded) {
      if (
        this.bufferedHostActivity.length >= MAX_BUFFERED_HOST_MESSAGES ||
        this.bufferedHostActivityLength + message.length > MAX_BUFFERED_HOST_MESSAGE_LENGTH
      ) {
        this.fail('board-content');

        return;
      }
      this.bufferedHostActivity.push(message);
      this.bufferedHostActivityLength += message.length;

      return;
    }

    try {
      this.post({method: 'whiteboard.onIncomingBoardMessage', params: {message}});
    } catch {
      this.fail('editor-render');
    }
  };

  /**
   * Signals the mounted editor to reload its board after its own Mercury connection recovers.
   * @param {WhiteboardMercuryState} state The Board Mercury connection state.
   * @returns {void}
   */
  private sendHostMercuryState = (state: WhiteboardMercuryState): void => {
    if (!this.hostBridgeIsActive()) return;

    if (state === 'terminal') {
      this.fail('board-realtime');

      return;
    }
    if (state === 'offline') {
      this.hostMercuryGeneration += 1;
      this.hostContentLoaded = false;
      this.bufferedHostActivity = [];
      this.bufferedHostActivityLength = 0;
    }

    try {
      this.post({
        method: state === 'online' ? 'network.mercuryOnline' : 'network.mercuryOffline',
        params: {},
      });
    } catch {
      this.fail('editor-render');
    }
  };

  /**
   * @param {boolean} preserveSaves Whether to keep old-board saves during the exit handshake.
   * @returns {void}
   */
  private cancelHostRequests(preserveSaves = false): void {
    this.hostRequests.forEach(({method, abort, timer}, id) => {
      if (preserveSaves && method === 'whiteboard.addContents') return;

      this.hostRequests.delete(id);
      this.host?.clearTimeout(timer);
      abort.abort();
    });
  }

  /** @returns {void} */
  private stopHostNetworking(): void {
    this.drainingReplacementSaves = false;
    this.bufferedHostActivity = [];
    this.bufferedHostActivityLength = 0;
    this.cancelHostRequests();

    const unsubscribe = this.hostUnsubscribe;

    this.hostUnsubscribe = undefined;
    if (unsubscribe) this.retireHostSubscription(unsubscribe);
  }

  /**
   * Waits for the adapter's bounded cleanup before a replacement editor opens.
   * @param {Function} unsubscribe The adapter's session disposer.
   * @returns {void}
   */
  private retireHostSubscription(unsubscribe: () => void | Promise<void>): void {
    try {
      this.hostRetiring = Promise.resolve(unsubscribe()).catch(() => undefined);
    } catch {
      // The frame and all of its requests are invalidated even if the adapter fails to detach.
    }
  }

  /**
   * @param {RequestId} id The load-complete request ID.
   * @param {unknown} params The reported board reference.
   * @returns {void}
   */
  private handleBoardLoaded(id: RequestId, params: unknown): void {
    if (!isRecord(params) || params.boardUrl !== this.boardUrl) {
      this.fail('editor-render');

      return;
    }

    try {
      this.post({id, result: null});
    } catch {
      this.fail('editor-render');

      return;
    }

    this.boardLoaded = true;
    this.resolveOpenIfReady();
  }

  /** @returns {void} */
  private resolveOpenIfReady(): void {
    if (this.boardLoaded && this.rendererLoaded) {
      this.state = 'open';
      this.clearTimer();
      this.pendingOpen?.resolve();
      this.pendingOpen = undefined;
    }
  }

  /** @returns {void} */
  private failOpenTimeout(): void {
    // The editor can signal readiness before its own origin policy accepts initialization.
    const awaitingContext =
      this.contextSent && !this.hostRequestReceived && !this.boardLoaded && !this.rendererLoaded;

    this.fail(awaitingContext ? 'editor-context' : this.pendingOpenStage());
  }

  /** @returns {WhiteboardEditorOpenStage} The current Open stage. */
  private pendingOpenStage(): WhiteboardEditorOpenStage {
    if (!this.contextSent) return this.contextRequest ? 'board-access' : 'editor-connect';

    const waitingForContents = Array.from(this.hostRequests.values()).some(
      ({method}) => method === 'whiteboard.getContent'
    );

    return waitingForContents && !this.hostContentLoaded ? 'board-content' : 'editor-render';
  }

  /**
   * @param {WhiteboardEditorOpenStage} stage The failed stage if the failure was not classified.
   * @param {unknown} [error] A failure from the host adapter.
   * @returns {void}
   */
  private fail(stage: WhiteboardEditorOpenStage, error?: unknown): void {
    this.rejectOpen(
      error instanceof WhiteboardEditorOpenError ? error : new WhiteboardEditorOpenError(stage)
    );
    this.release();
  }

  /**
   * @param {Error} error The reason the pending Open was cancelled.
   * @returns {void}
   */
  private rejectOpen(error: Error): void {
    this.pendingOpen?.reject(error);
    this.pendingOpen = undefined;
  }

  /** @returns {void} */
  private clearTimer(): void {
    if (this.timer !== undefined) {
      this.host?.clearTimeout(this.timer);
      this.timer = undefined;
    }
  }

  /** @returns {void} */
  private release(): void {
    if (this.state === 'closed') {
      return;
    }

    this.state = 'closed';
    this.stopHostNetworking();
    this.clearTimer();
    if (!this.contextSent) {
      this.contextRequest?.abort();
    }
    this.host?.removeEventListener('message', this.handleMessage);
    this.iframe?.removeEventListener('load', this.handleFrameLoad);

    const hasNewNavigation = this.frameObserver
      ?.takeRecords()
      .some((record) => record.type === 'attributes');

    this.frameObserver?.disconnect();
    const {navigation, iframe} = this;

    if (
      navigation &&
      !hasNewNavigation &&
      iframe.ownerDocument.defaultView === this.host &&
      iframe.getAttribute('src') === navigation.href &&
      !iframe.hasAttribute('srcdoc')
    ) {
      iframe.removeAttribute('src');
    }
    this.frameObserver = undefined;
    this.navigation = undefined;
    this.frameWindow = undefined;
    this.host = undefined;
    this.contextRequest = undefined;
    this.resolveClose?.(this.hostRetiring);
    this.resolveClose = undefined;
  }

  /**
   * @param {object} message A message for the approved frame only.
   * @returns {void}
   */
  private post(message: Record<string, unknown>): void {
    const {frameWindow, navigation} = this;

    if (!frameWindow || !navigation || !this.ownsNavigation()) {
      throw new Error('The whiteboard frame is unavailable.');
    }

    frameWindow.postMessage({jsonrpc: '2.0', ...message}, navigation.origin);
  }
}
