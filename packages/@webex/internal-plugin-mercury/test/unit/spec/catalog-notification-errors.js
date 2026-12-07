/*!
 * Copyright (c) 2026 Cisco Systems, Inc. See LICENSE file.
 */
import Mercury from '@webex/internal-plugin-mercury';
import {assert} from '@webex/test-helper-chai';
import MockWebex from '@webex/test-helper-mock-webex';
import sinon from 'sinon';

describe('Mercury catalog notification failures', () => {
  afterEach(() => sinon.restore());
  [
    {
      event: 'event:ActiveClusterStatusEvent',
      method: 'switchActiveClusterIds',
      data: {activeClusters: {wdm: 'missing'}},
      warning: 'Mercury: active cluster update failed',
    },
    {
      event: 'event:u2c.cache-invalidation',
      method: 'invalidateCache',
      data: {timestamp: '200'},
      warning: 'Mercury: catalog invalidation failed',
    },
  ].forEach(({event, method, data, warning}) => {
    it(`observes rejected ${method} work without an unhandled rejection`, async () => {
      const webex = new MockWebex({children: {mercury: Mercury}});
      const {mercury} = webex.internal;
      const handler = sinon.stub().rejects(new Error('synthetic refresh failure'));
      webex.internal.services = {[method]: handler};
      const {warn} = mercury.logger;
      warn.resetHistory();
      mercury._emit(event, {data});
      await Promise.resolve();
      await Promise.resolve();
      assert.calledOnce(handler);
      assert.calledOnceWithExactly(warn, warning);
    });
  });
});
