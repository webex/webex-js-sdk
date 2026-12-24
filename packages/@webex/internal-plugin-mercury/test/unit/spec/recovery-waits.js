/*!
 * Copyright (c) 2026 Cisco Systems, Inc. See LICENSE file.
 */
import {assert} from '@webex/test-helper-chai';
import sinon from 'sinon';
import {
  abortable,
  createRecoveryBackoff,
  retryAfterDelay,
  waitForRecovery,
} from '../../../dist/recovery';

const TIMER_LIMIT = 2147483647;

describe('Mercury recovery helpers', () => {
  it('uses the backoff strategy default when no maximum is configured', () => {
    const strategy = createRecoveryBackoff({backoffTimeReset: 100});

    assert.isAtLeast(strategy.next(), 100);
    assert.isAtMost(strategy.next(), strategy.getMaxDelay());
  });

  it('observes an operation rejection even when its signal is already aborted', async () => {
    const controller = new AbortController();
    const rejectOperation = sinon.spy((_, reject) => reject(new Error('Operation rejected')));

    controller.abort();
    const error = await abortable({then: rejectOperation}, controller.signal).catch(
      (reason) => reason
    );

    assert.calledOnce(rejectOperation);
    assert.strictEqual(error.name, 'AbortError');
  });
});

describe('Mercury recovery wait deadlines', () => {
  let clock;

  beforeEach(() => {
    clock = sinon.useFakeTimers({now: Date.UTC(2026, 11, 11)});
  });

  afterEach(() => clock.restore());

  [
    {name: 'the platform timer limit', getDelay: () => TIMER_LIMIT},
    {
      name: 'a numeric Retry-After beyond the timer limit',
      getDelay: () => retryAfterDelay({headers: {'retry-after': '2147484'}}),
    },
    {
      name: 'an HTTP-date Retry-After beyond the timer limit',
      getDelay: () =>
        retryAfterDelay({
          headers: {'Retry-After': new Date(Date.now() + TIMER_LIMIT + 60000).toUTCString()},
        }),
    },
    {name: 'more than two timer intervals', getDelay: () => TIMER_LIMIT * 2 + 1234},
  ].forEach(({name, getDelay}) => {
    it(`preserves the full deadline for ${name}`, async () => {
      const controller = new AbortController();
      const resolved = sinon.spy();
      const delay = getDelay();
      const waiting = waitForRecovery(delay, controller.signal).then(resolved);

      await clock.tickAsync(1);
      assert.notCalled(resolved);
      await clock.tickAsync(delay - 2);
      assert.notCalled(resolved);
      await clock.tickAsync(1);
      await waiting;
      assert.calledOnce(resolved);
      assert.equal(clock.countTimers(), 0);
    });
  });

  it('cancels a long wait after its first timer interval without leaving a timer', async () => {
    const controller = new AbortController();
    let outcome;
    const waiting = waitForRecovery(TIMER_LIMIT * 2, controller.signal).then(
      () => {
        outcome = 'resolved';
      },
      (error) => {
        outcome = error.name;
      }
    );

    await clock.tickAsync(TIMER_LIMIT);
    controller.abort();
    await waiting;
    assert.equal(outcome, 'AbortError');
    assert.equal(clock.countTimers(), 0);
    await clock.tickAsync(TIMER_LIMIT);
    assert.equal(clock.countTimers(), 0);
  });

  it('rejects an already cancelled wait without scheduling a timer', async () => {
    const controller = new AbortController();
    controller.abort();

    await assert.isRejected(waitForRecovery(TIMER_LIMIT * 2, controller.signal), 'Aborted');
    assert.equal(clock.countTimers(), 0);
  });

  it('preserves short wait timing', async () => {
    const resolved = sinon.spy();
    const waiting = waitForRecovery(100, new AbortController().signal).then(resolved);
    await clock.tickAsync(99);
    assert.notCalled(resolved);
    await clock.tickAsync(1);
    await waiting;
    assert.calledOnce(resolved);
  });
});
