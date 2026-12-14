/*!
 * Copyright (c) 2026 Cisco Systems, Inc. See LICENSE file.
 */

import {OAuthError} from '../credentials/grant-errors';

const catalogStates = new WeakMap();
const catalogRequests = new WeakMap();
const LOOKUP_TIMEOUT_SECONDS = 5;

// A refresh rotation can continue the same catalog request. A token supplied
// by the application starts a new credential context.
export const CATALOG_REFRESH_CREDENTIAL = Symbol('catalogRefreshCredential');

/**
 * Set up per-instance catalog outcome tracking.
 * @param {object} services
 * @returns {object}
 */
function getCatalogState(services) {
  let state = catalogStates.get(services);

  if (!state) {
    const {webex} = services;

    state = {credentialRevision: 0, waiters: new Set()};
    catalogStates.set(services, state);
    if (webex.credentials?.on) {
      services.listenTo(webex.credentials, 'change:supertoken', (model, token, options) => {
        // An OAuth denial can clear the token belonging to this attempt. A
        // replacement token, by contrast, supersedes any earlier request.
        if (token) {
          state.credentialRevision += 1;
          if (options?.[CATALOG_REFRESH_CREDENTIAL]) {
            state.refreshRevision = state.credentialRevision;
          }
        }
      });
    }
    services.listenTo(webex, 'client:logout', () => {
      state.credentialRevision += 1;
      delete state.attempt;
      state.waiters.clear();
    });
  }

  return state;
}

/**
 * Start tracking a postauth catalog update before its request is dispatched.
 * @param {object} services
 * @returns {object}
 */
export function startPostauthCatalogAttempt(services) {
  const state = getCatalogState(services);
  const {credentials} = services.webex;
  const attempt = {
    state,
    credentials,
    credentialRevision: state.credentialRevision,
    token: credentials?.supertoken,
  };

  state.attempt = attempt;
  state.waiters.forEach((waiter) => {
    waiter.attempt = attempt;
  });
  state.waiters.clear();

  return attempt;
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
  attempt.completion = update.then(
    () => {
      attempt.settled = true;
    },
    () => {
      attempt.settled = true;
      attempt.failed = true;
    }
  );

  return update;
}

/**
 * Bind the catalog request (or its replay) to the credential it uses.
 * @param {object} options
 * @returns {void}
 */
export function bindPostauthCatalogCredentials(options) {
  const attempt = catalogRequests.get(options);

  if (attempt) {
    attempt.credentialRevision = attempt.state.credentialRevision;
    attempt.token = attempt.credentials?.supertoken;
  }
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
      statusCode: afterRefresh ? 401 : status,
      hasToken: Boolean(oauthDenial ? attempt.credentials?.supertoken : attempt.token),
    };
  }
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

  if (
    !attempt ||
    attempt.credentialRevision !== attempt.state.credentialRevision ||
    attempt.token !== attempt.credentials?.supertoken
  ) {
    return refresh();
  }

  return refresh().then(
    (result) => {
      // A refresh can rotate the credential before replay, even when the
      // replay limit prevents another HTTP request.
      if (
        attempt.state.refreshRevision === attempt.state.credentialRevision &&
        attempt.state.credentialRevision === attempt.credentialRevision + 1
      ) {
        bindPostauthCatalogCredentials(options);
      }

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
        timeout = setTimeout(resolve, LOOKUP_TIMEOUT_SECONDS * 1000);
      }),
    ]);
  } catch {
    // The scoped lookup below owns reporting the catalog outcome.
  } finally {
    clearTimeout(timeout);
  }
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
  const currentAttempt =
    latest?.credentialRevision === state.credentialRevision && (!latest.failed || latest.failure)
      ? latest
      : undefined;
  const waiter = {attempt: currentAttempt};

  if (!waiter.attempt) state.waiters.add(waiter);

  try {
    if (!services.get(name)) {
      if (currentAttempt && !currentAttempt.settled) {
        await preparePostauthCatalog(() => currentAttempt.completion);

        return await services.waitForService({name, timeout: 0});
      }

      if (!currentAttempt && services.webex.credentials?.canAuthorize) {
        await preparePostauthCatalog(() =>
          services.waitForCatalog('postauth', LOOKUP_TIMEOUT_SECONDS)
        );

        return await services.waitForService({name, timeout: 0});
      }
    }

    return await services.waitForService({name});
  } catch {
    const {attempt} = waiter;
    const failure = attempt?.failure;

    if (
      failure &&
      attempt.credentialRevision === state.credentialRevision &&
      failure.hasToken === Boolean(attempt.credentials?.supertoken)
    ) {
      const {statusCode} = failure;
      const reason = statusCode === 401 ? 'invalid_access_token' : 'access_denied';

      throw Object.assign(new Error(reason), {reason, statusCode});
    }

    throw new Error(`service-interceptor: '${name}' is not a known service`);
  } finally {
    state.waiters.delete(waiter);
  }
}
