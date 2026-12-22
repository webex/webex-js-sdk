import sha256 from 'crypto-js/sha256';

import {isEqual, isPlainObject, isString, toNumber, union, unionWith} from 'lodash';
import WebexPlugin from '../webex-plugin';

import METRICS from '../metrics';
import ServiceCatalog from './service-catalog';
import fedRampServices from './service-fed-ramp';
import {
  CATALOG_REFRESHED_EVENT,
  ACTIVE_SERVICES_CHANGED_EVENT,
  catalogRefreshBackoff,
  CATALOG_REFRESH_SCHEDULED_EVENT,
  createCatalogRefreshScheduler,
} from './resilience';
import {COMMERCIAL_ALLOWED_DOMAINS, U2C_CACHE_BUSTER_PARAM} from '../constants';
import {matchesCatalogUrl} from '../services/service-catalog';
import {
  ActiveServices,
  IServiceCatalog,
  QueryOptions,
  Service,
  ServiceHostmap,
  ServiceGroup,
  ServiceHost,
  ServiceUrl,
  SelectionMeta,
  CatalogRefreshResult,
} from './types';

const trailingSlashes = /(?:^\/)|(?:\/$)/;

// The default cluster when one is not provided (usually as 'US' from hydra)
export const DEFAULT_CLUSTER = 'urn:TEAM:us-east-2_a';
// The default service name for convo (currently identityLookup due to some weird CSB issue)
export const DEFAULT_CLUSTER_SERVICE = 'identityLookup';

const CLUSTER_SERVICE = process.env.WEBEX_CONVERSATION_CLUSTER_SERVICE || DEFAULT_CLUSTER_SERVICE;
const DEFAULT_CLUSTER_IDENTIFIER =
  process.env.WEBEX_CONVERSATION_DEFAULT_CLUSTER || `${DEFAULT_CLUSTER}:${CLUSTER_SERVICE}`;

const CATALOG_CACHE_KEY_V2 = 'services.v2.u2cHostMap';
const CATALOG_TTL_MS = 24 * 60 * 60 * 1000; // 24 hours

/**
 * Reject empty/204 payloads before a formatter can modify the live catalog.
 * @param {object} response U2C response.
 * @returns {boolean} Whether the response supplies an explicit catalog snapshot.
 */
function hasCatalogSnapshot(response: {statusCode?: number; body?: ServiceHostmap}): boolean {
  const timestamp = response.body?.timestamp;

  return (
    response.statusCode !== 204 &&
    Array.isArray(response.body?.services) &&
    timestamp !== undefined &&
    timestamp !== null &&
    String(timestamp).trim() !== '' &&
    Number.isSafeInteger(Number(timestamp)) &&
    Number(timestamp) >= 0
  );
}

/**
 * Check a token replacement without falling back to potentially stale scoped tokens.
 * @param {object} credentials Current credentials plugin.
 * @param {object} previous Supertoken used before the last catalog request.
 * @param {string} [orgId] Original organization, if available.
 * @returns {boolean} Whether both tokens belong to the same catalog session.
 */
function hasSameCatalogAuthorization(credentials, previous, orgId?: string): boolean {
  const current = credentials.supertoken;

  if (current === previous) return true;
  if (!orgId || !current?.access_token || !previous?.access_token) return false;

  try {
    if (credentials.getOrgId() !== orgId) return false;
    if (current.previousToken === previous) return true;
    const userId = credentials.extractUserIdFromToken(previous.access_token);

    return !!userId && userId === credentials.extractUserIdFromToken(current.access_token);
  } catch {
    return false;
  }
}

type CatalogCacheUpdate = {
  serviceGroup: ServiceGroup;
  hostMap: ServiceHostmap;
  meta?: SelectionMeta;
};

/* eslint-disable no-underscore-dangle */
/**
 * @class
 */
const Services = WebexPlugin.extend({
  namespace: 'Services',

  props: {
    validateDomains: ['boolean', false, true],
    initFailed: ['boolean', false, false],
  },

  session: {
    /**
     * Becomes `true` once the initial catalog collection has completed
     * (successfully or otherwise) and any in-flight credentials refresh has
     * settled. Blocks `webex.ready` so consumers can rely on `webex.ready`
     * implying "catalogs populated AND credential state stable".
     * @instance
     * @memberof Services
     * @type {boolean}
     */
    ready: {
      default: false,
      type: 'boolean',
    },
  },

  _catalogs: new WeakMap(),

  _activeServices: {},

  _services: [],

  /**
   * @private
   * Get the current catalog based on the assocaited
   * webex instance.
   * @returns {IServiceCatalog}
   */
  _getCatalog(): IServiceCatalog {
    return this._catalogs.get(this.webex);
  },

  /**
   * Safely access localStorage if available; returns the Storage or null.
   * @returns {Storage | null}
   */
  _getLocalStorageSafe(): Storage | null {
    if (typeof window !== 'undefined' && (window as any).localStorage) {
      return (window as any).localStorage as Storage;
    }

    return null;
  },

  /**
   * Determine the intended preauth selection based on the current context.
   * @param {string} [currentOrgId]
   * @returns {{selectionType: string, selectionValue: string}}
   */
  getIntendedPreauthSelection(currentOrgId?: string): {
    selectionType: string;
    selectionValue: string;
  } {
    if (this.webex.credentials?.canAuthorize) {
      if (currentOrgId) {
        return {selectionType: 'orgId', selectionValue: currentOrgId};
      }
    }

    const emailConfig = this.webex.config && this.webex.config.email;

    if (typeof emailConfig === 'string' && emailConfig.trim()) {
      return {
        selectionType: 'emailhash',
        selectionValue: sha256(emailConfig.toLowerCase()).toString(),
      };
    }

    // fall back to proximity mode when no orgId or email available
    return {selectionType: 'mode', selectionValue: 'DEFAULT_BY_PROXIMITY'};
  },

  /**
   * Get a service url from the current services list by name
   * from the associated instance catalog.
   * @param {string} name
   * @param {ServiceGroup} [serviceGroup]
   * @returns {string|undefined}
   */
  get(name: string, serviceGroup?: ServiceGroup): string | undefined {
    const catalog = this._getCatalog();

    // Overrides use the service name as their ID, rather than an active cluster ID.
    // Check them first for an unscoped lookup, preserving explicit group selection.
    if (!isString(serviceGroup) || serviceGroup === 'override') {
      const override = catalog.get(name, 'override');
      if (override) {
        return override;
      }
    }

    const clusterId = this._activeServices[name];

    const urlById = catalog.get(clusterId, serviceGroup, name);
    const urlByName = catalog.get(name, serviceGroup);

    // if both are undefined, then we cannot find the service
    if (!urlById && !urlByName) {
      return undefined;
    }

    return urlById || urlByName;
  },

  /**
   * Determine if a whilelist exists in the service catalog.
   *
   * @returns {boolean} - True if a allowed domains list exists.
   */
  hasAllowedDomains(): boolean {
    const catalog = this._getCatalog();

    return catalog.getAllowedDomains().length > 0;
  },

  /**
   * Mark a priority host service url as failed.
   * This will mark the service url associated with the
   * `ServiceDetail` to be removed from the its
   * respective service url array, and then return the next
   * viable service url from the `ServiceDetail` service url array.
   * @param {string} url
   * @returns {string}
   */
  markFailedUrl(url: string): string | undefined {
    const catalog = this._getCatalog();

    return catalog.markFailedServiceUrl(url);
  },

  /**
   * Get all Mobius cluster host entries from the v2 services list.
   * @returns {Array<ServiceHost>} - An array of `ServiceHost` objects.
   */
  getMobiusClusters(): Array<ServiceHost> {
    this.logger.info('services: fetching mobius clusters');
    const clusters: Array<ServiceHost> = [];
    const services: Array<Service> = this._services || [];

    services
      .filter(
        (service) =>
          service?.serviceName === 'mobius' &&
          Array.isArray(service.serviceUrls) &&
          service.serviceUrls.length > 0
      )
      .forEach((service) => {
        service.serviceUrls.forEach((serviceUrl) => {
          const modifiedHost = serviceUrl.baseUrl.replace('https://', '').replace('/api/v1', '');
          if (!clusters.find((c) => c && c.host === modifiedHost)) {
            clusters.push({
              host: modifiedHost,
              priority: serviceUrl.priority,
              id: service.id,
              ttl: 0,
            });
          }
        });
      });

    return clusters;
  },

  /**
   * Check is valid host from services list.
   * @param {string} host
   * @returns {Boolean}
   */
  isValidHost(host: string): boolean {
    const services: Array<Service> = this._services || [];

    return services.some((service) => {
      return service.serviceUrls.some((serviceUrl) => {
        const serviceHost = serviceUrl?.baseUrl && new URL(serviceUrl.baseUrl)?.host;

        return serviceHost === host;
      });
    });
  },

  /**
   * Checks if the current environment is an integration (INT) environment.
   * Uses the explicit environment config when set, otherwise examines the u2c discovery URL.
   * INT environments use discovery URLs containing 'intb' (e.g., u2c-intb.ciscospark.com).
   * @returns {boolean} True if INT environment, false otherwise
   */
  isIntegrationEnvironment(): boolean {
    try {
      const configuredEnvironment = this.webex?.config?.environment;

      if (configuredEnvironment !== undefined) {
        const isIntFromConfig = configuredEnvironment === 'integration';

        this.logger.info(`services: isIntegrationEnvironment: ${isIntFromConfig} (config)`);

        return isIntFromConfig;
      }

      const u2cUrl = this.webex?.config?.services?.discovery?.u2c || '';
      const isInt = u2cUrl.includes('intb');

      this.logger.info(`services: isIntegrationEnvironment: ${isInt}`);

      return isInt;
    } catch (error) {
      this.logger.error('services: failed to determine integration environment', error);

      return false;
    }
  },
  /**
   * saves all the services from the pre and post catalog service
   * @param {ActiveServices} activeServices
   * @returns {void}
   */
  _updateActiveServices(activeServices: ActiveServices): void {
    this._activeServices = {...this._activeServices, ...activeServices};
  },

  /**
   * saves the hostCatalog object
   * @param {Array<Service>} services
   * @returns {void}
   */
  _updateServices(services: Array<Service>): void {
    this._services = unionWith(
      services,
      this._services,
      (service, existing) =>
        service.id === existing.id && service.serviceName === existing.serviceName
    );
  },

  /**
   * Update a list of `serviceUrls` to the most current
   * catalog via the defined `discoveryUrl` then returns the current
   * list of services.
   * @param {object} [options]
   * @param {string} [options.from] - This accepts `limited` or `signin`
   * @param {object} [options.query] - This accepts `email`, `orgId` or `userId` key values
   * @param {string} [options.query.email] - must be a standard-format email
   * @param {string} [options.query.orgId] - must be an organization id
   * @param {string} [options.query.userId] - must be a user id
   * @param {string} [options.token] - used for signin catalog
   * @returns {Promise<object>}
   */
  updateServices(options = {}): Promise<object> {
    if (this._catalogRefreshPromise) {
      const generation = this._catalogRefreshGeneration;
      const {credentials} = this.webex;
      const authorization = credentials.supertoken;
      let orgId: string | undefined;

      try {
        if (authorization?.access_token) orgId = credentials.getOrgId();
      } catch {
        // Calls with unreadable credentials can continue with the same token.
      }

      return this._catalogRefreshPromise
        .catch(() => undefined)
        .then(() => {
          if (
            generation !== this._catalogRefreshGeneration ||
            this.webex.credentials !== credentials ||
            !hasSameCatalogAuthorization(credentials, authorization, orgId)
          ) {
            throw new Error('Catalog update superseded by a credential or cache change');
          }

          return this.updateServices(options);
        });
    }
    const operation = this._updateServicesForGroup(options);

    this._catalogUpdates.add(operation);

    return operation.finally(() => this._catalogUpdates.delete(operation));
  },

  /**
   * Existing single-group collection; full refreshes wait for these operations to settle.
   * @param {object} options Catalog collection options.
   * @returns {Promise<object>} Completion of the group update.
   */
  _updateServicesForGroup(
    {from, query, token, forceRefresh} = {} as {
      from: string;
      query: QueryOptions;
      token: string;
      forceRefresh: boolean;
    }
  ): Promise<object> {
    const catalog = this._getCatalog();
    let formattedQuery;
    let serviceGroup;

    // map catalog name to service group name.
    switch (from) {
      case 'limited':
        serviceGroup = 'preauth';
        break;
      case 'signin':
        serviceGroup = 'signin';
        break;
      default:
        serviceGroup = 'postauth';
        break;
    }
    // confirm catalog update for group is not in progress.
    if (catalog.status?.[serviceGroup]?.collecting) {
      return this.waitForCatalog(serviceGroup);
    }

    catalog.status[serviceGroup].collecting = true;

    if (serviceGroup === 'preauth') {
      const queryKey = query && Object.keys(query)[0];

      if (!['email', 'emailhash', 'userId', 'orgId', 'mode'].includes(queryKey)) {
        return Promise.reject(
          new Error('a query param of email, emailhash, userId, orgId, or mode is required')
        );
      }
    }
    // encode email when query key is email
    if (serviceGroup === 'preauth' || serviceGroup === 'signin') {
      const queryKey = Object.keys(query)[0];

      formattedQuery = {};

      if (queryKey === 'email' && query.email) {
        formattedQuery.emailhash = sha256(query.email.toLowerCase()).toString();
      } else {
        formattedQuery[queryKey] = query[queryKey];
      }
    }

    return this._fetchNewServiceHostmap({
      from,
      token,
      query: formattedQuery,
      forceRefresh,
    })
      .then((serviceHostMap: ServiceHostmap) => {
        catalog.updateServiceGroups(
          serviceGroup,
          serviceHostMap?.services,
          serviceHostMap?.timestamp
        );
        // Build selection metadata for caching discrimination (preauth/signin)
        let selectionMeta: SelectionMeta | undefined;
        if (serviceGroup === 'preauth' || serviceGroup === 'signin') {
          const key = formattedQuery && Object.keys(formattedQuery || {})[0];
          if (key) {
            selectionMeta = {
              selectionType: key,
              selectionValue: formattedQuery[key],
            };
          }
        }
        this._cacheCatalog(serviceGroup, serviceHostMap, selectionMeta);
        this.updateCredentialsConfig();
        catalog.status[serviceGroup].collecting = false;
      })
      .catch((error) => {
        catalog.status[serviceGroup].collecting = false;

        return Promise.reject(error);
      });
  },

  /**
   * Refresh both authenticated catalog groups as one transaction.
   * @param {object} options Caller reason, used in the committed refresh event.
   * @returns {Promise<CatalogRefreshResult>} Shared in-flight refresh result.
   */
  refreshCatalog({reason = 'manual'} = {}): Promise<CatalogRefreshResult> {
    if (this._catalogRefreshPromise) return this._catalogRefreshPromise;
    const pendingUpdates = [...this._catalogUpdates];
    const generation = this._catalogRefreshGeneration;
    const operation = Promise.all(pendingUpdates.map((pending) => pending.catch(() => undefined)))
      .then(() => this._refreshCatalogSnapshot(reason, generation))
      .finally(() => {
        if (this._catalogRefreshPromise === operation) this._catalogRefreshPromise = undefined;
      });

    this._catalogRefreshPromise = operation;

    return operation;
  },

  /**
   * Fetch without changing routing, cache or readiness until both responses validate.
   * @param {string} reason Caller reason.
   * @param {number} generation Cache lifecycle at refresh start.
   * @returns {Promise<CatalogRefreshResult>} Committed assignment evidence.
   */
  async _refreshCatalogSnapshot(reason: string, generation: number): Promise<CatalogRefreshResult> {
    const {credentials} = this.webex;
    if (!credentials.canAuthorize) throw new Error('Catalog refresh requires user authorization');
    let authorization = credentials.supertoken;
    const catalog = this._getCatalog();
    const activeAtStart = {...this._activeServices};
    const orgId = credentials.getOrgId();
    const selection = this.getIntendedPreauthSelection(orgId);
    const assertCurrent = () => {
      if (
        generation !== this._catalogRefreshGeneration ||
        this._getCatalog() !== catalog ||
        !isEqual(this._activeServices, activeAtStart) ||
        this.webex.credentials !== credentials ||
        !credentials.canAuthorize ||
        !hasSameCatalogAuthorization(credentials, authorization, orgId)
      ) {
        throw new Error('Catalog refresh superseded by a credential or cache change');
      }
      authorization = credentials.supertoken;
    };
    assertCurrent();
    const preauth = await this._fetchNewServiceHostmap({
      from: 'limited',
      query: {[selection.selectionType]: selection.selectionValue},
      forceRefresh: true,
      deferUpdate: true,
    });
    assertCurrent();
    const postauth = await this._fetchNewServiceHostmap({forceRefresh: true, deferUpdate: true});
    assertCurrent();
    if (
      !isPlainObject(postauth.activeServices) ||
      (preauth.activeServices !== undefined && !isPlainObject(preauth.activeServices))
    ) {
      throw new Error('U2C did not return active service assignments');
    }
    const staged = new ServiceCatalog();

    staged.setAllowedDomains([...catalog.getAllowedDomains()]);
    // Keep configured discovery/overrides and signin routing; rebuild models to reset failed hosts.
    (['discovery', 'override', 'signin'] as Array<ServiceGroup>).forEach((group) => {
      staged.updateServiceGroups(
        group,
        catalog.serviceGroups[group].map((detail) => ({
          id: detail.id,
          serviceName: detail.serviceName,
          serviceUrls: detail.serviceUrls.map((entry) => ({...entry, failed: false})),
        }))
      );
      staged.status[group] = {...catalog.status[group]};
    });
    staged.updateServiceGroups('preauth', preauth.services, preauth.timestamp);
    staged.updateServiceGroups('postauth', postauth.services, postauth.timestamp);
    staged.isReady = true;
    const retainedSigninAssignments = Object.fromEntries(
      staged.serviceGroups.signin
        .filter((detail) => activeAtStart[detail.serviceName] === detail.id)
        .map((detail) => [detail.serviceName, detail.id])
    );
    const activeServices = {
      ...retainedSigninAssignments,
      ...preauth.activeServices,
      ...postauth.activeServices,
    };
    if (
      Object.entries(activeServices).some(
        ([name, id]) => !isString(id) || !id.trim() || !staged.get(id, undefined, name)
      )
    ) {
      throw new Error('U2C returned unusable active service assignments');
    }
    const result: CatalogRefreshResult = {
      reason,
      previousActiveServices: {...this._activeServices},
      activeServices: {...activeServices},
      previousTimestamp: catalog.timestamp,
      timestamp: staged.timestamp,
    };
    const retainedSignin = staged.serviceGroups.signin.map((detail) => ({
      id: detail.id,
      serviceName: detail.serviceName,
      serviceUrls: detail.serviceUrls,
    }));
    const services = unionWith(
      postauth.services,
      preauth.services,
      retainedSignin,
      (left, right) => left.id === right.id && left.serviceName === right.serviceName
    );
    const cacheUpdates: Array<CatalogCacheUpdate> = [
      {serviceGroup: 'preauth', hostMap: preauth, meta: selection},
      {serviceGroup: 'postauth', hostMap: postauth},
    ];
    if (retainedSignin.length) {
      // Keep sign-in hosts but omit assignments superseded by the refreshed groups.
      cacheUpdates.push({
        serviceGroup: 'signin',
        hostMap: {
          ...preauth,
          services: retainedSignin,
          activeServices: Object.fromEntries(
            Object.entries(retainedSigninAssignments).filter(
              ([name, id]) => activeServices[name] === id
            )
          ),
        },
      });
    }

    // No await between committing the model and derived maps. No observer sees half a refresh.
    this._activeServices = activeServices;
    this._services = services;
    catalog.replaceSnapshot(staged);
    this.initFailed = false;
    this._cacheCatalogs(cacheUpdates, {replaceSnapshot: true});
    try {
      this.updateCredentialsConfig();
    } catch {
      this.logger.warn(
        'services: could not update credentials configuration after catalog refresh'
      );
    }
    ['preauth', 'postauth'].forEach((group) => {
      try {
        catalog.trigger(group);
      } catch {
        this.logger.warn('services: catalog readiness observer failed');
      }
    });
    this._emitCatalogRefreshEvent(CATALOG_REFRESHED_EVENT, result);
    this._emitActiveServicesChanged(result.previousActiveServices, reason);

    return result;
  },

  /**
   * Observer failures must not turn a committed refresh into a reported failure.
   * @param {string} event Event name.
   * @param {object} payload Refresh or scheduling evidence.
   * @returns {void}
   */
  _emitCatalogRefreshEvent(event: string, payload: object): void {
    try {
      this.trigger(event, payload);
    } catch {
      this.logger.warn('services: catalog refresh observer failed');
    }
  },

  /**
   * User validation parameter transfer object for {@link validateUser}.
   * @param {object} ValidateUserPTO
   * @property {string} ValidateUserPTO.email - The email of the user.
   * @property {string} [ValidateUserPTO.reqId] - The activation requester.
   * @property {object} [ValidateUserPTO.activationOptions] - Extra options to pass when sending the activation
   * @property {object} [ValidateUserPTO.preloginUserId] - The prelogin user id to set when sending the activation.
   */

  /**
   * User validation return transfer object for {@link validateUser}.
   * @param {object} ValidateUserRTO
   * @property {boolean} ValidateUserRTO.activated - If the user is activated.
   * @property {boolean} ValidateUserRTO.exists - If the user exists.
   * @property {string} ValidateUserRTO.details - A descriptive status message.
   * @property {object} ValidateUserRTO.user - **License** service user object.
   */

  /**
   * Validate if a user is activated and update the service catalogs as needed
   * based on the user's activation status.
   *
   * @param {ValidateUserPTO} - The parameter transfer object.
   * @returns {ValidateUserRTO} - The return transfer object.
   */
  validateUser({
    email,
    reqId = 'WEBCLIENT',
    forceRefresh = false,
    activationOptions = {},
    preloginUserId,
  }) {
    this.logger.info('services: validating a user');

    // Validate that an email parameter key was provided.
    if (!email) {
      return Promise.reject(new Error('`email` is required'));
    }

    // Destructure the credentials object.
    const {canAuthorize} = this.webex.credentials;

    // Validate that the user is already authorized.
    if (canAuthorize) {
      return this.updateServices({forceRefresh})
        .then(() => this.webex.credentials.getUserToken())
        .then((token) =>
          this.sendUserActivation({
            email,
            reqId,
            token: token.toString(),
            activationOptions,
            preloginUserId,
          })
        )
        .then((userObj) => ({
          activated: true,
          exists: true,
          details: 'user is authorized via a user token',
          user: userObj,
        }));
    }

    // Destructure the client authorization details.
    /* eslint-disable camelcase */
    const {client_id, client_secret} = this.webex.credentials.config;

    // Validate that client authentication details exist.
    if (!client_id || !client_secret) {
      return Promise.reject(new Error('client authentication details are not available'));
    }
    /* eslint-enable camelcase */

    // Declare a class-memeber-scoped token for usage within the promise chain.
    let token;

    // Begin client authentication user validation.
    return (
      this.collectPreauthCatalog({email})
        .then(() => {
          // Retrieve the service url from the updated catalog. This is required
          // since `WebexCore` is usually not fully initialized at the time this
          // request completes.
          const idbrokerService = this.get('idbroker');

          // Collect the client auth token.
          return this.webex.credentials.getClientToken({
            uri: `${idbrokerService}idb/oauth2/v1/access_token`,
            scope: 'webexsquare:admin webexsquare:get_conversation Identity:SCIM',
          });
        })
        .then((tokenObj) => {
          // Generate the token string.
          token = tokenObj.toString();

          // Collect the signin catalog using the client auth information.
          return this.collectSigninCatalog({email, token, forceRefresh});
        })
        // Validate if collecting the signin catalog failed and populate the RTO
        // with the appropriate content.
        .catch((error) => ({
          exists: error.name !== 'NotFound',
          activated: false,
          details:
            error.name !== 'NotFound'
              ? 'user exists but is not activated'
              : 'user does not exist and is not activated',
        }))
        // Validate if the previous promise resolved with an RTO and populate the
        // new RTO accordingly.
        .then((rto) =>
          Promise.all([
            rto || {
              activated: true,
              exists: true,
              details: 'user exists and is activated',
            },
            this.sendUserActivation({
              email,
              reqId,
              token,
              activationOptions,
              preloginUserId,
            }),
          ])
        )
        .then(([rto, user]) => ({...rto, user}))
        .catch((error) => {
          const response = {
            statusCode: error.statusCode,
            responseText: error.body && error.body.message,
            body: error.body,
          };

          return Promise.reject(response);
        })
    );
  },
  /**
   * Update cluster id via mercury service update. If the cluster id does not exist,
   * fetch new catalog.
   *
   * @param {ActiveServices} newActiveClusters - The new active clusters to switch to.
   * @returns {Promsie<void>}
   * */
  switchActiveClusterIds(newActiveClusters: ActiveServices): Promise<void> {
    if (!isPlainObject(newActiveClusters) || !Object.values(newActiveClusters).every(isString)) {
      return Promise.reject(new Error('Invalid active cluster assignments'));
    }
    this.logger.info('services: switching active cluster ids');

    const catalog = this._getCatalog();
    const missingServices = Object.entries(newActiveClusters).some(
      ([serviceName, clusterId]) => !catalog.findServiceFromClusterId({clusterId, serviceName})
    );

    if (missingServices) {
      this.logger.warn(
        'services: some service name and cluster ID pairs do not exist in the catalog, fetching the catalog'
      );

      // fetch the catalog
      return this.refreshCatalog({reason: 'cluster-status'}).then(() => undefined);
    }
    // Publish the same assignment signal as a committed full refresh.
    const previous = {...this._activeServices};
    this._updateActiveServices(newActiveClusters);
    this._emitActiveServicesChanged(previous, 'cluster-status');
    this.logger.info('services: active cluster ids updated successfully');

    return Promise.resolve();
  },

  /**
   * Publish assignment changes from either a catalog refresh or an active-cluster signal.
   * @param {ActiveServices} previousActiveServices Previous assignment map.
   * @param {string} reason Source of the update.
   * @returns {void}
   */
  _emitActiveServicesChanged(previousActiveServices: ActiveServices, reason: string): void {
    if (!isEqual(previousActiveServices, this._activeServices)) {
      this._emitCatalogRefreshEvent(ACTIVE_SERVICES_CHANGED_EVENT, {
        reason,
        previousActiveServices,
        activeServices: {...this._activeServices},
      });
    }
  },

  /**
   * Acknowledge an invalidation immediately; one owned cycle schedules refresh and retries.
   * @param {string} timestamp Epoch-second invalidation timestamp.
   * @returns {Promise<void>} Notification accepted or ignored.
   */
  invalidateCache(timestamp: string): Promise<void> {
    const validTimestamp =
      isString(timestamp) &&
      /^\d+$/.test(timestamp) &&
      Number.isSafeInteger(Number(timestamp)) &&
      Number(timestamp) > 0;
    const lastTime = toNumber(this._getCatalog()?.timestamp) || 0;
    if (!validTimestamp || Number(timestamp) <= lastTime || !this.webex.credentials.canAuthorize) {
      this.logger.info('services: catalog invalidation ignored', {reason: 'invalid-or-current'});

      return Promise.resolve();
    }
    if (this._catalogInvalidationCycle) {
      this.logger.info('services: catalog invalidation ignored', {reason: 'cycle-pending'});

      return Promise.resolve();
    }
    const cycle = {attempt: 0, generation: this._catalogRefreshGeneration};
    this._catalogInvalidationCycle = cycle;
    const run = async () => {
      if (this._catalogInvalidationCycle !== cycle) return;
      if (
        !this.webex.credentials.canAuthorize ||
        cycle.generation !== this._catalogRefreshGeneration
      ) {
        this._catalogInvalidationCycle = undefined;

        return;
      }
      try {
        await this.refreshCatalog({reason: 'invalidation'});
        if (this._catalogInvalidationCycle === cycle) this._catalogInvalidationCycle = undefined;
      } catch {
        if (this._catalogInvalidationCycle !== cycle) return;
        if (!this.webex.credentials.canAuthorize) {
          this._catalogInvalidationCycle = undefined;

          return;
        }
        this.logger.warn('services: invalidation refresh failed; scheduling retry');
        cycle.attempt += 1;
        this._catalogRefreshScheduler.schedule(run, {
          reason: 'invalidation',
          attempt: cycle.attempt,
          baseDelay: catalogRefreshBackoff(cycle.attempt - 1),
        });
      }
    };
    this._catalogRefreshScheduler.schedule(run, {reason: 'invalidation'});

    return Promise.resolve();
  },
  /**
   * Get user meeting preferences (preferred webex site).
   *
   * @returns {object} - User Information including user preferrences .
   */
  getMeetingPreferences() {
    return this.request({
      method: 'GET',
      service: 'hydra',
      resource: 'meetingPreferences',
    })
      .then((res) => {
        this.logger.info('services: received user region info');

        return res.body;
      })
      .catch((err) => {
        this.logger.info('services: was not able to fetch user login information', err);
        // resolve successfully even if request failed
      });
  },

  /**
   * Fetches client region info such as countryCode and timezone.
   *
   * @returns {object} - The region info object.
   */
  fetchClientRegionInfo() {
    const {services} = this.webex.config;

    return this.request({
      uri: services.discovery.sqdiscovery,
      addAuthHeader: false,
      headers: {
        'spark-user-agent': null,
      },
      timeout: 5000,
    })
      .then((res) => {
        this.logger.info('services: received user region info');

        return res.body;
      })
      .catch((err) => {
        this.logger.info('services: was not able to get user region info', err);
        // resolve successfully even if request failed
      });
  },

  /**
   * User activation parameter transfer object for {@link sendUserActivation}.
   * @typedef {object} SendUserActivationPTO
   * @property {string} SendUserActivationPTO.email - The email of the user.
   * @property {string} SendUserActivationPTO.reqId - The activation requester.
   * @property {string} SendUserActivationPTO.token - The client auth token.
   * @property {object} SendUserActivationPTO.activationOptions - Extra options to pass when sending the activation.
   * @property {object} SendUserActivationPTO.preloginUserId - The prelogin user id to set when sending the activation.
   */

  /**
   * Send a request to activate a user using a client token.
   *
   * @param {SendUserActivationPTO} - The Parameter transfer object.
   * @returns {LicenseDTO} - The DTO returned from the **License** service.
   */
  sendUserActivation({email, reqId, token, activationOptions, preloginUserId}) {
    this.logger.info('services: sending user activation request');
    let countryCode;
    let timezone;

    // try to fetch client region info first
    return (
      this.fetchClientRegionInfo()
        .then((clientRegionInfo) => {
          if (clientRegionInfo) {
            ({countryCode, timezone} = clientRegionInfo);
          }

          // Send the user activation request.
          // Use user-onboarding service if configured, otherwise use license service.
          const useUserOnboarding =
            this.webex.config.services?.useUserOnboardingServiceForActivations;

          return this.request({
            service: useUserOnboarding ? 'user-onboarding' : 'license',
            resource: useUserOnboarding ? 'api/v1/users/activations' : 'users/activations',
            method: 'POST',
            headers: {
              accept: 'application/json',
              authorization: token,
              'x-prelogin-userid': preloginUserId,
            },
            body: {
              email,
              reqId,
              countryCode,
              timeZone: timezone,
              ...activationOptions,
            },
            shouldRefreshAccessToken: false,
          });
        })
        // On success, return the **License** user object.
        .then(({body}) => body)
        // On failure, reject with error from **License**.
        .catch((error) => Promise.reject(error))
    );
  },

  /**
   * Updates a given service group i.e. preauth, signin, postauth with a new hostmap.
   * @param {ServiceGroup} serviceGroup - preauth, signin, postauth
   * @param {ServiceHostmap} hostMap - The new hostmap to update the service group with.
   * @returns {Promise<void>}
   */
  updateCatalog(serviceGroup: ServiceGroup, hostMap: ServiceHostmap): Promise<void> {
    const catalog = this._getCatalog();

    const serviceHostMap = this._formatReceivedHostmap(hostMap || {});

    return catalog.updateServiceGroups(
      serviceGroup,
      serviceHostMap?.services,
      serviceHostMap?.timestamp
    );
  },

  /**
   * simplified method to update the preauth catalog via email
   *
   * @param {object} query
   * @param {string} query.email - A standard format email.
   * @param {string} query.orgId - The user's OrgId.
   * @param {boolean} forceRefresh - Boolean to bypass u2c cache control header
   * @returns {Promise<void>}
   */
  collectPreauthCatalog(query: QueryOptions, forceRefresh = false) {
    if (!query) {
      return this.updateServices({
        from: 'limited',
        query: {mode: 'DEFAULT_BY_PROXIMITY'},
        forceRefresh,
      });
    }

    return this.updateServices({from: 'limited', query, forceRefresh});
  },

  /**
   * simplified method to update the signin catalog via email and token
   * @param {object} param
   * @param {string} param.email - must be a standard-format email
   * @param {string} param.token - must be a client token
   * @returns {Promise<void>}
   */
  collectSigninCatalog(
    {email, token, forceRefresh} = {} as {email: string; token: string; forceRefresh: boolean}
  ): Promise<void> {
    if (!email) {
      return Promise.reject(new Error('`email` is required'));
    }
    if (!token) {
      return Promise.reject(new Error('`token` is required'));
    }

    return this.updateServices({
      from: 'signin',
      query: {email},
      token,
      forceRefresh,
    });
  },

  /**
   * Updates credentials config to utilize u2c catalog
   * urls.
   * @returns {void}
   */
  updateCredentialsConfig(): void {
    const idbrokerUrl = this.get('idbroker');
    const identityUrl = this.get('identity');

    if (idbrokerUrl && identityUrl) {
      const {authorizationString, authorizeUrl} = this.webex.config.credentials;

      // This must be set outside of the setConfig method used to assign the
      // idbroker and identity url values.
      this.webex.config.credentials.authorizeUrl = authorizationString
        ? authorizeUrl
        : `${idbrokerUrl.replace(trailingSlashes, '')}/idb/oauth2/v1/authorize`;

      this.webex.setConfig({
        credentials: {
          idbroker: {
            url: idbrokerUrl.replace(trailingSlashes, ''), // remove trailing slash
          },
          identity: {
            url: identityUrl.replace(trailingSlashes, ''), // remove trailing slash
          },
        },
      });
    }
  },

  /**
   * Wait until the service catalog is available,
   * or reject afte ra timeout of 60 seconds.
   * @param {ServiceGroup} serviceGroup
   * @param {number} [timeout] - in seconds
   * @returns {Promise<void>}
   */
  waitForCatalog(serviceGroup: ServiceGroup, timeout: number): Promise<void> {
    const catalog = this._getCatalog();
    const {supertoken} = this.webex.credentials;

    if (
      serviceGroup === 'postauth' &&
      supertoken &&
      supertoken.access_token &&
      !catalog.status.postauth.collecting &&
      !catalog.status.postauth.ready
    ) {
      return this._useRefreshOrCollect(() => {
        if (!catalog.status.preauth.ready) return this.initServiceCatalogs();

        return this.updateServices();
      });
    }

    return catalog.waitForCatalog(serviceGroup, timeout);
  },

  /**
   * Service waiting parameter transfer object for {@link waitForService}.
   *
   * @typedef {object} WaitForServicePTO
   * @property {string} [WaitForServicePTO.name] - The service name.
   * @property {string} [WaitForServicePTO.url] - The service url.
   * @property {string} [WaitForServicePTO.timeout] - wait duration in seconds.
   */

  /**
   * Wait until the service has been ammended to any service catalog. This
   * method prioritizes the service name over the service url when searching.
   *
   * @param {WaitForServicePTO} - The parameter transfer object.
   * @returns {Promise<string>} - Resolves to the priority host of a service.
   */
  waitForService({
    name,
    timeout = 5,
    url,
  }: {
    name: string;
    timeout: number;
    url: string;
  }): Promise<string> {
    const {services} = this.webex.config;

    // Save memory by grabbing the catalog after there isn't a priortyURL
    const catalog = this._getCatalog();

    const fetchFromServiceUrl = services.servicesNotNeedValidation.find(
      (service) => service === name
    );

    if (fetchFromServiceUrl) {
      const clusterId = this._activeServices[name];

      return Promise.resolve(this.get(clusterId));
    }

    const priorityUrl = this.get(name);
    const priorityUrlObj = this.getServiceFromUrl(url);

    if (priorityUrl || priorityUrlObj) {
      return Promise.resolve(priorityUrl || priorityUrlObj.priorityUrl);
    }

    if (catalog.isReady) {
      if (url) {
        return Promise.resolve(url);
      }

      this.webex.internal.metrics.submitClientMetrics(METRICS.JS_SDK_SERVICE_NOT_FOUND, {
        fields: {service_name: name},
      });

      return Promise.reject(
        new Error(`services: service '${name}' was not found in any of the catalogs`)
      );
    }

    return new Promise((resolve, reject) => {
      const groupsToCheck = ['preauth', 'signin', 'postauth'];
      const checkCatalog = (catalogGroup) =>
        catalog
          .waitForCatalog(catalogGroup, timeout)
          .then(() => {
            const scopedPriorityUrl = this.get(name);
            const scopedPrioriryUrlObj = this.getServiceFromUrl(url);

            if (scopedPriorityUrl || scopedPrioriryUrlObj) {
              resolve(scopedPriorityUrl || scopedPrioriryUrlObj.priorityUrl);
            }
          })
          .catch(() => undefined);

      Promise.all(groupsToCheck.map((group) => checkCatalog(group))).then(() => {
        this.webex.internal.metrics.submitClientMetrics(METRICS.JS_SDK_SERVICE_NOT_FOUND, {
          fields: {service_name: name},
        });
        reject(new Error(`services: service '${name}' was not found after waiting`));
      });
    });
  },

  /**
   * Looks up the hostname in the host catalog
   * and replaces it with the first host if it finds it
   * @param {string} uri
   * @returns {string} uri with the host replaced
   */
  replaceHostFromHostmap(uri: string): string {
    try {
      return this.convertUrlToPriorityHostUrl(uri);
    } catch {
      return uri;
    }
  },

  /**
   * Formats a host map entry for use in service catalog.
   *
   * @param {Object} entry - The host map entry to format.
   * @param {string} entry.serviceName - i.e. conversation, identity, etc.
   * @param {string} entry.id - The unique identifier for the service, usually clusterId.
   * @param {Array<IServiceDetail>} entry.serviceUrls - The group to which the service belongs.
   * @returns {Object} - The formatted host map entry.
   */
  _formatHostMapEntry({id, serviceName, serviceUrls}) {
    const formattedServiceUrls = serviceUrls.map((serviceUrl) => ({
      host: new URL(serviceUrl.baseUrl).host,
      ...serviceUrl,
    }));

    return {
      id,
      serviceName,
      serviceUrls: formattedServiceUrls,
    };
  },

  /**
   * @private
   * Organize a received hostmap from a service
   * @param {ServiceHostmap} serviceHostmap
   * catalog endpoint.
   * @param {boolean} deferUpdate Stage formatting without changing plugin maps.
   * @returns {ServiceHostmap}
   */
  _formatReceivedHostmap(
    {services, activeServices, timestamp, orgId, format},
    deferUpdate = false
  ) {
    const formattedHostmap: ServiceHostmap = {
      activeServices,
      services: services?.map((service) =>
        this._formatHostMapEntry(
          deferUpdate
            ? {
                ...service,
                serviceUrls: service.serviceUrls.map((entry) => ({...entry, failed: false})),
              }
            : service
        )
      ),
      timestamp: deferUpdate ? String(timestamp) : timestamp,
      orgId,
      format,
    };
    if (!deferUpdate) {
      this._updateActiveServices(activeServices);
      this._updateServices(services);
    }

    return formattedHostmap;
  },

  /**
   * Get the clusterId associated with a URL string.
   * @param {string} url
   * @returns {string | undefined} - Cluster ID of url provided
   */
  getClusterId(url: string): string | undefined {
    const catalog = this._getCatalog();

    return catalog.findClusterId(url);
  },

  /**
   * Get a service value from a provided clusterId. This method will
   * return an object containing both the name and url of a found service.
   * @param {object} params
   * @param {string} params.clusterId - clusterId of found service
   * @param {string} [params.serviceName] - require this service name when cluster ids are shared
   * @param {ServiceGroup} [params.serviceGroup] - specify service group
   * @returns {object} service
   * @returns {string} service.name
   * @returns {string} service.url
   */
  getServiceFromClusterId(params: {
    clusterId: string;
    serviceName?: string;
    serviceGroup?: ServiceGroup;
  }): {name: string; url: string} | undefined {
    const catalog = this._getCatalog();

    return catalog.findServiceFromClusterId(params);
  },

  /**
   * @param {String} cluster the cluster containing the id
   * @param {UUID} [id] the id of the conversation.
   *  If empty, just return the base URL.
   * @returns {String} url of the service
   */
  getServiceUrlFromClusterId({cluster = 'us'}: {cluster?: string} = {}): string {
    let clusterId = cluster === 'us' ? DEFAULT_CLUSTER_IDENTIFIER : cluster;

    // Determine if cluster has service name (non-US clusters from hydra do not)
    if (clusterId.split(':').length < 4) {
      // Add Service to cluster identifier
      clusterId = `${cluster}:${CLUSTER_SERVICE}`;
    }

    const {url} = this.getServiceFromClusterId({clusterId}) || {};

    if (!url) {
      throw Error(`Could not find service for cluster [${cluster}]`);
    }

    return url;
  },

  /**
   * Get a service object from a service url if the service url exists in the
   * catalog.
   *
   * @param {string} url - The url to be validated.
   * @returns {object} - Service object.
   * @returns {object.name} - The name of the service found.
   * @returns {object.priorityUrl} - The default url of the found service.
   * @returns {object.defaultUrl} - The default url of the found service.
   */
  getServiceFromUrl(url = ''): {name: string; priorityUrl: string; defaultUrl: string} | undefined {
    const service = this._getCatalog().findServiceDetailFromUrl(url);

    if (!service) {
      return undefined;
    }

    const priorityUrl = service.get();
    const defaultUrl = new URL(
      service.serviceUrls.find((serviceUrl: ServiceUrl) =>
        matchesCatalogUrl(url, serviceUrl.baseUrl)
      ).baseUrl
    ).href;

    return {
      name: service.serviceName,
      priorityUrl,
      defaultUrl,
    };
  },

  /**
   * Determine if a provided url is in the catalog's allowed domains.
   *
   * @param {string} url - The url to match allowed domains against.
   * @returns {boolean} - True if the url provided is allowed.
   */
  isAllowedDomainUrl(url: string): boolean {
    const catalog = this._getCatalog();

    return !!catalog.findAllowedDomain(url);
  },

  /**
   * Converts the host portion of the url from default host
   * to a priority host
   *
   * @param {string} url a service url that contains a default host
   * @returns {string} a service url that contains the top priority host.
   * @throws if url isn't a service url
   */
  convertUrlToPriorityHostUrl(url = '' as string): string {
    const data = this.getServiceFromUrl(url);

    if (!data) {
      throw Error(`No service associated with url: [${url}]`);
    }

    return url.replace(data.defaultUrl, data.priorityUrl);
  },

  /**
   * @private
   * Cache the catalog in the bounded storage.
   * @param {ServiceGroup} serviceGroup - preauth, signin, postauth
   * @param {ServiceHostmap} hostMap - The hostmap to cache
   * @param {object} [meta] - Optional selection metadata for cache discrimination
   * @returns {Promise<void>}
   */
  async _cacheCatalog(
    serviceGroup: ServiceGroup,
    hostMap: ServiceHostmap,
    meta?: SelectionMeta
  ): Promise<void> {
    return this._cacheCatalogs([{serviceGroup, hostMap, meta}]);
  },

  /**
   * Write all committed groups in a single localStorage replacement.
   * @param {Array<object>} updates Catalog snapshots to cache together.
   * @param {object} options Whether to replace all stored catalog groups.
   * @returns {Promise<void>} Best-effort cache completion.
   */
  async _cacheCatalogs(
    updates: Array<CatalogCacheUpdate>,
    {replaceSnapshot = false} = {}
  ): Promise<void> {
    let current: {orgId?: string; env?: {fedramp?: boolean; u2cDiscoveryUrl?: string}} = {};
    let orgId: string | undefined;
    try {
      // Respect calling.cacheU2C toggle; if disabled, skip writing cache
      if (!this.webex.config?.calling?.cacheU2C) {
        this.logger.info('services: skipping cache write as per the config');

        return;
      }

      try {
        const ls = this._getLocalStorageSafe();
        const cachedJson = ls ? ls.getItem(CATALOG_CACHE_KEY_V2) : null;
        current = cachedJson ? JSON.parse(cachedJson) : {};
      } catch {
        current = {};
      }

      try {
        const {credentials} = this.webex;
        orgId = credentials.getOrgId();
      } catch {
        orgId = current.orgId;
      }

      // Capture environment fingerprint to invalidate cache across env changes
      let {env} = current;
      const fedramp = !!this.webex?.config?.fedramp;
      const u2cDiscoveryUrl = this.webex?.config?.services?.discovery?.u2c;
      env = {fedramp, u2cDiscoveryUrl};

      const updated = {
        ...(replaceSnapshot ? {} : current),
        orgId: orgId || current.orgId,
        env: env || current.env,
        // When selection meta is provided, store as an object; otherwise keep legacy shape
        ...Object.fromEntries(
          updates.map(({serviceGroup, hostMap, meta}) => [
            serviceGroup,
            meta ? {hostMap, meta} : hostMap,
          ])
        ),
        cachedAt: Date.now(),
      };

      const ls = this._getLocalStorageSafe();
      if (ls) {
        ls.setItem(CATALOG_CACHE_KEY_V2, JSON.stringify(updated));
      }
    } catch (e) {
      this.logger.warn('services: error caching catalog', e);
      try {
        this._getLocalStorageSafe()?.removeItem(CATALOG_CACHE_KEY_V2);
      } catch {
        this.logger.warn('services: could not invalidate the stale catalog cache');
      }
    }
  },

  /**
   * @private
   * Load the catalog from cache and hydrate the in-memory ServiceCatalog.
   * @returns {Promise<boolean>} true if cache was loaded, false otherwise
   */
  async _loadCatalogFromCache(): Promise<boolean> {
    let currentOrgId: string | undefined;
    try {
      // Respect calling.cacheU2C toggle; if disabled, skip using cache
      if (!this.webex.config?.calling?.cacheU2C) {
        this.logger.info('services: skipping cache warm-up as per the cache config');

        return false;
      }

      const ls = this._getLocalStorageSafe();
      if (!ls) {
        this.logger.info('services: skipping cache warm-up as no localStorage is available');

        return false;
      }
      const cachedJson = ls.getItem(CATALOG_CACHE_KEY_V2);
      const cached = cachedJson ? JSON.parse(cachedJson) : undefined;
      if (!cached) {
        return false;
      }

      // TTL enforcement
      const cachedAt = Number(cached.cachedAt) || 0;
      if (!cachedAt || Date.now() - cachedAt > CATALOG_TTL_MS) {
        this.clearCatalogCache();

        return false;
      }

      // If authorized, ensure cached org matches
      try {
        if (this.webex.credentials?.canAuthorize) {
          const {credentials} = this.webex;
          currentOrgId = credentials.getOrgId();
          if (cached.orgId && cached.orgId !== currentOrgId) {
            return false;
          }
        }
      } catch (e) {
        this.logger.warn('services: error checking orgId', e);
      }

      // Ensure cached environment matches current environment

      const fedramp = !!this.webex.config?.fedramp;
      const u2cDiscoveryUrl = this.webex.config?.services?.discovery?.u2c;
      const currentEnv = {fedramp, u2cDiscoveryUrl};
      if (cached.env) {
        const sameEnv =
          cached.env.fedramp === currentEnv.fedramp &&
          cached.env.u2cDiscoveryUrl === currentEnv.u2cDiscoveryUrl;
        if (!sameEnv) {
          return false;
        }
      }

      const catalog = this._getCatalog();
      const groups: Array<ServiceGroup> = ['preauth', 'signin', 'postauth'];

      groups.forEach((serviceGroup) => {
        const cachedGroup = cached[serviceGroup];
        if (!cachedGroup) {
          return;
        }

        // Support legacy (hostMap) and new ({hostMap, meta}) shapes
        const hostMap: ServiceHostmap =
          cachedGroup && cachedGroup.hostMap ? cachedGroup.hostMap : cachedGroup;
        const meta: SelectionMeta | undefined = cachedGroup?.meta;

        if (serviceGroup === 'preauth' && meta) {
          // For proximity-based selection, always fetch fresh to respect IP/region changes
          if (meta.selectionType === 'mode') {
            return;
          }

          const intended = this.getIntendedPreauthSelection(currentOrgId);
          const matches =
            intended &&
            intended.selectionType === meta.selectionType &&
            intended.selectionValue === meta.selectionValue;
          if (!matches) {
            return;
          }
        }

        if (hostMap) {
          // Hydrate the same plugin maps and service list as a network response before
          // initialization treats this catalog as ready and skips collection.
          const formattedHostMap = this._formatReceivedHostmap(hostMap);
          catalog.updateServiceGroups(
            serviceGroup,
            formattedHostMap.services,
            formattedHostMap.timestamp
          );
        }
      });

      this.updateCredentialsConfig();

      return true;
    } catch (e) {
      return false;
    }
  },

  /**
   * Clear the catalog cache from the bounded storage (v2).
   * @returns {Promise<void>}
   */
  clearCatalogCache(): Promise<void> {
    this._catalogInvalidationCycle = undefined;
    this._catalogRefreshGeneration += 1;
    this._catalogRefreshPromise = undefined;
    this._catalogRefreshScheduler.cancel();
    try {
      const ls = this._getLocalStorageSafe();
      if (ls) {
        ls.removeItem(CATALOG_CACHE_KEY_V2);
      }
    } catch (e) {
      this.logger.warn('services: error clearing catalog cache', e);
    }

    return Promise.resolve();
  },

  /**
   * @private
   * Simplified method wrapper for sending a request to get
   * an updated service hostmap.
   * @param {object} [param]
   * @param {string} [param.from] - This accepts `limited` or `signin`
   * @param {object} [param.query] - This accepts `email`, `orgId` or `userId` key values
   * @param {string} [param.query.email] - must be a standard-format email
   * @param {string} [param.query.orgId] - must be an organization id
   * @param {string} [param.query.userId] - must be a user id
   * @param {string} [param.token] - used for signin catalog
   * @returns {Promise<object>}
   */
  _fetchNewServiceHostmap(
    {from, query, token, forceRefresh, deferUpdate = false} = {} as {
      from?: string;
      query?: QueryOptions;
      token?: string;
      forceRefresh?: boolean;
      deferUpdate?: boolean;
    }
  ): Promise<ServiceHostmap> {
    const service = 'u2c';
    const resource = from ? `/${from}/catalog` : '/catalog';
    const qs = {
      ...(query || {}),
      format: 'U2CV2',
      ...(this.webex.config?.services?.useCatalogOverride && {useCatalogOverride: true}),
    };

    if (forceRefresh) {
      qs[U2C_CACHE_BUSTER_PARAM] = new Date().getTime();
    }

    const requestObject = {
      method: 'GET',
      service,
      resource,
      qs,
      headers: {},
    };

    if (token) {
      requestObject.headers = {authorization: token};
    }

    const sendRequest = () => this.request(requestObject);

    const responsePromise = this.webex.internal.newMetrics
      ? this.webex.internal.newMetrics.callDiagnosticLatencies.measureLatency(
          sendRequest,
          'internal.get.u2c.time'
        )
      : sendRequest();

    return responsePromise.then((response) => {
      if (!hasCatalogSnapshot(response)) throw new Error('U2C did not return a catalog snapshot');

      return this._formatReceivedHostmap(response.body, deferUpdate);
    });
  },

  /**
   * Initialize the discovery services and the whitelisted services.
   *
   * @returns {void}
   */
  initConfig(): void {
    // Get the catalog and destructure the services config.
    const catalog = this._getCatalog();
    const {services, fedramp} = this.webex.config;

    // Validate that the services configuration exists.
    if (services) {
      if (fedramp) {
        services.discovery = {
          ...fedRampServices,
          u2c: services.discovery?.u2c || fedRampServices.u2c,
        };
      }
      // Check for discovery services.
      if (services.discovery) {
        // Format the discovery configuration into an injectable array.
        const formattedDiscoveryServices = Object.keys(services.discovery).map((key) =>
          this._formatHostMapEntry({
            id: key,
            serviceName: key,
            serviceUrls: [{baseUrl: services.discovery[key], priority: 1}],
          })
        );

        // Inject formatted discovery services into services catalog.
        catalog.updateServiceGroups('discovery', formattedDiscoveryServices);
      }

      if (services.override) {
        // Format the override configuration into an injectable array.
        const formattedOverrideServices = Object.keys(services.override).map((key) =>
          this._formatHostMapEntry({
            id: key,
            serviceName: key,
            serviceUrls: [{baseUrl: services.override[key], priority: 1}],
          })
        );

        // Inject formatted override services into services catalog.
        catalog.updateServiceGroups('override', formattedOverrideServices);
      }

      // if not fedramp, append on the commercialAllowedDomains
      if (!fedramp) {
        services.allowedDomains = union(services.allowedDomains, COMMERCIAL_ALLOWED_DOMAINS);
      }

      // Check for allowed host domains.
      if (services.allowedDomains) {
        // Store the allowed domains as a property of the catalog.
        catalog.setAllowedDomains(services.allowedDomains);
      }

      // Set `validateDomains` property to match configuration
      this.validateDomains = services.validateDomains;
    }
  },

  /**
   * Let a full refresh satisfy initialization and readiness collection without
   * following it with a request that may put a cached route back in service.
   * @param {Function} collect Existing collection to use when no refresh succeeds.
   * @returns {Promise<void>} Completion of catalog collection.
   */
  _useRefreshOrCollect(collect: () => Promise<unknown>): Promise<void> {
    const refreshing = this._catalogRefreshPromise;
    if (!refreshing) return collect().then(() => undefined);

    const generation = this._catalogRefreshGeneration;

    return refreshing.then(
      () => undefined,
      (error) => {
        if (generation !== this._catalogRefreshGeneration) throw error;

        return this._useRefreshOrCollect(collect);
      }
    );
  },

  /**
   * Make the initial requests to collect the root catalogs.
   * @param {boolean} refresh - Is need force update
   * @returns {Promise<void, Error>} - Errors if the token is unavailable.
   */
  initServiceCatalogs(refresh = false): Promise<void> {
    this.logger.info('services: initializing initial service catalogs');

    const {credentials} = this.webex;
    const catalog = this._getCatalog();

    // Begin on a promise so a synchronous getOrgId failure is a rejection.
    return Promise.resolve().then(() =>
      this._useRefreshOrCollect(async () => {
        const orgId = credentials.getOrgId();

        await this.collectPreauthCatalog({orgId}, refresh);
        if (!credentials.canAuthorize) return;
        try {
          // Check again after preauth: a full refresh may have started while it was pending.
          await this._useRefreshOrCollect(() => this.updateServices({forceRefresh: refresh}));
          // A fetch that loses the gated-init timeout race can still mark the catalog ready.
          catalog.isReady = true;
        } catch {
          this.initFailed = true;
          this.logger.warn('services: cannot retrieve postauth catalog');
        }
      })
    );
  },

  /**
   * Await any in-flight credentials refresh, then flip `services.ready` so
   * `webex.ready` can fire. Closes the parallel-refresh window: if a credential
   * refresh is in flight when initial catalog collection settles, we must not
   * signal ready until the refresh has resolved - otherwise downstream
   * consumers may observe `canAuthorize`/token state that is about to change
   * under them.
   *
   * @private
   * @returns {Promise<void>}
   */
  async _finalizeReady(): Promise<void> {
    const {credentials} = this.webex;

    if (credentials && credentials.isRefreshing) {
      await new Promise<void>((resolve) => {
        credentials.once('change:isRefreshing', resolve);
      });
    }

    this.ready = true;
  },

  /**
   * Build a promise that rejects once the catalog init timeout elapses. Race
   * this against catalog collection so a hung request never leaves
   * `services.ready` false forever - that would stall `webex.ready` and leave
   * consumers waiting on it indefinitely. Timeout is configurable via
   * `config.services.catalogInitTimeout` (defaults to 15s in config). Created
   * lazily so paths that skip catalog collection never schedule a stray timer.
   *
   * @private
   * @returns {Promise<never>}
   */
  _makeInitTimeout(): Promise<never> {
    const initTimeoutMs = this.webex.config?.services?.catalogInitTimeout;

    return new Promise<never>((_, reject) => {
      setTimeout(
        () => reject(new Error(`services: init timed out after ${initTimeoutMs}ms`)),
        initTimeoutMs
      );
    });
  },

  /**
   * Initializer
   *
   * @instance
   * @memberof Services
   * @returns {Services}
   */
  initialize(): typeof Services {
    this._catalogUpdates = new Set();
    this._catalogRefreshGeneration = 0;
    this._catalogRefreshScheduler = createCatalogRefreshScheduler({
      onSchedule: (schedule) => {
        this.logger.info('services: catalog refresh scheduled', schedule);
        this._emitCatalogRefreshEvent(CATALOG_REFRESH_SCHEDULED_EVENT, schedule);
      },
    });
    const catalog = new ServiceCatalog();
    this._catalogs.set(this.webex, catalog);

    // Listen for configuration changes once. The config is not populated on the
    // webex instance until the `change:config` event fires, so any decision that
    // depends on config values (such as the gated-vs-ungated init below) must be
    // made from within this handler rather than synchronously in `initialize()`.
    this.listenToOnce(this.webex, 'change:config', () => {
      this.initConfig();

      // Feature flag: when enabled, `webex.ready` is blocked until the initial
      // catalog collection has settled AND any in-flight credentials refresh has
      // completed. When disabled (the default), preserves the pre-existing
      // behavior where `webex.ready` fires as soon as `webex.loaded` does and
      // the catalog is collected out-of-band.
      const waitForCatalogInit = this.webex.config?.services?.waitForCatalogInit === true;

      if (waitForCatalogInit) {
        this._initializeCatalogsGated(catalog);
      } else {
        // Not gating - immediately mark ready so we do not block webex.ready.
        this.ready = true;
        this._initializeCatalogsUngated(catalog);
      }
    });
  },

  /**
   * Original (pre-verified-ready) initialization path. Runs on `webex.ready`
   * and collects catalogs opportunistically without blocking anything.
   *
   * @private
   * @param {ServiceCatalog} catalog
   * @returns {void}
   */
  _initializeCatalogsUngated(catalog: ServiceCatalog): void {
    // wait for webex instance to be ready before attempting
    // to update the service catalogs
    this.listenToOnce(this.webex, 'ready', async () => {
      const warmed = await this._loadCatalogFromCache();
      if (warmed) {
        catalog.isReady = true;

        return;
      }
      const {supertoken} = this.webex.credentials;
      // Validate if the supertoken exists.
      if (supertoken && supertoken.access_token) {
        // `initServiceCatalogs` marks the catalog ready internally once the
        // postauth catalog is collected.
        this.initServiceCatalogs().catch((error) => {
          this.initFailed = true;
          this.logger.error(
            `services: failed to init initial services when credentials available, ${error?.message}`
          );
        });
      } else {
        const {email} = this.webex.config;

        if (this.webex.config?.services?.skipPreauthCatalogOnUnauthenticated === true) {
          this.logger.info(
            'services: skipping preauth catalog collection while unauthenticated as per the config'
          );

          return;
        }

        this.collectPreauthCatalog(email ? {email} : undefined).catch((error) => {
          this.initFailed = true;
          this.logger.error(
            `services: failed to init initial services when no credentials available, ${error?.message}`
          );
        });
      }
    });
  },

  /**
   * Verified-ready initialization path. Blocks `webex.ready` until the initial
   * catalog fetch has settled (or timed out) AND any in-flight credentials
   * refresh has completed. Also handles the fresh-login case where OAuth
   * completes after `loaded` fires.
   *
   * @private
   * @param {ServiceCatalog} catalog
   * @returns {void}
   */
  _initializeCatalogsGated(catalog: ServiceCatalog): void {
    // Wait for storage to be loaded before attempting to update the service
    // catalogs. We listen for 'loaded' instead of 'ready' because `services.ready`
    // now blocks `webex.ready` - listening to 'ready' would deadlock.
    this.listenToOnce(this.webex, 'loaded', async () => {
      const warmed = await this._loadCatalogFromCache();
      if (warmed) {
        catalog.isReady = true;
        await this._finalizeReady();

        return;
      }
      const {supertoken} = this.webex.credentials;

      // Validate if the supertoken exists.
      if (supertoken && supertoken.access_token) {
        // `initServiceCatalogs` marks the catalog ready internally once the
        // postauth catalog is collected - even if it loses the timeout race
        // below, so a slow fetch still eventually flips `catalog.isReady`.
        Promise.race([this.initServiceCatalogs(), this._makeInitTimeout()])
          .catch((error) => {
            this.initFailed = true;
            this.logger.error(
              `services: failed to init initial services when credentials available, ${error?.message}`
            );
          })
          .finally(() => this._finalizeReady());
      } else {
        const {email} = this.webex.config;

        // Handle fresh login: 'loaded' fires before OAuth completes, so listen
        // for `canAuthorize` flipping true and then collect the postauth catalog.
        this.listenToOnce(this.webex, 'change:canAuthorize', () => {
          if (this.webex.canAuthorize && !catalog.status.postauth.ready) {
            // `initServiceCatalogs` marks the catalog ready internally.
            this.initServiceCatalogs().catch((error) => {
              this.logger.error(
                `services: failed to init service catalogs after auth, ${error?.message}`
              );
            });
          }
        });

        if (this.webex.config?.services?.skipPreauthCatalogOnUnauthenticated === true) {
          // Skip the preauth catalog fetch (it will be collected manually
          // later), but still finalize `services.ready` so `webex.ready` is not
          // stalled while unauthenticated. No timeout is created here so there
          // is no stray timer or unhandled rejection.
          this.logger.info(
            'services: skipping preauth catalog collection while unauthenticated as per the config'
          );
          this._finalizeReady();
        } else {
          Promise.race([
            this.collectPreauthCatalog(email ? {email} : undefined),
            this._makeInitTimeout(),
          ])
            .catch((error) => {
              this.initFailed = true;
              this.logger.error(
                `services: failed to init initial services when no credentials available, ${error?.message}`
              );
            })
            .finally(() => this._finalizeReady());
        }
      }
    });
  },
});
/* eslint-enable no-underscore-dangle */

export default Services;
