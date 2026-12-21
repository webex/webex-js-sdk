/* eslint-disable require-jsdoc */
/*!
 * Copyright (c) 2015-2020 Cisco Systems, Inc. See LICENSE file.
 */

import url from 'url';

import {WebexPlugin} from '@webex/webex-core';
import {Defer, deprecated} from '@webex/common';
import {camelCase, get, set} from 'lodash';
import backoff from 'backoff';

import Socket from './socket';
import {
  abortable,
  abortError,
  createRecoveryBackoff,
  isTerminalRecoveryError,
  isTerminalCloseCode,
  retryAfterDelay,
  retryRegistration,
  waitForRecovery,
} from './recovery';
import {
  NotAuthorized,
  UnknownResponse,
  ConnectionError,
  ConnectionUrlHookError,
  // NotFound
} from './errors';

const MERCURY_CLOSE_4000_METRIC = 'JS_SDK_MERCURY_CLOSE_4000';
const MERCURY_RECOVERY_STOPPED_METRIC = 'JS_SDK_MERCURY_RECOVERY_STOPPED';
const pendingDisconnects = new WeakMap();
const URL_SELECTION_TIMEOUT = 30000;

class RecoveryPreparationError extends Error {
  constructor(error, closeCode) {
    super('Mercury recovery preparation failed');
    Object.defineProperty(this, 'error', {value: error});
    this.closeCode = closeCode;
  }
}

function classifyCredentialFailure(error, signal, closeCode) {
  if (signal.aborted || !isTerminalRecoveryError(error)) return error;

  return new RecoveryPreparationError(error, closeCode);
}

function parseHookUrl(value) {
  let destination;

  try {
    destination = new URL(value);
  } catch {
    // The hook can return service data. Keep invalid values out of diagnostics.
  }
  if (
    destination?.protocol !== 'wss:' ||
    destination.username ||
    destination.password ||
    destination.href.includes('#')
  ) {
    throw new ConnectionUrlHookError('Mercury URL hook must select an absolute wss URL');
  }

  return destination;
}

function awaitHookUrl(selection, controller) {
  const {signal} = controller;
  let onAbort;
  let timeout;
  const interruption = new Promise((_, reject) => {
    onAbort = () => reject(new Error('Mercury URL selection aborted'));
    if (signal.aborted) {
      onAbort();

      return;
    }
    signal.addEventListener('abort', onAbort, {once: true});
    timeout = setTimeout(() => {
      reject(new Error('Mercury URL selection timed out'));
      controller.abort();
    }, URL_SELECTION_TIMEOUT);
  });
  const selectedUrl = Promise.resolve(selection).catch(() => {
    throw new Error('Mercury URL selection failed');
  });

  return Promise.race([selectedUrl, interruption]).finally(() => {
    clearTimeout(timeout);
    signal.removeEventListener('abort', onAbort);
  });
}

const Mercury = WebexPlugin.extend({
  namespace: 'Mercury',
  lastError: undefined,

  session: {
    connected: {
      default: false,
      type: 'boolean',
    },
    connecting: {
      default: false,
      type: 'boolean',
    },
    hasEverConnected: {
      default: false,
      type: 'boolean',
    },
    socket: 'object',
    localClusterServiceUrls: 'object',
    mercuryTimeOffset: {
      default: undefined,
      type: 'number',
    },
    backoffCall: 'object',
    _connectPromise: 'object',
    _disconnectingSocket: 'object',
    _disconnectSequence: {type: 'number', default: 0},
    _connectionController: 'object',
    _reconnectStrategy: 'object',
    _authorizedAt: 'number',
    _connectionAttemptSequence: {type: 'number', default: 0},
    _activeSocketAttemptId: 'number',
    _shutdownSwitchoverBackoffCall: 'object',
    _shutdownSwitchoverClosePromise: 'object',
    _shutdownSwitchoverId: 'string',
    // Store the resolved (pre-proxy) URL so reconnection uses a catalog-valid host
    // instead of the potentially rewritten socket.url from an interceptor.
    resolvedWebSocketUrl: 'string',
    // Preserve caller registration URLs; undefined keeps device URL discovery live.
    connectionWebSocketUrl: 'string',
  },

  derived: {
    listening: {
      deps: ['connected'],
      fn() {
        return this.connected;
      },
    },
  },

  initialize() {
    /*
      When one of these legacy feature gets updated, this event would be triggered
        * group-message-notifications
        * mention-notifications
        * thread-notifications
    */
    this.on('event:featureToggle_update', (envelope) => {
      if (envelope && envelope.data) {
        this.webex.internal.feature.updateFeature(envelope.data.featureToggle);
      }
    });
    /*
     * When Cluster Migrations, notify clients using ActiveClusterStatusEvent via mercury
     * https://wwwin-github.cisco.com/pages/Webex/crr-docs/techdocs/rr-002.html#wip-notifying-clients-of-cluster-migrations
     * */
    this.on('event:ActiveClusterStatusEvent', (envelope) => {
      if (
        typeof this.webex.internal.services?.switchActiveClusterIds === 'function' &&
        envelope &&
        envelope.data
      ) {
        this.webex.internal.services.switchActiveClusterIds(envelope.data?.activeClusters);
      }
    });
    /*
     * Using cache-invalidation via mercury to instead the method of polling via the new /timestamp endpoint from u2c
     * https://wwwin-github.cisco.com/pages/Webex/crr-docs/techdocs/rr-005.html#websocket-notifications
     * */
    this.on('event:u2c.cache-invalidation', (envelope) => {
      if (
        typeof this.webex.internal.services?.invalidateCache === 'function' &&
        envelope &&
        envelope.data
      ) {
        this.webex.internal.services.invalidateCache(envelope.data?.timestamp);
      }
    });
  },

  /**
   * Attach event listeners to a socket.
   * @param {Socket} socket - The socket to attach listeners to
   * @returns {void}
   */
  _attachSocketEventListeners(socket) {
    socket.on('close', (event) => this._onclose(event, socket));
    socket.on('message', (...args) => this._onmessage(...args));
    socket.on('pong', (...args) => this._setTimeOffset(...args));
    socket.on('sequence-mismatch', (...args) => this._emit('sequence-mismatch', ...args));
    socket.on('ping-pong-latency', (...args) => this._emit('ping-pong-latency', ...args));
  },

  /**
   * Handle imminent shutdown by establishing a new connection while keeping
   * the current one alive (make-before-break).
   * Idempotent: will no-op if already in progress.
   * @returns {void}
   */
  _handleImminentShutdown() {
    const oldSocket = this.socket;
    let replacementSocket;
    let replacementUrl;

    try {
      if (this._shutdownSwitchoverBackoffCall) {
        this.logger.info(`${this.namespace}: [shutdown] switchover already in progress`);

        return;
      }
      this._shutdownSwitchoverId = `${Date.now()}`;
      this.logger.info(
        `${this.namespace}: [shutdown] switchover start, id=${this._shutdownSwitchoverId}`
      );

      this._connectWithBackoff(this.connectionWebSocketUrl, {
        isShutdownSwitchover: true,
        attemptOptions: {
          isShutdownSwitchover: true,
          onSuccess: (newSocket, webSocketUrl) => {
            this.logger.info(
              `${this.namespace}: [shutdown] switchover connected, url: ${webSocketUrl}`
            );

            // Atomically switch active socket reference
            replacementSocket = newSocket;
            replacementUrl = webSocketUrl;
            this.resolvedWebSocketUrl = webSocketUrl;
            this.socket = newSocket;
            const wasConnected = this.connected;
            this.connected = true; // remain connected throughout
            if (!wasConnected) {
              this._setCallDiagnosticMercuryConnectedStatus(true);
            }

            if (oldSocket) {
              this.logger.info(
                `${this.namespace}: [shutdown] old socket retained; server will close with 4001`
              );
            }
          },
        },
      })
        .then(() => {
          if (this.socket !== replacementSocket || !this.connected) {
            return;
          }
          this._emit('event:mercury_shutdown_switchover_complete', {url: replacementUrl});
          this.logger.info(`${this.namespace}: [shutdown] switchover completed successfully`);
        })
        .catch((err) => {
          this.logger.info(
            `${this.namespace}: [shutdown] switchover failed; normal recovery applies when the active socket closes`,
            err
          );
          this._emit('event:mercury_shutdown_switchover_failed', {reason: err});
          // Old socket will eventually close with 4001, triggering normal reconnection
        });
    } catch (e) {
      this.logger.error(`${this.namespace}: [shutdown] error during switchover`, e);
      this._shutdownSwitchoverBackoffCall = undefined;
      this._emit('event:mercury_shutdown_switchover_failed', {reason: e});
    }
  },

  /**
   * Get the last error.
   * @returns {any} The last error.
   */
  getLastError() {
    return this.lastError;
  },

  /**
   * Get the underlying WebSocket.
   * @returns {any} The socket instance, or undefined if not connected.
   */
  getSocket() {
    return this.socket;
  },

  connect(webSocketUrl) {
    return this._connect(webSocketUrl);
  },

  _connect(webSocketUrl, isReconnect = false, {preparedUrl, recovery} = {}) {
    if (this.connected) {
      this.logger.info(`${this.namespace}: already connected, will not connect again`);

      return Promise.resolve();
    }

    // If already connecting, return the existing promise so callers can await it
    if (this._connectPromise) {
      this.logger.info(
        `${this.namespace}: connection already in progress, returning existing promise`
      );

      return this._connectPromise;
    }

    this.connecting = true;
    if (!isReconnect) {
      this.connectionWebSocketUrl = webSocketUrl;
    }

    this.logger.info(`${this.namespace}: starting connection attempt`);

    this._connectionController?.abort();
    const controller = new AbortController();
    const {signal} = controller;

    this._connectionController = controller;
    const maxRetries =
      (!this.hasEverConnected && this.config.initialConnectionMaxRetries) || this.config.maxRetries;
    const retry = (operation) =>
      retryRegistration(
        async () => {
          try {
            return await operation();
          } catch (error) {
            if (!signal.aborted && !isTerminalRecoveryError(error)) {
              // Only the primary wrapper owns the outage timer; independent channels ignore this.
              try {
                this._emit('registration-unavailable');
              } catch {
                this.logger.warn(`${this.namespace}: registration availability observer failed`);
              }
            }
            throw error;
          }
        },
        {signal, config: this.config, maxRetries}
      );
    const connectPromise = Promise.resolve()
      .then(async () => {
        if (isReconnect) {
          if (
            !this._reconnectStrategy ||
            Date.now() - this._authorizedAt >= this._reconnectStrategy.getMaxDelay()
          ) {
            this._reconnectStrategy = createRecoveryBackoff(this.config);
          }
          await waitForRecovery(
            Math.max(this._reconnectStrategy.next(), retryAfterDelay(recovery)),
            signal
          );
          await this._prepareRecovery(recovery, signal, retry);
          if (recovery?.code === 4404 && this._isPrimaryConnection()) {
            webSocketUrl = undefined;
            preparedUrl = undefined;
          }
        }
        if (signal.aborted) throw abortError();
        if (!this.webex.internal.device.registered) {
          await retry(() => this.webex.internal.device.register());
        }
      })
      .catch((error) => {
        throw new RecoveryPreparationError(error, recovery?.code);
      })
      .then(() => {
        if (this._connectPromise !== connectPromise) {
          throw abortError();
        }
        this.logger.info(`${this.namespace}: connecting`);

        return this._connectWithBackoff(webSocketUrl, {
          preparedUrl,
          kind: isReconnect ? 'reconnect' : 'initial',
          renewRegistration: this._isPrimaryConnection()
            ? () => this._renewDeviceRegistration(signal, retry)
            : undefined,
        });
      })
      .finally(() => {
        if (this._connectPromise === connectPromise) {
          this.connecting = false;
          this._connectPromise = null;
        }
      })
      .catch((failure) => {
        if (!(failure instanceof RecoveryPreparationError)) throw failure;
        const {error, closeCode} = failure;

        if (!signal.aborted && this._connectionController === controller) {
          this.lastError = error;
          const stoppedDuringSetup =
            error instanceof ConnectionError && isTerminalCloseCode(error.code);

          if (stoppedDuringSetup || (isReconnect && isTerminalRecoveryError(error))) {
            const outcome = stoppedDuringSetup
              ? error
              : {code: closeCode ?? recovery?.code, reason: 'Recovery preparation failed'};

            this._reportRecoveryStopped(outcome);
            if (isReconnect) this._emit('offline.permanent', outcome);
          }
        }
        throw error;
      });
    this._connectPromise = connectPromise;

    return this._connectPromise;
  },

  disconnect(options) {
    const socket = this.socket || this._disconnectingSocket;
    // Cancel new connection work even when reusing an earlier socket shutdown.
    const shutdown = this._disconnect(options);
    const operation = socket && pendingDisconnects.get(this)?.get(socket);
    // A synchronous close/offline listener may already have requested disconnect.
    if (operation?.disconnected) {
      return shutdown.then(() => operation.disconnected);
    }

    const disconnected = shutdown.then(() => this._emit('disconnected'));
    if (operation) {
      operation.disconnected = disconnected;
    }

    return disconnected;
  },

  // Stop transport work without releasing a subclass's registration or ownership.
  async _disconnect(options) {
    this.set('_disconnectSequence', this._disconnectSequence + 1, {silent: true});
    this.logger.info(
      `${this.namespace}#disconnect: connecting state: ${this.connecting}, connected state: ${
        this.connected
      }, socket exists: ${!!this.socket}, options: ${JSON.stringify(options)}`
    );

    this._connectionController?.abort();
    this._reconnectStrategy = undefined;
    this._connectPromise = null;
    this.connecting = false;
    if (this.backoffCall) {
      this.logger.info(`${this.namespace}: aborting connection`);
      this.backoffCall.abort();
    }

    if (this._shutdownSwitchoverBackoffCall) {
      this.logger.info(`${this.namespace}: aborting shutdown switchover`);
      this._shutdownSwitchoverBackoffCall.abort();
    }

    const socket = this.socket || this._disconnectingSocket;
    if (socket) {
      if (!pendingDisconnects.has(this)) {
        pendingDisconnects.set(this, new WeakMap());
      }
      const disconnects = pendingDisconnects.get(this);
      let operation = disconnects.get(socket);
      if (!operation) {
        const closed = new Defer();
        operation = {promise: closed.promise};
        disconnects.set(socket, operation);
        (async () => {
          this._disconnectingSocket = socket;
          socket.removeAllListeners('message');
          try {
            // Socket.close() resolves immediately for CLOSING sockets. Share the
            // original operation so its listeners survive until native closure.
            await socket.close(options);
            // Preserve the lifecycle cleanup for sockets that never emitted close.
            if (this.socket === socket) {
              this._onclose(options || {code: 1000, reason: 'Done'}, socket);
            }
            await this._shutdownSwitchoverClosePromise;
          } finally {
            if (this._disconnectingSocket === socket) {
              this._disconnectingSocket = undefined;
            }
            disconnects.delete(socket);
          }
        })().then(closed.resolve, closed.reject);
      }
      await operation.promise;

      return;
    }
    await this._shutdownSwitchoverClosePromise;
  },

  @deprecated('Mercury#listen(): Use Mercury#connect() instead')
  listen() {
    /* eslint no-invalid-this: [0] */
    return this.connect();
  },

  @deprecated('Mercury#stopListening(): Use Mercury#disconnect() instead')
  stopListening() {
    /* eslint no-invalid-this: [0] */
    return this.disconnect();
  },

  processRegistrationStatusEvent(message) {
    this.localClusterServiceUrls = message.localClusterServiceUrls;
  },

  _applyOverrides(event) {
    if (!event || !event.headers) {
      return;
    }
    const headerKeys = Object.keys(event.headers);

    headerKeys.forEach((keyPath) => {
      set(event, keyPath, event.headers[keyPath]);
    });
  },

  _prepareUrl(webSocketUrl, {validateDestination = false} = {}) {
    if (!webSocketUrl) {
      webSocketUrl = this.webex.internal.device.webSocketUrl;
    }

    return this.webex.internal.feature
      .getFeature('developer', 'web-high-availability')
      .then((haMessagingEnabled) => {
        if (haMessagingEnabled) {
          let highPrioritySocketUrl;
          try {
            highPrioritySocketUrl =
              this.webex.internal.services.convertUrlToPriorityHostUrl(webSocketUrl);
          } catch (e) {
            if (!validateDestination) {
              this.logger.warn(`${this.namespace}: error converting to high priority url`, e);
            }
          }
          if (!highPrioritySocketUrl && !validateDestination) {
            const hostFromUrl = url.parse(webSocketUrl, true)?.host;
            const isValidHost = this.webex.internal.services.isValidHost(hostFromUrl);
            if (!isValidHost) {
              this.logger.error(
                `${this.namespace}: host ${hostFromUrl} is not a valid host from host catalog`
              );

              return '';
            }
          }

          return highPrioritySocketUrl || webSocketUrl;
        }

        return webSocketUrl;
      })
      .then((wsUrl) => {
        if (validateDestination) {
          const destination = parseHookUrl(wsUrl);

          if (!this.webex.internal.services.isValidHost(destination.host)) {
            throw new ConnectionUrlHookError(
              'Mercury URL hook selected a host outside the service catalog'
            );
          }
          webSocketUrl = destination.href;

          return;
        }
        webSocketUrl = wsUrl;
      })
      .then(() => this.webex.internal.feature.getFeature('developer', 'web-shared-mercury'))
      .then((webSharedMercury) => {
        if (!webSocketUrl) {
          return '';
        }
        webSocketUrl = url.parse(webSocketUrl, true);
        Object.assign(webSocketUrl.query, {
          outboundWireFormat: 'text',
          bufferStates: true,
          aliasHttpStatus: true,
        });

        if (webSharedMercury) {
          Object.assign(webSocketUrl.query, {
            mercuryRegistrationStatus: true,
            isRegistrationRefreshEnabled: true,
          });
          Reflect.deleteProperty(webSocketUrl.query, 'bufferStates');
        }

        if (get(this, 'webex.config.device.ephemeral', false)) {
          webSocketUrl.query.multipleConnections = true;
        }

        webSocketUrl.query.clientTimestamp = Date.now();

        delete webSocketUrl.search;

        return url.format(webSocketUrl);
      });
  },

  // Internal hooks. An undefined URL keeps the caller's existing route.
  _resolveConnectionAttemptUrl() {
    return undefined;
  },

  _onConnectionAttemptOutcome() {},

  _onEstablishedSocketClose() {
    return false;
  },

  _selectConnectionAttemptUrl(context, controller) {
    try {
      const selection = this._resolveConnectionAttemptUrl(context);

      return typeof selection?.then === 'function'
        ? awaitHookUrl(selection, controller)
        : selection;
    } catch {
      throw new ConnectionUrlHookError('Mercury URL hook threw during URL selection');
    }
  },

  _attemptConnection(socketUrl, callback, options = {}) {
    const {
      isShutdownSwitchover = false,
      kind = isShutdownSwitchover ? 'shutdown' : 'initial',
      onSuccess = null,
      preparedUrl,
      renewRegistration,
    } = options;

    const socket = new Socket();
    let newWSUrl;
    let connectionEstablished = false;

    this._attachSocketEventListeners(socket);

    // Check appropriate backoff call based on connection type
    if (isShutdownSwitchover && !this._shutdownSwitchoverBackoffCall) {
      const msg = `${this.namespace}: prevent socket open when switchover backoff call no longer defined`;
      const err = new Error(msg);

      this.logger.info(msg);

      // Call the callback with the error before rejecting
      callback(err);

      return Promise.reject(err);
    }

    if (!isShutdownSwitchover && !this.backoffCall) {
      const msg = `${this.namespace}: prevent socket open when backoffCall no longer defined`;
      const err = new Error(msg);

      this.logger.info(msg);

      // Call the callback with the error before rejecting
      callback(err);

      // eslint-disable-next-line no-unreachable
      return Promise.reject(err);
    }
    const backoffCall = isShutdownSwitchover
      ? this._shutdownSwitchoverBackoffCall
      : this.backoffCall;
    const attemptId = this._connectionAttemptSequence + 1;

    this._connectionAttemptSequence = attemptId;
    const controller = new AbortController();
    const {signal} = controller;
    // The success callback may emit online and replace the connection owner.
    // Keep post-authorization work tied to this connection, not a later one.
    const connectionSignal = this._connectionController?.signal || signal;
    let phase = 'preparation';
    let attemptAborted = false;
    let outcomeReported = false;
    const reportOutcome = (status, error) => {
      if (outcomeReported) return;
      outcomeReported = true;
      const closeDetails =
        phase === 'setup' && error instanceof ConnectionError ? error : undefined;

      try {
        this._onConnectionAttemptOutcome({
          attemptId,
          kind,
          phase,
          status,
          code: closeDetails?.code,
          reason: closeDetails?.reason,
        });
      } catch {
        this.logger.warn(`${this.namespace}: connection attempt outcome hook failed`);
      }
    };
    const isCurrentAttempt = () =>
      !attemptAborted &&
      backoffCall ===
        (isShutdownSwitchover ? this._shutdownSwitchoverBackoffCall : this.backoffCall);
    let closePromise;
    const closeSupersededSocket = () => {
      controller.abort();
      reportOutcome('superseded');
      if (!closePromise) {
        socket.removeAllListeners();
        closePromise = socket.close({code: 1000, reason: 'Connection superseded'});
      }

      return closePromise;
    };
    const onAbort = () => {
      attemptAborted = true;
      controller.abort();
      reportOutcome('cancelled');
      if (!isShutdownSwitchover) return;

      // Do not wait for authorization (and therefore open()) to settle before
      // stopping a speculative socket. It must no longer forward any messages.
      this._shutdownSwitchoverClosePromise = Promise.all([
        this._shutdownSwitchoverClosePromise,
        closeSupersededSocket(),
      ])
        .then(() => undefined)
        .catch((error) => {
          this.logger.warn(`${this.namespace}: failed to close cancelled shutdown socket`, error);
        });
    };
    backoffCall.once('abort', onAbort);

    // For shutdown switchover, don't set socket yet (make-before-break)
    // For normal connection, set socket before opening to allow disconnect() to close it
    if (!isShutdownSwitchover) {
      this.socket = socket;
    }

    const openWithSelectedUrl = (selectedUrl) => {
      if (!isCurrentAttempt()) return Promise.resolve();
      if (selectedUrl !== undefined && (typeof selectedUrl !== 'string' || !selectedUrl.trim())) {
        throw new ConnectionUrlHookError(
          'Mercury URL hook must return a nonempty URL or undefined'
        );
      }
      const attemptUrl = selectedUrl?.trim() ?? socketUrl;
      const validateDestination = attemptUrl !== socketUrl;
      const routeUrl = validateDestination ? parseHookUrl(attemptUrl).href : attemptUrl;

      return this._prepareAndOpenSocket(socket, routeUrl, isShutdownSwitchover, {
        preparedUrl: validateDestination ? undefined : preparedUrl,
        validateDestination,
        signal,
        onSetup: () => {
          phase = 'setup';
        },
      });
    };

    let openPromise;

    try {
      const selectedUrl = this._selectConnectionAttemptUrl(
        {attemptId, kind, webSocketUrl: socketUrl, signal},
        controller
      );

      // Keep existing timing for default routing and synchronous hooks.
      openPromise =
        typeof selectedUrl?.then === 'function'
          ? Promise.resolve(selectedUrl).then(openWithSelectedUrl)
          : openWithSelectedUrl(selectedUrl);
    } catch (error) {
      openPromise = Promise.reject(error);
    }

    return abortable(openPromise, signal)
      .then((webSocketUrl) => {
        if (!isCurrentAttempt()) {
          return closeSupersededSocket();
        }
        newWSUrl = webSocketUrl;
        this.logger.info(
          `${this.namespace}: ${
            isShutdownSwitchover ? '[shutdown] switchover' : ''
          } connected to mercury, success, action: connected, url: ${newWSUrl}`
        );

        // An observer may synchronously disconnect or reconnect during this report.
        phase = 'authorized';
        reportOutcome('authorized');
        if (!isCurrentAttempt()) return closeSupersededSocket();

        if (onSuccess) {
          onSuccess(socket, webSocketUrl);
        }
        if (this.socket === socket) this._activeSocketAttemptId = attemptId;
        connectionEstablished = true;
        callback();

        if (onSuccess) return undefined;

        return this.webex.internal.feature
          .getFeature('developer', 'web-high-availability')
          .then((haMessagingEnabled) => {
            if (haMessagingEnabled) {
              return retryRegistration(() => this.webex.internal.device.refresh(), {
                signal: connectionSignal,
                config: this.config,
                maxRetries: this.config.maxRetries,
              });
            }

            return Promise.resolve();
          });
      })
      .catch((reason) => {
        if (connectionEstablished) {
          if (reason?.name !== 'AbortError') {
            this.logger.warn(`${this.namespace}: post-connection device refresh failed`, reason);
          }

          return Promise.resolve();
        }
        if (!isCurrentAttempt()) {
          return closeSupersededSocket();
        }
        reportOutcome('failed', reason);
        if (!isCurrentAttempt()) return closeSupersededSocket();

        if (
          reason instanceof ConnectionUrlHookError ||
          reason instanceof RecoveryPreparationError
        ) {
          if (!isShutdownSwitchover && reason instanceof ConnectionUrlHookError) {
            this.lastError = reason;
          }
          if (this.socket === socket) {
            socket.removeAllListeners();
            this.unset('socket');
          }

          return callback(reason);
        }

        if (isShutdownSwitchover) {
          this.logger.info(`${this.namespace}: [shutdown] switchover attempt failed`, reason);
        } else {
          this.lastError = reason;

          // Avoid sending extra connection failure metrics for network errors.
          if (reason.code !== 1006 && this.backoffCall?.getNumRetries() > 0) {
            this._emit('connection_failed', reason, {retries: this.backoffCall?.getNumRetries()});
          }
          this.logger.info(
            `${this.namespace}: connection attempt failed`,
            reason,
            this.backoffCall?.getNumRetries() === 0 ? reason.stack : ''
          );
        }

        // Recover a rejected token without changing the active socket or registration.
        if (reason instanceof NotAuthorized) {
          this.logger.info(`${this.namespace}: received authorization error, reauthorizing`);

          return abortable(this._refreshCredentials(socket.token, signal), signal).then(
            () => callback(reason),
            (error) => callback(classifyCredentialFailure(error, signal, reason.code))
          );
        }
        if (isShutdownSwitchover) {
          return callback(reason);
        }

        // UnknownResponse is produced by IE for any 4XXX; treated it like a bad
        // web socket url and let WDM handle the token checking
        if (reason instanceof UnknownResponse) {
          this.logger.info(
            `${this.namespace}: received unknown response code, refreshing device registration`
          );

          return this.webex.internal.device.refresh().then(() => callback(reason));
        }
        // // NotFound implies expired web socket url
        // else if (reason instanceof NotFound) {
        //   this.logger.info(`mercury: received not found error, refreshing device registration`);
        //   return this.webex.internal.device.refresh()
        //     .then(() => callback(reason));
        // }
        if (reason instanceof ConnectionError && isTerminalCloseCode(reason.code)) {
          return callback(new RecoveryPreparationError(reason, reason.code));
        }
        if (reason instanceof ConnectionError && reason.code === 4404 && renewRegistration) {
          return renewRegistration().then(
            () => callback(reason),
            (error) => callback(new RecoveryPreparationError(error, reason.code))
          );
        }
        if (reason instanceof ConnectionError) {
          if (reason.code === 1007 || reason.code === 1008) {
            // A data or policy close does not indicate a failed host. The next attempt
            // checks credentials and retries the current registration with backoff.
            return callback(reason);
          }

          return this.webex.internal.feature
            .getFeature('developer', 'web-high-availability')
            .then((haMessagingEnabled) => {
              const wsUrl = newWSUrl || reason.webSocketUrl;

              if (haMessagingEnabled) {
                this.logger.info(
                  `${this.namespace}: received a generic connection error, will try to connect to another datacenter. failed, action: 'failed', url: ${wsUrl} error: ${reason.message}`
                );

                if (wsUrl) {
                  this.logger.info(
                    `${this.namespace}: marking ${wsUrl} as failed due to connection error`
                  );

                  return this.webex.internal.services.markFailedUrl(wsUrl);
                }

                this.logger.info(
                  `${this.namespace}: no socket url available to mark as failed due to connection error`
                );
              }

              return null;
            })
            .then(() => callback(reason));
        }

        return callback(reason);
      })
      .catch((reason) => {
        this.logger.error(`${this.namespace}: failed to handle connection failure`, reason);
        callback(reason);
      })
      .finally(() => {
        backoffCall.removeListener('abort', onAbort);
      });
  },

  _prepareAndOpenSocket(
    socket,
    socketUrl,
    isShutdownSwitchover = false,
    {preparedUrl, onSetup, validateDestination, signal} = {}
  ) {
    const logPrefix = isShutdownSwitchover ? '[shutdown] switchover' : 'connection';
    const backoffCall = isShutdownSwitchover
      ? this._shutdownSwitchoverBackoffCall
      : this.backoffCall;

    const route = preparedUrl
      ? Promise.resolve(preparedUrl)
      : this._prepareUrl(socketUrl, {validateDestination});

    return Promise.all([route, this._getConnectionToken(signal)]).then(([webSocketUrl, token]) => {
      if (
        signal?.aborted ||
        backoffCall !==
          (isShutdownSwitchover ? this._shutdownSwitchoverBackoffCall : this.backoffCall)
      ) {
        throw abortError();
      }
      if (token.isExpired) throw new Error('Mercury credentials expired during route preparation');
      let options = {
        forceCloseDelay: this.config.forceCloseDelay,
        pingInterval: this.config.pingInterval,
        pongTimeout: this.config.pongTimeout,
        token: token.toString(),
        trackingId: `${this.webex.sessionId}_${Date.now()}`,
        logger: this.logger,
      };

      if (this.webex.config.defaultMercuryOptions) {
        const customOptionsMsg = isShutdownSwitchover
          ? 'setting custom options for switchover'
          : 'setting custom options';

        this.logger.info(`${this.namespace}: ${customOptionsMsg}`);
        options = {...options, ...this.webex.config.defaultMercuryOptions};
      }

      this.logger.info(`${this.namespace}: ${logPrefix} url: ${webSocketUrl}`);

      // Store the resolved URL before socket.open(), which may be rewritten by
      // an interceptor (e.g. same-site websocket proxy). On reconnection we need
      // the original catalog-valid URL, not the post-proxy one from socket.url.
      if (!isShutdownSwitchover) {
        this.resolvedWebSocketUrl = webSocketUrl;
      }

      if (webSocketUrl) onSetup?.();

      return socket
        .open(webSocketUrl, options)
        .then(() => webSocketUrl)
        .catch((err) => {
          err.webSocketUrl = webSocketUrl;

          return Promise.reject(err);
        });
    });
  },

  _connectWithBackoff(webSocketUrl, context = {}) {
    const {
      isShutdownSwitchover = false,
      kind = isShutdownSwitchover ? 'shutdown' : 'initial',
      attemptOptions = {},
      preparedUrl,
      renewRegistration,
    } = context;
    const strategy = createRecoveryBackoff(this.config);
    const renewSetupRegistration = renewRegistration
      ? async () => {
          await renewRegistration();
          // The next attempt must discover the new WDM registration URL.
          webSocketUrl = undefined;
        }
      : undefined;

    return new Promise((resolve, reject) => {
      // eslint gets confused about whether or not call is actually used
      // eslint-disable-next-line prefer-const
      let call;
      const onComplete = (err) => {
        // Clear state flags based on connection type
        if (isShutdownSwitchover) {
          this._shutdownSwitchoverBackoffCall = undefined;
        } else {
          this.connecting = false;
          this.backoffCall = undefined;
        }

        if (err) {
          const msg = isShutdownSwitchover
            ? `[shutdown] switchover failed after ${call.getNumRetries()} retries`
            : `failed to connect after ${call.getNumRetries()} retries`;

          this.logger.info(
            `${this.namespace}: ${msg}; log statement about next retry was inaccurate; ${err}`
          );

          return reject(err);
        }

        // Default success handling for normal connections
        if (!isShutdownSwitchover) {
          this.connected = true;
          this.hasEverConnected = true;
          this._authorizedAt = Date.now();
        }
        this._emit('online');
        if (!isShutdownSwitchover && this.connected) {
          this._setCallDiagnosticMercuryConnectedStatus(true);
        }

        return resolve();
      };

      // eslint-disable-next-line prefer-reflect
      call = backoff.call((callback) => {
        const attemptNum = call.getNumRetries();
        const logPrefix = isShutdownSwitchover ? '[shutdown] switchover' : 'connection';

        this.logger.info(`${this.namespace}: executing ${logPrefix} attempt ${attemptNum}`);
        // A prepared route is valid for the first attempt only. Retries consult
        // the catalog again so a changed assignment can take effect.
        this._attemptConnection(webSocketUrl, callback, {
          ...attemptOptions,
          kind,
          preparedUrl: attemptNum === 0 ? preparedUrl : undefined,
          ...(renewSetupRegistration && {renewRegistration: renewSetupRegistration}),
        });
      }, onComplete);

      const shouldRetry = (error) =>
        !(
          error instanceof ConnectionUrlHookError ||
          error instanceof RecoveryPreparationError ||
          (error instanceof ConnectionError && isTerminalCloseCode(error.code))
        );

      call.setStrategy(strategy);
      call.retryIf(shouldRetry);

      if (
        this.config.initialConnectionMaxRetries &&
        !this.hasEverConnected &&
        !isShutdownSwitchover
      ) {
        call.failAfter(this.config.initialConnectionMaxRetries);
      } else if (this.config.maxRetries) {
        call.failAfter(this.config.maxRetries);
      }

      call.on('abort', () => {
        const msg = isShutdownSwitchover ? 'Shutdown Switchover' : 'Connection';

        this.logger.info(`${this.namespace}: ${msg} aborted`);
        reject(abortError(`Mercury ${msg} Aborted`));
      });

      call.on('callback', (err) => {
        if (!shouldRetry(err)) return;
        if (err) {
          const number = call.getNumRetries();
          const delay = Math.min(strategy.nextBackoffDelay_, strategy.getMaxDelay());
          const logPrefix = isShutdownSwitchover ? '[shutdown] switchover' : '';

          this.logger.info(
            `${this.namespace}: ${logPrefix} failed to connect; attempting retry ${
              number + 1
            } in ${delay} ms`
          );
          /* istanbul ignore if */
          if (process.env.NODE_ENV === 'development') {
            this.logger.debug(`${this.namespace}: `, err, err.stack);
          }

          return;
        }
        this.logger.info(`${this.namespace}: connected`);
      });

      // Store backoff call reference BEFORE starting (so it's available in _attemptConnection)
      if (isShutdownSwitchover) {
        this._shutdownSwitchoverBackoffCall = call;
      } else {
        this.backoffCall = call;
      }

      call.start();
    });
  },

  _emit(...args) {
    try {
      this.trigger(...args);
    } catch (error) {
      try {
        this.logger.error(
          `${this.namespace}: error occurred in event handler:`,
          error,
          ' with args: ',
          args
        );
      } catch (logError) {
        // If even logging fails, just ignore to prevent cascading errors during cleanup
        // eslint-disable-next-line no-console
        console.error('Mercury _emit error handling failed:', logError);
      }
    }
  },

  _getEventHandlers(eventType) {
    if (!eventType) {
      return [];
    }

    const [namespace, name] = eventType.split('.');
    const handlers = [];

    if (!this.webex[namespace] && !this.webex.internal[namespace]) {
      return handlers;
    }

    const handlerName = camelCase(`process_${name}_event`);

    if ((this.webex[namespace] || this.webex.internal[namespace])[handlerName]) {
      handlers.push({
        name: handlerName,
        namespace,
      });
    }

    return handlers;
  },

  _reportRecoveryStopped(event) {
    this.logger.warn(`${this.namespace}: recovery stopped; close code ${event.code}`);
    try {
      this.webex.internal.metrics.submitClientMetrics(MERCURY_RECOVERY_STOPPED_METRIC, {
        fields: {close_code: event.code, close_reason: event.reason},
      });
    } catch {
      this.logger.warn(`${this.namespace}: failed to report stopped recovery`);
    }
  },

  _submitMercuryClose4000Metric(event, options) {
    const {action, isActiveSocket, messageType} = options;

    try {
      this.webex.internal.metrics.submitClientMetrics(MERCURY_CLOSE_4000_METRIC, {
        fields: {
          action,
          close_code: event.code,
          close_reason: event.reason || '',
          is_active_socket: isActiveSocket,
          message_type: messageType,
        },
        tags: {
          action,
          message_type: messageType,
        },
      });
    } catch (error) {
      this.logger.warn(`${this.namespace}: failed to submit Mercury 4000 close metric`, error);
    }
  },

  _onclose(event, sourceSocket) {
    // I don't see any way to avoid the complexity or statement count in here.
    /* eslint complexity: [0] */

    try {
      const isActiveSocket = sourceSocket === this.socket;
      const wasEstablished = isActiveSocket && sourceSocket && this.connected;
      const attemptId = this._activeSocketAttemptId;
      const pendingSwitchover = this._shutdownSwitchoverBackoffCall;
      const authorizationToken = sourceSocket?.token;
      const disconnectSequence = this._disconnectSequence;
      const reason = event.reason && event.reason.toLowerCase();

      if (isActiveSocket) {
        // Only tear down state if the currently active socket closed
        if (this.socket) {
          this.socket.removeAllListeners();
        }
        this.unset('socket');
        this.unset('_activeSocketAttemptId');
        this.connected = false;
        this._connectionController?.abort();
        this._emit('offline', event);
        this._setCallDiagnosticMercuryConnectedStatus(false);
      } else {
        // Old socket closed; do not flip connection state
        this.logger.info(
          `${this.namespace}: [shutdown] non-active socket closed, code=${event.code}`
        );
        // Clean up listeners from old socket now that it's closed
        if (sourceSocket) {
          sourceSocket.removeAllListeners();
        }
      }

      // A local teardown must stay stopped even if the native close reports a network error.
      // It also may precede native socket creation, when sourceSocket.url is unavailable.
      if (this._disconnectingSocket && sourceSocket === this._disconnectingSocket) {
        if (isActiveSocket) this._emit('offline.permanent', event);

        return;
      }
      // An offline listener can stop the connection after the socket was cleared.
      if (this._disconnectSequence !== disconnectSequence) return;

      if (event.code === 4000) {
        const wasReplaced = reason === 'replaced';
        const action = isActiveSocket ? 'reconnect' : 'ignore_non_active';

        this._submitMercuryClose4000Metric(event, {
          action: wasReplaced && !isActiveSocket ? 'no_action' : action,
          isActiveSocket,
          messageType: wasReplaced ? 'replaced' : 'other',
        });
      }

      // Use the catalog-valid URL rather than an interceptor-rewritten native URL.
      const socketUrl = this.resolvedWebSocketUrl || sourceSocket?.url;
      let recoveryHandled = false;

      if (wasEstablished) {
        try {
          const {code, reason: closeReason, wasClean} = event;

          recoveryHandled =
            this._onEstablishedSocketClose({
              attemptId,
              code,
              reason: closeReason,
              wasClean,
              webSocketUrl: socketUrl,
            }) === true;
        } catch {
          this.logger.warn(`${this.namespace}: established socket close hook failed`);
        }
      }

      if (recoveryHandled) {
        // Stop only the replacement that was already pending when the socket closed.
        if (pendingSwitchover === this._shutdownSwitchoverBackoffCall) {
          pendingSwitchover?.abort();
        }
        this._emit('offline.transient', event);

        return;
      }

      if (!isActiveSocket) {
        if (event.code === 4001) this._emit('offline.replaced', event);

        return;
      }
      if (isTerminalCloseCode(event.code)) {
        this._reportRecoveryStopped(event);
        this._emit('offline.permanent', event);

        return;
      }
      this._emit('offline.transient', event);
      if (this._disconnectSequence !== disconnectSequence) return;
      this.logger.info(`${this.namespace}: socket disconnected; reconnecting`);
      this._reconnect(socketUrl, {code: event.code, authorizationToken});
    } catch (error) {
      this.logger.error(`${this.namespace}: error occurred in close handler`, error);
    }
  },

  _onmessage(event) {
    this._setTimeOffset(event);
    const envelope = event.data;

    if (process.env.ENABLE_MERCURY_LOGGING) {
      this.logger.debug(`${this.namespace}: message envelope: `, envelope);
    }

    // Handle shutdown message shape: { type: 'shutdown' }
    if (envelope && envelope.type === 'shutdown') {
      this.logger.info(`${this.namespace}: [shutdown] imminent shutdown message received`);
      this._emit('event:mercury_shutdown_imminent', envelope);

      this._handleImminentShutdown();

      return Promise.resolve();
    }

    const {data} = envelope;

    if (!data || !data.eventType) {
      this._emit('event', envelope);

      return Promise.resolve();
    }

    this._applyOverrides(data);

    return this._getEventHandlers(data.eventType)
      .reduce(
        (promise, handler) =>
          promise.then(() => {
            const {namespace, name} = handler;

            return new Promise((resolve) =>
              resolve((this.webex[namespace] || this.webex.internal[namespace])[name](data))
            ).catch((reason) =>
              this.logger.error(
                `${this.namespace}: error occurred in autowired event handler for ${data.eventType}`,
                reason
              )
            );
          }),
        Promise.resolve()
      )
      .then(() => {
        this._emit('event', event.data);
        const [namespace] = data.eventType ? data.eventType.split('.') : [];

        if (namespace === data.eventType) {
          this._emit(`event:${namespace}`, envelope);
        } else {
          this._emit(`event:${namespace}`, envelope);
          this._emit(`event:${data.eventType}`, envelope);
        }
      })
      .catch((reason) => {
        this.logger.error(`${this.namespace}: error occurred processing socket message`, reason);
      });
  },

  _setTimeOffset(event) {
    const {wsWriteTimestamp} = event.data;
    if (typeof wsWriteTimestamp === 'number' && wsWriteTimestamp > 0) {
      this.mercuryTimeOffset = Date.now() - wsWriteTimestamp;
    }
  },

  _isPrimaryConnection() {
    const primary = this.webex.internal.mercury;

    return this === primary || this === primary?._mercury;
  },

  async _getConnectionToken(signal = new AbortController().signal) {
    if (signal.aborted) throw abortError();
    let token;

    try {
      token = await abortable(this.webex.credentials.getUserToken(), signal);
      if (!token.isExpired) return token;

      if (signal.aborted) throw abortError();
      await abortable(this.webex.credentials.refresh(), signal);
      if (signal.aborted) throw abortError();
      token = await abortable(this.webex.credentials.getUserToken(), signal);
    } catch (error) {
      throw classifyCredentialFailure(error, signal);
    }
    if (token.isExpired) throw new Error('Mercury credentials remain expired after refresh');

    return token;
  },

  async _refreshCredentials(authorizationToken, signal) {
    if (signal?.aborted) throw abortError();
    const current = await this.webex.credentials.getUserToken();

    if (signal?.aborted) throw abortError();
    if (current.isExpired || !authorizationToken || current.toString() === authorizationToken) {
      await this.webex.credentials.refresh({force: true});
    }
  },

  async _prepareRecovery(recovery, signal, retry) {
    if (!recovery) return;
    if (recovery.code === 4401 || recovery.code === 1008) {
      if (recovery.code === 4401) {
        await retry(() => this._refreshCredentials(recovery.authorizationToken, signal));
      } else {
        const token = await retry(() => this.webex.credentials.getUserToken());

        if (token.isExpired) await retry(() => this.webex.credentials.refresh());
      }
    }
    if (recovery.code === 4404 && this._isPrimaryConnection()) {
      await this._renewDeviceRegistration(signal, retry);
    }
  },

  async _renewDeviceRegistration(signal, retry) {
    if (signal.aborted) throw abortError();
    this.connectionWebSocketUrl = undefined;
    this.resolvedWebSocketUrl = undefined;
    this.webex.internal.device.clear();
    await retry(() => this.webex.internal.device.register());
  },

  _reconnect(webSocketUrl, recovery) {
    this.logger.info(`${this.namespace}: reconnecting`);

    if (this._shutdownSwitchoverBackoffCall) {
      this._shutdownSwitchoverBackoffCall.abort();
    }

    return this._connect(webSocketUrl, true, {recovery}).catch(() => {
      this.logger.info(`${this.namespace}: automatic reconnection failed`);
    });
  },

  _setCallDiagnosticMercuryConnectedStatus(connected) {
    const primary = this.webex.internal.mercury;
    if (this === primary || this === primary?._mercury) {
      this.webex.internal.newMetrics.callDiagnosticMetrics.setMercuryConnectedStatus(connected);
    }
  },
});

export default Mercury;
