/*!
 * Copyright (c) 2015-2020 Cisco Systems, Inc. See LICENSE file.
 */

import querystring from 'querystring';
import url from 'url';

import jwt from 'jsonwebtoken';
import {base64, encodeState, makeStateDataType, oneFlight, whileInFlight} from '@webex/common';
import {safeSetTimeout} from '@webex/common-timers';
import {clone, cloneDeep, isObject, isEmpty} from 'lodash';

import WebexPlugin from '../webex-plugin';
import {persist, waitForValue} from '../storage/decorators';

import grantErrors, {OAuthError} from './grant-errors';
import {filterScope, diffScopes, sortScope} from './scope';
import Token from './token';
import TokenCollection from './token-collection';
import {METRICS} from '../constants';
import {
  CATALOG_REFRESH_CREDENTIAL,
  CATALOG_REFRESH_DENIAL,
  invalidatePostauthCatalogContext,
  REDIRECTED_CATALOG_REFRESH_GUARD,
} from '../services/postauth-catalog';

const supertokenContexts = new WeakMap();
const userTokenContexts = new WeakMap();
let nextSupertokenContext = 1;

/**
 * Return an opaque identity for token ownership and in-flight selection.
 * @param {Token} [supertoken]
 * @returns {number}
 */
function getSupertokenContext(supertoken) {
  if (!supertoken) return 0;

  let context = supertokenContexts.get(supertoken);

  if (!context) {
    context = nextSupertokenContext;
    nextSupertokenContext += 1;
    supertokenContexts.set(supertoken, context);
  }

  return context;
}

/**
 * Remember which credential issued a user token without retaining that credential.
 * @param {Token} token
 * @param {Token} supertoken
 * @returns {void}
 */
function recordUserTokenContext(token, supertoken) {
  userTokenContexts.set(token, getSupertokenContext(supertoken));
}

/**
 * @class
 */
const Credentials = WebexPlugin.extend({
  collections: {
    userTokens: TokenCollection,
  },

  dataTypes: {
    token: makeStateDataType(Token, 'token').dataType,
  },

  derived: {
    canAuthorize: {
      deps: ['supertoken', 'supertoken.canAuthorize', 'canRefresh'],
      fn() {
        return Boolean((this.supertoken && this.supertoken.canAuthorize) || this.canRefresh);
      },
    },
    canRefresh: {
      deps: ['supertoken', 'supertoken.canRefresh'],
      fn() {
        // If we're operating in JWT mode, we have to delegate to the consumer
        if (this.config.jwtRefreshCallback) {
          return true;
        }

        return Boolean(this.supertoken && this.supertoken.canRefresh);
      },
    },
    isUnverifiedGuest: {
      deps: ['supertoken'],
      /**
       * Returns true if the user is an unverified guest
       * @returns {boolean}
       */
      fn() {
        let isGuest = false;
        try {
          isGuest =
            JSON.parse(base64.decode(this.supertoken.access_token.split('.')[1])).user_type ===
            'guest';
        } catch {
          /* the non-guest token is formatted differently so catch is expected */
        }

        return isGuest;
      },
    },
  },

  props: {
    supertoken: makeStateDataType(Token, 'token').prop,
  },

  namespace: 'Credentials',

  session: {
    isRefreshing: {
      default: false,
      type: 'boolean',
    },
    /**
     * Becomes `true` once the {@link loaded} event fires.
     * @see {@link WebexPlugin#ready}
     * @instance
     * @memberof Credentials
     * @type {boolean}
     */
    ready: {
      default: false,
      type: 'boolean',
    },
    refreshTimer: {
      default: undefined,
      type: 'any',
    },
  },

  /**
   * Generates an OAuth Login URL. Prefers the api.ciscospark.com proxy if the
   * instance is initialize with an authorizatUrl, but fallsback to idbroker
   * as the base otherwise.
   * @instance
   * @memberof Credentials
   * @param {Object} [options={}]
   * @returns {string}
   */
  buildLoginUrl(options = {clientType: 'public'}) {
    /* eslint-disable camelcase */
    if (options.state !== undefined && !isObject(options.state)) {
      throw new Error('if specified, `options.state` must be an object');
    }

    options.client_id = this.config.client_id;
    options.redirect_uri = this.config.redirect_uri;
    options.scope = this.config.scope;

    options = cloneDeep(options);

    if (!options.response_type) {
      options.response_type = options.clientType === 'public' ? 'token' : 'code';
    }
    Reflect.deleteProperty(options, 'clientType');

    if (options.state) {
      if (!isEmpty(options.state)) {
        options.state = encodeState(options.state);
      } else {
        delete options.state;
      }
    }

    return `${this.config.authorizeUrl}?${querystring.stringify(options)}`;
    /* eslint-enable camelcase */
  },

  /**
   * Get the determined OrgId.
   *
   * @throws {Error} - If the OrgId could not be determined.
   * @returns {string} - The OrgId.
   */
  getOrgId() {
    this.logger.info('credentials: attempting to retrieve the OrgId from token');

    try {
      // Attempt to extract a client-authenticated token's OrgId.
      this.logger.info('credentials: trying to extract OrgId from JWT');

      return this.extractOrgIdFromJWT(this.supertoken.access_token);
    } catch (e) {
      // Attempt to extract a user token's OrgId.
      this.logger.info('credentials: could not extract OrgId from JWT');
      this.logger.info('credentials: attempting to extract OrgId from user token');

      try {
        return this.extractOrgIdFromUserToken(this.supertoken?.access_token);
      } catch (f) {
        this.logger.info('credentials: could not extract OrgId from user token');
        throw f;
      }
    }
  },

  /**
   * Extract the OrgId [realm] from a provided JWT.
   *
   * @private
   * @param {string} token - The JWT to extract the OrgId from.
   * @throws {Error} - If the token does not pass JWT general/realm validation.
   * @returns {string} - The OrgId.
   */
  extractOrgIdFromJWT(token = '') {
    // Decoded the provided token.
    const decodedJWT = jwt.decode(token);

    // Validate that the provided token is a JWT.
    if (!decodedJWT) {
      throw new Error('unable to extract the OrgId from the provided JWT');
    }

    if (!decodedJWT.realm) {
      throw new Error('the provided JWT does not contain an OrgId');
    }

    // Return the OrgId [realm].
    return decodedJWT.realm;
  },

  /**
   * Extract the OrgId [realm] from a provided user token.
   *
   * @private
   * @param {string} token - The user token to extract the OrgId from.
   * @throws {Error} - Will throw an error if the provided token is invalid.
   * @returns {string} - The OrgId.
   */
  extractOrgIdFromUserToken(token = '') {
    // Split the provided token into subsections.
    const fields = token.split('_');

    // Validate that the provided token has the proper amount of sections.
    if (fields.length !== 3) {
      throw new Error(
        `the provided token is not a valid format, token has ${fields.length} sections`
      );
    }

    // Return the token section that contains the OrgId.
    return fields[2];
  },

  /**
   * Extract the CI user ID [cis_uuid] from a provided token.
   *
   * @private
   * @param {string} token - The access token to extract the user ID from.
   * @throws {Error} - If the token cannot be parsed or does not contain a user ID.
   * @returns {string} - The CI user ID.
   */
  extractUserIdFromToken(token = '') {
    // User tokens are JWT-like; the middle section holds a base64-encoded JSON payload.
    const payload = JSON.parse(base64.decode(token.split('.')[1]));

    if (!payload.cis_uuid) {
      throw new Error('the provided token does not contain a user ID');
    }

    return payload.cis_uuid;
  },

  /**
   * Get the CI user ID [cis_uuid] of the currently authenticated user.
   *
   * Checks the supertoken first, then falls back to any stored user tokens.
   *
   * @throws {Error} - If the user ID could not be determined from any token.
   * @returns {string} - The CI user ID.
   */
  getUserId() {
    const tokens = [this.supertoken, ...this.userTokens.models];

    for (const token of tokens) {
      if (token && token.access_token) {
        try {
          return this.extractUserIdFromToken(token.access_token);
        } catch {
          // token wasn't parseable or lacked a user ID; try the next one
        }
      }
    }

    throw new Error('could not extract the user ID from any available token');
  },

  /**
   * Generates a Third-Party Login URL pointing at IdBroker's
   * `/idb/ThirdPartyLogin` endpoint. Used by the social-provider sign-in
   * flow (Google / Microsoft / Apple / ...).
   *
   * Mirrors `buildLoginUrl` / `buildLogoutUrl` — pure URL construction,
   * no navigation side effects. Reads from `this.config.thirdPartyLoginUrl`,
   * which is derived from `idbroker.url` in `credentials-config.js`.
   *
   * @instance
   * @memberof Credentials
   * @param {Object} options
   * @param {string} options.oauth2provider - Provider name (`google`,
   *   `microsoft`, `apple`, ...). Required.
   * @param {string} options.returnURL - URL IdBroker should send the user
   *   back to after the third-party hand-off. Required.
   * @param {Object} [options.state] - Optional state object. When non-empty
   *   it is JSON-stringified and base64url-encoded, then emitted as the
   *   top-level `state` query param so IdBroker can echo it back unchanged
   *   on the callback (mirrors `buildLoginUrl`).
   * @returns {string}
   */
  buildThirdPartyLoginUrl(options = {}) {
    const {oauth2provider, returnURL, state} = options;

    if (!oauth2provider) {
      throw new Error('`options.oauth2provider` is required');
    }
    if (!returnURL) {
      throw new Error('`options.returnURL` is required');
    }
    if (state !== undefined && !isObject(state)) {
      throw new Error('if specified, `options.state` must be an object');
    }

    const query = {
      oauth2provider,
      returnURL,
    };

    if (state && !isEmpty(state)) {
      query.state = encodeState(state);
    }

    return `${this.config.thirdPartyLoginUrl}?${querystring.stringify(query)}`;
  },

  /**
   * Generates a Logout URL
   * @instance
   * @memberof Credentials
   * @param {Object} [options={}]
   * @returns {[type]}
   */
  buildLogoutUrl(options = {}) {
    return `${this.config.logoutUrl}?${querystring.stringify({
      cisService: this.config.service,
      goto: this.config.redirect_uri,
      ...options,
    })}`;
  },

  /**
   * Generates a number between 60% - 90% of expired value
   * @instance
   * @memberof Credentials
   * @param {number} expiration
   * @private
   * @returns {number}
   */
  calcRefreshTimeout(expiration) {
    return Math.floor(((Math.floor(Math.random() * 4) + 6) / 10) * expiration);
  },

  constructor(...args) {
    // HACK to deal with the fact that AmpersandState#dataTypes#set is a pure
    // function.
    this._dataTypes = cloneDeep(this._dataTypes);
    Object.keys(this._dataTypes).forEach((key) => {
      if (this._dataTypes[key].set) {
        this._dataTypes[key].set = this._dataTypes[key].set.bind(this);
      }
    });
    // END HACK
    Reflect.apply(WebexPlugin, this, args);
  },

  /**
   * Downscopes a token
   * @instance
   * @memberof Credentials
   * @param {string} scope
   * @private
   * @returns {Promise<Token>}
   */
  downscope(scope) {
    const {supertoken} = this;

    return supertoken
      .downscope(scope)
      .catch((reason) => {
        const failReason = reason?.body ?? reason;
        this.logger.warn(`credentials: failed to downscope supertoken to "${scope}"`, failReason);
        this.logger.trace(`credentials: falling back to supertoken for ${scope}`);
        this.webex.internal.metrics.submitClientMetrics(
          METRICS.JS_SDK_CREDENTIALS_DOWNSCOPE_FAILED,
          {
            fields: {
              requestedScope: scope,
              failReason,
            },
          }
        );

        return Promise.resolve(new Token({scope, ...supertoken.serialize()}), {
          parent: this,
        });
      })
      .then((token) => {
        if (token) recordUserTokenContext(token, supertoken);

        return token;
      });
  },

  /**
   * Requests a client credentials grant and returns the token. Given the
   * limited use for such tokens as this time, this method does not cache its
   * token.
   * @instance
   * @memberof Credentials
   * @param {Object} options
   * @returns {Promise<Token>}
   */
  getClientToken(options = {}) {
    this.logger.info('credentials: requesting client credentials grant');

    return this.webex
      .request({
        /* eslint-disable camelcase */
        method: 'POST',
        uri: options.uri || this.config.tokenUrl,
        form: {
          grant_type: 'client_credentials',
          scope: options.scope || 'webexsquare:admin',
          self_contained_token: true,
        },
        auth: {
          user: this.config.client_id,
          pass: this.config.client_secret,
          sendImmediately: true,
        },
        shouldRefreshAccessToken: false,
        /* eslint-enable camelcase */
      })
      .then((res) => new Token(res.body, {parent: this}))
      .catch((res) => {
        if (res.statusCode !== 400) {
          return Promise.reject(res);
        }

        const ErrorConstructor = grantErrors.select(res.body.error);

        return Promise.reject(new ErrorConstructor(res._res || res));
      });
  },

  /**
   * Check that a selected token still belongs to the active credential.
   * @param {Token} token
   * @private
   * @returns {boolean}
   */
  isCurrentUserToken(token) {
    const {supertoken} = this;
    const context = userTokenContexts.get(token);

    return Boolean(
      supertoken &&
        (token === supertoken || (context && context === supertokenContexts.get(supertoken)))
    );
  },

  @waitForValue('@')
  /**
   * Resolves with a token with the specified scopes. If no scope is specified,
   * defaults to omit(webex.credentials.scope, 'spark:kms'). If no such token is
   * available, downscopes the supertoken to that scope.
   * @instance
   * @memberof Credentials
   * @param {string} scope
   * @returns {Promise<Token>}
   */
  getUserToken(scope) {
    const selectToken = async () => {
      if (this.isRefreshing) {
        await new Promise((resolve) => {
          this.logger.info(
            'credentials: token refresh inflight; delaying getUserToken until refresh completes'
          );
          this.once('change:isRefreshing', () => {
            this.logger.info('credentials: token refresh complete; reinvoking getUserToken');
            resolve();
          });
        });

        return selectToken();
      }

      const {supertoken} = this;

      try {
        const token = await this._selectUserToken(scope, supertoken);

        return this.supertoken === supertoken ? token : selectToken();
      } catch (error) {
        if (this.supertoken !== supertoken) return selectToken();

        throw error;
      }
    };

    return selectToken();
  },

  @oneFlight({keyFactory: (scope, supertoken) => `${getSupertokenContext(supertoken)}:${scope}`})
  /**
   * Select a user token without joining a flight started by another credential.
   * @param {string} scope
   * @param {Token} [supertoken]
   * @private
   * @returns {Promise<Token>}
   */
  _selectUserToken(scope, supertoken) {
    if (!supertoken || !this.canAuthorize) {
      this.logger.info('credentials: cannot produce an access token from current state');

      return Promise.reject(new Error('Current state cannot produce an access token'));
    }

    const tokenScope = sortScope(scope || filterScope('spark:kms', supertoken.scope));

    if (tokenScope === sortScope(supertoken.scope)) {
      return Promise.resolve(supertoken);
    }

    const token = this.userTokens.get(tokenScope);

    if (token?.access_token) {
      if (this.isCurrentUserToken(token)) return Promise.resolve(token);

      this.userTokens.remove(token);
    }

    return this.downscope(tokenScope).then((downscopedToken) => {
      // A lookup that outlives its credential must not cache its result.
      if (this.supertoken === supertoken) {
        this.userTokens.add(downscopedToken);
      }

      return downscopedToken;
    });
  },

  /**
   * Serialize the credential with only the child tokens it owns.
   * @param {object} [options]
   * @returns {object}
   */
  serialize(options) {
    const data = Reflect.apply(WebexPlugin.prototype.serialize, this, [options]);

    // A replacement can leave old children in memory until their scopes are requested.
    data.userTokens = data.userTokens.filter((_, index) =>
      this.isCurrentUserToken(this.userTokens.at(index))
    );

    return data;
  },

  @persist('@')
  /**
   * Initializer
   * @instance
   * @memberof Credentials
   * @param {Object} attrs
   * @param {Object} options
   * @private
   * @returns {Credentials}
   */
  initialize(attrs, options) {
    if (attrs) {
      if (typeof attrs === 'string') {
        this.supertoken = attrs;
      }

      if (attrs.access_token) {
        this.supertoken = attrs;
      }

      if (attrs.authorization) {
        if (attrs.authorization.supertoken) {
          this.supertoken = attrs.authorization.supertoken;
        } else {
          this.supertoken = attrs.authorization;
        }
      }

      // schedule refresh
      if (this.supertoken && this.supertoken.expires) {
        this.scheduleRefresh(this.supertoken.expires);
      }
    }

    Reflect.apply(WebexPlugin.prototype.initialize, this, [attrs, options]);

    const bindUntrackedToken = (token) => {
      if (this.supertoken && !userTokenContexts.has(token)) {
        recordUserTokenContext(token, this.supertoken);
      }
    };

    // Record restored tokens as they enter the cache, before a later sign-in
    // can replace the credential that they were stored with.
    this.userTokens.forEach(bindUntrackedToken);
    this.listenTo(this.userTokens, 'add', bindUntrackedToken);
    this.listenTo(this.userTokens, 'reset', () => this.userTokens.forEach(bindUntrackedToken));

    this.listenToOnce(this.parent, 'change:config', () => {
      if (this.config.authorizationString) {
        const parsed = url.parse(this.config.authorizationString, true);

        /* eslint-disable camelcase */
        this.config.client_id = parsed.query.client_id;
        this.config.redirect_uri = parsed.query.redirect_uri;
        this.config.scope = parsed.query.scope;
        this.config.authorizeUrl = parsed.href.substr(0, parsed.href.indexOf('?'));
        /* eslint-enable camelcase */
      }
    });

    this.webex.once('loaded', () => {
      this.ready = true;
    });
  },

  @oneFlight
  @waitForValue('@')
  /**
   * Clears all tokens from store them from the stores.
   *
   * This is no longer quite the right name for this method, but all of the
   * alternatives I'm coming up with are already taken.
   * @instance
   * @memberof Credentials
   * @returns {Promise}
   */
  invalidate() {
    this.logger.info('credentials: invalidating tokens');
    invalidatePostauthCatalogContext(this.webex.internal?.services);

    // clear refresh timer
    if (this.refreshTimer) {
      clearTimeout(this.refreshTimer);
      this.unset('refreshTimer');
    }

    try {
      this.unset('supertoken');
    } catch (err) {
      this.logger.warn('credentials: failed to clear supertoken', err);
    }

    while (this.userTokens.models.length) {
      try {
        this.userTokens.remove(this.userTokens.models[0]);
      } catch (err) {
        this.logger.warn('credentials: failed to remove user token', err);
      }
    }

    this.logger.info('credentials: finished removing tokens');

    // Return a promise to give the storage layer a tick or two to clear
    // localStorage
    return Promise.resolve();
  },

  @oneFlight
  @whileInFlight('isRefreshing')
  @waitForValue('@')
  /**
   * Removes the supertoken and child tokens, then refreshes the supertoken;
   * subsequent calls to {@link Credentials#getUserToken()} will re-downscope
   * child tokens. Enqueus revocation of previous previousTokens. Yes, that's
   * the correct number of "previous"es.
   * @instance
   * @memberof Credentials
   * @param {object} [options] Internal refresh options.
   * @returns {Promise}
   */
  refresh(options = {}) {
    const validateCatalogCredential = options?.[REDIRECTED_CATALOG_REFRESH_GUARD];

    validateCatalogCredential?.();
    this.logger.info('credentials: refresh requested');

    const {supertoken} = this;
    const tokens = clone(this.userTokens.models);

    // This is kind of a leaky abstraction, since it relies on the authorization
    // plugin, but the only alternatives I see are
    // 1. put all JWT support in core
    // 2. have separate jwt and non-jwt auth plugins
    // while I like #2 from a code simplicity standpoint, the third-party DX
    // isn't great
    if (this.config.jwtRefreshCallback) {
      return (
        this.config
          .jwtRefreshCallback(this.webex)
          // eslint-disable-next-line no-shadow
          .then((jwt) => this.webex.authorization.requestAccessTokenFromJwt({jwt}))
      );
    }

    if (this.webex.internal.services) {
      this.webex.internal.services.updateCredentialsConfig();
    }

    let scope;
    let upgradeScope;

    if (this.config.canUpgradeScope) {
      const newScopes = diffScopes(this.config.scope, supertoken.scope);
      if (newScopes !== '') {
        upgradeScope = this.config.scope;
      } else {
        scope = this.config.scope;
      }
    }

    validateCatalogCredential?.();

    return supertoken
      .refresh({scope, upgradeScope})
      .catch((error) => {
        if (error instanceof OAuthError) {
          // Error: super token refresh failed with 400 status code.
          // Hence emit an event to the client, an opportunity to logout.
          this.unset('supertoken', {
            [CATALOG_REFRESH_DENIAL]: this.supertoken === supertoken,
          });
          while (this.userTokens.models.length) {
            try {
              this.userTokens.remove(this.userTokens.models[0]);
            } catch (err) {
              this.logger.warn('credentials: failed to remove user token', err);
            }
          }
          this.webex.trigger('client:InvalidRequestError');
        }

        return Promise.reject(error);
      })
      .then((st) => {
        // clear refresh timer
        if (this.refreshTimer) {
          clearTimeout(this.refreshTimer);
          this.unset('refreshTimer');
        }
        this.set('supertoken', st, {[CATALOG_REFRESH_CREDENTIAL]: this.supertoken === supertoken});

        const invalidScopes = diffScopes(this.config.scope, st.scope);

        if (invalidScopes !== '') {
          this.logger.warn(
            `credentials: "${invalidScopes}" scope(s) are invalid because not listed in the supertoken, they will be excluded from user token requests.`
          );
          this.webex.internal.metrics.submitClientMetrics(
            METRICS.JS_SDK_CREDENTIALS_TOKEN_REFRESH_SCOPE_MISMATCH,
            {fields: {invalidScopes}}
          );
        }

        return Promise.all(
          tokens.map((token) => {
            const tokenScope = filterScope(diffScopes(token.scope, st.scope), token.scope);

            return (
              this.downscope(tokenScope)
                // eslint-disable-next-line max-nested-callbacks
                .then((t) => {
                  this.logger.info(`credentials: revoking token for ${token.scope}`);

                  return token
                    .revoke()
                    .catch((err) => {
                      this.logger.warn('credentials: failed to revoke user token', err);
                    })
                    .then(() => {
                      this.userTokens.remove(token.scope);
                      this.userTokens.add(t);
                    });
                })
            );
          })
        );
      })
      .then(() => {
        this.scheduleRefresh(this.supertoken.expires);
      });
  },

  /**
   * Schedules a token refresh or refreshes the token if token has expired
   * @instance
   * @memberof Credentials
   * @param {number} expires
   * @private
   * @returns {undefined}
   */
  scheduleRefresh(expires) {
    const expiresIn = expires - Date.now();

    if (expiresIn > 0) {
      const timeoutLength = this.calcRefreshTimeout(expiresIn);

      this.refreshTimer = safeSetTimeout(() => this.refresh(), timeoutLength);
    } else {
      this.refresh();
    }
  },
});

export default Credentials;
