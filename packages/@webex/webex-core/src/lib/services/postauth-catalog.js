/*!
 * Copyright (c) 2026 Cisco Systems, Inc. See LICENSE file.
 */

import {OAuthError} from '../credentials/grant-errors';
import {DEFAULT_SERVICE_LOOKUP_TIMEOUT_SECONDS} from './constants';
import {createUnknownServiceError} from './errors';

const catalogStates = new WeakMap();
const catalogRequests = new WeakMap();
const INACTIVE_CATALOG_REQUEST =
  'credentials: catalog request no longer belongs to the current session';

// A refresh rotation can continue the same catalog request. A token supplied
// by the application starts a new credential context.
export const CATALOG_REFRESH_CREDENTIAL = Symbol('catalogRefreshCredential');
// Ampersand's unset copies its options and retains only string keys.
export const CATALOG_REFRESH_DENIAL = 'postauthCatalogRefreshDenial';
export const REDIRECTED_CATALOG_REFRESH_GUARD = Symbol('redirectedCatalogRefreshGuard');

/**
 * Release the postauth collection slot if the pending attempt still owns it.
 * @param {object} [attempt]
 * @returns {void}
 */
function cancelPendingPostauthCatalogAttempt(attempt) {
  if (attempt && !attempt.settled && attempt.state.attempt === attempt) {
    attempt.canceled = true;
    attempt.status.collecting = false;
    attempt.state.restartCanceledCollection = true;
  }
}

/**
 * Clear the catalog context on explicit credential invalidation, even if an
 * earlier refresh failure has already unset the credential.
 * @param {object} services
 * @returns {void}
 */
export function invalidatePostauthCatalogContext(services) {
  const state = catalogStates.get(services);

  if (state) {
    state.credentialRevision += 1;
    state.sessionStartRevision = state.credentialRevision;
    cancelPendingPostauthCatalogAttempt(state.attempt);

    delete state.attempt;
    state.waiters.clear();
  }
}

/**
 * Set up per-instance catalog outcome tracking.
 * @param {object} services
 * @returns {object}
 */
function getCatalogState(services) {
  let state = catalogStates.get(services);

  if (!state) {
    const {webex} = services;

    state = {credentialRevision: 0, sessionStartRevision: 0, waiters: new Set()};
    catalogStates.set(services, state);
    if (webex.credentials?.on) {
      services.listenTo(webex.credentials, 'change:supertoken', (model, token, options) => {
        // A denial can clear the credential that a pending catalog request used.
        if (!token && options?.[CATALOG_REFRESH_DENIAL]) {
          state.deniedRevision = state.credentialRevision;

          return;
        }

        state.credentialRevision += 1;
        if (token && options?.[CATALOG_REFRESH_CREDENTIAL]) {
          state.refreshRevision = state.credentialRevision;
        } else {
          state.sessionStartRevision = state.credentialRevision;
        }
      });
    }
    services.listenTo(webex, 'client:logout', () => invalidatePostauthCatalogContext(services));
  }

  return state;
}

/**
 * Settle initialization when the collection that owns it completes.
 * @param {object} attempt
 * @param {Promise} update
 * @param {object} initialization
 * @returns {void}
 */
function followPostauthCatalogInitialization(attempt, update, initialization) {
  attempt.initialization = initialization;

  const settleIfOwned = (settle, result) => {
    if (attempt.initialization === initialization) {
      delete attempt.initialization;
      settle(result);
    }
  };

  update.then(
    () => settleIfOwned(initialization.resolve),
    (error) => settleIfOwned(initialization.reject, error)
  );
}

/**
 * Wait for the postauth collection started by catalog initialization.
 * @param {object} services
 * @param {Function} collectCatalog
 * @returns {Promise}
 */
export function waitForInitialPostauthCatalog(services, collectCatalog) {
  const previousAttempt = catalogStates.get(services)?.attempt;
  const update = collectCatalog();
  const attempt = catalogStates.get(services)?.attempt;

  if (!attempt || attempt === previousAttempt) return update;

  return new Promise((resolve, reject) => {
    followPostauthCatalogInitialization(attempt, update, {resolve, reject});
  });
}

/**
 * Start discovery for the replacement sign-in and pass along any pending initialization.
 * @param {object} services
 * @param {object} previousAttempt
 * @returns {Promise}
 */
function restartPostauthCatalogForReplacement(services, previousAttempt) {
  cancelPendingPostauthCatalogAttempt(previousAttempt);
  const update = services.updateServices();
  const {state, initialization} = previousAttempt;
  const {attempt} = state;

  if (initialization && attempt && attempt !== previousAttempt) {
    delete previousAttempt.initialization;
    followPostauthCatalogInitialization(attempt, update, initialization);
  }

  return update;
}

/**
 * Attach lookups waiting for the session that owns this attempt.
 * @param {object} attempt
 * @returns {void}
 */
function attachPostauthCatalogWaiters(attempt) {
  const {state} = attempt;

  state.waiters.forEach((waiter) => {
    if (waiter.sessionStartRevision === state.sessionStartRevision) {
      waiter.attempt = attempt;
      state.waiters.delete(waiter);
    }
  });
}

/**
 * Start tracking a postauth catalog update before its request is dispatched.
 * @param {object} services
 * @param {{collecting: boolean}} status Status of the postauth catalog group.
 * @returns {object}
 */
export function startPostauthCatalogAttempt(services, status) {
  const state = getCatalogState(services);
  const {credentials} = services.webex;
  const attempt = {
    state,
    status,
    credentials,
    credentialRevision: state.credentialRevision,
    token: credentials?.supertoken,
  };

  state.attempt = attempt;
  state.restartCanceledCollection = false;
  attachPostauthCatalogWaiters(attempt);

  return attempt;
}

/**
 * Determine whether the attempt was bound during the current signed-in session.
 * @param {object} attempt
 * @returns {boolean}
 */
function belongsToCurrentSession(attempt) {
  return attempt.credentialRevision >= attempt.state.sessionStartRevision;
}

/**
 * Stop canceled catalog work and redirected work whose credential was replaced.
 * @param {object} [attempt]
 * @param {object} [options]
 * @param {boolean} [options.requireBoundCredential]
 * @returns {void}
 */
export function assertPostauthCatalogAttemptActive(attempt, {requireBoundCredential = false} = {}) {
  if (
    attempt?.canceled ||
    (attempt?.redirected &&
      (!belongsToCurrentSession(attempt) ||
        (requireBoundCredential &&
          (attempt.credentialRevision !== attempt.state.credentialRevision ||
            attempt.token !== attempt.credentials?.supertoken))))
  ) {
    throw new Error(INACTIVE_CATALOG_REQUEST);
  }
}

/**
 * Track the cloned options for a cisco-location redirect until that hop settles.
 * @param {object} options
 * @param {object} redirectedOptions
 * @param {Function} sendRequest
 * @returns {Promise<object>}
 */
export async function followPostauthCatalogRedirect(options, redirectedOptions, sendRequest) {
  const attempt = catalogRequests.get(options);

  // JWT callbacks rotate credentials outside the catalog's OAuth tracking.
  if (!attempt || attempt.credentials?.config?.jwtRefreshCallback) {
    return sendRequest(redirectedOptions);
  }

  attempt.redirected = true;
  assertPostauthCatalogAttemptActive(attempt);
  catalogRequests.set(redirectedOptions, attempt);

  try {
    return await sendRequest(redirectedOptions);
  } finally {
    catalogRequests.delete(redirectedOptions);
  }
}

/**
 * Associate the catalog HTTP request with its update attempt.
 * @param {object} attempt
 * @param {object} options
 * @param {Function} sendRequest
 * @returns {Promise<object>}
 */
export async function trackPostauthCatalogRequest(attempt, options, sendRequest) {
  catalogRequests.set(options, attempt);

  try {
    assertPostauthCatalogAttemptActive(attempt);

    return await sendRequest();
  } catch (error) {
    if (attempt.authFailure?.error === error) {
      const {statusCode, hasToken} = attempt.authFailure;

      attempt.failure = {statusCode, hasToken};
    }

    throw error;
  } finally {
    catalogRequests.delete(options);
    delete attempt.authFailure;
    delete attempt.token;
  }
}

/**
 * Track completion after the catalog response has been applied.
 * @param {object} attempt
 * @param {Promise} update
 * @returns {Promise}
 */
export function trackPostauthCatalogUpdate(attempt, update) {
  const collection = update.finally(() => {
    if (attempt.state.attempt === attempt) attempt.status.collecting = false;
  });

  attempt.completion = collection.then(
    () => {
      attempt.settled = true;
    },
    () => {
      attempt.settled = true;
      attempt.failed = true;
    }
  );

  return collection;
}

/**
 * Associate the attempt with the credential used for token selection or OAuth rotation.
 * @param {object} attempt
 * @returns {void}
 */
function bindCurrentCredential(attempt) {
  attempt.credentialRevision = attempt.state.credentialRevision;
  attempt.token = attempt.credentials?.supertoken;
}

/**
 * Bind the catalog request (or its replay) to the credential it uses.
 * @param {object} options
 * @param {object} [userToken] Token selected for this request.
 * @returns {boolean} Whether the request and selected token can be bound to the active session.
 */
export function bindPostauthCatalogCredentials(options, userToken) {
  const attempt = catalogRequests.get(options);

  if (attempt) {
    assertPostauthCatalogAttemptActive(attempt);
    // The redirect clone inherits its Authorization header and its existing binding.
    if (attempt.redirected && !userToken) return true;
    if (userToken && attempt.credentials?.isCurrentUserToken?.(userToken) === false) return false;

    bindCurrentCredential(attempt);
    if (!attempt.credentialBound) {
      attempt.credentialBound = true;
      attachPostauthCatalogWaiters(attempt);
    }
  }

  return true;
}

/**
 * Capture an authentication status at the catalog request boundary.
 * @param {object} options
 * @param {Error} error
 * @param {object} [context]
 * @param {boolean} [context.afterRefresh]
 * @returns {void}
 */
export function recordPostauthCatalogFailure(options, error, {afterRefresh = false} = {}) {
  const attempt = catalogRequests.get(options);

  if (!attempt || attempt.credentialRevision !== attempt.state.credentialRevision) return;

  const status = error?.statusCode ?? (afterRefresh ? error?.status : undefined);
  const oauthDenial = afterRefresh && error instanceof OAuthError;

  if (status === 401 || status === 403 || oauthDenial) {
    attempt.authFailure = {
      error,
      afterRefresh,
      statusCode: afterRefresh ? 401 : status,
      hasToken: Boolean(attempt.token),
    };
  }
}

/**
 * Identify an error already classified by the redirected request's refresh handler.
 * @param {object} options
 * @param {Error} error
 * @returns {boolean}
 */
export function isRedirectedPostauthCatalogRefreshFailure(options, error) {
  const attempt = catalogRequests.get(options);
  const failure = attempt?.authFailure;

  return Boolean(attempt?.redirected && failure?.afterRefresh && failure.error === error);
}

/**
 * Check whether a redirected request can replay with an independently rotated OAuth token.
 * @param {object} options
 * @returns {boolean}
 */
export function canReplayRedirectedCatalogAfterRotation(options) {
  const attempt = catalogRequests.get(options);

  if (!attempt?.redirected || attempt.canceled || !belongsToCurrentSession(attempt)) return false;

  const {state, credentialRevision, credentials, token} = attempt;
  const currentToken = credentials?.supertoken;

  return (
    credentialRevision < state.credentialRevision &&
    state.refreshRevision === state.credentialRevision &&
    token !== currentToken &&
    Boolean(currentToken?.canAuthorize)
  );
}

/**
 * Preserve a catalog 401 if its OAuth refresh is denied. Refresh may share
 * its rejection with other requests, so track the status on this request.
 * @param {object} options
 * @param {Function} refresh
 * @returns {Promise}
 */
export function followPostauthCatalogRefresh(options, refresh) {
  const attempt = catalogRequests.get(options);

  assertPostauthCatalogAttemptActive(attempt, {requireBoundCredential: true});

  if (
    !attempt ||
    attempt.credentialRevision !== attempt.state.credentialRevision ||
    attempt.token !== attempt.credentials?.supertoken
  ) {
    return refresh();
  }

  const operation = attempt.redirected
    ? refresh({
        [REDIRECTED_CATALOG_REFRESH_GUARD]: () =>
          assertPostauthCatalogAttemptActive(attempt, {requireBoundCredential: true}),
      })
    : refresh();

  return operation.then(
    (result) => {
      // A refresh can rotate the credential before replay, even when the
      // replay limit prevents another HTTP request.
      if (
        attempt.state.refreshRevision === attempt.state.credentialRevision &&
        attempt.state.credentialRevision === attempt.credentialRevision + 1
      ) {
        bindCurrentCredential(attempt);
      }

      if (attempt.redirected) assertPostauthCatalogAttemptActive(attempt);

      return result;
    },
    (error) => {
      recordPostauthCatalogFailure(options, error, {afterRefresh: true});

      throw error;
    }
  );
}

/**
 * Start or join postauth discovery without extending the service lookup timeout.
 * @param {Function} collectCatalog
 * @returns {Promise<void>}
 */
async function preparePostauthCatalog(collectCatalog) {
  let timeout;

  try {
    await Promise.race([
      collectCatalog(),
      new Promise((resolve) => {
        timeout = setTimeout(resolve, DEFAULT_SERVICE_LOOKUP_TIMEOUT_SECONDS * 1000);
      }),
    ]);
  } catch {
    // The scoped lookup below owns reporting the catalog outcome.
  } finally {
    clearTimeout(timeout);
  }
}

/**
 * Return the confirmed auth error for an attempt still owned by this session.
 * @param {object} state
 * @param {object} [attempt]
 * @returns {Error | undefined}
 */
function getAuthErrorForAttempt(state, attempt) {
  const failure = attempt?.failure;

  if (!failure || attempt.credentialRevision !== state.credentialRevision) return undefined;

  const {statusCode, hasToken} = failure;
  const hasCurrentToken = Boolean(attempt.credentials?.supertoken);
  const rejectedCredentialCleared =
    statusCode === 401 &&
    hasToken &&
    !hasCurrentToken &&
    state.deniedRevision === state.credentialRevision;

  if (hasToken !== hasCurrentToken && !rejectedCredentialCleared) return undefined;

  const reason = statusCode === 401 ? 'invalid_access_token' : 'access_denied';

  return Object.assign(new Error(reason), {reason, statusCode});
}

/**
 * Read an existing postauth outcome. A caller whose credentials were cleared
 * can join the pending attempt, but does not start a service lookup or fetch.
 * @param {object} services
 * @returns {Promise<Error | undefined>}
 */
export async function getPostauthCatalogAuthError(services) {
  const state = catalogStates.get(services);
  const attempt = state?.attempt;

  if (!attempt || attempt.credentialRevision !== state.credentialRevision) return undefined;

  if (!attempt.settled) await preparePostauthCatalog(() => attempt.completion);

  return getAuthErrorForAttempt(state, attempt);
}

/**
 * Resolve a required authenticated service and surface the terminal auth
 * result of its catalog attempt if the service is absent.
 * @param {object} services
 * @param {string} name
 * @returns {Promise<string>}
 */
export async function waitForPostauthService(services, name) {
  const state = getCatalogState(services);
  const latest = state.attempt;
  const credentialMatchesAtJoin = latest?.credentialRevision === state.credentialRevision;
  const pendingSameSession =
    latest?.completion && !latest.settled && belongsToCurrentSession(latest);
  const currentAttempt =
    (credentialMatchesAtJoin || pendingSameSession) && (!latest.failed || latest.failure)
      ? latest
      : undefined;
  const waiter = {attempt: currentAttempt, sessionStartRevision: state.sessionStartRevision};

  if (!waiter.attempt) state.waiters.add(waiter);

  try {
    if (!services.get(name)) {
      // A pending collection can acquire the new credential on its first header attachment.
      const awaitingBinding = latest?.completion && !latest.settled && !latest.credentialBound;
      const pendingAttempt = currentAttempt ?? (awaitingBinding ? latest : undefined);

      if (pendingAttempt && !pendingAttempt.settled) {
        await preparePostauthCatalog(() => pendingAttempt.completion);
        assertPostauthCatalogAttemptActive(pendingAttempt);
        const url = await services.waitForService({name, timeout: 0});

        // A registration can use routing only for its own session.
        if (
          !belongsToCurrentSession(pendingAttempt) ||
          (!credentialMatchesAtJoin &&
            (waiter.attempt !== pendingAttempt ||
              waiter.sessionStartRevision !== state.sessionStartRevision))
        ) {
          throw new Error(INACTIVE_CATALOG_REQUEST);
        }

        return url;
      }

      if (!currentAttempt && services.webex.credentials?.canAuthorize) {
        const replacedBoundAttempt = latest?.credentialBound && !belongsToCurrentSession(latest);

        await preparePostauthCatalog(() => {
          if (replacedBoundAttempt) return restartPostauthCatalogForReplacement(services, latest);

          // A catalog can still be marked ready after cancellation.
          return state.restartCanceledCollection
            ? services.updateServices()
            : services.waitForCatalog('postauth', DEFAULT_SERVICE_LOOKUP_TIMEOUT_SECONDS);
        });
        assertPostauthCatalogAttemptActive(waiter.attempt);
        const url = await services.waitForService({name, timeout: 0});

        if (replacedBoundAttempt && waiter.attempt && !belongsToCurrentSession(waiter.attempt)) {
          throw new Error(INACTIVE_CATALOG_REQUEST);
        }

        return url;
      }
    }

    return await services.waitForService({name});
  } catch {
    const catalogError =
      waiter.sessionStartRevision === state.sessionStartRevision
        ? getAuthErrorForAttempt(state, waiter.attempt)
        : undefined;

    throw catalogError ?? createUnknownServiceError(name);
  } finally {
    state.waiters.delete(waiter);
  }
}
