/* Serial pagination and encrypted save batches preserve the Board stream's order. */
/* eslint-disable no-await-in-loop */
import {
  WhiteboardEditorOpenError,
  type WhiteboardEditorOpenStage,
  type WhiteboardHostNetworking,
  type WhiteboardHostRequestMethod,
  type WhiteboardMercuryState,
} from './whiteboard-frame';

const MAX_MESSAGE_LENGTH = 1024 * 1024;
const MAX_BATCH_LENGTH = 8 * MAX_MESSAGE_LENGTH;
const MAX_MESSAGES = 1024;
const MAX_PAGES = 1000;
const CLOSE_TIMEOUT_MS = 3000;
const ACTIVITY_TIMEOUT_MS = 15_000;
const RECONNECT_TIMEOUT_MS = 60_000;
const uuidPattern = /^[\da-f]{8}-[\da-f]{4}-[\da-f]{4}-[\da-f]{4}-[\da-f]{12}$/i;
const connectionOwners = new WeakMap<object, Map<string, symbol>>();

type Dictionary = Record<string, unknown>;
type PersistenceQueue = {tail: Promise<void>; settledListeners: Set<() => void>};

const persistenceQueues = new WeakMap<object, Map<string, PersistenceQueue>>();

type BoardFormat = {version: string; capabilities: string[]};
type BoardChannel = {
  channelUrl: string;
  channelId: string;
  defaultEncryptionKeyUrl: string;
  format: BoardFormat;
  displayName?: string;
  name?: string;
  type?: string;
  creatorId?: string;
};
type RealtimeSocketEvent = 'message' | 'sequence-mismatch';
type RealtimeSocket = {
  on(event: RealtimeSocketEvent, callback: (event?: unknown) => void): void;
  removeListener(event: RealtimeSocketEvent, callback: (event?: unknown) => void): void;
};
type RealtimeChannel = {
  binding: string;
  connected: boolean;
  socket?: RealtimeSocket | null;
  on(event: string, callback: (event?: unknown) => void): void;
  off(event: string, callback: (event?: unknown) => void): void;
  disconnect(): Promise<unknown>;
};
type HostWebex = {
  request(options: Dictionary): Promise<{body: unknown; headers?: Record<string, unknown>}>;
  internal: {
    services: {
      getServiceFromUrl(url: string): {name: string} | undefined;
      isValidHost(host: string): boolean;
    };
    device: {userId: string; deviceType: string; webSocketUrl?: string};
    encryption: {
      encryptText(key: string, message: string): Promise<string>;
      decryptText(key: string, message: string): Promise<string>;
    };
    feature: {getFeature(type: string, name: string): Promise<unknown>};
    board: {
      getChannel(channel: {channelUrl: string}): Promise<unknown>;
      config: {numberContentsPerPageForGet: number; numberContentsPerPageForAdd: number};
      realtime: {
        realtimeChannels: {
          get(id: string): RealtimeChannel | undefined;
          add(channel: {channelId: string; socketUrl: string; binding: string}): unknown;
          remove(id: string): unknown;
        };
        connectByOpenNewMercuryConnection(channel: BoardChannel): Promise<unknown>;
        publishEncrypted(channel: BoardChannel, payload: Dictionary, type: string): unknown;
      };
    };
  };
};

interface HostWhiteboardSession {
  getContext(signal: AbortSignal): Promise<Dictionary>;
  networking: WhiteboardHostNetworking;
  close(): Promise<void>;
}

/**
 * Creates a sanitized error without including service responses, keys, or board content.
 * @param {string} code Stable error code.
 * @returns {Error} The host error.
 */
function hostError(code = 'WHITEBOARD_OPERATION_FAILED'): Error & {code: string} {
  return Object.assign(new Error('Whiteboard networking is unavailable.'), {code});
}

/**
 * Tests an untrusted object boundary.
 * @param {unknown} value The candidate.
 * @returns {boolean} Whether it is a record.
 */
function isRecord(value: unknown): value is Dictionary {
  return Boolean(value && typeof value === 'object' && !Array.isArray(value));
}

/**
 * Retains an open stage and optional HTTP status without forwarding a service response.
 * @param {WhiteboardEditorOpenStage} stage The failed stage.
 * @param {unknown} error The internal error.
 * @returns {WhiteboardEditorOpenError} Safe open failure.
 */
function openError(stage: WhiteboardEditorOpenStage, error: unknown): WhiteboardEditorOpenError {
  if (error instanceof WhiteboardEditorOpenError) return error;

  const status = isRecord(error) ? error.statusCode : undefined;

  return new WhiteboardEditorOpenError(stage, typeof status === 'number' ? status : undefined);
}

/**
 * Validates a bounded list of protocol strings.
 * @param {unknown} value The candidate list.
 * @param {number} maximum Maximum list length.
 * @param {number} itemLength Maximum individual string length.
 * @returns {Array<string>} A copied list.
 */
function stringList(value: unknown, maximum: number, itemLength: number): string[] {
  if (
    !Array.isArray(value) ||
    value.length > maximum ||
    value.some((item) => typeof item !== 'string' || item.length > itemLength)
  ) {
    throw hostError('WHITEBOARD_INVALID_ARGUMENT');
  }

  return value.slice();
}

/**
 * Restricts authenticated requests to a discovered Board channel and its contents.
 * @param {HostWebex} webex The registered SDK host.
 * @param {string} input The URL to validate.
 * @param {string} boardUrl The channel URL, for pagination checks.
 * @returns {URL} The validated URL.
 */
function validateBoardUrl(webex: HostWebex, input: string, boardUrl?: string): URL {
  let url: URL;

  try {
    url = new URL(input);
  } catch {
    throw hostError('WHITEBOARD_INVALID_ARGUMENT');
  }

  if (
    url.protocol !== 'https:' ||
    url.username ||
    url.password ||
    url.hash ||
    webex.internal.services.getServiceFromUrl(url.href)?.name !== 'board'
  ) {
    throw hostError('WHITEBOARD_INVALID_ARGUMENT');
  }

  if (boardUrl) {
    const board = new URL(boardUrl);

    if (url.origin !== board.origin || url.pathname !== `${board.pathname}/contents`) {
      throw hostError('WHITEBOARD_INVALID_ARGUMENT');
    }
  } else if (url.search || !/\/channels\/[^/%\\]+$/.test(url.pathname)) {
    throw hostError('WHITEBOARD_INVALID_ARGUMENT');
  }

  return url;
}

/**
 * Projects trusted Board metadata while retaining encryption metadata only in the host.
 * @param {unknown} value The service response.
 * @param {string} boardUrl The previously validated channel URL.
 * @returns {BoardChannel} The host-only channel.
 */
function readChannel(value: unknown, boardUrl: string): BoardChannel {
  if (
    !isRecord(value) ||
    value.channelUrl !== boardUrl ||
    typeof value.channelId !== 'string' ||
    !value.channelId ||
    typeof value.defaultEncryptionKeyUrl !== 'string' ||
    !value.defaultEncryptionKeyUrl ||
    !isRecord(value.format) ||
    typeof value.format.version !== 'string' ||
    !value.format.version
  ) {
    throw hostError();
  }

  const channel: BoardChannel = {
    channelUrl: boardUrl,
    channelId: value.channelId,
    defaultEncryptionKeyUrl: value.defaultEncryptionKeyUrl,
    format: {
      version: value.format.version,
      capabilities: stringList(value.format.capabilities || [], 128, 128),
    },
  };

  ['displayName', 'name', 'type', 'creatorId'].forEach((key) => {
    if (typeof value[key] === 'string') {
      Object.assign(channel, {[key]: value[key]});
    }
  });

  return channel;
}

/**
 * Reads only the next relation from an HTTP Link header.
 * @param {unknown} header The response header.
 * @returns {string} The next URL, if present.
 */
function nextPage(header: unknown): string | undefined {
  const values = Array.isArray(header) ? header : [header];

  for (const value of values) {
    if (typeof value === 'string') {
      const match = /<([^>]+)>\s*;\s*rel=["']?next["']?(?:\s*,|\s*$)/i.exec(value);

      if (match) {
        return match[1];
      }
    }
  }

  return undefined;
}

/**
 * Creates an inert, board-scoped bridge. A connection is acquired only after subscription
 * and the first content request. No credentials or encryption metadata leave this object.
 * @param {HostWebex} webex The signed-in SDK instance.
 * @param {string} boardUrl The authoritative meeting presentation URL.
 * @param {string} displayName Name of the signed-in participant from current meeting state.
 * @param {Function} canDownloadPdf Reads the participant's current PDF download permission.
 * @returns {HostWhiteboardSession} The private editor session.
 */
export default function createHostWhiteboardSession(
  webex: HostWebex,
  boardUrl: string,
  displayName?: string,
  canDownloadPdf?: () => boolean
): HostWhiteboardSession {
  try {
    validateBoardUrl(webex, boardUrl);
  } catch (error) {
    throw openError('board-access', error);
  }

  const lifetime = new AbortController();
  const {realtime} = webex.internal.board;
  const owner = Symbol('whiteboard-host');
  const userName = typeof displayName === 'string' ? displayName.slice(0, 256) : '';
  let metadata: Promise<BoardChannel> | undefined;
  let channel: BoardChannel | undefined;
  let connection: RealtimeChannel | undefined;
  let ingressSocket: RealtimeSocket | undefined;
  const ingressActivities = new WeakMap<object, ((data?: Dictionary) => void) | undefined>();
  let setup: Promise<void> | undefined;
  let cleanup: Promise<void> | undefined;
  let subscriber: ((message: string) => void) | undefined;
  let mercurySubscriber: ((state: WhiteboardMercuryState) => void) | undefined;
  let reconnect:
    | {promise: Promise<void>; resolve: () => void; timer: ReturnType<typeof setTimeout>}
    | undefined;
  let mercuryGeneration = 0;
  let activityLifetime = new AbortController();
  let onlineNotificationPending = false;
  let snapshotRecoveryPending = false;
  let loaded = false;
  let loading = false;
  let desynced = false;
  let pending: string[] = [];
  let pendingLength = 0;
  let pendingPersistence: PersistenceQueue | undefined;
  let receiveQueue = Promise.resolve();
  let publishQueue = Promise.resolve();
  let receiveCount = 0;
  let receiveLength = 0;

  /**
   * Checks session and request cancellation before any work with remote effects.
   * @param {AbortSignal} signal The current request signal.
   * @returns {void}
   */
  function assertActive(signal?: AbortSignal): void {
    if (lifetime.signal.aborted || signal?.aborted) {
      throw hostError('WHITEBOARD_ABORTED');
    }
  }

  /**
   * Makes SDK operations cancellable locally and observes all late rejections.
   * @param {Promise<T>} work The underlying SDK operation.
   * @param {AbortSignal} signal The request signal.
   * @param {WhiteboardEditorOpenStage} stage Optional initial editor operation.
   * @returns {Promise<T>} The cancellation-aware result.
   */
  function wait<T>(
    work: Promise<T>,
    signal?: AbortSignal,
    stage?: WhiteboardEditorOpenStage
  ): Promise<T> {
    return new Promise((resolve, reject) => {
      let remove = () => {};
      const abort = () => {
        remove();
        reject(hostError('WHITEBOARD_ABORTED'));
      };
      remove = () => {
        lifetime.signal.removeEventListener('abort', abort);
        signal?.removeEventListener('abort', abort);
      };

      lifetime.signal.addEventListener('abort', abort, {once: true});
      signal?.addEventListener('abort', abort, {once: true});
      work.then(
        (value) => {
          remove();
          try {
            assertActive(signal);
            resolve(value);
          } catch (error) {
            reject(error);
          }
        },
        (error) => {
          remove();
          reject(stage ? openError(stage, error) : hostError());
        }
      );
      if (lifetime.signal.aborted || signal?.aborted) {
        abort();
      }
    });
  }

  /**
   * Loads metadata without creating a socket.
   * @param {AbortSignal} signal The request signal.
   * @returns {Promise<BoardChannel>} The verified channel.
   */
  async function getChannel(signal: AbortSignal): Promise<BoardChannel> {
    assertActive(signal);
    if (!metadata) {
      metadata = webex.internal.board
        .getChannel({channelUrl: boardUrl})
        .then((value) => {
          assertActive();
          channel = readChannel(value, boardUrl);

          return channel;
        })
        .catch((error) => {
          metadata = undefined;
          throw error;
        });
    }

    return wait(metadata, signal, 'board-access');
  }

  /**
   * Marks a gap without pretending that realtime delivery is still synchronized.
   * @returns {void}
   */
  function markDesynced(): void {
    desynced = true;
    loaded = false;
  }

  /** @returns {void} Invalidates the snapshot and activity captured before a Mercury gap. */
  function invalidateSnapshot(): void {
    mercuryGeneration += 1;
    activityLifetime.abort();
    activityLifetime = new AbortController();
    receiveQueue = Promise.resolve();
    publishQueue = Promise.resolve();
    receiveCount = 0;
    receiveLength = 0;
    markDesynced();
    pending = [];
    pendingLength = 0;
  }

  /** @returns {boolean} Whether the Board channel still belongs to this session. */
  function ownsConnection(): boolean {
    return Boolean(
      !lifetime.signal.aborted &&
        connection &&
        channel &&
        realtime.realtimeChannels.get(channel.channelId) === connection
    );
  }

  /** @returns {void} Ends this editor and its Board connection when recovery fails. */
  function retireEditor(): void {
    if (!ownsConnection()) return;

    try {
      mercurySubscriber?.('terminal');
    } finally {
      // close() also removes the listeners that call retireEditor().
      // eslint-disable-next-line no-use-before-define
      close();
    }
  }

  /** @returns {void} Invalidates the current snapshot and its queued realtime activity. */
  function onMercuryOffline(): void {
    if (reconnect || !ownsConnection()) return;

    let resolve!: () => void;
    const promise = new Promise<void>((complete) => {
      resolve = complete;
    });

    // Mercury does not emit an event when its reconnect promise exhausts its retries.
    reconnect = {promise, resolve, timer: setTimeout(retireEditor, RECONNECT_TIMEOUT_MS)};
    snapshotRecoveryPending = false;
    invalidateSnapshot();
    if (!onlineNotificationPending) mercurySubscriber?.('offline');
    onlineNotificationPending = false;
  }

  /** @returns {void} Announces recovery after an existing content request has settled. */
  function notifyMercuryOnline(): void {
    if (onlineNotificationPending && !loading && connection?.connected && ownsConnection()) {
      onlineNotificationPending = false;
      mercurySubscriber?.('online');
    }
  }

  /** @returns {void} Resumes content requests only after the owned socket reconnects. */
  function onMercuryOnline(): void {
    if (!reconnect || !connection?.connected || !ownsConnection()) return;

    const {resolve, timer} = reconnect;

    clearTimeout(timer);
    reconnect = undefined;
    onlineNotificationPending = true;
    resolve();
    notifyMercuryOnline();
  }

  /** @returns {void} Requests a fresh snapshot on the current socket. */
  function requestSnapshotRecovery(): void {
    if (reconnect || !connection?.connected || !ownsConnection()) return;

    // Every recovery request invalidates the snapshot and activity already in flight.
    invalidateSnapshot();
    if (snapshotRecoveryPending) return;

    snapshotRecoveryPending = true;
    if (!onlineNotificationPending) mercurySubscriber?.('offline');
    onlineNotificationPending = true;
    notifyMercuryOnline();
  }

  /** @returns {void} Refreshes a provisional snapshot once the earlier writes settle. */
  function onPersistenceSettled(): void {
    pendingPersistence = undefined;
    if (loading) invalidateSnapshot();
    else requestSnapshotRecovery();
  }

  /** @returns {void} Allows reading during a stalled save and defers outbound edits. */
  function observePendingPersistence(): void {
    const queue = persistenceQueues.get(realtime)?.get(boardUrl);

    if (queue && !pendingPersistence) {
      pendingPersistence = queue;
      queue.settledListeners.add(onPersistenceSettled);
    }
  }

  /**
   * Delivers an opaque native message, preserving order and bounding initial-load buffers.
   * @param {string} message The decrypted native message.
   * @returns {void}
   */
  function deliver(message: string): void {
    assertActive();
    if (typeof message !== 'string' || message.length > MAX_MESSAGE_LENGTH) {
      requestSnapshotRecovery();

      return;
    }
    if (loading || !loaded) {
      if (pending.length >= MAX_MESSAGES || pendingLength + message.length > MAX_BATCH_LENGTH) {
        requestSnapshotRecovery();

        return;
      }
      pending.push(message);
      pendingLength += message.length;
    } else {
      subscriber?.(message);
    }
  }

  /**
   * Validates and reads the Board payload before or after Mercury's activity transform.
   * @param {Dictionary} data The activity from the dedicated Board route.
   * @returns {{message: string, encrypted: boolean}} The bounded native message.
   */
  function readActivity(data: Dictionary): {message: string; encrypted: boolean; key: string} {
    const wrapped =
      isRecord(data.payload) &&
      typeof data.payload.payload === 'string' &&
      typeof data.payload.encryptionKeyUrl === 'string'
        ? data.payload
        : undefined;
    const encryptionKeyUrl =
      wrapped?.encryptionKeyUrl ??
      (isRecord(data.envelope) ? data.envelope.encryptionKeyUrl : undefined);
    const payload = wrapped?.payload ?? data.payload;
    const encrypted = typeof payload === 'string';
    const message = encrypted
      ? payload
      : (isRecord(payload) || Array.isArray(payload)) && JSON.stringify(payload);

    if (
      typeof message !== 'string' ||
      message.length > (encrypted ? MAX_MESSAGE_LENGTH * 2 : MAX_MESSAGE_LENGTH) ||
      !channel ||
      encryptionKeyUrl !== channel.defaultEncryptionKeyUrl
    ) {
      throw hostError();
    }

    return {message, encrypted, key: channel.defaultEncryptionKeyUrl};
  }

  /**
   * @param {Dictionary} envelope The envelope from the Board socket or Mercury.
   * @returns {boolean} Whether the activity belongs to this Board route and channel.
   */
  function isBoardActivity(envelope: Dictionary): envelope is Dictionary & {data: Dictionary} {
    const {headers, data} = envelope;

    return (
      isRecord(headers) &&
      headers.route === connection?.binding &&
      isRecord(data) &&
      data.eventType === 'board.activity' &&
      isRecord(data.envelope) &&
      data.envelope.channelId === channel?.channelId
    );
  }

  /**
   * Reserves a delivery slot before Mercury's asynchronous activity transform.
   * @param {RealtimeSocket} this The SDK Socket that emitted the event.
   * @param {unknown} event The SDK Socket event containing the original Mercury envelope.
   * @returns {void}
   */
  function recordActivityIngress(this: RealtimeSocket, event?: unknown): void {
    if (
      this !== ingressSocket ||
      reconnect ||
      !ownsConnection() ||
      !isRecord(event) ||
      !isRecord(event.data) ||
      !isBoardActivity(event.data) ||
      ingressActivities.has(event.data)
    ) {
      return;
    }

    const {data: envelope} = event;
    let length: number;

    // Keep a weak marker to discard repeated ingress or completion of this envelope.
    ingressActivities.set(envelope, undefined);
    try {
      length = readActivity(envelope.data).message.length;
    } catch {
      requestSnapshotRecovery();

      return;
    }
    if (receiveCount >= MAX_MESSAGES || receiveLength + length > MAX_BATCH_LENGTH * 2) {
      requestSnapshotRecovery();

      return;
    }

    const {signal: generation} = activityLifetime;
    const activity = new AbortController();
    const cancel = () => activity.abort();
    const timer = setTimeout(cancel, ACTIVITY_TIMEOUT_MS);
    const transformed = new Promise<Dictionary | undefined>((complete) => {
      ingressActivities.set(envelope, complete);
    });

    generation.addEventListener('abort', cancel, {once: true});
    receiveCount += 1;
    receiveLength += length;
    receiveQueue = receiveQueue
      .then(async () => {
        const data = await wait(transformed, activity.signal);

        if (!data) throw hostError();

        const {message, encrypted, key} = readActivity(data);
        const plaintext = encrypted
          ? await wait(webex.internal.encryption.decryptText(key, message), activity.signal)
          : message;

        assertActive(activity.signal);
        if (this === ingressSocket && ownsConnection()) deliver(plaintext);
      })
      .catch(() => {
        if (!generation.aborted && this === ingressSocket) requestSnapshotRecovery();
      })
      .finally(() => {
        clearTimeout(timer);
        generation.removeEventListener('abort', cancel);
        ingressActivities.set(envelope, undefined);
        if (!generation.aborted) {
          receiveCount -= 1;
          receiveLength -= length;
        }
      });
  }

  /**
   * Handles a sequence gap only on the active SDK Socket.
   * @param {RealtimeSocket} this The SDK Socket that emitted the event.
   * @returns {void}
   */
  function onSocketSequenceMismatch(this: RealtimeSocket): void {
    if (this === ingressSocket) requestSnapshotRecovery();
  }

  /** @returns {void} Tracks activity on the active socket of the owned Board connection. */
  function observeIngressSocket(): void {
    const socket = connection?.socket ?? undefined;

    if (socket === ingressSocket) return;

    const replacingSocket = Boolean(ingressSocket && socket);

    ingressSocket?.removeListener('message', recordActivityIngress);
    ingressSocket?.removeListener('sequence-mismatch', onSocketSequenceMismatch);
    ingressSocket = socket;
    ingressSocket?.on('message', recordActivityIngress);
    ingressSocket?.on('sequence-mismatch', onSocketSequenceMismatch);
    // A make-before-break switchover can skip activity before the new socket becomes active.
    if (replacingSocket) requestSnapshotRecovery();
  }

  /**
   * Completes the slot using the same envelope Mercury received from the socket.
   * @param {unknown} event The Board Mercury event.
   * @returns {void}
   */
  function receive(event?: unknown): void {
    if (!isRecord(event)) return;

    const complete = ingressActivities.get(event);

    if (!complete) return;

    ingressActivities.set(event, undefined);
    complete(isBoardActivity(event) ? event.data : undefined);
  }

  /** @returns {void} Retires the editor if the active Board socket is permanently offline. */
  function onMercuryTerminal(): void {
    if (!connection?.connected) retireEditor();
  }

  /**
   * @param {unknown} event The socket close event forwarded by Mercury.
   * @returns {void} Ignores closure of the old socket after a switchover.
   */
  function onMercuryReplaced(event?: unknown): void {
    // Mercury reports an active 4001 as permanent, and a retired 4001 as replaced.
    if (isRecord(event) && event.code === 4001) return;

    onMercuryTerminal();
  }

  /**
   * Detaches only this editor's event handlers.
   * @returns {void}
   */
  function removeListeners(): void {
    connection?.off('event:board.activity', receive);
    connection?.off('offline', onMercuryOffline);
    connection?.off('offline.permanent', onMercuryTerminal);
    connection?.off('offline.replaced', onMercuryReplaced);
    connection?.off('online', onMercuryOnline);
    connection?.off('change:socket', observeIngressSocket);
    ingressSocket?.removeListener('message', recordActivityIngress);
    ingressSocket?.removeListener('sequence-mismatch', onSocketSequenceMismatch);
    ingressSocket = undefined;
  }

  /**
   * Acquires a separate channel-scoped connection without borrowing another editor's socket.
   * @param {BoardChannel} board The verified channel.
   * @returns {Promise<void>} Connection readiness.
   */
  async function connect(board: BoardChannel): Promise<void> {
    let owners = connectionOwners.get(realtime);

    if (!owners) {
      owners = new Map();
      connectionOwners.set(realtime, owners);
    }
    if (owners.has(board.channelId) || realtime.realtimeChannels.get(board.channelId)) {
      throw new WhiteboardEditorOpenError('board-realtime-busy');
    }
    owners.set(board.channelId, owner);
    const registration = await wait(
      webex.request({
        method: 'POST',
        api: 'board',
        uri: `${board.channelUrl}/register`,
        body: {action: 'ADD'},
      }),
      undefined,
      'board-registration'
    );

    assertActive();
    if (
      !isRecord(registration.body) ||
      typeof registration.body.webSocketUrl !== 'string' ||
      typeof registration.body.binding !== 'string' ||
      !registration.body.binding
    ) {
      throw new WhiteboardEditorOpenError('board-registration');
    }
    if (realtime.realtimeChannels.get(board.channelId)) {
      throw new WhiteboardEditorOpenError('board-realtime-busy');
    }
    let socketUrl: URL;

    try {
      socketUrl = new URL(registration.body.webSocketUrl);
    } catch {
      throw new WhiteboardEditorOpenError('board-realtime-route');
    }
    const httpsSocketUrl = new URL(socketUrl.href);

    httpsSocketUrl.protocol = 'https:';
    const discoveredMercury = [socketUrl.href, httpsSocketUrl.href].some((url) =>
      /^mercury(?:connection(?:partition\d+)?)?$/i.test(
        webex.internal.services.getServiceFromUrl(url)?.name ?? ''
      )
    );
    let deviceMercury = false;

    if (webex.internal.device.webSocketUrl) {
      const knownSocket = new URL(webex.internal.device.webSocketUrl);

      deviceMercury = knownSocket.protocol === 'wss:' && knownSocket.origin === socketUrl.origin;
    }

    // Board returns a socket route, which can have a different path from the HTTP
    // service URL. Mercury validates those destinations against the host catalog.
    if (
      socketUrl.protocol !== 'wss:' ||
      socketUrl.username ||
      socketUrl.password ||
      socketUrl.hash ||
      (!discoveredMercury && !deviceMercury && !webex.internal.services.isValidHost(socketUrl.host))
    ) {
      throw new WhiteboardEditorOpenError('board-realtime-route');
    }
    realtime.realtimeChannels.add({
      channelId: board.channelId,
      socketUrl: socketUrl.href,
      binding: registration.body.binding,
    });
    connection = realtime.realtimeChannels.get(board.channelId);
    if (!connection) {
      throw hostError();
    }
    connection.on('event:board.activity', receive);
    connection.on('offline', onMercuryOffline);
    connection.on('offline.permanent', onMercuryTerminal);
    connection.on('offline.replaced', onMercuryReplaced);
    connection.on('online', onMercuryOnline);
    connection.on('change:socket', observeIngressSocket);
    observeIngressSocket();
    await realtime.connectByOpenNewMercuryConnection(board);
    assertActive();
  }

  /**
   * Loads persisted native content, following only safe next links.
   * @param {AbortSignal} signal The request signal.
   * @returns {Promise<string[]>} Decrypted content chunks in service order.
   */
  async function fetchBoardContent(signal: AbortSignal): Promise<string[]> {
    const content: string[] = [];
    const visited = new Set<string>();
    let uri: string | undefined = `${boardUrl}/contents`;
    let totalLength = 0;

    while (uri) {
      assertActive(signal);
      validateBoardUrl(webex, uri, boardUrl);
      if (visited.has(uri) || visited.size >= MAX_PAGES) {
        throw hostError();
      }
      const firstPage = visited.size === 0;

      visited.add(uri);
      // Board.getContents applies a legacy JSON.parse/defaults transform. Native
      // content is an opaque stream, so use the same SDK transport without that transform.
      const response = await wait(
        webex.request({
          method: 'GET',
          uri,
          ...(firstPage && {
            qs: {contentsLimit: webex.internal.board.config.numberContentsPerPageForGet},
          }),
          disableTransform: true,
        }),
        signal,
        'board-content'
      );

      if (!isRecord(response.body) || !Array.isArray(response.body.items)) {
        throw hostError();
      }
      let chunk = '';

      for (const item of response.body.items) {
        assertActive(signal);
        if (!isRecord(item) || typeof item.encryptionKeyUrl !== 'string') {
          throw hostError();
        }
        if (typeof item.payload === 'string') {
          const message = await wait(
            webex.internal.encryption.decryptText(item.encryptionKeyUrl, item.payload),
            signal,
            'board-content'
          );

          totalLength += message.length;
          if (totalLength > MAX_BATCH_LENGTH * 8) {
            throw hostError();
          }
          chunk += message;
        }
      }
      content.push(chunk);
      uri = nextPage(response.headers?.link);
    }

    return content;
  }

  /**
   * Repeats a snapshot read interrupted by socket loss, within the current request's timeout.
   * @param {AbortSignal} signal The request signal.
   * @returns {Promise} Native content chunks from the current connection generation.
   */
  async function loadCurrentSnapshot(
    signal: AbortSignal
  ): Promise<{content: string[]; generation: number}> {
    for (;;) {
      assertActive(signal);
      while (reconnect) await wait(reconnect.promise, signal, 'board-realtime');

      const generation = mercuryGeneration;

      desynced = false;
      try {
        observePendingPersistence();
        const content = await fetchBoardContent(signal);

        await wait(receiveQueue, signal);
        assertActive(signal);
        if (generation === mercuryGeneration) {
          if (desynced || !connection?.connected || !ownsConnection()) {
            throw hostError('WHITEBOARD_STATE_UNAVAILABLE');
          }

          return {content, generation};
        }
      } catch (error) {
        if (generation === mercuryGeneration) throw error;
      }
    }
  }

  /**
   * Loads the snapshot after realtime listeners are active, following only safe next links.
   * @param {AbortSignal} signal The request signal.
   * @returns {Promise<Dictionary>} Native content chunks.
   */
  async function getContent(signal: AbortSignal): Promise<Dictionary> {
    if (!subscriber || loading) {
      throw hostError('WHITEBOARD_CONFLICT');
    }
    loading = true;
    loaded = false;

    try {
      const board = await getChannel(signal);

      if (!setup) {
        setup = connect(board);
      }
      await wait(setup, signal, 'board-realtime');
      let snapshot: Awaited<ReturnType<typeof loadCurrentSnapshot>>;

      do {
        snapshot = await loadCurrentSnapshot(signal);
        assertActive(signal);
      } while (snapshot.generation !== mercuryGeneration);

      if (!onlineNotificationPending) {
        loaded = true;
        snapshotRecoveryPending = false;
        const messages = pending;

        pending = [];
        pendingLength = 0;
        // The frame queues these notifications until it posts the matching snapshot response.
        messages.forEach((message) => subscriber?.(message));
      }

      return {content: snapshot.content};
    } catch (error) {
      markDesynced();
      if (!onlineNotificationPending) snapshotRecoveryPending = false;
      throw openError('board-content', error);
    } finally {
      loading = false;
      notifyMercuryOnline();
    }
  }

  /**
   * Persists raw native strings in serial encrypted service batches.
   * @param {Dictionary} params Validated RPC parameters.
   * @param {AbortSignal} signal The request signal.
   * @returns {Promise<Dictionary>} HTTP completion, without implying realtime delivery.
   */
  async function addContents(params: Dictionary, signal: AbortSignal): Promise<Dictionary> {
    if (!loaded || desynced || pendingPersistence) {
      throw hostError('WHITEBOARD_STATE_UNAVAILABLE');
    }

    const messages = stringList(params.messages, MAX_MESSAGES, MAX_MESSAGE_LENGTH);
    const generation = mercuryGeneration;
    const board = await getChannel(signal);

    if (
      !isRecord(params.format) ||
      params.format.version !== board.format.version ||
      messages.reduce((length, message) => length + message.length, 0) > MAX_BATCH_LENGTH
    ) {
      throw hostError('WHITEBOARD_INVALID_ARGUMENT');
    }
    const format = {version: board.format.version, capabilities: []};
    let queues = persistenceQueues.get(realtime);

    if (!queues) {
      queues = new Map();
      persistenceQueues.set(realtime, queues);
    }
    const queue = queues.get(boardUrl) || {
      tail: Promise.resolve(),
      settledListeners: new Set<() => void>(),
    };
    const persist = queue.tail.then(async () => {
      assertActive(signal);
      if (!loaded || desynced || pendingPersistence || generation !== mercuryGeneration) {
        throw hostError('WHITEBOARD_STATE_UNAVAILABLE');
      }
      const pageSize = Math.max(
        1,
        Math.min(webex.internal.board.config.numberContentsPerPageForAdd || 150, 150)
      );

      for (let offset = 0; offset < messages.length; offset += pageSize) {
        assertActive(signal);
        const body = await wait(
          Promise.all(
            messages.slice(offset, offset + pageSize).map(async (message) => ({
              payload: await webex.internal.encryption.encryptText(
                board.defaultEncryptionKeyUrl,
                message
              ),
              format,
              contentType: 'STRING',
              encryptionKeyUrl: board.defaultEncryptionKeyUrl,
              device: webex.internal.device.deviceType,
            }))
          ),
          signal
        );

        assertActive(signal);
        if (pendingPersistence || generation !== mercuryGeneration) {
          throw hostError('WHITEBOARD_STATE_UNAVAILABLE');
        }
        // The POST can still complete after the editor request times out.
        await webex.request({method: 'POST', uri: `${boardUrl}/contents`, body});
      }
    });

    const tail = persist.catch(() => undefined);
    const boardQueues = queues;

    queue.tail = tail;
    boardQueues.set(boardUrl, queue);
    tail.then(() => {
      if (queue.tail === tail) {
        boardQueues.delete(boardUrl);
        queue.settledListeners.forEach((notify) => notify());
        queue.settledListeners.clear();
      }
    });
    await wait(persist, signal);

    return {};
  }

  /**
   * Cancels and removes this session's connection, including a pending attempt.
   * @returns {Promise<void>} Cleanup completion.
   */
  async function disconnect(): Promise<void> {
    const board = channel;
    const ownedConnection = connection;

    try {
      if (
        ownedConnection &&
        board &&
        realtime.realtimeChannels.get(board.channelId) === ownedConnection
      ) {
        // Mercury cancels pending connect and reconnect attempts in disconnect().
        await ownedConnection.disconnect();
      }
    } finally {
      try {
        if (
          board &&
          ownedConnection &&
          realtime.realtimeChannels.get(board.channelId) === ownedConnection
        ) {
          realtime.realtimeChannels.remove(board.channelId);
        }
      } finally {
        if (board && connectionOwners.get(realtime)?.get(board.channelId) === owner) {
          connectionOwners.get(realtime)?.delete(board.channelId);
        }
      }
    }
  }

  /**
   * Immediately invalidates the editor and bounds the caller's cleanup wait.
   * @returns {Promise<void>} Bounded cleanup completion.
   */
  function close(): Promise<void> {
    if (!cleanup) {
      lifetime.abort();
      activityLifetime.abort();
      if (reconnect) clearTimeout(reconnect.timer);
      reconnect = undefined;
      subscriber = undefined;
      mercurySubscriber = undefined;
      pendingPersistence?.settledListeners.delete(onPersistenceSettled);
      pendingPersistence = undefined;
      pending = [];
      pendingLength = 0;
      removeListeners();
      const work = disconnect();

      cleanup = new Promise<void>((resolve) => {
        const timer = setTimeout(resolve, CLOSE_TIMEOUT_MS);
        const complete = () => {
          clearTimeout(timer);
          resolve();
        };

        work.then(complete, complete);
      });
    }

    return cleanup;
  }

  /**
   * Supplies only allowlisted, noncredential editor metadata.
   * @param {AbortSignal} signal The frame lifetime signal.
   * @returns {Promise<Dictionary>} A safe UCF host-networking context.
   */
  async function getContext(signal: AbortSignal): Promise<Dictionary> {
    const abort = () => {
      close();
    };

    assertActive(signal);
    signal.addEventListener('abort', abort, {once: true});
    const board = await getChannel(signal);
    const {userId} = webex.internal.device;

    if (!uuidPattern.test(userId)) {
      throw new WhiteboardEditorOpenError('board-access');
    }

    assertActive(signal);

    return {
      userId,
      userName,
      userEmail: '',
      boardName: board.displayName || board.name || '',
      isInteractive: true,
      isMLSMeeting: false,
      containerType: 'webex-js-sdk',
      boardChannel: {
        channelUrl: board.channelUrl,
        format: board.format,
        ...(board.type ? {type: board.type} : {}),
        ...(board.creatorId ? {creatorId: board.creatorId} : {}),
      },
      adminToggles: {
        disableSystemClipboard: true,
        disablePdfDownload: true,
        disablePdfDownloadExternalUsers: true,
      },
    };
  }

  /**
   * Dispatches only the private, explicitly supported editor RPCs.
   * @param {WhiteboardHostRequestMethod} method The allowlisted RPC method.
   * @param {unknown} input Untrusted parameters from the isolated frame.
   * @param {AbortSignal} signal The bounded request signal.
   * @returns {Promise<unknown>} The matching protocol response.
   */
  async function handleRequest(
    method: WhiteboardHostRequestMethod,
    input: unknown,
    signal: AbortSignal
  ): Promise<unknown> {
    assertActive(signal);
    const params = isRecord(input) ? input : {};

    if (method === 'whiteboard.getContent') {
      return getContent(signal);
    }
    if (method === 'whiteboard.addContents') {
      return addContents(params, signal);
    }
    if (method === 'whiteboard.publishRealtimeMessage') {
      const {message} = params;
      const board = channel;

      if (
        typeof message !== 'string' ||
        message.length > MAX_MESSAGE_LENGTH ||
        !loaded ||
        desynced ||
        pendingPersistence ||
        !board
      ) {
        throw hostError('WHITEBOARD_STATE_UNAVAILABLE');
      }
      const {signal: generation} = activityLifetime;
      const assertCanPublish = () => {
        assertActive(signal);
        if (generation.aborted || !loaded || desynced || pendingPersistence || !ownsConnection()) {
          throw hostError('WHITEBOARD_STATE_UNAVAILABLE');
        }
        if (!connection?.connected) {
          onMercuryOffline();
          throw hostError('WHITEBOARD_STATE_UNAVAILABLE');
        }
      };
      const publish = publishQueue.then(async () => {
        assertCanPublish();
        const {defaultEncryptionKeyUrl: key} = board;
        const payload = await wait(
          wait(webex.internal.encryption.encryptText(key, message), signal),
          generation
        );

        await wait(
          Promise.resolve()
            .then(() => {
              assertCanPublish();

              return realtime.publishEncrypted(board, {payload, encryptionKeyUrl: key}, 'STRING');
            })
            .catch((error: unknown) => {
              if (
                !generation.aborted &&
                isRecord(error) &&
                error.message === 'INVALID_STATE_ERROR'
              ) {
                onMercuryOffline();
              }
              throw error;
            }),
          signal
        );
      });

      publishQueue = publish.catch(() => undefined);
      await wait(wait(publish, generation), signal);

      return {};
    }
    if (method === 'whiteboard.getPeople') {
      const ids = stringList(params.ids, 100, 128);

      if (ids.some((id) => !uuidPattern.test(id))) {
        throw hostError('WHITEBOARD_INVALID_ARGUMENT');
      }

      return {
        people: ids.map((id) => ({
          id,
          emails: [],
          displayName: (id === webex.internal.device.userId && userName) || 'Participant',
        })),
      };
    }
    if (method === 'whiteboard.getFeatureToggles' || method === 'whiteboard.getCapability') {
      const feature = method === 'whiteboard.getFeatureToggles';
      const names = stringList(params[feature ? 'featureToggles' : 'capabilities'], 100, 128);
      const result: Record<string, string> = Object.create(null);

      await Promise.all(
        names.map(async (name) => {
          const value = feature
            ? await wait(webex.internal.feature.getFeature('developer', name), signal)
            : name === 'warhol-download' && canDownloadPdf?.() === true;

          result[name] =
            typeof value === 'string' || typeof value === 'boolean' || typeof value === 'number'
              ? String(value)
              : 'false';
        })
      );

      return feature ? {featureToggles: result} : {capabilities: result};
    }

    throw hostError('WHITEBOARD_UNAVAILABLE');
  }

  /**
   * Installs the editor listeners; the disposer immediately invalidates this session.
   * @param {Function} onMessage The editor's opaque realtime message receiver.
   * @param {Function} [onMercuryState] The editor's Mercury status receiver.
   * @returns {Function} The idempotent session disposer.
   */
  function subscribe(
    onMessage: (message: string) => void,
    onMercuryState?: (state: WhiteboardMercuryState) => void
  ): () => Promise<void> {
    assertActive();
    if (subscriber) {
      throw hostError('WHITEBOARD_CONFLICT');
    }
    subscriber = onMessage;
    mercurySubscriber = onMercuryState;

    return close;
  }

  return {
    getContext,
    close,
    networking: {
      handleRequest,
      subscribe,
    },
  };
}
