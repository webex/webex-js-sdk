/*!
 * Copyright (c) 2026 Cisco Systems, Inc. See LICENSE file.
 */
import {assert} from '@webex/test-helper-chai';
import MockWebex from '@webex/test-helper-mock-webex';
import WebexCore, {config as coreConfig, ServicesV2} from '@webex/webex-core';
import sinon from 'sinon';
import {createCatalogRefreshScheduler} from '@webex/webex-core/dist/lib/services-v2/resilience';

describe('SE-502 catalog invalidation', () => {
  let clock;
  let webex;
  let services;
  let refresh;
  let sample;
  beforeEach(() => {
    clock = sinon.useFakeTimers();
    sample = 0.5;
    webex = new MockWebex({children: {services: ServicesV2}});
    services = webex.internal.services;
    webex.credentials.canAuthorize = true;
    services._getCatalog().timestamp = '100';
    services._catalogRefreshScheduler = createCatalogRefreshScheduler({
      random: () => sample,
      onSchedule: (record) => services.trigger('services:catalog-refresh-scheduled', record),
    });
    refresh = sinon.stub(services, 'refreshCatalog').callsFake(async () => {
      services._getCatalog().timestamp = '200';
    });
  });
  afterEach(() => {
    services.clearCatalogCache();
    sinon.restore();
  });

  [
    undefined,
    null,
    '',
    ' ',
    'oops',
    '-1',
    '1.5',
    '1e3',
    '0xFF',
    'Infinity',
    '9007199254740992',
    201,
    {},
    '99',
    '100',
  ].forEach((timestamp) => {
    it(`ignores invalid or current timestamp ${JSON.stringify(timestamp)}`, async () => {
      await services.invalidateCache(timestamp);
      await clock.tickAsync(60000);
      assert.notCalled(refresh);
    });
  });

  [0, 0.5, 1].forEach((random) => {
    it(`applies the selected initial jitter ${random}`, async () => {
      sample = random;
      const scheduled = sinon.spy();
      services.on('services:catalog-refresh-scheduled', scheduled);
      await services.invalidateCache('101');
      const {delay} = scheduled.firstCall.args[0];
      assert.equal(delay, Math.min(Math.floor(random * 60001), 60000));
      assert.notCalled(refresh);
      if (delay) await clock.tickAsync(delay - 1);
      assert.notCalled(refresh);
      await clock.tickAsync(1);
      assert.calledOnceWithExactly(refresh, {reason: 'invalidation'});
    });
  });

  it('coalesces notifications while waiting and fetching, then uses the committed timestamp', async () => {
    let finish;
    refresh.callsFake(
      () =>
        new Promise((resolve) => {
          finish = () => {
            services._getCatalog().timestamp = '200';
            resolve();
          };
        })
    );
    await services.invalidateCache('101');
    await services.invalidateCache('150');
    await clock.tickAsync(30000);
    await services.invalidateCache('180');
    await clock.tickAsync(30000);
    assert.calledOnce(refresh);
    finish();
    await clock.tickAsync(0);
    await services.invalidateCache('200');
    await clock.tickAsync(60000);
    assert.calledOnce(refresh);
    await services.invalidateCache('201');
    await clock.tickAsync(30000);
    assert.calledTwice(refresh);
    finish();
    await clock.tickAsync(0);
  });

  it('retries failures with progressive bounded delays and stops after success', async () => {
    sample = 1;
    refresh.rejects(new Error('network unavailable'));
    const scheduled = sinon.spy();
    services.on('services:catalog-refresh-scheduled', scheduled);
    await services.invalidateCache('101');
    for (const delay of [60000, 120000, 180000, 300000, 300000]) {
      // eslint-disable-next-line no-await-in-loop -- Recovery attempts must advance sequentially.
      await clock.tickAsync(delay);
    }
    assert.equal(refresh.callCount, 5);
    assert.deepEqual(
      scheduled.args.map(([r]) => r.delay),
      [60000, 120000, 180000, 300000, 300000, 300000]
    );
    refresh.callsFake(async () => {
      services._getCatalog().timestamp = '200';
    });
    await clock.tickAsync(300000);
    await clock.tickAsync(900000);
    assert.equal(refresh.callCount, 6);
    assert.isUndefined(services._catalogInvalidationCycle);
  });

  it('does not refresh without user authorization', async () => {
    webex.credentials.canAuthorize = false;
    await services.invalidateCache('101');
    await clock.tickAsync(60000);
    assert.notCalled(refresh);
  });

  it('cancels a waiting notification when the cache lifecycle ends', async () => {
    await services.invalidateCache('101');
    await services.clearCatalogCache();
    await clock.tickAsync(300000);
    assert.notCalled(refresh);
  });

  it('cancels a pending invalidation on logout before a new user authorizes', async () => {
    webex.config.onBeforeLogout = coreConfig.onBeforeLogout.filter(({plugin}) => plugin === 'services');
    webex.credentials.invalidate = sinon.stub().callsFake(async () => {
      webex.credentials.canAuthorize = false;
    });

    await services.invalidateCache('101');
    await Reflect.apply(WebexCore.prototype.logout, webex, []);
    webex.credentials.canAuthorize = true;
    await clock.tickAsync(30000);
    assert.notCalled(refresh);

    await services.invalidateCache('102');
    await clock.tickAsync(30000);
    assert.calledOnceWithExactly(refresh, {reason: 'invalidation'});
  });

  it('does not let a late failed cycle replace a new lifecycle timer', async () => {
    let reject;
    refresh.onFirstCall().returns(
      new Promise((resolve, fail) => {
        reject = fail;
      })
    );
    await services.invalidateCache('101');
    await clock.tickAsync(30000);
    await services.clearCatalogCache();
    await services.invalidateCache('102');
    reject(new Error('late failure'));
    await clock.tickAsync(30000);
    assert.calledTwice(refresh);
    assert.isUndefined(services._catalogInvalidationCycle);
  });

  it('stops retries if credentials are removed while fetching', async () => {
    refresh.callsFake(async () => {
      webex.credentials.canAuthorize = false;
      throw new Error('signed out');
    });
    await services.invalidateCache('101');
    await clock.tickAsync(900000);
    assert.calledOnce(refresh);
  });

  it('publishes consistent assignment changes for direct cluster updates', async () => {
    await services.updateCatalog('postauth', {
      services: ['a', 'b'].map((id) => ({
        id,
        serviceName: 'wdm',
        serviceUrls: [{baseUrl: `https://${id}.example.com`, priority: 1}],
      })),
      activeServices: {wdm: 'a'},
      timestamp: '100',
    });
    const changed = sinon.spy();
    services.on('services:active-services-changed', changed);
    await services.switchActiveClusterIds({wdm: 'b'});
    await services.switchActiveClusterIds({wdm: 'b'});
    assert.calledOnceWithExactly(changed, {
      reason: 'cluster-status',
      previousActiveServices: {wdm: 'a'},
      activeServices: {wdm: 'b'},
    });
  });

  [undefined, null, {wdm: 42}, []].forEach((assignments) => {
    it(`rejects malformed cluster assignments ${JSON.stringify(assignments)}`, async () => {
      await assert.isRejected(
        services.switchActiveClusterIds(assignments),
        'Invalid active cluster'
      );
      assert.notCalled(refresh);
    });
  });
});
