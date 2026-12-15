/*!
 * Copyright (c) 2026 Cisco Systems, Inc. See LICENSE file.
 */
import Mercury, {
  MercuryPlugin,
  Socket,
  config as mercuryConfig,
} from '@webex/internal-plugin-mercury';
import {assert} from '@webex/test-helper-chai';
import MockWebex from '@webex/test-helper-mock-webex';
import MockWebSocket from '@webex/test-helper-mock-web-socket';
import {createCatalogRefreshScheduler} from '@webex/webex-core';
import backoff from 'backoff';
import sinon from 'sinon';

describe('SE-502 primary registration outage recovery', () => {
  const url = 'wss://example.com/registrations/main/messages';
  let clock;
  let webex;
  let plugin;
  let main;
  let refresh;
  let sockets;
  let sample;
  let scheduled;
  beforeEach(() => {
    clock = sinon.useFakeTimers();
    sample = 0.5;
    sockets = [];
    webex = new MockWebex({children: {mercury: MercuryPlugin}});
    plugin = webex.internal.mercury;
    main = plugin._mercury;
    webex.config.mercury = {...mercuryConfig.mercury, backoffTimeReset: 100};
    webex.credentials.getUserToken = sinon
      .stub()
      .resolves({isExpired: false, toString: () => 'Bearer fixture-token'});
    webex.credentials.refresh = sinon.stub().resolves();
    webex.internal.device.registered = true;
    webex.internal.device.register = sinon.stub().resolves();
    webex.internal.device.refresh = sinon.stub().resolves();
    refresh = sinon.stub().resolves();
    webex.internal.services = {
      refreshCatalog: refresh,
      markFailedUrl: sinon.stub().resolves(),
      isValidHost: sinon.stub().returns(true),
      convertUrlToPriorityHostUrl: sinon.stub().callsFake((candidate) => candidate),
    };
    webex.internal.metrics.submitClientMetrics = sinon.stub();
    webex.internal.newMetrics.callDiagnosticMetrics.setMercuryConnectedStatus = sinon.stub();
    scheduled = sinon.spy();
    plugin._outageScheduler = createCatalogRefreshScheduler({
      random: () => sample,
      onSchedule: scheduled,
    });
    sinon.stub(backoff.ExponentialStrategy.prototype, 'next').callsFake(function next() {
      return this.next_();
    });
    /** Native I/O fixture for the real setup/retry lifecycle. */
    class TestSocket extends MockWebSocket {
      /** @param {...*} args Constructor arguments. */
      constructor(...args) {
        super(...args);
        this.readyState = 0;
        sockets.push(this);
      }
    }
    sinon.stub(Socket, 'getWebSocketConstructor').returns(TestSocket);
  });
  afterEach(async () => {
    await plugin.disconnect();
    sinon.restore();
  });

  /** @returns {Promise<void>} Connect requested with transport kept pending. */
  const requestConnection = async () => {
    sinon.stub(main, 'connect').resolves();
    await plugin.connect(url);
  };
  /** @returns {void} Report one terminal failed socket attempt. */
  const failAttempt = () =>
    main._onConnectionAttemptOutcome({status: 'failed', phase: 'setup', kind: 'initial'});

  [0, 0.5, 1].forEach((random) => {
    it(`starts refresh 60–120 seconds after first failure with jitter ${random}`, async () => {
      sample = random;
      await requestConnection();
      await clock.tickAsync(300000);
      assert.notCalled(refresh);
      failAttempt();
      const {delay} = scheduled.firstCall.args[0];
      assert.equal(delay, 60000 + Math.min(Math.floor(random * 60001), 60000));
      await clock.tickAsync(delay - 1);
      assert.notCalled(refresh);
      await clock.tickAsync(1);
      assert.calledOnceWithExactly(refresh, {reason: 'registration-unavailable'});
      assert.calledOnce(main.connect);
    });
  });

  it('retains the first outage deadline through connect rejection and application proxy fallback', async () => {
    const failure = Object.assign(new Error('initial WDM retry limit'), {statusCode: 503});
    const connect = sinon.stub(main, 'connect').rejects(failure);
    await assert.isRejected(plugin.connect(url));
    await clock.tickAsync(30000);
    connect.resolves();
    await plugin.connect('wss://proxy.example.com/messages');
    failAttempt();
    await clock.tickAsync(59999);
    assert.notCalled(refresh);
    await clock.tickAsync(1);
    assert.calledOnce(refresh);
    assert.calledTwice(scheduled);
  });

  it('backs off refreshes after success and failure while registration remains down', async () => {
    sample = 1;
    await requestConnection();
    refresh.onFirstCall().rejects(new Error('U2C down'));
    failAttempt();
    for (const delay of [120000, 180000, 300000, 300000]) {
      // eslint-disable-next-line no-await-in-loop -- Each wait advances the next recovery attempt.
      await clock.tickAsync(delay);
    }
    assert.equal(refresh.callCount, 4);
    assert.deepEqual(
      scheduled.args.map(([r]) => r.delay),
      [120000, 180000, 300000, 300000, 300000]
    );
    assert.calledOnce(main.connect);
  });

  ['disconnect', 'logout'].forEach((method) => {
    it(`cancels pending recovery on ${method}`, async () => {
      await requestConnection();
      failAttempt();
      await plugin[method]();
      await clock.tickAsync(900000);
      assert.notCalled(refresh);
    });
  });

  it('does not restart recovery when an old connect rejects after disconnect', async () => {
    let reject;
    sinon.stub(main, 'connect').returns(
      new Promise((resolve, fail) => {
        reject = fail;
      })
    );
    const pending = assert.isRejected(plugin.connect(url));
    await plugin.disconnect();
    reject(new Error('late error'));
    await pending;
    await clock.tickAsync(900000);
    assert.notCalled(refresh);
  });

  it('stops on online and prevents a late refresh from replacing a newer outage cycle', async () => {
    let finish;
    refresh.onFirstCall().returns(
      new Promise((resolve) => {
        finish = resolve;
      })
    );
    await requestConnection();
    failAttempt();
    await clock.tickAsync(90000);
    main.connected = true;
    main.trigger('online');
    main.connected = false;
    main.trigger('offline.transient');
    finish();
    await clock.tickAsync(89999);
    assert.calledOnce(refresh);
    await clock.tickAsync(1);
    assert.calledTwice(refresh);
    main.connected = true;
    main.trigger('online');
    await clock.tickAsync(900000);
    assert.calledTwice(refresh);
  });

  it('does not start for a failed replacement while the original socket is healthy', async () => {
    await requestConnection();
    main.connected = true;
    main._onConnectionAttemptOutcome({status: 'failed', kind: 'shutdown', phase: 'setup'});
    await clock.tickAsync(900000);
    assert.notCalled(refresh);
  });

  it('does not inherit the primary outage timer into an independent channel', async () => {
    await requestConnection();
    const secondary = new Mercury({parent: webex});
    secondary._onConnectionAttemptOutcome({status: 'failed', phase: 'setup', kind: 'initial'});
    secondary.trigger('offline.transient');
    secondary.trigger('registration-unavailable');
    await clock.tickAsync(900000);
    assert.notCalled(refresh);
    assert.isUndefined(secondary._outageCycle);
  });

  [4400, 4403].forEach((code) => {
    it(`does not start for a protected setup failure ${code}`, async () => {
      sinon.stub(main, 'connect').rejects(Object.assign(new Error('Requires correction'), {code}));
      await assert.isRejected(plugin.connect(url));
      main._onConnectionAttemptOutcome({status: 'failed', kind: 'initial', code});
      await clock.tickAsync(900000);
      assert.notCalled(refresh);
    });
  });

  it('starts on the first retryable WDM failure before any socket is opened', async () => {
    webex.internal.device.registered = false;
    webex.internal.device.register.rejects(Object.assign(new Error('WDM down'), {statusCode: 503}));
    webex.config.mercury.backoffTimeReset = 120000;
    webex.config.mercury.backoffTimeMax = 240000;
    const pending = assert.isRejected(plugin.connect(url));
    await clock.tickAsync(0);
    assert.calledOnce(webex.internal.device.register);
    assert.lengthOf(sockets, 0);
    await clock.tickAsync(90000);
    assert.calledOnce(refresh);
    assert.calledOnce(webex.internal.device.register);
    await plugin.disconnect();
    await pending;
  });

  it('keeps the first refresh deadline after an ambiguous WDM failure exhausts retries', async () => {
    const failure = new Error(
      "device: cannot register, 'wdm' service is not available from the postauth catalog"
    );

    webex.internal.device.registered = false;
    webex.internal.device.register.rejects(failure);
    webex.config.mercury.initialConnectionMaxRetries = 1;
    const rejected = plugin.connect(url).catch((reason) => reason);

    await clock.tickAsync(0);
    assert.calledOnce(webex.internal.device.register);
    assert.calledOnce(scheduled);
    await clock.tickAsync(99);
    assert.calledOnce(webex.internal.device.register);
    await clock.tickAsync(1);
    assert.calledTwice(webex.internal.device.register);
    assert.strictEqual(await rejected, failure);
    assert.lengthOf(sockets, 0);

    await clock.tickAsync(89899);
    assert.notCalled(refresh);
    await clock.tickAsync(1);
    assert.calledOnceWithExactly(refresh, {reason: 'registration-unavailable'});
  });

  it('does not start for a non-retryable WDM failure', async () => {
    webex.internal.device.registered = false;
    webex.internal.device.register.rejects(
      Object.assign(new Error('Forbidden'), {statusCode: 403})
    );
    await assert.isRejected(plugin.connect(url));
    await clock.tickAsync(900000);
    assert.notCalled(refresh);
    assert.lengthOf(sockets, 0);
  });

  [false, true].forEach((established) => {
    it(`stops the outage cycle after a terminal ${established ? 'reconnect' : 'setup'} renewal`, async () => {
      webex.internal.device.clear = sinon.spy();
      webex.internal.device.register.rejects(
        Object.assign(new Error('Registration forbidden'), {statusCode: 403})
      );
      const connection = plugin.connect(url);
      const result = established ? connection : assert.isRejected(connection, 'Registration forbidden');

      await clock.tickAsync(0);
      if (established) {
        sockets[0].open();
        await result;
      }
      sockets[0].close(4404, 'Registration expired');
      await clock.tickAsync(90000);
      await result;

      assert.calledOnce(webex.internal.device.register);
      assert.calledOnce(scheduled);
      assert.notCalled(refresh);
    });
  });

  it('keeps the original WDM error when an availability observer throws', async () => {
    webex.internal.device.registered = false;
    const failure = Object.assign(new Error('WDM down'), {statusCode: 503});
    webex.internal.device.register.rejects(failure);
    webex.config.mercury.initialConnectionMaxRetries = 1;
    main.on('registration-unavailable', () => {
      throw new Error('observer failed');
    });
    const pending = assert.isRejected(plugin.connect(url), 'WDM down');
    await clock.tickAsync(100);
    await pending;
    await clock.tickAsync(90000);
    assert.calledOnce(refresh);
  });

  [
    {code: 1006, reason: 'Network down'},
    {code: 1007, reason: 'Invalid data'},
  ].forEach(({code, reason}) => {
    it(`retains the original refresh deadline after ${code} exhausts initial socket retries`, async () => {
      webex.config.mercury.initialConnectionMaxRetries = 1;
      const pending = assert.isRejected(plugin.connect(url));

      await clock.tickAsync(0);
      sockets[0].close(code, reason);
      await clock.tickAsync(100);
      assert.calledOnce(scheduled);
      assert.lengthOf(sockets, 2);
      sockets[1].close(code, reason);
      await pending;
      await clock.tickAsync(89899);
      assert.notCalled(refresh);
      await clock.tickAsync(1);
      assert.calledOnceWithExactly(refresh, {reason: 'registration-unavailable'});
      assert.lengthOf(sockets, 2);
    });
  });

  [false, true].forEach((established) => {
    it(`cancels the outage after a transient close followed by protected ${established ? 'reconnect' : 'setup'}`, async () => {
      const connection = plugin.connect(url);
      const result = established ? connection : assert.isRejected(connection);

      await clock.tickAsync(0);
      if (established) {
        sockets[0].open();
        await result;
      }
      sockets[0].close(1006, 'network down');
      await clock.tickAsync(100);
      assert.calledOnce(scheduled);
      assert.lengthOf(sockets, 2);
      sockets[1].close(4403, 'Requires correction');
      await result;
      await clock.tickAsync(90000);

      assert.notCalled(refresh);
      assert.lengthOf(sockets, 2);
    });
  });

  it('keeps refreshing after automatic reconnect exhausts its socket retry limit', async () => {
    webex.config.mercury.maxRetries = 1;
    const pending = plugin.connect(url);

    await clock.tickAsync(0);
    sockets[0].open();
    await pending;
    sockets[0].close(1006, 'network down');
    await clock.tickAsync(100);
    sockets[1].close(1006, 'network down');
    await clock.tickAsync(100);
    sockets[2].close(1006, 'network down');
    await clock.tickAsync(89799);
    assert.notCalled(refresh);
    await clock.tickAsync(1);

    assert.calledOnceWithExactly(refresh, {reason: 'registration-unavailable'});
    assert.lengthOf(sockets, 3);
  });

  [
    {code: 1001, reason: 'Restart'},
    {code: 1007, reason: 'Invalid data'},
  ].forEach(({code, reason}) => {
    it(`schedules on an established ${code} and cancels on successful recovery`, async () => {
      const pending = plugin.connect(url);

      await clock.tickAsync(0);
      sockets[0].open();
      await pending;
      sockets[0].close(code, reason);
      await clock.tickAsync(100);
      assert.calledOnce(scheduled);
      assert.lengthOf(sockets, 2);
      sockets[1].open();
      await clock.tickAsync(900000);
      assert.notCalled(refresh);
      assert.isTrue(plugin.connected);
    });
  });
});
