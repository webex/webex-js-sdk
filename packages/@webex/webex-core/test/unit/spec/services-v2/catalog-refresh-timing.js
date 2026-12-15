/*!
 * Copyright (c) 2026 Cisco Systems, Inc. See LICENSE file.
 */

import {assert} from '@webex/test-helper-chai';
import sinon from 'sinon';
import {
  catalogRefreshBackoff,
  createCatalogRefreshScheduler,
} from '@webex/webex-core/dist/lib/services-v2/resilience';

describe('SE-502 catalog refresh timing', () => {
  let clock;
  beforeEach(() => {
    clock = sinon.useFakeTimers({now: 1000});
  });
  afterEach(() => sinon.restore());

  [0, 0.5, 1].forEach((sample) => {
    it(`records and applies the selected jitter for sample ${sample}`, async () => {
      const observed = sinon.spy();
      const refresh = sinon.spy();
      const scheduler = createCatalogRefreshScheduler({
        random: () => sample,
        now: () => clock.now,
        onSchedule: observed,
      });
      const scheduled = scheduler.schedule(refresh, {
        reason: 'outage',
        attempt: 0,
        baseDelay: catalogRefreshBackoff(0),
      });
      const jitter = Math.min(Math.floor(sample * 60001), 60000);
      assert.deepEqual(scheduled, {
        reason: 'outage',
        attempt: 0,
        baseDelay: 60000,
        jitter,
        delay: 60000 + jitter,
        scheduledAt: 1000,
        dueAt: 61000 + jitter,
      });
      assert.calledOnceWithExactly(observed, scheduled);
      await clock.tickAsync(scheduled.delay - 1);
      assert.notCalled(refresh);
      await clock.tickAsync(1);
      assert.calledOnce(refresh);
    });
  });

  it('supports the invalidation delay without an outage base delay', async () => {
    const refresh = sinon.spy();
    const scheduler = createCatalogRefreshScheduler({random: () => 0.5});
    const scheduled = scheduler.schedule(refresh, {reason: 'invalidation'});
    assert.equal(scheduled.delay, 30000);
    await clock.tickAsync(scheduled.delay);
    assert.calledOnce(refresh);
  });

  it('uses the active clock when the scheduler was created before fake timers', async () => {
    clock.restore();
    const scheduler = createCatalogRefreshScheduler({random: () => 0});
    const refresh = sinon.spy();

    clock = sinon.useFakeTimers({now: 1000});
    try {
      const schedule = scheduler.schedule(refresh, {reason: 'invalidation', baseDelay: 300});

      await clock.tickAsync(300);
      assert.calledOnce(refresh);
      assert.equal(schedule.scheduledAt, 1000);
    } finally {
      scheduler.cancel();
    }
  });

  it('caps progressive waits at five minutes while retaining jitter at the cap', () => {
    assert.deepEqual(
      [0, 1, 2, 3, 10].map(catalogRefreshBackoff),
      [60000, 120000, 240000, 240000, 240000]
    );
    const samples = [0, 0.5, 1];
    const scheduler = createCatalogRefreshScheduler({random: () => samples.shift()});
    const delays = [0, 1, 2].map(
      () => scheduler.schedule(() => {}, {reason: 'outage', baseDelay: 300000}).delay
    );
    assert.deepEqual(delays, [240000, 270000, 300000]);
    scheduler.cancel();
  });

  it('cancels pending work and replaces an earlier schedule without duplicates', async () => {
    const first = sinon.spy();
    const second = sinon.spy();
    const scheduler = createCatalogRefreshScheduler({random: () => 0});
    scheduler.schedule(first, {reason: 'outage', baseDelay: 60000});
    scheduler.schedule(second, {reason: 'invalidation', baseDelay: 1000});
    await clock.tickAsync(1000);
    assert.notCalled(first);
    assert.calledOnce(second);
    scheduler.schedule(first, {reason: 'outage', baseDelay: 60000});
    scheduler.cancel();
    await clock.tickAsync(300000);
    assert.notCalled(first);
  });

  [-1, Number.NaN, 2].forEach((sample) => {
    it(`rejects an invalid random sample ${sample}`, () => {
      const scheduler = createCatalogRefreshScheduler({random: () => sample});
      assert.throws(() => scheduler.schedule(() => {}, {reason: 'outage'}), 'random sample');
    });
  });
});
