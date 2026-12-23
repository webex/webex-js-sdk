/*!
 * Copyright (c) 2026 Cisco Systems, Inc. See LICENSE file.
 */

import {OAuthError} from '../credentials/grant-errors';

const pendingUpdates = new WeakMap();
const LOOKUP_TIMEOUT_MS = 5000;

const superseded = () =>
  Object.assign(new Error('Postauth service discovery superseded by a credential change'), {
    name: 'AbortError',
  });

const authError = (statusCode) => {
  const reason = statusCode === 401 ? 'invalid_access_token' : 'access_denied';

  return Object.assign(new Error(reason), {reason, statusCode});
};

/**
 * Keep the original catalog promise available while discovery is in flight.
 * @param {object} services The Services v1 or v2 instance.
 * @returns {object} Tracking for the collection about to start.
 */
export function createPostauthUpdate(services) {
  const {webex} = services;
  const {credentials} = webex;
  let token = credentials?.supertoken;
  let cancelled = false;
  let usedForRegistration = false;
  const cancel = () => {
    cancelled = true;
  };
  const onTokenChange = (model, next) => {
    // OAuth refresh links the new token to the token that requested it.
    if (next && (!token || next.previousToken === token)) token = next;
    else if (next !== token) cancel();
  };
  const isCurrent = () =>
    !cancelled && webex.credentials === credentials && credentials?.supertoken === token;

  return {
    /** @returns {void} Check ownership before applying a required catalog. */
    assertCurrent() {
      if (usedForRegistration && !isCurrent()) throw superseded();
    },
    /**
     * Release the tracked operation as soon as it settles.
     * @param {Promise} update Original catalog promise.
     * @returns {Promise} Catalog completion with tracking cleanup.
     */
    track(update) {
      credentials?.on?.('change:supertoken', onTokenChange);
      webex.on('client:logout', cancel);
      const promise = update.finally(() => {
        credentials?.off?.('change:supertoken', onTokenChange);
        webex.off('client:logout', cancel);
        if (pendingUpdates.get(services)?.promise === promise) pendingUpdates.delete(services);
      });

      pendingUpdates.set(services, {
        promise,
        isCurrent,
        /** @returns {void} Apply ownership checks for a registration caller. */
        useForRegistration() {
          usedForRegistration = true;
        },
      });

      return promise;
    },
  };
}

/**
 * Resolve a required service through the discovery operation registration uses.
 * @param {object} services The Services v1 or v2 instance.
 * @param {string} name Required service name.
 * @param {Function} getUrl Read a usable route from the current catalog.
 * @returns {Promise<void>} Completion of discovery and route validation.
 */
export async function ensurePostauthService(services, name, getUrl) {
  const {credentials} = services.webex;
  if (!credentials?.canAuthorize) throw authError(401);

  const pending = pendingUpdates.get(services);
  const oldSessionPending = pending && !pending.isCurrent();
  if (!oldSessionPending && getUrl()) return;

  const token = credentials.supertoken;
  let timeout;
  let timedOut = false;
  const discover = async () => {
    if (oldSessionPending) {
      // Let the superseded request release its slot before starting our own.
      pending.useForRegistration();
      await pending.promise.catch(() => undefined);
      if (timedOut) return;
      if (services.webex.credentials !== credentials || credentials.supertoken !== token) {
        throw superseded();
      }
    }

    const inFlight = pendingUpdates.get(services);
    const update = inFlight?.promise ?? services.updateServices();
    const attempt = inFlight ?? pendingUpdates.get(services);
    attempt?.useForRegistration();

    try {
      await update;
    } catch (error) {
      if (!credentials.canAuthorize && services.webex.credentials === credentials) {
        throw authError(401);
      }
      if (attempt && !attempt.isCurrent()) throw superseded();
      const statusCode = error?.statusCode;

      if (error instanceof OAuthError || statusCode === 401) throw authError(401);
      if (statusCode === 403) {
        const fromRefresh = error.options?.form?.grant_type === 'refresh_token';

        throw authError(fromRefresh ? 401 : 403);
      }
      throw error;
    }

    if (attempt && !attempt.isCurrent()) throw superseded();
    if (!getUrl()) throw new Error(`service-interceptor: '${name}' is not a known service`);
  };

  try {
    await Promise.race([
      discover(),
      new Promise((_, reject) => {
        timeout = setTimeout(() => {
          timedOut = true;
          reject(new Error(`Timed out discovering '${name}'`));
        }, LOOKUP_TIMEOUT_MS);
      }),
    ]);
  } finally {
    clearTimeout(timeout);
  }
}
