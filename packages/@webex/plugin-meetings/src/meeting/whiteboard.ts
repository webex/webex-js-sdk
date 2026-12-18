import uuid from 'uuid';

import WhiteboardFrame, {
  WhiteboardEditorOpenError,
  isBlankWhiteboardFrame,
  isWhiteboardFrameVisible,
} from './whiteboard-frame';
import type {WhiteboardEditorDeployment, WhiteboardEditorOpenStage} from './whiteboard-frame';

/** Options for creating and presenting one new meeting whiteboard. */
export interface WhiteboardCreateAndShareOptions {
  title?: string;
}

/** The application owns and mounts the fresh, blank iframe. */
export interface WhiteboardOpenOptions {
  iframe: HTMLIFrameElement;
}

/** Local editor readiness is independent of meeting-floor confirmation. */
export type WhiteboardOpenResult =
  | {status: 'ready' | 'unchanged'; canStopSharing: boolean}
  | {status: 'no-share' | 'needs-visible-frame'};

/** @internal Participant eligibility for starting a whiteboard in a joined meeting. */
export type WhiteboardStartPermission =
  | 'allowed'
  | 'pending'
  | 'unavailable'
  | 'denied'
  | 'sharing-blocked'
  | 'external-organization'
  | 'away'
  | 'interpreter'
  | 'breakout';

/** Reason New Whiteboard is currently disabled. */
export type WhiteboardStartBlockedReason =
  | Exclude<WhiteboardStartPermission, 'allowed'>
  | 'synchronizing'
  | 'screen-share-active'
  | 'whiteboard-active'
  | 'operation-pending';

/** A snapshot of the controls available to the signed-in participant. */
export interface WhiteboardState {
  status: 'unavailable' | 'synchronizing' | 'ready';
  /** A whiteboard is currently presented. Check status before treating false as definitive. */
  hasShare: boolean;
  canStartSharing: boolean;
  canStopSharing: boolean;
  startBlockedReason?: WhiteboardStartBlockedReason;
}

/** Customer-facing, meeting-bound whiteboard API. */
export interface Whiteboard {
  getState(): WhiteboardState;
  createAndShare(options?: WhiteboardCreateAndShareOptions): Promise<void>;
  open(options: WhiteboardOpenOptions): Promise<WhiteboardOpenResult>;
  stopSharing(): Promise<void>;
  close(): Promise<void>;
}

/** Private authoritative presentation identity; never an iframe event payload. */
export interface WhiteboardPresentation {
  boardUrl: string;
  memberId: string;
  deviceId?: string;
}

/** Unavailable and synchronizing must not be represented as an absent share. */
export type WhiteboardSnapshot =
  | {status: 'unavailable'}
  | {status: 'synchronizing'}
  | {
      status: 'ready';
      share: WhiteboardPresentation | null;
      hasContentShare: boolean;
      startPermission: WhiteboardStartPermission;
      memberId?: string;
      deviceId?: string;
    };

type ReadySnapshot = Extract<WhiteboardSnapshot, {status: 'ready'}>;

/** These outcomes require a definitive service result, not a transport failure. */
type WhiteboardMutationOutcome = 'accepted' | 'rejected';

/** An owned authorization can be revoked even when its bearer is missing. */
interface WhiteboardShareAuthorization {
  resourceToken?: string;
  revokeOwnedGrants(): Promise<void>;
}

/**
 * Sharing requests supplied by the SDK integration for the current deployment.
 * The adapter rechecks the captured presentation and tracks its own authorization grants.
 * An explicit rejected result is definitive. Exceptions can leave the outcome uncertain.
 */
export interface WhiteboardSharingAdapter {
  supportsWhiteboardReplacement?: true;
  supportsContentReplacement?: boolean;
  canStart?(): boolean;
  create(
    options: WhiteboardCreateAndShareOptions & {
      operationId: string;
      expectedShare?: WhiteboardPresentation;
    },
    signal: AbortSignal
  ): Promise<{boardUrl: string}>;
  recoverCreation?(
    operationId: string,
    signal: AbortSignal
  ): Promise<{status: 'created'; boardUrl: string} | {status: 'not-created' | 'unknown'}>;
  prepare(
    options: {boardUrl: string; operationId: string; expectedShare?: WhiteboardPresentation},
    signal: AbortSignal
  ): Promise<WhiteboardShareAuthorization>;
  start(
    options: {
      boardUrl: string;
      resourceToken: string;
      memberId: string;
      deviceId: string;
      operationId: string;
      expectedShare: WhiteboardPresentation | null;
    },
    signal: AbortSignal
  ): Promise<WhiteboardMutationOutcome>;
  stop?(
    options: {share: WhiteboardPresentation; memberId: string; deviceId: string},
    signal: AbortSignal
  ): Promise<WhiteboardMutationOutcome>;
  canStopShare?(share: WhiteboardPresentation): boolean;
}

/** Private dependencies supplied by Meeting and approved integration owners. */
export interface WhiteboardDependencies {
  getSnapshot(): WhiteboardSnapshot;
  getEditor?(boardUrl: string, signal: AbortSignal): Promise<WhiteboardEditorDeployment>;
  sharing?: WhiteboardSharingAdapter;
  timeoutMs?: number;
}

export type WhiteboardErrorCode =
  | 'WHITEBOARD_UNAVAILABLE'
  | 'WHITEBOARD_TEST_MEETING_REQUIRED'
  | 'WHITEBOARD_CREATE_REJECTED'
  | 'WHITEBOARD_SHARE_NOT_ALLOWED'
  | 'WHITEBOARD_STATE_UNAVAILABLE'
  | 'WHITEBOARD_INVALID_ARGUMENT'
  | 'WHITEBOARD_CONFLICT'
  | 'WHITEBOARD_NOT_OWNER'
  | 'WHITEBOARD_ABORTED'
  | 'WHITEBOARD_TIMEOUT'
  | 'WHITEBOARD_OUTCOME_UNKNOWN'
  | 'WHITEBOARD_OPERATION_FAILED'
  | 'WHITEBOARD_CLEANUP_FAILED';

/** Errors intentionally exclude service responses, credentials and board URLs. */
export class WhiteboardError extends Error {
  readonly code: WhiteboardErrorCode;

  readonly stage?: 'create' | 'authorize' | 'share' | WhiteboardEditorOpenStage;

  readonly statusCode?: number;

  /**
   * Construct a sanitized caller error.
   * @param {WhiteboardErrorCode} code Stable caller-visible reason.
   * @param {object} details Optional stage or HTTP status without the raw service error.
   */
  constructor(
    code: WhiteboardErrorCode,
    details: {stage?: WhiteboardError['stage']; statusCode?: number} = {}
  ) {
    const messages: Record<WhiteboardErrorCode, string> = {
      WHITEBOARD_UNAVAILABLE: 'Whiteboard integration is unavailable for this meeting.',
      WHITEBOARD_TEST_MEETING_REQUIRED:
        'The localhost whiteboard test requires a regular non-Space meeting with each participant signed in to a distinct account.',
      WHITEBOARD_CREATE_REJECTED: 'The Board service rejected whiteboard creation.',
      WHITEBOARD_SHARE_NOT_ALLOWED:
        'You do not have permission to start a whiteboard in this meeting.',
      WHITEBOARD_STATE_UNAVAILABLE: 'The current whiteboard state is not available yet.',
      WHITEBOARD_INVALID_ARGUMENT: 'Supply valid whiteboard options and a fresh mounted iframe.',
      WHITEBOARD_CONFLICT: 'Another presentation or whiteboard operation is active.',
      WHITEBOARD_NOT_OWNER: 'This device is not authorized to stop the current whiteboard share.',
      WHITEBOARD_ABORTED: 'The whiteboard operation is no longer current.',
      WHITEBOARD_TIMEOUT: 'The whiteboard operation did not complete before its deadline.',
      WHITEBOARD_OUTCOME_UNKNOWN: 'The whiteboard outcome is uncertain. Reconcile before retrying.',
      WHITEBOARD_OPERATION_FAILED: 'The whiteboard operation could not be completed.',
      WHITEBOARD_CLEANUP_FAILED: 'Whiteboard authorization cleanup could not be completed.',
    };

    super(messages[code]);
    this.name = 'WhiteboardError';
    this.code = code;
    this.stage = details.stage;
    this.statusCode = details.statusCode;
  }
}

/**
 * Checks the meeting permission for a new presentation before making a service request.
 * @param {WhiteboardSnapshot} snapshot The current meeting state.
 * @returns {void}
 * @internal
 */
function requireWhiteboardSharePermission(
  snapshot: WhiteboardSnapshot
): asserts snapshot is ReadySnapshot {
  if (snapshot.status === 'unavailable') throw new WhiteboardError('WHITEBOARD_UNAVAILABLE');
  if (
    snapshot.status !== 'ready' ||
    snapshot.startPermission === 'pending' ||
    snapshot.startPermission === 'unavailable'
  ) {
    throw new WhiteboardError('WHITEBOARD_STATE_UNAVAILABLE');
  }
  if (snapshot.startPermission !== 'allowed') {
    throw new WhiteboardError('WHITEBOARD_SHARE_NOT_ALLOWED');
  }
}

interface ShareIntent {
  operationId: string;
  title?: string;
  memberId: string;
  deviceId: string;
  expectedShare: WhiteboardPresentation | null;
  creation: 'not-created' | 'unknown' | 'created';
  boardUrl?: string;
  authorization?: WhiteboardShareAuthorization;
  start: 'not-started' | 'uncertain' | 'confirmed';
  presentation?: WhiteboardPresentation;
  releasedByStop?: true;
  cleanup?: {promise: Promise<void>; settled: boolean};
}

interface Operation {
  abort: AbortController;
  generation: number;
  timer?: ReturnType<typeof setTimeout>;
  error?: WhiteboardError;
  intent?: ShareIntent;
}

interface Editor {
  boardUrl: string;
  iframe: HTMLIFrameElement;
  frame: WhiteboardFrame;
  ready: boolean;
}

interface PendingOpen {
  boardUrl: string;
  iframe: HTMLIFrameElement;
  operation: Operation;
  promise: Promise<WhiteboardOpenResult>;
}

interface FloorWaiter {
  matches(snapshot: ReadySnapshot): boolean;
  resolve(snapshot: ReadySnapshot): void;
}

/**
 * @param {unknown} value Candidate identifier.
 * @returns {boolean} Whether the identifier is nonempty.
 */
function nonempty(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0;
}

/**
 * @param {unknown} value The requested operation deadline in milliseconds.
 * @returns {boolean} Whether this value can be used as the timeout.
 */
function isPositiveFiniteTimeout(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0;
}

/**
 * The integration adapter additionally validates discovered service routing.
 * @param {unknown} value Candidate Board reference.
 * @returns {boolean} Whether basic transport constraints hold.
 */
function validBoardUrl(value: unknown): value is string {
  if (!nonempty(value)) return false;

  try {
    const url = new URL(value);

    return url.protocol === 'https:' && !url.username && !url.password && !url.hash;
  } catch {
    return false;
  }
}

/**
 * Compare the presentation identities available in the meeting snapshot.
 * @param {WhiteboardPresentation} left Earlier identity.
 * @param {WhiteboardPresentation} right Current identity.
 * @returns {boolean} Whether both identities match.
 */
function samePresentation(
  left: WhiteboardPresentation | null | undefined,
  right: WhiteboardPresentation | null | undefined
): boolean {
  return (
    left === right ||
    (!!left &&
      !!right &&
      left.boardUrl === right.boardUrl &&
      left.memberId === right.memberId &&
      left.deviceId === right.deviceId)
  );
}

/**
 * Revalidate permissions and the observed presentation before a new share request.
 * @param {WhiteboardSnapshot} snapshot Current meeting state.
 * @param {WhiteboardPresentation | null} expectedShare Captured presentation.
 * @param {boolean} allowContentReplacement Whether Locus may replace a screen share.
 * @returns {void}
 * @internal
 */
export function requireWhiteboardStartTarget(
  snapshot: WhiteboardSnapshot,
  expectedShare: WhiteboardPresentation | null,
  allowContentReplacement = false
): void {
  requireWhiteboardSharePermission(snapshot);
  if (
    (snapshot.hasContentShare && !allowContentReplacement) ||
    !samePresentation(expectedShare, snapshot.share)
  ) {
    throw new WhiteboardError('WHITEBOARD_CONFLICT');
  }
}

/** Whiteboard coordinator; creating it performs no registration or network work. */
export default class WhiteboardController {
  readonly facade: Whiteboard;

  private readonly dependencies: WhiteboardDependencies;
  private readonly timeoutMs: number;
  private generation = 0;
  private operations = new Set<Operation>();
  private waiters = new Set<FloorWaiter>();
  private intents = new Set<ShareIntent>();
  private retryIntent?: ShareIntent;
  private creating?: Promise<void>;
  private creatingTitle?: string;
  private stopping?: Promise<void>;
  private requestedRelease?: WhiteboardPresentation;
  private editor?: Editor;
  private retiring?: Promise<void>;
  private drainingEditor?: {frame: WhiteboardFrame; replacementBoardUrl: string};
  private pendingOpen?: PendingOpen;

  /**
   * Bind the public methods to this meeting without fetching state or mounting an editor.
   * @param {WhiteboardDependencies} dependencies Private approved integrations.
   */
  constructor(dependencies: WhiteboardDependencies) {
    this.dependencies = dependencies;
    this.timeoutMs = isPositiveFiniteTimeout(dependencies.timeoutMs)
      ? dependencies.timeoutMs
      : 30000;
    this.facade = Object.freeze({
      getState: () => this.getState(),
      createAndShare: (options?: WhiteboardCreateAndShareOptions) => this.createAndShare(options),
      open: (options: WhiteboardOpenOptions) => this.open(options),
      stopSharing: () => this.stopSharing(),
      close: () => this.close(),
    });
  }

  /** @returns {boolean} Whether a sharing service adapter is available. */
  get hasSharingAdapter(): boolean {
    return !!this.dependencies.sharing;
  }

  /** @returns {WhiteboardState} Current capabilities without Board or Locus identifiers. */
  private getState(): WhiteboardState {
    let snapshot: WhiteboardSnapshot;

    try {
      snapshot = this.snapshot();
    } catch {
      snapshot = {status: 'synchronizing'};
    }
    if (snapshot.status !== 'ready') {
      return {
        status: snapshot.status,
        hasShare: false,
        canStartSharing: false,
        canStopSharing: false,
        startBlockedReason: snapshot.status,
      };
    }

    const pending = Boolean(this.creating || this.stopping);
    const startBlockedReason = this.startBlockedReason(snapshot, pending);

    return {
      status: snapshot.status,
      hasShare: Boolean(snapshot.share && !snapshot.hasContentShare),
      canStartSharing: startBlockedReason === undefined,
      canStopSharing: !pending && this.canStop(snapshot),
      ...(startBlockedReason ? {startBlockedReason} : {}),
    };
  }

  /**
   * @param {ReadySnapshot} snapshot Authoritative meeting state.
   * @param {boolean} pending Whether a local mutation is in progress.
   * @returns {WhiteboardStartBlockedReason | undefined} Reason to disable New Whiteboard.
   */
  private startBlockedReason(
    snapshot: ReadySnapshot,
    pending: boolean
  ): WhiteboardStartBlockedReason | undefined {
    const {sharing} = this.dependencies;

    if (!sharing || sharing.canStart?.() === false) return 'unavailable';
    if (pending) return 'operation-pending';
    if (snapshot.hasContentShare && !sharing.supportsContentReplacement)
      return 'screen-share-active';
    if (snapshot.share && !sharing.supportsWhiteboardReplacement) return 'whiteboard-active';
    if (snapshot.startPermission !== 'allowed') return snapshot.startPermission;
    if (!nonempty(snapshot.memberId) || !nonempty(snapshot.deviceId)) return 'synchronizing';

    return undefined;
  }

  /**
   * Observe committed raw state before Meeting emits its public share events.
   * @returns {void}
   */
  reconcile(): void {
    let snapshot: WhiteboardSnapshot;

    try {
      snapshot = this.snapshot();
    } catch {
      this.cancelReplacementSaveDrain();
      // A failed lookup is not proof that the last confirmed share has ended.

      return;
    }

    if (snapshot.status === 'synchronizing') {
      this.cancelReplacementSaveDrain();
      if (this.pendingOpen) {
        WhiteboardController.abort(
          this.pendingOpen.operation,
          new WhiteboardError('WHITEBOARD_STATE_UNAVAILABLE')
        );
        if (this.editor && !this.editor.ready) this.retireEditor().catch(() => undefined);
      }

      return;
    }
    if (snapshot.status === 'unavailable') {
      this.operations.forEach((operation) =>
        WhiteboardController.abort(operation, new WhiteboardError('WHITEBOARD_UNAVAILABLE'))
      );
      this.close().catch(() => undefined);

      return;
    }

    const current = snapshot;
    const visibleShare = current.hasContentShare ? null : current.share;

    // A confirmed floor change lets a later presentation of the same saved board be stopped.
    if (!samePresentation(this.requestedRelease, current.share)) {
      this.requestedRelease = undefined;
    }
    if (this.drainingEditor?.replacementBoardUrl !== visibleShare?.boardUrl) {
      this.cancelReplacementSaveDrain();
    }
    if (this.pendingOpen && this.pendingOpen.boardUrl !== visibleShare?.boardUrl) {
      WhiteboardController.abort(
        this.pendingOpen.operation,
        new WhiteboardError('WHITEBOARD_ABORTED')
      );
    }
    if (this.editor && this.editor.boardUrl !== visibleShare?.boardUrl) {
      this.retireEditor(visibleShare?.boardUrl).catch(() => undefined);
    }
    this.waiters.forEach((waiter) => {
      if (waiter.matches(current)) waiter.resolve(current);
    });
    this.intents.forEach((intent) => {
      if (
        intent.start === 'uncertain' &&
        WhiteboardController.isIntentShare(intent, current.share)
      ) {
        intent.start = 'confirmed';
        intent.presentation = {...current.share};
      } else if (
        intent.start === 'confirmed' &&
        !samePresentation(intent.presentation, current.share)
      ) {
        this.cleanup(intent).catch(() => undefined);
      }
    });
  }

  /**
   * Invalidate synchronously on teardown; the same facade can be used on rejoin.
   * @returns {void}
   */
  reset(): void {
    this.generation += 1;
    this.operations.forEach((operation) =>
      WhiteboardController.abort(operation, new WhiteboardError('WHITEBOARD_ABORTED'))
    );
    this.creating = undefined;
    this.stopping = undefined;
    this.retryIntent = undefined;
    this.close().catch(() => undefined);
    this.intents.forEach((intent) => {
      if (intent.start === 'not-started') this.cleanup(intent).catch(() => undefined);
    });
    // Uncertain/active floor grants cannot safely be revoked merely on local exit.
    // Retain their private ownership records for a later authoritative reconcile.
  }

  /**
   * Validate and copy one synchronous authoritative state observation.
   * @returns {WhiteboardSnapshot} A detached state observation.
   */
  private snapshot(): WhiteboardSnapshot {
    let snapshot: WhiteboardSnapshot;

    try {
      snapshot = this.dependencies.getSnapshot();
    } catch {
      throw new WhiteboardError('WHITEBOARD_STATE_UNAVAILABLE');
    }
    if (snapshot?.status === 'unavailable' || snapshot?.status === 'synchronizing') {
      return {status: snapshot.status};
    }
    if (
      snapshot?.status !== 'ready' ||
      typeof snapshot.hasContentShare !== 'boolean' ||
      (snapshot.share !== null &&
        (!validBoardUrl(snapshot.share?.boardUrl) || !nonempty(snapshot.share?.memberId)))
    ) {
      throw new WhiteboardError('WHITEBOARD_STATE_UNAVAILABLE');
    }

    return {...snapshot, share: snapshot.share ? {...snapshot.share} : null};
  }

  /**
   * Mutations and opening must not infer an absent share during synchronization.
   * @returns {ReadySnapshot} A confirmed state observation.
   */
  private readySnapshot(): ReadySnapshot {
    const snapshot = this.snapshot();

    if (snapshot.status !== 'ready') {
      throw new WhiteboardError(
        snapshot.status === 'unavailable'
          ? 'WHITEBOARD_UNAVAILABLE'
          : 'WHITEBOARD_STATE_UNAVAILABLE'
      );
    }

    return snapshot;
  }

  /**
   * Stop is limited to the current presenting device and an available release operation.
   * @param {ReadySnapshot} snapshot Authoritative identity and policy context.
   * @returns {boolean} Whether local ownership is sufficient to request Stop.
   */
  private canStop(snapshot: ReadySnapshot): snapshot is ReadySnapshot & {
    share: WhiteboardPresentation;
    memberId: string;
    deviceId: string;
  } {
    const {sharing} = this.dependencies;

    return !!(
      sharing?.stop &&
      !snapshot.hasContentShare &&
      snapshot.share &&
      nonempty(snapshot.memberId) &&
      nonempty(snapshot.deviceId) &&
      snapshot.share.memberId === snapshot.memberId &&
      snapshot.share.deviceId === snapshot.deviceId &&
      !samePresentation(this.requestedRelease, snapshot.share) &&
      sharing.canStopShare?.(snapshot.share)
    );
  }

  /**
   * Allocate a bounded cancellable operation within the current Meeting lifetime.
   * @returns {Operation} The deadline and cancellation handle.
   */
  private operation(): Operation {
    const operation: Operation = {abort: new AbortController(), generation: this.generation};

    operation.timer = setTimeout(
      () => WhiteboardController.abort(operation, new WhiteboardError('WHITEBOARD_TIMEOUT')),
      this.timeoutMs
    );
    this.operations.add(operation);

    return operation;
  }

  /**
   * Abort listeners run synchronously before teardown returns.
   * @param {Operation} operation Work to invalidate.
   * @param {WhiteboardError} error Sanitized cancellation reason.
   * @returns {void}
   */
  private static abort(operation: Operation, error: WhiteboardError): void {
    if (!operation.abort.signal.aborted) {
      operation.error = error;
      operation.abort.abort();
    }
  }

  /**
   * Release the deadline and cancel any superseded adapter work.
   * @param {Operation} operation Completed work.
   * @returns {void}
   */
  private finish(operation: Operation): void {
    clearTimeout(operation.timer);
    this.operations.delete(operation);
    WhiteboardController.abort(operation, new WhiteboardError('WHITEBOARD_ABORTED'));
  }

  /**
   * Check after every await before continuing an old user operation.
   * @param {Operation} operation Captured context.
   * @returns {void}
   */
  private assertCurrent(operation: Operation): void {
    if (operation.abort.signal.aborted || operation.generation !== this.generation) {
      throw operation.error || new WhiteboardError('WHITEBOARD_ABORTED');
    }
  }

  /**
   * Race uncooperative adapters without leaking their rejection or raw error.
   * @param {Promise} promise Adapter or renderer work.
   * @param {Operation} operation Captured cancellation context.
   * @returns {Promise} The outcome or cancellation.
   */
  private static cancellable<T>(promise: Promise<T>, operation: Operation): Promise<T> {
    return new Promise((resolve, reject) => {
      const onAbort = () => {
        operation.abort.signal.removeEventListener('abort', onAbort);
        reject(operation.error || new WhiteboardError('WHITEBOARD_ABORTED'));
      };

      operation.abort.signal.addEventListener('abort', onAbort, {once: true});
      promise.then(resolve, reject).then(() => {
        operation.abort.signal.removeEventListener('abort', onAbort);
      });
      if (operation.abort.signal.aborted) onAbort();
    });
  }

  /**
   * Register before issuing the request so an early Locus event cannot be missed.
   * @param {Operation} operation Captured cancellation context.
   * @param {Function} matches Authoritative confirmation predicate.
   * @returns {Promise<ReadySnapshot>} The matching committed state.
   */
  private waitForFloor(
    operation: Operation,
    matches: FloorWaiter['matches']
  ): Promise<ReadySnapshot> {
    const promise = new Promise<ReadySnapshot>((resolve) => {
      const waiter: FloorWaiter = {
        matches,
        resolve: (snapshot) => {
          this.waiters.delete(waiter);
          resolve(snapshot);
        },
      };

      this.waiters.add(waiter);
      operation.abort.signal.addEventListener('abort', () => this.waiters.delete(waiter), {
        once: true,
      });
    });

    this.reconcile();

    return WhiteboardController.cancellable(promise, operation);
  }

  /**
   * Keep raw service details out of caller errors.
   * @param {unknown} error Internal failure.
   * @param {Operation} operation Optional cancellation context.
   * @returns {WhiteboardError} A sanitized caller error.
   */
  private static error(error: unknown, operation?: Operation): WhiteboardError {
    if (operation?.error) return operation.error;
    if (error instanceof WhiteboardError) return error;
    if (error instanceof WhiteboardEditorOpenError) {
      return new WhiteboardError('WHITEBOARD_OPERATION_FAILED', {
        stage: error.stage,
        statusCode: error.statusCode,
      });
    }

    return new WhiteboardError('WHITEBOARD_OPERATION_FAILED');
  }

  /**
   * Match a unique created board and this authenticated presenting device.
   * @param {ShareIntent} intent Captured creation intent.
   * @param {WhiteboardPresentation} share Confirmed floor identity.
   * @returns {boolean} Whether this is the intended presentation.
   */
  private static isIntentShare(
    intent: ShareIntent,
    share: WhiteboardPresentation | null
  ): share is WhiteboardPresentation {
    return !!(
      intent.boardUrl &&
      share &&
      share.boardUrl === intent.boardUrl &&
      share.memberId === intent.memberId &&
      share.deviceId === intent.deviceId
    );
  }

  /**
   * Cleanup is targeted and attempted only after a known safe outcome.
   * @param {ShareIntent} intent Owned authorization record.
   * @param {boolean} retrySettled Whether an explicit retry may repeat a settled attempt.
   * @returns {Promise<void>} The bounded targeted cleanup result.
   */
  private cleanup(intent: ShareIntent, retrySettled = false): Promise<void> {
    if (!intent.authorization) {
      if (intent.creation !== 'unknown' && this.retryIntent !== intent) this.intents.delete(intent);

      return Promise.resolve();
    }
    if (!intent.cleanup || (retrySettled && intent.cleanup.settled)) {
      const {authorization} = intent;
      const attempt: NonNullable<ShareIntent['cleanup']> = {
        settled: false,
        promise: this.boundedCleanup(
          Promise.resolve()
            .then(() => authorization.revokeOwnedGrants())
            .then(() => {
              intent.authorization = undefined;
              if (this.retryIntent !== intent) this.intents.delete(intent);
            })
            .finally(() => {
              // A bounded caller wait can expire while the revoke request is still pending.
              attempt.settled = true;
            }),
          nonempty(authorization.resourceToken) ? undefined : 'authorize'
        ),
      };

      intent.cleanup = attempt;
    }

    return intent.cleanup.promise;
  }

  /**
   * Cleanup has its own deadline and consumes late adapter rejections.
   * @param {Promise<void>} promise Targeted authorization cleanup.
   * @param {'authorize'} [stage] The stage of an unusable grant.
   * @returns {Promise<void>} Its bounded sanitized result.
   */
  private boundedCleanup(promise: Promise<void>, stage?: 'authorize'): Promise<void> {
    return new Promise((resolve, reject) => {
      const error = new WhiteboardError('WHITEBOARD_CLEANUP_FAILED', {stage});
      const timer = setTimeout(() => reject(error), this.timeoutMs);

      promise.then(
        () => {
          clearTimeout(timer);
          resolve();
        },
        () => {
          clearTimeout(timer);
          reject(error);
        }
      );
    });
  }

  /**
   * Coalesce one intent and retain its saved reference across recoverable errors.
   * @param {WhiteboardCreateAndShareOptions} options Optional title.
   * @returns {Promise<void>} Authoritative share confirmation.
   */
  private createAndShare(options: WhiteboardCreateAndShareOptions = {}): Promise<void> {
    if (!options || (options.title !== undefined && typeof options.title !== 'string')) {
      return Promise.reject(new WhiteboardError('WHITEBOARD_INVALID_ARGUMENT'));
    }
    if (this.creating) {
      return options.title === undefined || options.title === this.creatingTitle
        ? this.creating
        : Promise.reject(new WhiteboardError('WHITEBOARD_CONFLICT'));
    }
    if (this.stopping) return Promise.reject(new WhiteboardError('WHITEBOARD_CONFLICT'));

    this.creatingTitle = options.title;
    const operation = this.operation();
    const promise = this.runCreateAndShare(options, operation)
      .catch((error) => {
        const {intent} = operation;

        if (intent?.start === 'not-started' && intent.authorization && !intent.cleanup) {
          this.cleanup(intent).catch(() => undefined);
        }
        if (
          (!operation.error || operation.error.code === 'WHITEBOARD_TIMEOUT') &&
          intent &&
          (intent.creation === 'unknown' || intent.start === 'uncertain')
        ) {
          throw new WhiteboardError('WHITEBOARD_OUTCOME_UNKNOWN', {
            stage: intent.creation === 'unknown' ? 'create' : 'share',
          });
        }
        throw WhiteboardController.error(error, operation);
      })
      .finally(() => {
        this.finish(operation);
        if (this.creating === promise) {
          this.creating = undefined;
          this.creatingTitle = undefined;
        }
      });

    this.creating = promise;

    return promise;
  }

  /**
   * Create and authorize the board, then wait for the matching floor grant.
   * @param {WhiteboardCreateAndShareOptions} options Optional title.
   * @param {Operation} operation Captured cancellation context.
   * @returns {Promise<void>} Authoritative share confirmation.
   */
  private async runCreateAndShare(
    options: WhiteboardCreateAndShareOptions,
    operation: Operation
  ): Promise<void> {
    const {sharing} = this.dependencies;

    if (!sharing || sharing.canStart?.() === false)
      throw new WhiteboardError('WHITEBOARD_UNAVAILABLE');
    let snapshot = this.readySnapshot();

    if (!nonempty(snapshot.memberId) || !nonempty(snapshot.deviceId)) {
      throw new WhiteboardError('WHITEBOARD_STATE_UNAVAILABLE');
    }
    let intent = this.retryIntent;

    if (intent && options.title !== undefined && intent.title !== options.title) {
      throw new WhiteboardError('WHITEBOARD_CONFLICT');
    }
    if (
      intent &&
      WhiteboardController.isIntentShare(intent, snapshot.share) &&
      !snapshot.hasContentShare
    ) {
      intent.start = 'confirmed';
      intent.presentation = {...snapshot.share};
      this.retryIntent = undefined;

      return;
    }
    const expectedShare = snapshot.share;
    if (intent && !samePresentation(intent.expectedShare, expectedShare)) {
      if (intent.creation === 'unknown' || intent.start === 'uncertain') {
        throw new WhiteboardError('WHITEBOARD_OUTCOME_UNKNOWN');
      }
      this.retryIntent = undefined;
      await WhiteboardController.cancellable(this.cleanup(intent), operation);
      throw new WhiteboardError('WHITEBOARD_CONFLICT');
    }
    const {supportsContentReplacement} = sharing;

    if (
      (snapshot.hasContentShare && !supportsContentReplacement) ||
      (expectedShare && !sharing.supportsWhiteboardReplacement)
    ) {
      throw new WhiteboardError('WHITEBOARD_CONFLICT');
    }
    requireWhiteboardSharePermission(snapshot);
    const replacement = expectedShare ? {expectedShare} : {};
    if (!intent) {
      intent = {
        operationId: uuid.v4(),
        title: options.title,
        memberId: snapshot.memberId,
        deviceId: snapshot.deviceId,
        expectedShare,
        creation: 'not-created',
        start: 'not-started',
      };
      this.retryIntent = intent;
      this.intents.add(intent);
    }
    operation.intent = intent;
    if (intent.memberId !== snapshot.memberId || intent.deviceId !== snapshot.deviceId) {
      throw new WhiteboardError('WHITEBOARD_CONFLICT');
    }
    if (intent.creation === 'unknown') {
      if (!sharing.recoverCreation) throw new WhiteboardError('WHITEBOARD_OUTCOME_UNKNOWN');
      const recovered = await WhiteboardController.cancellable(
        sharing.recoverCreation(intent.operationId, operation.abort.signal),
        operation
      );

      this.assertCurrent(operation);
      if (recovered.status === 'unknown') throw new WhiteboardError('WHITEBOARD_OUTCOME_UNKNOWN');
      if (recovered.status === 'created') {
        if (!validBoardUrl(recovered.boardUrl))
          throw new WhiteboardError('WHITEBOARD_OPERATION_FAILED');
        intent.boardUrl = recovered.boardUrl;
        intent.creation = 'created';
      } else intent.creation = 'not-created';
    }
    if (intent.creation === 'not-created') {
      const captured = intent;
      await WhiteboardController.cancellable(
        Promise.resolve()
          .then(() => {
            this.assertCurrent(operation);
            requireWhiteboardStartTarget(
              this.snapshot(),
              expectedShare,
              supportsContentReplacement
            );
            captured.creation = 'unknown';

            return sharing.create(
              {title: captured.title, operationId: captured.operationId, ...replacement},
              operation.abort.signal
            );
          })
          .catch(async (error) => {
            const {recoverCreation} = sharing;

            if (recoverCreation && !operation.abort.signal.aborted) {
              const recovered = await Promise.resolve()
                .then(() =>
                  recoverCreation.call(sharing, captured.operationId, operation.abort.signal)
                )
                .catch(() => undefined);

              if (recovered?.status === 'not-created' && !operation.abort.signal.aborted) {
                captured.creation = 'not-created';
                if (this.retryIntent === captured) this.retryIntent = undefined;
                this.intents.delete(captured);
              }
            }
            throw error;
          })
          .then((result) => {
            if (!validBoardUrl(result?.boardUrl))
              throw new WhiteboardError('WHITEBOARD_OPERATION_FAILED');
            captured.boardUrl = result.boardUrl;
            captured.creation = 'created';
            if (operation.abort.signal.aborted) this.cleanup(captured).catch(() => undefined);
          }),
        operation
      );

      this.assertCurrent(operation);
    }
    if (!validBoardUrl(intent.boardUrl)) throw new WhiteboardError('WHITEBOARD_OPERATION_FAILED');
    const {boardUrl} = intent;

    if (intent.start === 'uncertain') {
      // An absent current floor does not prove that a lost Start cannot arrive later.
      throw new WhiteboardError('WHITEBOARD_OUTCOME_UNKNOWN');
    }
    if (intent.cleanup) {
      await WhiteboardController.cancellable(this.cleanup(intent, true), operation);
      this.assertCurrent(operation);
      intent.cleanup = undefined;
    }
    if (!intent.authorization) {
      requireWhiteboardStartTarget(this.snapshot(), expectedShare, supportsContentReplacement);
      this.intents.add(intent);
      const captured = intent;

      await WhiteboardController.cancellable(
        sharing
          .prepare(
            {boardUrl, operationId: intent.operationId, ...replacement},
            operation.abort.signal
          )
          .then((authorization) => {
            captured.authorization = authorization;
            if (operation.abort.signal.aborted && captured.start === 'not-started') {
              this.cleanup(captured).catch(() => undefined);
            }
          }),
        operation
      );
    }
    this.assertCurrent(operation);
    const resourceToken = intent.authorization?.resourceToken;

    if (!nonempty(resourceToken)) {
      await WhiteboardController.cancellable(this.cleanup(intent), operation);
      throw new WhiteboardError('WHITEBOARD_OPERATION_FAILED', {stage: 'authorize'});
    }
    try {
      snapshot = this.readySnapshot();
      requireWhiteboardStartTarget(snapshot, expectedShare, supportsContentReplacement);
      if (snapshot.memberId !== intent.memberId || snapshot.deviceId !== intent.deviceId) {
        throw new WhiteboardError('WHITEBOARD_CONFLICT');
      }
    } catch (error) {
      await WhiteboardController.cancellable(this.cleanup(intent), operation);
      throw error;
    }

    const captured = intent;
    const floor = this.waitForFloor(
      operation,
      (current) =>
        !current.hasContentShare && WhiteboardController.isIntentShare(captured, current.share)
    );

    intent.start = 'uncertain';
    const request = Promise.resolve()
      .then(() => {
        if (operation.abort.signal.aborted) {
          captured.start = 'not-started';
          this.cleanup(captured).catch(() => undefined);
        }
        this.assertCurrent(operation);

        return sharing.start(
          {
            boardUrl,
            resourceToken,
            memberId: captured.memberId,
            deviceId: captured.deviceId,
            operationId: captured.operationId,
            expectedShare,
          },
          operation.abort.signal
        );
      })
      .then(
        (outcome) => {
          if (outcome === 'rejected' && captured.start !== 'confirmed') {
            captured.start = 'not-started';
            this.cleanup(captured).catch(() => undefined);
            throw new WhiteboardError('WHITEBOARD_CONFLICT');
          }

          return floor;
        },
        () => floor
      );
    const confirmed = await Promise.race([floor, request]);

    this.assertCurrent(operation);
    if (!WhiteboardController.isIntentShare(intent, confirmed.share)) {
      throw new WhiteboardError('WHITEBOARD_ABORTED');
    }
    intent.start = 'confirmed';
    intent.presentation = {...confirmed.share};
    if (this.retryIntent === intent) this.retryIntent = undefined;
  }

  /**
   * Release the captured owned floor independently of a local editor.
   * @returns {Promise<void>} Authoritative release confirmation.
   */
  private stopSharing(): Promise<void> {
    if (this.stopping) return this.stopping;
    if (this.creating) return Promise.reject(new WhiteboardError('WHITEBOARD_CONFLICT'));
    const operation = this.operation();
    const promise = this.runStop(operation)
      .catch((error) => {
        throw WhiteboardController.error(error, operation);
      })
      .finally(() => {
        this.finish(operation);
        if (this.stopping === promise) this.stopping = undefined;
      });

    this.stopping = promise;

    return promise;
  }

  /**
   * Wait for the captured presentation to end before reporting release or cleaning up.
   * @param {Operation} operation Captured cancellation context.
   * @returns {Promise<void>} Authoritative release and owned cleanup.
   */
  private async runStop(operation: Operation): Promise<void> {
    const {sharing} = this.dependencies;
    const stop = sharing?.stop;

    if (!stop) throw new WhiteboardError('WHITEBOARD_UNAVAILABLE');
    const snapshot = this.readySnapshot();

    if (!snapshot.share) {
      // A previous Stop can confirm release before the authorization revoke fails.
      const cleanups = [...this.intents]
        .filter((intent) => intent.releasedByStop && intent.cleanup)
        .map((intent) => this.cleanup(intent, true));

      await WhiteboardController.cancellable(Promise.all(cleanups), operation);

      return;
    }
    if (!this.canStop(snapshot)) throw new WhiteboardError('WHITEBOARD_NOT_OWNER');
    const captured = {...snapshot.share};
    const floor = this.waitForFloor(
      operation,
      (current) => !samePresentation(captured, current.share)
    );
    const request = Promise.resolve()
      .then(() => {
        this.assertCurrent(operation);
        this.requestedRelease = captured;

        return stop.call(
          sharing,
          {share: captured, memberId: snapshot.memberId, deviceId: snapshot.deviceId},
          operation.abort.signal
        );
      })
      .then(
        (outcome) => {
          if (outcome === 'rejected') {
            if (this.requestedRelease === captured) this.requestedRelease = undefined;
            throw new WhiteboardError('WHITEBOARD_NOT_OWNER');
          }

          return floor;
        },
        () => floor
      );

    const confirmed = await Promise.race([floor, request]);

    this.assertCurrent(operation);
    if (confirmed.share) throw new WhiteboardError('WHITEBOARD_CONFLICT');
    const cleanups = [...this.intents]
      .filter((intent) => samePresentation(intent.presentation, captured))
      .map((intent) => {
        intent.releasedByStop = true;

        return this.cleanup(intent);
      });

    await WhiteboardController.cancellable(Promise.all(cleanups), operation);
  }

  /**
   * Reconcile current presentation without exposing its URL to the application.
   * @param {WhiteboardOpenOptions} options App-owned blank iframe.
   * @returns {Promise<WhiteboardOpenResult>} Local reconciliation result.
   */
  private async open(options: WhiteboardOpenOptions): Promise<WhiteboardOpenResult> {
    try {
      const snapshot = this.readySnapshot();

      if (!options || !isBlankWhiteboardFrame(options.iframe)) {
        throw new WhiteboardError('WHITEBOARD_INVALID_ARGUMENT');
      }
      if (!snapshot.share || snapshot.hasContentShare) {
        const {generation} = this;

        await this.close();
        const latest = this.readySnapshot();

        if (generation !== this.generation || (latest.share && !latest.hasContentShare)) {
          throw new WhiteboardError('WHITEBOARD_ABORTED');
        }

        return {status: 'no-share'};
      }
      if (
        this.editor?.boardUrl === snapshot.share.boardUrl &&
        this.editor.ready &&
        this.editor.frame.isOpen
      ) {
        return {status: 'unchanged', canStopSharing: this.canStop(snapshot)};
      }
      if (
        this.pendingOpen?.boardUrl === snapshot.share.boardUrl &&
        !this.pendingOpen.operation.abort.signal.aborted
      ) {
        const pending = this.pendingOpen;
        const result = await pending.promise;

        return pending.iframe === options.iframe || result.status !== 'ready'
          ? result
          : {status: 'unchanged', canStopSharing: this.canStop(this.readySnapshot())};
      }
      this.reconcile();
      if (!this.dependencies.getEditor) throw new WhiteboardError('WHITEBOARD_UNAVAILABLE');
      if (!isWhiteboardFrameVisible(options.iframe)) return {status: 'needs-visible-frame'};
      const retired = this.retireEditor();
      const operation = this.operation();
      const context = {
        boardUrl: snapshot.share.boardUrl,
        iframe: options.iframe,
        operation,
      };
      let pending: PendingOpen;
      const promise = this.runOpen(context, retired)
        .catch((error) => {
          if (this.editor?.iframe === pending.iframe) this.retireEditor().catch(() => undefined);
          throw WhiteboardController.error(error, operation);
        })
        .finally(() => {
          this.finish(operation);
          if (this.pendingOpen === pending) this.pendingOpen = undefined;
        });
      pending = {...context, promise};

      this.pendingOpen = pending;

      return await pending.promise;
    } catch (error) {
      throw WhiteboardController.error(error);
    }
  }

  /**
   * Navigate only after the approved resolver and all stale-operation checks.
   * @param {PendingOpen} pending Captured editor attempt.
   * @param {Promise<void>} retired Prior editor's bounded teardown.
   * @returns {Promise<WhiteboardOpenResult>} Local editor readiness.
   */
  private async runOpen(
    pending: Omit<PendingOpen, 'promise'>,
    retired: Promise<void>
  ): Promise<WhiteboardOpenResult> {
    const {operation} = pending;

    await WhiteboardController.cancellable(retired, operation);
    this.assertCurrent(operation);
    const {getEditor} = this.dependencies;

    if (!getEditor) throw new WhiteboardError('WHITEBOARD_UNAVAILABLE');
    const deployment = await WhiteboardController.cancellable(
      getEditor(pending.boardUrl, operation.abort.signal),
      operation
    );

    this.assertCurrent(operation);
    let snapshot = this.readySnapshot();

    if (snapshot.hasContentShare || snapshot.share?.boardUrl !== pending.boardUrl) {
      throw new WhiteboardError('WHITEBOARD_ABORTED');
    }
    if (!isWhiteboardFrameVisible(pending.iframe)) return {status: 'needs-visible-frame'};
    const editor: Editor = {
      boardUrl: pending.boardUrl,
      iframe: pending.iframe,
      frame: new WhiteboardFrame(pending.iframe, pending.boardUrl, {
        ...deployment,
        getContext: async (boardUrl, signal) => {
          this.assertEditorContext(operation, boardUrl);
          const context = await deployment.getContext(boardUrl, signal);

          this.assertEditorContext(operation, boardUrl);

          return context;
        },
      }),
      ready: false,
    };

    this.editor = editor;
    await WhiteboardController.cancellable(editor.frame.open(), operation);
    this.assertCurrent(operation);
    snapshot = this.readySnapshot();
    if (
      this.editor !== editor ||
      snapshot.hasContentShare ||
      snapshot.share?.boardUrl !== editor.boardUrl ||
      !editor.frame.isOpen
    ) {
      throw new WhiteboardError('WHITEBOARD_ABORTED');
    }
    editor.ready = true;

    return {status: 'ready', canStopSharing: this.canStop(snapshot)};
  }

  /**
   * A paused parser or changed board must prevent credential delivery to an iframe.
   * @param {Operation} operation Captured meeting lifetime.
   * @param {string} boardUrl Expected authorized board.
   * @returns {void}
   */
  private assertEditorContext(operation: Operation, boardUrl: string): void {
    this.assertCurrent(operation);
    const snapshot = this.readySnapshot();

    if (snapshot.hasContentShare || snapshot.share?.boardUrl !== boardUrl) {
      throw new WhiteboardError('WHITEBOARD_ABORTED');
    }
  }

  /**
   * Cancel the previous editor's save window as soon as the replacement context changes.
   * @returns {void}
   */
  private cancelReplacementSaveDrain(): void {
    const draining = this.drainingEditor;

    this.drainingEditor = undefined;
    draining?.frame.close();
  }

  /**
   * Retire only this controller's editor. A confirmed replacement can finish its old-board saves.
   * @param {string} replacementBoardUrl The newly confirmed board, when there is one.
   * @returns {Promise<void>} Shared bounded teardown result.
   */
  private retireEditor(replacementBoardUrl?: string): Promise<void> {
    const {editor} = this;

    this.editor = undefined;
    if (!editor) return this.retiring || Promise.resolve();
    let closing: Promise<void>;
    const draining =
      replacementBoardUrl && editor.ready ? {frame: editor.frame, replacementBoardUrl} : undefined;

    if (draining) this.drainingEditor = draining;

    try {
      closing = editor.frame.close(Boolean(draining));
    } catch {
      closing = Promise.reject(new WhiteboardError('WHITEBOARD_OPERATION_FAILED'));
    }
    const retired = Promise.all([this.retiring, closing])
      .then(() => undefined)
      .catch(() => {
        throw new WhiteboardError('WHITEBOARD_OPERATION_FAILED');
      })
      .finally(() => {
        if (this.drainingEditor === draining) this.drainingEditor = undefined;
        if (this.retiring === retired) this.retiring = undefined;
      });

    this.retiring = retired;

    return retired;
  }

  /**
   * Local Close never releases a meeting floor or revokes an active share grant.
   * @returns {Promise<void>} Shared bounded editor teardown result.
   */
  private close(): Promise<void> {
    const pending = this.pendingOpen;

    this.pendingOpen = undefined;
    this.cancelReplacementSaveDrain();
    if (pending)
      WhiteboardController.abort(pending.operation, new WhiteboardError('WHITEBOARD_ABORTED'));

    return this.retireEditor();
  }
}
