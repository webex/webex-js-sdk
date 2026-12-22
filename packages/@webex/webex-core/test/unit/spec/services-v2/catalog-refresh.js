/*!
 * Copyright (c) 2026 Cisco Systems, Inc. See LICENSE file.
 */

import {assert} from '@webex/test-helper-chai';
import MockWebex from '@webex/test-helper-mock-webex';
import WebexCore, {config as coreConfig, ServicesV2} from '@webex/webex-core';
import sinon from 'sinon';

const EVENT = 'services:catalog-refreshed';
const CACHE_KEY = 'services.v2.u2cHostMap';

/**
 * @param {string} name Service name.
 * @param {string} id Cluster identifier.
 * @param {string} host Primary host.
 * @param {string} [alternate] Alternate host.
 * @returns {object} A complete service entry.
 */
function service(name, id, host, alternate) {
  return {
    id,
    serviceName: name,
    serviceUrls: [
      {baseUrl: `https://${host}/api/v1`, priority: 1},
      ...(alternate ? [{baseUrl: `https://${alternate}/api/v1`, priority: 2}] : []),
    ],
  };
}

/**
 * @param {string} [host] Identity service host.
 * @returns {object} A fresh limited catalog.
 */
function preauth(host = 'identity-new.example.com') {
  return {
    services: [service('identity', 'identity', host)],
    activeServices: {identity: 'identity'},
    timestamp: '200',
    orgId: 'org-one',
    format: 'U2CV2',
  };
}

/**
 * @param {string} [host] WDM service host.
 * @returns {object} A fresh postauth catalog.
 */
function postauth(host = 'wdm-new.example.com') {
  return {
    services: [service('wdm', 'wdm-new', host)],
    activeServices: {wdm: 'wdm-new'},
    timestamp: '201',
    orgId: 'org-one',
    format: 'U2CV2',
  };
}

describe('ServicesV2 coordinated catalog refresh', () => {
  let webex;
  let services;
  let catalog;
  let request;
  let storage;
  let cache;

  beforeEach(async () => {
    webex = new MockWebex({children: {services: ServicesV2}});
    services = webex.internal.services;
    catalog = services._getCatalog();
    webex.credentials.canAuthorize = true;
    webex.credentials.supertoken = {access_token: 'synthetic-user-token'};
    webex.credentials.getOrgId = sinon.stub().returns('org-one');
    webex.config.calling = {...webex.config.calling, cacheU2C: true};
    webex.config.services = {
      ...webex.config.services,
      discovery: {u2c: 'https://u2c.example.com/u2c/api/v1'},
      override: {custom: 'https://override.example.com/custom'},
      allowedDomains: ['example.com'],
    };
    webex.internal.newMetrics.callDiagnosticLatencies = {
      measureLatency: (operation) => operation(),
    };
    services.initConfig();
    await services.updateCatalog('preauth', preauth('identity-old.example.com'));
    const original = {
      ...postauth('wdm-old.example.com'),
      timestamp: '101',
      activeServices: {wdm: 'wdm-old', removed: 'removed-old'},
      services: [
        service('wdm', 'wdm-old', 'wdm-old.example.com', 'wdm-backup.example.com'),
        service('removed', 'removed-old', 'removed.example.com'),
      ],
    };
    await services.updateCatalog('postauth', original);
    catalog.isReady = true;
    cache = new Map();
    storage = {
      getItem: sinon.spy((key) => cache.get(key) || null),
      setItem: sinon.spy((key, value) => cache.set(key, value)),
      removeItem: sinon.spy((key) => cache.delete(key)),
    };
    sinon.stub(services, '_getLocalStorageSafe').returns(storage);
    await services._cacheCatalog('postauth', original);
    storage.setItem.resetHistory();
    request = sinon.stub(services, 'request');
    request.onFirstCall().resolves({statusCode: 200, body: preauth()});
    request.onSecondCall().resolves({statusCode: 200, body: postauth()});
  });

  afterEach(() => sinon.restore());

  it('shares one refresh promise and fetches limited then postauth once', async () => {
    const changed = sinon.spy();
    services.on('services:active-services-changed', changed);
    const first = services.refreshCatalog({reason: 'outage'});
    const second = services.refreshCatalog({reason: 'invalidation'});

    assert.strictEqual(first, second);
    const result = await first;
    assert.calledTwice(request);
    assert.equal(request.firstCall.args[0].resource, '/limited/catalog');
    assert.equal(request.secondCall.args[0].resource, '/catalog');
    assert.equal(request.firstCall.args[0].qs.orgId, 'org-one');
    request.args.forEach(([options]) => {
      assert.property(options.qs, '_');
      assert.notProperty(options.qs, 'timestamp');
    });
    assert.equal(result.reason, 'outage');
    assert.deepEqual(result.previousActiveServices, {
      identity: 'identity',
      wdm: 'wdm-old',
      removed: 'removed-old',
    });
    assert.deepEqual(result.activeServices, {identity: 'identity', wdm: 'wdm-new'});
    assert.equal(result.previousTimestamp, '101');
    assert.equal(result.timestamp, '201');
    assert.calledOnceWithExactly(changed, {
      reason: 'outage',
      previousActiveServices: result.previousActiveServices,
      activeServices: result.activeServices,
    });
  });

  it('keeps the full old snapshot readable until both requests finish', async () => {
    let finishPostauth;
    request.onSecondCall().returns(
      new Promise((resolve) => {
        finishPostauth = resolve;
      })
    );
    const oldServices = services._services;
    const oldActive = services._activeServices;
    const oldCache = cache.get(CACHE_KEY);
    const pending = services.refreshCatalog();

    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(services.get('identity'), 'https://identity-old.example.com/api/v1');
    assert.equal(services.get('wdm'), 'https://wdm-old.example.com/api/v1');
    assert.strictEqual(services._services, oldServices);
    assert.strictEqual(services._activeServices, oldActive);
    assert.equal(catalog.timestamp, '101');
    assert.equal(cache.get(CACHE_KEY), oldCache);
    finishPostauth({statusCode: 200, body: postauth()});
    await pending;
    assert.equal(services.get('identity'), 'https://identity-new.example.com/api/v1');
    assert.equal(services.get('wdm'), 'https://wdm-new.example.com/api/v1');
  });

  it('replaces stale services and active mappings and publishes a coherent snapshot', async () => {
    const observer = sinon.spy((result) => {
      assert.strictEqual(services._getCatalog(), catalog);
      assert.equal(services.get('wdm'), 'https://wdm-new.example.com/api/v1');
      assert.isUndefined(services.get('removed'));
      assert.isFalse(services.isValidHost('removed.example.com'));
      assert.equal(catalog.timestamp, result.timestamp);
      assert.deepEqual(services._activeServices, result.activeServices);
    });
    services.on(EVENT, observer);
    const result = await services.refreshCatalog({reason: 'outage'});
    assert.calledOnceWithExactly(observer, result);
    result.activeServices.wdm = 'mutated-by-consumer';
    assert.equal(services._activeServices.wdm, 'wdm-new');
  });

  it('preserves discovery, overrides, signin and allowed-domain configuration', async () => {
    await services.updateCatalog('signin', {
      services: [service('signin-only', 'signin-cluster', 'signin.example.com')],
      activeServices: {'signin-only': 'signin-cluster'},
      timestamp: '101',
    });
    const domains = [...catalog.getAllowedDomains()];
    await services.refreshCatalog();
    assert.equal(services.get('u2c', 'discovery'), 'https://u2c.example.com/u2c/api/v1');
    assert.equal(services.get('custom'), 'https://override.example.com/custom');
    assert.equal(services.get('signin-only', 'signin'), 'https://signin.example.com/api/v1');
    assert.equal(services.get('signin-only'), 'https://signin.example.com/api/v1');
    assert.equal(services._activeServices['signin-only'], 'signin-cluster');
    assert.deepEqual(catalog.getAllowedDomains(), domains);
  });

  it('resets failed hosts and writes both cache groups atomically', async () => {
    services.markFailedUrl('https://wdm-old.example.com/api/v1');
    assert.equal(services.get('wdm'), 'https://wdm-backup.example.com/api/v1');
    request.onSecondCall().resolves({statusCode: 200, body: postauth('wdm-old.example.com')});
    await services.refreshCatalog();
    assert.equal(services.get('wdm'), 'https://wdm-old.example.com/api/v1');
    assert.calledOnce(storage.setItem);
    const stored = JSON.parse(cache.get(CACHE_KEY));
    assert.equal(stored.preauth.hostMap.timestamp, '200');
    assert.deepEqual(stored.preauth.meta, {selectionType: 'orgId', selectionValue: 'org-one'});
    assert.equal(stored.postauth.timestamp, '201');
  });

  [0, 1].forEach((failedRequest) => {
    it(`preserves model, raw maps and cache when request ${failedRequest + 1} fails`, async () => {
      const error = Object.assign(new Error('Unavailable'), {statusCode: 503});
      request.onCall(failedRequest).rejects(error);
      const oldServices = services._services;
      const oldActive = services._activeServices;
      const oldCache = cache.get(CACHE_KEY);
      const observer = sinon.spy();
      services.on(EVENT, observer);
      await assert.isRejected(services.refreshCatalog(), 'Unavailable');
      assert.strictEqual(services._services, oldServices);
      assert.strictEqual(services._activeServices, oldActive);
      assert.equal(catalog.timestamp, '101');
      assert.equal(cache.get(CACHE_KEY), oldCache);
      assert.notCalled(storage.setItem);
      assert.notCalled(observer);
    });
  });

  [
    {statusCode: 204},
    {statusCode: 204, body: postauth()},
    {statusCode: 200},
    {statusCode: 200, body: {}},
    {statusCode: 200, body: {services: []}},
    {statusCode: 200, body: {services: [], timestamp: ''}},
  ].forEach((response, index) => {
    it(`rejects empty/204 response ${index} without changing the current catalog`, async () => {
      request.onSecondCall().resolves(response);
      const oldCache = cache.get(CACHE_KEY);
      await assert.isRejected(services.refreshCatalog(), 'catalog snapshot');
      assert.equal(services.get('wdm'), 'https://wdm-old.example.com/api/v1');
      assert.equal(catalog.timestamp, '101');
      assert.equal(cache.get(CACHE_KEY), oldCache);
    });
  });

  it('retains the old snapshot on malformed service data', async () => {
    const malformed = postauth();
    malformed.services[0].serviceUrls[0].baseUrl = 'invalid URL';
    request.onSecondCall().resolves({statusCode: 200, body: malformed});
    await assert.isRejected(services.refreshCatalog());
    assert.equal(services.get('identity'), 'https://identity-old.example.com/api/v1');
    assert.equal(services.get('wdm'), 'https://wdm-old.example.com/api/v1');
    assert.notCalled(storage.setItem);
  });

  it('releases the refresh flight after failure so a later caller can recover', async () => {
    request.onFirstCall().rejects(new Error('First request failed'));
    await assert.isRejected(services.refreshCatalog());
    request.resetBehavior();
    request.onCall(1).resolves({statusCode: 200, body: preauth()});
    request.onCall(2).resolves({statusCode: 200, body: postauth()});
    await services.refreshCatalog();
    assert.equal(services.get('wdm'), 'https://wdm-new.example.com/api/v1');
  });

  it('waits for an existing group collection before starting the refresh', async () => {
    let finishInitial;
    request.onFirstCall().returns(
      new Promise((resolve) => {
        finishInitial = resolve;
      })
    );
    request.onSecondCall().resolves({statusCode: 200, body: preauth()});
    request.onThirdCall().resolves({statusCode: 200, body: postauth()});
    const initial = services.collectPreauthCatalog({orgId: 'org-one'});
    const refreshing = services.refreshCatalog();
    assert.calledOnce(request);
    finishInitial({statusCode: 200, body: preauth('initial.example.com')});
    await initial;
    await refreshing;
    assert.calledThrice(request);
    assert.equal(services.get('identity'), 'https://identity-new.example.com/api/v1');
  });

  it('rejects a response after logout or credential replacement', async () => {
    let finishPreauth;
    request.onFirstCall().returns(
      new Promise((resolve) => {
        finishPreauth = resolve;
      })
    );
    const pending = assert.isRejected(services.refreshCatalog(), 'superseded');
    await new Promise((resolve) => setImmediate(resolve));
    webex.credentials.supertoken = {access_token: 'synthetic-another-user'};
    finishPreauth({statusCode: 200, body: preauth()});
    await pending;
    assert.calledOnce(request);
    assert.equal(services.get('wdm'), 'https://wdm-old.example.com/api/v1');
    assert.notCalled(storage.setItem);
  });

  it('invalidates pending refresh work when the cache lifecycle is cleared', async () => {
    let finishPreauth;
    request.onFirstCall().returns(
      new Promise((resolve) => {
        finishPreauth = resolve;
      })
    );
    const pending = assert.isRejected(services.refreshCatalog(), 'superseded');
    await new Promise((resolve) => setImmediate(resolve));
    await services.clearCatalogCache();
    finishPreauth({statusCode: 200, body: preauth()});
    await pending;
    assert.equal(services.get('wdm'), 'https://wdm-old.example.com/api/v1');
    assert.isFalse(cache.has(CACHE_KEY));
  });

  ['preauth', 'postauth'].forEach((stage, index) => {
    it(`commits after OAuth token rotation during ${stage}`, async () => {
      const token = webex.credentials.supertoken;
      const response = index === 0 ? preauth() : postauth();
      request.onCall(index).callsFake(async () => {
        webex.credentials.supertoken = {access_token: 'rotated-user-token', previousToken: token};

        return {statusCode: 200, body: response};
      });

      await services.refreshCatalog();
      assert.equal(services.get('wdm'), 'https://wdm-new.example.com/api/v1');
      assert.calledOnce(storage.setItem);
    });
  });

  [
    {name: 'the same JWT user and organization', user: 'user-one', org: 'org-one', same: true},
    {name: 'another JWT user in the same organization', user: 'user-two', org: 'org-one'},
    {name: 'the same JWT user in another organization', user: 'user-one', org: 'org-two'},
  ].forEach(({name, user, org, same}) => {
    it(`validates refresh and queued catalog work after token replacement for ${name}`, async () => {
      webex.credentials.extractUserIdFromToken = sinon.stub();
      webex.credentials.extractUserIdFromToken.withArgs('synthetic-user-token').returns('user-one');
      webex.credentials.extractUserIdFromToken.withArgs('rotated-jwt-token').returns(user);
      let finishPostauth;
      request.onSecondCall().returns(
        new Promise((resolve) => {
          finishPostauth = resolve;
        })
      );
      request.onThirdCall().resolves({
        statusCode: 200,
        body: {...preauth('identity-queued.example.com'), timestamp: '202'},
      });

      const refresh = services.refreshCatalog();
      await new Promise((resolve) => setImmediate(resolve));
      const queued = services.collectPreauthCatalog({orgId: 'org-one'});
      const pending = Promise.all(
        [refresh, queued].map((operation) =>
          operation.then(
            () => 'completed',
            (error) => error.message
          )
        )
      );

      assert.calledTwice(request);
      webex.credentials.supertoken = {access_token: 'rotated-jwt-token'};
      webex.credentials.getOrgId.returns(org);
      finishPostauth({statusCode: 200, body: postauth()});

      const [refreshResult, queuedResult] = await pending;
      if (same) {
        assert.equal(refreshResult, 'completed');
        assert.equal(queuedResult, 'completed');
        assert.calledThrice(request);
        assert.equal(services.get('identity'), 'https://identity-queued.example.com/api/v1');
        assert.equal(services.get('wdm'), 'https://wdm-new.example.com/api/v1');
      } else {
        assert.calledTwice(request);
        assert.include(refreshResult, 'superseded');
        assert.include(queuedResult, 'superseded');
        assert.equal(services.get('identity'), 'https://identity-old.example.com/api/v1');
        assert.equal(services.get('wdm'), 'https://wdm-old.example.com/api/v1');
        assert.notCalled(storage.setItem);
      }
    });
  });

  it('cancels scheduled refreshes and rejects queued catalog updates on Webex logout', async () => {
    const clock = sinon.useFakeTimers();
    const scheduled = sinon.spy();
    let finishPostauth;

    request.onSecondCall().returns(
      new Promise((resolve) => {
        finishPostauth = resolve;
      })
    );
    request.onThirdCall().resolves({statusCode: 200, body: preauth('identity-stale.example.com')});
    // Exercise the hook registered by Services v2 through the real logout implementation.
    webex.config.onBeforeLogout = coreConfig.onBeforeLogout.filter(({plugin}) => plugin === 'services');
    webex.credentials.invalidate = sinon.stub().resolves();
    services._catalogRefreshScheduler.schedule(scheduled, {reason: 'invalidation', baseDelay: 100});
    const pending = services.refreshCatalog().then(
      () => 'committed',
      (error) => error.message
    );

    try {
      await clock.tickAsync(0);
      const queuedUpdate = services.collectPreauthCatalog({orgId: 'org-one'}).then(
        () => 'collected',
        (error) => error.message
      );
      assert.calledTwice(request);
      await Reflect.apply(WebexCore.prototype.logout, webex, []);
      finishPostauth({statusCode: 200, body: postauth()});
      const result = await pending;
      const queuedResult = await queuedUpdate;

      await clock.tickAsync(61000);
      assert.notCalled(scheduled);
      assert.include(result, 'superseded');
      assert.calledTwice(request);
      assert.include(queuedResult, 'superseded');
      assert.equal(services.get('identity'), 'https://identity-old.example.com/api/v1');
      assert.isFalse(cache.has(CACHE_KEY));
    } finally {
      services._catalogRefreshScheduler.cancel();
      clock.restore();
    }
  });

  it('restores refreshed assignments and retained sign-in routing from the warm cache', async () => {
    const signin = {
      ...preauth(),
      services: [
        service('idbroker', 'old-idbroker', 'signin.example.com'),
        service('signin-only', 'signin-cluster', 'signin-only.example.com'),
      ],
      activeServices: {idbroker: 'old-idbroker', 'signin-only': 'signin-cluster'},
    };
    const limited = preauth();

    limited.services.push(service('idbroker', 'new-idbroker', 'refreshed.example.com'));
    limited.activeServices.idbroker = 'new-idbroker';
    await services.updateCatalog('signin', signin);
    await services._cacheCatalog('signin', signin);
    request.onFirstCall().resolves({statusCode: 200, body: limited});
    await services.refreshCatalog();
    const warmWebex = new MockWebex({children: {services: ServicesV2}});
    const warmServices = warmWebex.internal.services;

    warmWebex.config.calling = webex.config.calling;
    warmWebex.config.services = webex.config.services;
    warmWebex.credentials.canAuthorize = true;
    warmWebex.credentials.getOrgId = webex.credentials.getOrgId;
    warmServices.initConfig();
    sinon.stub(warmServices, '_getLocalStorageSafe').returns(storage);
    assert.isTrue(await warmServices._loadCatalogFromCache());
    assert.equal(warmServices.get('idbroker'), 'https://refreshed.example.com/api/v1');
    assert.equal(warmServices.get('signin-only'), 'https://signin-only.example.com/api/v1');
    assert.deepEqual(
      warmServices.getServiceFromClusterId({clusterId: 'old-idbroker', serviceGroup: 'signin'}),
      {name: 'idbroker', url: 'https://signin.example.com/api/v1'}
    );
  });

  it('does not convert a committed refresh into a failure when an observer throws', async () => {
    services.on(EVENT, () => {
      throw new Error('Observer failed');
    });
    await services.refreshCatalog();
    assert.equal(services.get('wdm'), 'https://wdm-new.example.com/api/v1');
  });

  it('invalidates stale persisted data if the new cache cannot be written', async () => {
    storage.setItem = sinon.stub().throws(new Error('Storage quota exceeded'));
    await services.refreshCatalog();
    assert.isFalse(cache.has(CACHE_KEY));
    assert.equal(services.get('wdm'), 'https://wdm-new.example.com/api/v1');
  });
  it('serializes a new single-group update behind an in-flight full refresh', async () => {
    let finishPreauth;
    request.onFirstCall().returns(
      new Promise((resolve) => {
        finishPreauth = resolve;
      })
    );
    request.onThirdCall().resolves({statusCode: 200, body: postauth('wdm-latest.example.com')});
    const refreshing = services.refreshCatalog();
    const updating = services.updateServices();
    await new Promise((resolve) => setImmediate(resolve));
    assert.calledOnce(request);
    finishPreauth({statusCode: 200, body: preauth()});
    await refreshing;
    await updating;
    assert.calledThrice(request);
    assert.equal(services.get('wdm'), 'https://wdm-latest.example.com/api/v1');
  });

  it('notifies existing catalog waiters only after the derived routing maps commit', async () => {
    catalog.status.postauth.ready = false;
    let observedUrl;
    const waiting = catalog.waitForCatalog('postauth').then(() => {
      observedUrl = services.get('wdm');
    });
    await services.refreshCatalog();
    await waiting;
    assert.equal(observedUrl, 'https://wdm-new.example.com/api/v1');
  });

  it('does not let a superseded refresh clear the newer refresh flight', async () => {
    let finishOld;
    let finishNew;
    request.onFirstCall().returns(
      new Promise((resolve) => {
        finishOld = resolve;
      })
    );
    request.onSecondCall().returns(
      new Promise((resolve) => {
        finishNew = resolve;
      })
    );
    request.onThirdCall().resolves({statusCode: 200, body: postauth()});
    const old = assert.isRejected(services.refreshCatalog(), 'superseded');
    await new Promise((resolve) => setImmediate(resolve));
    await services.clearCatalogCache();
    const current = services.refreshCatalog();
    await new Promise((resolve) => setImmediate(resolve));
    finishOld({statusCode: 200, body: preauth()});
    await old;
    assert.strictEqual(services.refreshCatalog(), current);
    finishNew({statusCode: 200, body: preauth()});
    await current;
    assert.calledThrice(request);
    assert.equal(services.get('wdm'), 'https://wdm-new.example.com/api/v1');
  });

  it('accepts an explicit empty service list as a replacement rather than keeping removed entries', async () => {
    request
      .onSecondCall()
      .resolves({statusCode: 200, body: {...postauth(), services: [], activeServices: {}}});
    await services.refreshCatalog();
    assert.isUndefined(services.get('wdm'));
    assert.isUndefined(services.get('removed'));
    assert.equal(services.get('identity'), 'https://identity-new.example.com/api/v1');
  });

  it('logs the scheduled reason, attempt, base delay and chosen jitter for future recovery owners', () => {
    const observed = sinon.spy();
    services.on('services:catalog-refresh-scheduled', observed);
    const record = services._catalogRefreshScheduler.schedule(() => {}, {
      reason: 'outage',
      attempt: 2,
      baseDelay: 240000,
    });
    services._catalogRefreshScheduler.cancel();
    assert.calledWith(services.logger.info, 'services: catalog refresh scheduled', record);
    assert.calledOnceWithExactly(observed, record);
    assert.isAtMost(record.delay, 300000);
    assert.equal(record.delay, record.baseDelay + record.jitter);
  });

  it('rejects unauthenticated refresh without fetching or changing the current catalog', async () => {
    webex.credentials.canAuthorize = false;
    await assert.isRejected(services.refreshCatalog(), 'requires user authorization');
    assert.notCalled(request);
    assert.equal(services.get('wdm'), 'https://wdm-old.example.com/api/v1');
  });
  it('rejects a postauth snapshot without an active-assignment map', async () => {
    const malformed = {...postauth(), activeServices: undefined};
    request.onSecondCall().resolves({statusCode: 200, body: malformed});
    await assert.isRejected(services.refreshCatalog(), 'active service assignments');
    assert.equal(services.get('wdm'), 'https://wdm-old.example.com/api/v1');
    assert.notCalled(storage.setItem);
  });

  it('normalizes a numeric server timestamp before publishing the snapshot', async () => {
    request.onSecondCall().resolves({statusCode: 200, body: {...postauth(), timestamp: 201}});
    const result = await services.refreshCatalog();
    assert.strictEqual(result.timestamp, '201');
    assert.strictEqual(catalog.timestamp, '201');
  });
  it('does not overwrite an active assignment changed while refresh was fetching', async () => {
    catalog.updateServiceGroups(
      'postauth',
      [
        ...catalog.serviceGroups.postauth,
        services._formatHostMapEntry(service('wdm', 'wdm-other', 'wdm-other.example.com')),
      ],
      '101'
    );
    let finishPreauth;
    request.onFirstCall().returns(
      new Promise((resolve) => {
        finishPreauth = resolve;
      })
    );
    const pending = assert.isRejected(services.refreshCatalog(), 'superseded');
    await new Promise((resolve) => setImmediate(resolve));
    await services.switchActiveClusterIds({wdm: 'wdm-other'});
    finishPreauth({statusCode: 200, body: preauth()});
    await pending;
    assert.equal(services.get('wdm'), 'https://wdm-other.example.com/api/v1');
    assert.notCalled(storage.setItem);
  });
  ['preauth', 'postauth'].forEach((group) => {
    it(`lets a refreshed ${group} assignment supersede a retained signin mapping`, async () => {
      await services.updateCatalog('signin', {
        services: [service('idbroker', 'signin-cluster', 'signin.example.com')],
        activeServices: {idbroker: 'signin-cluster'},
        timestamp: '101',
      });
      const snapshot = group === 'preauth' ? preauth() : postauth();
      snapshot.services.push(service('idbroker', 'new-signin-cluster', 'signin-new.example.com'));
      snapshot.activeServices.idbroker = 'new-signin-cluster';
      request.onCall(group === 'preauth' ? 0 : 1).resolves({statusCode: 200, body: snapshot});

      await services.refreshCatalog();

      assert.equal(services.get('idbroker'), 'https://signin-new.example.com/api/v1');
      assert.equal(services._activeServices.idbroker, 'new-signin-cluster');
    });
  });

  [
    {
      name: 'a null preauth assignment',
      change: (limited) => {
        limited.activeServices.identity = null;
      },
    },
    {
      name: 'a numeric preauth assignment',
      change: (limited) => {
        limited.activeServices.identity = 42;
      },
    },
    {
      name: 'an empty selected cluster ID',
      change: (limited, full) => {
        full.activeServices.wdm = '';
      },
    },
    {
      name: 'a selected service with only disabled hosts',
      change: (limited, full) => {
        full.services[0].serviceUrls[0].priority = 0;
      },
    },
    {
      name: 'a selected service without hosts',
      change: (limited, full) => {
        full.services[0].serviceUrls = [];
      },
    },
    {
      name: 'a selected cluster absent from the combined catalog',
      change: (limited, full) => {
        full.activeServices.wdm = 'missing-cluster';
      },
    },
    {
      name: 'a cluster belonging to a different service',
      change: (limited, full) => {
        full.activeServices.wdm = 'identity';
      },
    },
  ].forEach(({name, change}) => {
    it(`rejects ${name} without changing routing or cache`, async () => {
      services.markFailedUrl('https://wdm-old.example.com/api/v1');
      const previousRoute = services.get('wdm');
      const previousActive = {...services._activeServices};
      const previousGroups = catalog.serviceGroups;
      const previousCache = [...cache];
      const refreshed = sinon.spy();
      services.on(EVENT, refreshed);
      const limited = preauth();
      const full = postauth();
      change(limited, full);
      request.onFirstCall().resolves({statusCode: 200, body: limited});
      request.onSecondCall().resolves({statusCode: 200, body: full});

      await assert.isRejected(services.refreshCatalog());

      assert.equal(services.get('identity'), 'https://identity-old.example.com/api/v1');
      assert.equal(services.get('wdm'), previousRoute);
      assert.deepEqual(services._activeServices, previousActive);
      assert.strictEqual(catalog.serviceGroups, previousGroups);
      assert.equal(catalog.timestamp, '101');
      assert.deepEqual([...cache], previousCache);
      assert.notCalled(storage.setItem);
      assert.notCalled(refreshed);
    });
  });

  it('validates the effective assignment after postauth supersedes preauth', async () => {
    const limited = preauth();
    limited.activeServices.identity = null;
    const full = postauth();
    full.services.push(service('identity', 'identity-postauth', 'identity-postauth.example.com'));
    full.activeServices.identity = 'identity-postauth';
    request.onFirstCall().resolves({statusCode: 200, body: limited});
    request.onSecondCall().resolves({statusCode: 200, body: full});

    await services.refreshCatalog();

    assert.equal(services.get('identity'), 'https://identity-postauth.example.com/api/v1');
  });

  it('resolves assignments against both staged groups', async () => {
    const limited = preauth();
    limited.activeServices.wdm = 'wdm-new';
    const full = postauth();
    full.activeServices = {};
    request.onFirstCall().resolves({statusCode: 200, body: limited});
    request.onSecondCall().resolves({statusCode: 200, body: full});

    await services.refreshCatalog();

    assert.equal(services.get('wdm'), 'https://wdm-new.example.com/api/v1');
  });

  it('keeps a usable host alongside disabled hosts', async () => {
    const full = postauth();
    full.services[0].serviceUrls.push({
      baseUrl: 'https://disabled.example.com/api/v1',
      priority: 0,
    });
    request.onSecondCall().resolves({statusCode: 200, body: full});

    await services.refreshCatalog();

    assert.equal(services.get('wdm'), 'https://wdm-new.example.com/api/v1');
  });

  it('preserves postauth route precedence over a disabled preauth entry', async () => {
    const limited = preauth();
    limited.services.push({
      ...service('wdm', 'wdm-new', 'disabled.example.com'),
      serviceUrls: [{baseUrl: 'https://disabled.example.com/api/v1', priority: 0}],
    });
    limited.activeServices.wdm = 'wdm-new';
    request.onFirstCall().resolves({statusCode: 200, body: limited});

    await services.refreshCatalog();

    assert.equal(services.get('wdm'), 'https://wdm-new.example.com/api/v1');
  });

  it('uses a full refresh for the postauth step of an overlapping initialization', async () => {
    let finishInitialPreauth;
    request.onFirstCall().callsFake(
      () =>
        new Promise((resolve) => {
          finishInitialPreauth = resolve;
        })
    );
    request.onSecondCall().resolves({statusCode: 200, body: preauth()});
    request.onThirdCall().resolves({statusCode: 200, body: postauth()});
    request.onCall(3).resolves({statusCode: 200, body: postauth('wdm-stale.example.com')});

    const initializing = services.initServiceCatalogs();
    await new Promise((resolve) => setTimeout(resolve, 0));
    assert.calledOnce(request);
    const refreshing = services.refreshCatalog();
    finishInitialPreauth({statusCode: 200, body: preauth('identity-old.example.com')});
    await Promise.all([initializing, refreshing]);

    assert.equal(services.get('wdm'), 'https://wdm-new.example.com/api/v1');
    assert.notInclude(cache.get(CACHE_KEY), 'wdm-stale.example.com');
    assert.calledThrice(request);
    assert.property(request.thirdCall.args[0].qs, '_');
  });

  [
    {
      name: 'initialization before preauth starts',
      collect: (instance) => instance.initServiceCatalogs(),
    },
    {
      name: 'a postauth readiness waiter',
      collect: (instance) => instance.waitForCatalog('postauth'),
    },
  ].forEach(({name, collect}) => {
    it(`shares a successful full refresh with ${name}`, async () => {
      catalog.status.postauth.ready = false;
      request.onThirdCall().resolves({statusCode: 200, body: postauth('wdm-stale.example.com')});
      request.onCall(3).resolves({statusCode: 200, body: postauth('wdm-stale.example.com')});

      const refreshing = services.refreshCatalog();
      await Promise.all([refreshing, collect(services)]);

      assert.equal(services.get('wdm'), 'https://wdm-new.example.com/api/v1');
      assert.notInclude(cache.get(CACHE_KEY), 'wdm-stale.example.com');
      assert.calledTwice(request);
    });
  });

  it('still collects postauth for a readiness waiter when the refresh fails', async () => {
    catalog.status.postauth.ready = false;
    request.onFirstCall().rejects(new Error('Refresh unavailable'));
    const refreshing = assert.isRejected(services.refreshCatalog(), 'Refresh unavailable');
    const waiting = services.waitForCatalog('postauth');
    await Promise.all([refreshing, waiting]);

    assert.equal(services.get('wdm'), 'https://wdm-new.example.com/api/v1');
    assert.calledTwice(request);
    assert.notProperty(request.secondCall.args[0].qs, '_');
  });
});
