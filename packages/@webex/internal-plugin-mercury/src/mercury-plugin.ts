/* eslint-disable require-jsdoc */
/*!
 * Copyright (c) 2015-2024 Cisco Systems, Inc. See LICENSE file.
 */

// @ts-ignore
import {
  WebexPlugin,
  CATALOG_REFRESH_SCHEDULED_EVENT,
  catalogRefreshBackoff,
  createCatalogRefreshScheduler,
} from '@webex/webex-core';
import {isFunction} from 'lodash';
import {isRetryableRegistrationError} from './recovery';
import {ConnectionError} from './errors';

import config from './config';

// Since mercury-plugin.ts is a .ts file, the TS language server tries to parse mercury.js and chokes on the @deprecated decorator.
// using a require() call instead of import to avoid TS parsing the file:

// eslint-disable-next-line @typescript-eslint/no-var-requires
const Mercury = require('./mercury').default;

const TERMINAL_SETUP_CLOSE_CODES = [4400, 4403, 1007];

export class MercuryPlugin extends (WebexPlugin as any) {
  namespace = 'Mercury';

  private _mercury: any;
  private _outageScheduler: ReturnType<typeof createCatalogRefreshScheduler>;
  private _outageCycle?: {attempt: number};
  private _connectionWanted = false;
  private _outageGeneration = 0;

  constructor(...args: any[]) {
    super(...args);
    this._mercury = new (Mercury as any)({parent: (this as any).webex});

    this._outageScheduler = createCatalogRefreshScheduler({
      onSchedule: (record) => {
        this.logger.info('mercury: catalog recovery scheduled', record);
        try {
          this.trigger(CATALOG_REFRESH_SCHEDULED_EVENT, record);
        } catch {
          this.logger.warn('mercury: recovery schedule observer failed');
        }
      },
    });
    const reportOutcome = this._mercury._onConnectionAttemptOutcome.bind(this._mercury);
    this._mercury._onConnectionAttemptOutcome = (outcome) => {
      reportOutcome(outcome);
      if (outcome.status === 'failed' && !TERMINAL_SETUP_CLOSE_CODES.includes(outcome.code)) {
        this._startCatalogRecovery();
      }
    };
    this._mercury.on('registration-unavailable offline.transient', () =>
      this._startCatalogRecovery()
    );
    this._mercury.on('online', () => this._stopCatalogRecovery());
    this._mercury.on('disconnected offline.permanent', () => {
      this._connectionWanted = false;
      this._stopCatalogRecovery();
    });

    // Re-emit every event from Mercury on this plugin so listeners attached to
    // `this.webex.internal.mercury` continue to work.
    this._mercury.on('all', (eventName: string, ...rest: any[]) => {
      (this as any).trigger(eventName, ...rest);
    });
  }

  /** True when the primary Mercury socket is connected. */
  get connected(): boolean {
    return this._mercury?.connected ?? false;
  }

  /** The primary socket, if connected. */
  get socket(): any {
    return this._mercury?.socket;
  }

  /** The active retry controller for the primary Mercury connection. */
  get backoffCall(): any {
    return this._mercury?.backoffCall;
  }

  /** Cluster service URLs received from registration status event. */
  get localClusterServiceUrls(): any {
    return this._mercury?.localClusterServiceUrls;
  }

  getLastError(): any {
    return this._mercury?.getLastError();
  }

  get hasEverConnected(): boolean {
    return this._mercury?.hasEverConnected ?? false;
  }

  connect(webSocketUrl?: string): Promise<void> {
    this._connectionWanted = true;
    const generation = this._outageGeneration;
    const promise = this._mercury.connect(webSocketUrl);
    promise.catch((error) => {
      if (generation !== this._outageGeneration || error?.name === 'AbortError') return;

      if (isRetryableRegistrationError(error)) {
        this._startCatalogRecovery();
      } else if (
        !(error instanceof ConnectionError) ||
        TERMINAL_SETUP_CLOSE_CODES.includes(error.code)
      ) {
        // A setup outage may have started the timer before a terminal WDM or credential result arrived.
        this._connectionWanted = false;
        this._stopCatalogRecovery();
      }
    });

    return promise;
  }

  disconnect(options?: any): Promise<void> {
    this._connectionWanted = false;
    this._stopCatalogRecovery();

    return this._mercury.disconnect(options);
  }

  logout(): Promise<void> {
    const normalReconnectReasons = ['idle', 'done (forced)', 'pong not received', 'pong mismatch'];
    const reason = this.config.beforeLogoutOptionsCloseReason;
    const options =
      reason && !normalReconnectReasons.includes(reason) ? {code: 3050, reason} : undefined;

    return this.disconnect(options);
  }

  /**
   * Keep one outage cycle across connect rejection and application proxy fallback.
   * @returns {void}
   */
  private _startCatalogRecovery(): void {
    if (
      !this._connectionWanted ||
      this.connected ||
      this._outageCycle ||
      !isFunction(this.webex.internal.services?.refreshCatalog)
    )
      return;
    const cycle = {attempt: 0};
    this._outageCycle = cycle;
    const schedule = () => {
      this._outageScheduler.schedule(
        async () => {
          if (this._outageCycle !== cycle) return;
          try {
            await this.webex.internal.services.refreshCatalog({reason: 'registration-unavailable'});
          } catch {
            this.logger.warn('mercury: outage catalog refresh failed');
          }
          if (this._outageCycle !== cycle) return;
          cycle.attempt += 1;
          schedule();
        },
        {
          reason: 'registration-unavailable',
          attempt: cycle.attempt,
          baseDelay: catalogRefreshBackoff(cycle.attempt),
        }
      );
    };
    schedule();
  }

  /**
   * Online recovery or explicit ownership release cancels waits and late rescheduling.
   * @returns {void}
   */
  private _stopCatalogRecovery(): void {
    this._outageGeneration += 1;
    this._outageCycle = undefined;
    this._outageScheduler.cancel();
  }

  processRegistrationStatusEvent(message: any): void {
    return this._mercury.processRegistrationStatusEvent(message);
  }
}

export {config};
export default MercuryPlugin;
