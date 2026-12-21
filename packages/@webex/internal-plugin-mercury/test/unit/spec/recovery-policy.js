/*!
 * Copyright (c) 2026 Cisco Systems, Inc. See LICENSE file.
 */

import Mercury, {config as mercuryConfig, Socket} from '@webex/internal-plugin-mercury';
import {assert} from '@webex/test-helper-chai';
import MockWebex from '@webex/test-helper-mock-webex';
import MockWebSocket from '@webex/test-helper-mock-web-socket';
import {grantErrors} from '@webex/webex-core';
import sinon from 'sinon';
import backoff from 'backoff';

describe('Mercury S8 recovery policy', () => {
  const originalUrl = 'wss://example.com/registrations/original/messages';
  const nextUrl = 'wss://example.com/registrations/new/messages';
  const delay = 100;
  let clock;
  let webex;
  let mercury;
  let sockets;
  let token;

  const connect = async () => {
    const pending = mercury.connect(originalUrl);

    await clock.tickAsync(0);
    sockets[0].open();
    await pending;
  };

  // Upgrade the socket without simulating successful first-message authorization.
  const beginAuthorization = (socket) => {
    socket.readyState = 1;
    socket.emit('open');
  };

  beforeEach(() => {
    clock = sinon.useFakeTimers();
    sinon.stub(backoff.ExponentialStrategy.prototype, 'next').callsFake(function next() {
      return this.next_();
    });
    sockets = [];
    token = {isExpired: false, toString: () => 'Bearer fixture-original'};
    webex = new MockWebex({children: {mercury: Mercury}});
    webex.config.mercury = {...mercuryConfig.mercury, backoffTimeReset: delay};
    webex.credentials.getUserToken = sinon.stub().callsFake(() => Promise.resolve(token));
    webex.credentials.refresh = sinon.stub().resolves();
    webex.internal.device.registered = true;
    webex.internal.device.register = sinon.stub().resolves();
    webex.internal.device.refresh = sinon.stub().resolves();
    webex.internal.device.clear = sinon.stub().callsFake(() => {
      webex.internal.device.registered = false;
    });
    webex.internal.metrics.submitClientMetrics = sinon.stub();
    webex.internal.newMetrics.callDiagnosticMetrics.setMercuryConnectedStatus = sinon.stub();
    webex.internal.services = {
      markFailedUrl: sinon.stub().resolves(),
      isValidHost: sinon.stub().returns(true),
      convertUrlToPriorityHostUrl: sinon.stub().callsFake((candidate) => candidate),
    };

    /** Native transport fixture; Mercury's real authorization and retry flow runs. */
    class TestSocket extends MockWebSocket {
      /** @param {...*} args Native constructor arguments. */
      constructor(...args) {
        super(...args);
        this.readyState = 0;
        sockets.push(this);
      }
    }
    sinon.stub(Socket, 'getWebSocketConstructor').returns(TestSocket);
    mercury = webex.internal.mercury;
  });

  afterEach(async () => {
    try {
      await mercury.disconnect();
    } finally {
      sinon.restore();
    }
  });

  [
    {code: 1000, reason: 'Unknown normal reason'},
    {code: 1001, reason: 'Shutdown'},
    {code: 1002, reason: 'Protocol error'},
    {code: 1003, reason: 'Unsupported message'},
    {code: 1006, reason: ''},
    {code: 1007, reason: 'Invalid data'},
    {code: 1008, reason: 'Rate limit'},
    {code: 1008, reason: ''},
    {code: 1008, reason: 'Unknown policy reason'},
    {code: 1011, reason: 'Server error'},
    {code: 4000, reason: 'replaced'},
    {code: 4001, reason: 'Shutdown replacement failed'},
    {code: 4401, reason: 'Token revoked'},
    {code: 4410, reason: 'Moved'},
    {code: 4999, reason: 'Future code'},
  ].forEach(({code, reason}) => {
    it(`recovers after ${code} (${reason}) with a wait before reconnecting`, async () => {
      await connect();
      const permanent = sinon.spy();

      mercury.on('offline.permanent', permanent);
      sockets[0].close(code, reason);
      await clock.tickAsync(delay - 1);
      assert.lengthOf(sockets, 1);
      await clock.tickAsync(1);
      assert.lengthOf(sockets, 2);
      sockets[1].open();
      await clock.tickAsync(0);
      assert.isTrue(mercury.connected);
      assert.notCalled(permanent);
    });
  });

  ['offline', 'offline.transient'].forEach((event) => {
    it(`honors disconnect from an ${event} listener on a remote 1007 close`, async () => {
      let disconnecting;

      await connect();
      mercury.once(event, () => {
        disconnecting = mercury.disconnect();
      });

      sockets[0].close(1007, 'Invalid data');
      assert.isDefined(disconnecting);
      await disconnecting;
      await clock.tickAsync(delay);

      assert.lengthOf(sockets, 1);
      assert.isFalse(mercury.connecting);
    });
  });

  [4403, 4400].forEach((code) => {
    it(`stops unchanged recovery for ${code} and reports the reason`, async () => {
      await connect();
      const permanent = sinon.spy();

      mercury.on('offline.permanent', permanent);
      sockets[0].close(code, 'Requires correction');
      await clock.tickAsync(delay * 10);
      assert.lengthOf(sockets, 1);
      assert.calledOnce(permanent);
      assert.calledWith(
        webex.internal.metrics.submitClientMetrics,
        'JS_SDK_MERCURY_RECOVERY_STOPPED',
        {
          fields: {close_code: code, close_reason: 'Requires correction'},
        }
      );
    });
  });

  it('uses credentials already rotated since authorization without refreshing again', async () => {
    await connect();
    token = {isExpired: false, toString: () => 'Bearer fixture-rotated'};
    sockets[0].close(4401, 'Old token revoked');
    await clock.tickAsync(delay);
    assert.notCalled(webex.credentials.refresh);
    assert.lengthOf(sockets, 2);
    sockets[1].open();
    await clock.tickAsync(0);
  });

  it('refreshes an expired token before retrying an established 1008', async () => {
    await connect();
    token.isExpired = true;
    webex.credentials.refresh.callsFake(async () => {
      token = {isExpired: false, toString: () => 'Bearer fixture-refreshed'};
    });
    sockets[0].close(1008, '');
    await clock.tickAsync(delay);
    assert.calledOnce(webex.credentials.refresh);
    assert.lengthOf(sockets, 2);
    sockets[1].open();
    await clock.tickAsync(0);
  });

  it('cancels a scheduled recovery on disconnect', async () => {
    await connect();
    sockets[0].close(1001, 'Shutdown');
    await clock.tickAsync(0);
    await mercury.disconnect();
    await clock.tickAsync(delay * 10);
    assert.lengthOf(sockets, 1);
    assert.isFalse(mercury.connected);
  });

  it('finishes disconnect while initial token retrieval is pending and ignores the late token', async () => {
    let finishToken;

    webex.credentials.getUserToken.returns(
      new Promise((resolve) => {
        finishToken = resolve;
      })
    );
    const pending = assert.isRejected(mercury.connect(originalUrl), /Aborted/);

    await clock.tickAsync(0);
    await mercury.disconnect();
    await pending;
    finishToken(token);
    await clock.tickAsync(delay * 10);
    assert.isEmpty(sockets);
  });

  it('cancels recovery while credential refresh is pending', async () => {
    await connect();
    let finishRefresh;

    webex.credentials.refresh.returns(
      new Promise((resolve) => {
        finishRefresh = resolve;
      })
    );
    sockets[0].close(4401, 'Revoked');
    await clock.tickAsync(delay);
    assert.calledOnce(webex.credentials.refresh);
    await mercury.disconnect();
    finishRefresh();
    await clock.tickAsync(delay * 10);
    assert.lengthOf(sockets, 1);
  });

  it('honors WDM response Retry-After and retries before creating a socket', async () => {
    webex.internal.device.registered = false;
    webex.internal.device.register
      .onFirstCall()
      .rejects({statusCode: 503, headers: {'retry-after': '2'}});
    const pending = mercury.connect(originalUrl);

    await clock.tickAsync(1999);
    assert.calledOnce(webex.internal.device.register);
    assert.isEmpty(sockets);
    await clock.tickAsync(1);
    assert.calledTwice(webex.internal.device.register);
    sockets[0].open();
    await pending;
  });

  it('does not retry a forbidden WDM registration', async () => {
    webex.internal.device.registered = false;
    const error = Object.assign(new Error('Forbidden'), {statusCode: 403});

    webex.internal.device.register.rejects(error);
    const pending = assert.isRejected(mercury.connect(originalUrl), 'Forbidden');

    await clock.tickAsync(delay * 10);
    await pending;
    assert.calledOnce(webex.internal.device.register);
    assert.isEmpty(sockets);
  });

  it('cancels a pending WDM request without opening a late socket', async () => {
    let finishRegistration;

    webex.internal.device.registered = false;
    webex.internal.device.register.returns(
      new Promise((resolve) => {
        finishRegistration = resolve;
      })
    );
    const pending = assert.isRejected(mercury.connect(originalUrl), /Aborted/);

    await clock.tickAsync(0);
    await mercury.disconnect();
    await pending;
    finishRegistration();
    await clock.tickAsync(delay * 10);
    assert.isEmpty(sockets);
  });

  it('uses the new WDM WebSocket URL after an established main Mercury 4404', async () => {
    await connect();
    webex.internal.device.register.callsFake(async () => {
      webex.internal.device.webSocketUrl = nextUrl;
      webex.internal.device.registered = true;
    });
    sockets[0].close(4404, 'Registration missing');
    await clock.tickAsync(delay);
    assert.calledOnce(webex.internal.device.clear);
    assert.calledOnce(webex.internal.device.register);
    assert.equal(new URL(sockets[1].url).pathname, new URL(nextUrl).pathname);
    sockets[1].open();
    await clock.tickAsync(0);
  });

  [false, true].forEach((reconnecting) => {
    it(`renews WDM after setup 4404 during ${
      reconnecting ? 'reconnect' : 'initial connect'
    }`, async () => {
      webex.internal.feature.getFeature
        .withArgs('developer', 'web-high-availability')
        .resolves(true);
      webex.internal.device.register.callsFake(async () => {
        webex.internal.device.registered = true;
        webex.internal.device.webSocketUrl = nextUrl;
      });
      const pending = reconnecting ? connect() : mercury.connect(originalUrl);

      if (reconnecting) {
        await pending;
        sockets[0].close(1006, 'Network lost');
        await clock.tickAsync(delay);
      } else {
        await clock.tickAsync(0);
      }

      const expired = sockets[sockets.length - 1];

      expired.close(4404, 'Registration expired');
      await clock.tickAsync(delay);
      assert.calledOnce(webex.internal.device.clear);
      assert.calledOnce(webex.internal.device.register);
      assert.notCalled(webex.internal.services.markFailedUrl);
      assert.include(sockets[sockets.length - 1].url, nextUrl);
      assert.isUndefined(mercury.connectionWebSocketUrl);
      sockets[sockets.length - 1].open();
      await pending;
      await clock.tickAsync(0);
      assert.isTrue(mercury.connected);
    });
  });

  it('leaves the primary WDM registration alone when secondary setup receives 4404', async () => {
    const secondary = new Mercury({parent: webex});
    const pending = secondary.connect(originalUrl);

    try {
      await clock.tickAsync(0);
      sockets[0].close(4404, 'Registration expired');
      await clock.tickAsync(delay);
      assert.notCalled(webex.internal.device.clear);
      assert.notCalled(webex.internal.device.register);
      assert.include(sockets[1].url, originalUrl);
      sockets[1].open();
      await pending;
    } finally {
      await secondary.disconnect();
    }
  });

  it('ends a setup 4404 connection when renewal is forbidden', async () => {
    const error = Object.assign(new Error('Registration forbidden'), {statusCode: 403});
    const pending = mercury.connect(originalUrl).catch((reason) => reason);

    webex.internal.device.register.rejects(error);
    await clock.tickAsync(0);
    sockets[0].close(4404, 'Registration expired');
    await clock.tickAsync(delay * 10);
    assert.calledOnce(webex.internal.device.register);
    assert.lengthOf(sockets, 1);
    assert.strictEqual(await pending, error);
    assert.strictEqual(mercury.lastError, error);
  });

  [
    {name: 'a missing WDM route with no HTTP response', error: new Error('WDM URL unavailable')},
    {name: 'a generic HTTP 400 without an OAuth rejection', error: {statusCode: 400}},
    {name: 'an unclassified HTTP 4xx', error: {statusCode: 409}},
  ].forEach(({name, error}) => {
    it(`retries registration after ${name}`, async () => {
      webex.internal.device.registered = false;
      webex.internal.device.register.onFirstCall().rejects(error);
      const pending = mercury.connect(originalUrl).catch((failure) => failure);

      await clock.tickAsync(delay - 1);
      assert.calledOnce(webex.internal.device.register);
      assert.isTrue(mercury.connecting);
      assert.isEmpty(sockets);

      await clock.tickAsync(1);
      assert.calledTwice(webex.internal.device.register);
      sockets[0].open();
      await pending;
      assert.isTrue(mercury.connected);
    });
  });

  [
    {
      code: 4401,
      failCredentialOperation: (credentials, error) => credentials.refresh.rejects(error),
      error: () =>
        new grantErrors.InvalidGrantError({statusCode: 400, body: {error: 'invalid_grant'}}),
    },
    {
      code: 1008,
      failCredentialOperation: (credentials, error) => credentials.getUserToken.rejects(error),
      error: () => new grantErrors.CredentialsUnavailableError('Current state cannot produce an access token'),
    },
  ].forEach(({code, failCredentialOperation, error: createError}) => {
    it(`stops recovery on an established ${code} after a terminal credential failure`, async () => {
      const error = createError();
      const permanent = sinon.spy();

      await connect();
      mercury.on('offline.permanent', permanent);
      webex.credentials.getUserToken.resetHistory();
      const failingOperation = failCredentialOperation(webex.credentials, error);

      sockets[0].close(code, 'Expired credentials');
      await clock.tickAsync(delay * 10);
      assert.calledOnce(failingOperation);
      assert.calledOnce(permanent);
      assert.strictEqual(permanent.firstCall.args[0].code, code);
      assert.strictEqual(mercury.lastError, error);
      assert.isFalse(mercury.connecting);
      assert.lengthOf(sockets, 1);
    });
  });

  it('reports a terminal WDM failure after an established 4404', async () => {
    const error = Object.assign(new Error('Registration forbidden'), {statusCode: 403});
    const transient = sinon.spy();
    const permanent = sinon.spy();

    await connect();
    mercury.on('offline.transient', transient);
    mercury.on('offline.permanent', permanent);
    webex.internal.device.register.rejects(error);
    sockets[0].close(4404, 'Registration expired');
    await clock.tickAsync(delay * 10);
    assert.calledOnce(transient);
    assert.calledOnce(permanent);
    assert.callOrder(transient, permanent);
    assert.strictEqual(permanent.firstCall.args[0].code, 4404);
    assert.calledOnceWithExactly(
      webex.internal.metrics.submitClientMetrics,
      'JS_SDK_MERCURY_RECOVERY_STOPPED',
      {fields: {close_code: 4404, close_reason: 'Recovery preparation failed'}}
    );
    assert.strictEqual(mercury.lastError, error);
    assert.isFalse(mercury.connecting);
    assert.lengthOf(sockets, 1);
  });

  [
    {name: 'a transient WDM failure', error: {statusCode: 503}},
    {name: 'an ambiguous WDM failure', error: new Error('WDM lookup failed')},
  ].forEach(({name, error}) => {
    it(`does not report a terminal stop when ${name} exhausts the retry cap`, async () => {
      const permanent = sinon.spy();

      await connect();
      mercury.config.maxRetries = 1;
      mercury.on('offline.permanent', permanent);
      webex.internal.device.register.rejects(error);
      sockets[0].close(4404, 'Registration expired');
      await clock.tickAsync(delay * 10);
      assert.calledTwice(webex.internal.device.register);
      assert.notCalled(permanent);
      assert.notCalled(webex.internal.metrics.submitClientMetrics);
      assert.isFalse(mercury.connecting);
    });
  });

  [false, true].forEach((reconnecting) => {
    it(`stops setup when a token cannot be obtained during ${
      reconnecting ? 'reconnect' : 'initial connect'
    }`, async () => {
      const error = new grantErrors.CredentialsUnavailableError(
        'Current state cannot produce an access token'
      );
      const permanent = sinon.spy();
      let pending;

      if (reconnecting) {
        await connect();
        mercury.on('offline.permanent', permanent);
      }

      webex.credentials.getUserToken.resetHistory();
      webex.credentials.getUserToken.rejects(error);
      if (reconnecting) {
        sockets[0].close(1006, 'Network lost');
      } else {
        pending = mercury.connect(originalUrl).catch((reason) => reason);
      }

      await clock.tickAsync(delay * 10);
      assert.calledOnce(webex.credentials.getUserToken);
      assert.isFalse(mercury.connecting);
      assert.strictEqual(mercury.lastError, error);
      assert.lengthOf(sockets, reconnecting ? 1 : 0);
      if (reconnecting) {
        assert.calledOnce(permanent);
        assert.strictEqual(permanent.firstCall.args[0].code, 1006);
      } else {
        assert.strictEqual(await pending, error);
      }
    });
  });

  it('ends a setup 4401 when IdBroker rejects the refresh grant', async () => {
    const error = new grantErrors.InvalidGrantError({
      statusCode: 400,
      body: {error: 'invalid_grant'},
    });
    const pending = mercury.connect(originalUrl).catch((reason) => reason);

    webex.credentials.refresh.rejects(error);
    await clock.tickAsync(0);
    sockets[0].close(4401, 'Token revoked');
    await clock.tickAsync(delay * 10);
    assert.calledOnce(webex.credentials.refresh);
    assert.calledTwice(webex.credentials.getUserToken);
    assert.lengthOf(sockets, 1);
    assert.isFalse(mercury.connecting);
    assert.strictEqual(await pending, error);
    assert.strictEqual(mercury.lastError, error);
  });

  it('retries a transient credential request failure during setup', async () => {
    webex.credentials.getUserToken.onFirstCall().rejects({statusCode: 503});
    const pending = mercury.connect(originalUrl);

    await clock.tickAsync(delay - 1);
    assert.calledOnce(webex.credentials.getUserToken);
    assert.isEmpty(sockets);
    await clock.tickAsync(1);
    assert.calledTwice(webex.credentials.getUserToken);
    sockets[0].open();
    await pending;
  });

  it('retries an opaque credential provider failure while the connection is needed', async () => {
    webex.credentials.getUserToken.onFirstCall().rejects(new Error('Credential request failed'));
    const pending = mercury.connect(originalUrl).catch((error) => error);

    await clock.tickAsync(delay - 1);
    assert.calledOnce(webex.credentials.getUserToken);
    assert.isTrue(mercury.connecting);
    assert.isEmpty(sockets);

    await clock.tickAsync(1);
    assert.calledTwice(webex.credentials.getUserToken);
    sockets[0].open();
    await pending;
    assert.isTrue(mercury.connected);
  });

  it('honors Retry-After on setup 4404 renewal before opening the next socket', async () => {
    webex.internal.device.register
      .onFirstCall()
      .rejects({statusCode: 503, headers: {'retry-after': '2'}});
    webex.internal.device.register.onSecondCall().callsFake(async () => {
      webex.internal.device.webSocketUrl = nextUrl;
      webex.internal.device.registered = true;
    });
    const pending = mercury.connect(originalUrl);

    await clock.tickAsync(0);
    sockets[0].close(4404, 'Registration expired');
    await clock.tickAsync(1999);
    assert.calledOnce(webex.internal.device.clear);
    assert.calledOnce(webex.internal.device.register);
    assert.lengthOf(sockets, 1);
    await clock.tickAsync(1);
    assert.calledTwice(webex.internal.device.register);
    await clock.tickAsync(delay);
    assert.lengthOf(sockets, 2);
    assert.include(sockets[1].url, nextUrl);
    sockets[1].open();
    await pending;
  });

  it('does not request a connection token after cancellation', async () => {
    const controller = new AbortController();

    controller.abort();
    const pending = mercury._getConnectionToken(controller.signal).catch((error) => error);

    assert.notCalled(webex.credentials.getUserToken);
    assert.notCalled(webex.credentials.refresh);
    assert.strictEqual((await pending).name, 'AbortError');
  });

  it('does not open a socket when route preparation finishes after disconnect', async () => {
    let finishRoute;
    const route = new Promise((resolve) => {
      finishRoute = resolve;
    });

    sinon.stub(mercury, '_prepareUrl').returns(route);
    const pending = mercury.connect(originalUrl).catch((error) => error);

    await clock.tickAsync(0);
    assert.calledOnce(webex.credentials.getUserToken);
    await mercury.disconnect();
    assert.instanceOf(await pending, Error);
    finishRoute(originalUrl);
    await clock.tickAsync(0);
    assert.isEmpty(sockets);
  });

  it('adds jitter and retains exponential waits across short-lived authorized sockets', async () => {
    backoff.ExponentialStrategy.prototype.next.restore();
    sinon.stub(Math, 'random').returns(0.5);
    await connect();
    sockets[0].close(1001, 'Shutdown');
    await clock.tickAsync(124);
    assert.lengthOf(sockets, 1);
    await clock.tickAsync(1);
    sockets[1].open();
    await clock.tickAsync(0);
    sockets[1].close(1001, 'Shutdown');
    await clock.tickAsync(249);
    assert.lengthOf(sockets, 2);
    await clock.tickAsync(1);
    assert.lengthOf(sockets, 3);
    sockets[2].open();
    await clock.tickAsync(0);
  });
  it('reads native non-enumerable close codes when selecting 4404 recovery', async () => {
    await connect();
    webex.internal.device.register.callsFake(async () => {
      webex.internal.device.webSocketUrl = nextUrl;
      webex.internal.device.registered = true;
    });
    const event = Object.create(null, {
      code: {value: 4404},
      reason: {value: 'Registration missing'},
    });

    sockets[0].emit('close', event);
    await clock.tickAsync(delay);
    assert.calledOnce(webex.internal.device.clear);
    assert.equal(new URL(sockets[1].url).pathname, new URL(nextUrl).pathname);
    sockets[1].open();
    await clock.tickAsync(0);
  });

  it('does not clear main WDM state for a secondary channel 4404', async () => {
    const secondary = new Mercury({parent: webex});
    const pending = secondary.connect(originalUrl);

    await clock.tickAsync(0);
    sockets[0].open();
    await pending;
    sockets[0].close(4404, 'Channel registration missing');
    await clock.tickAsync(delay);
    assert.notCalled(webex.internal.device.clear);
    assert.notCalled(webex.internal.device.register);
    assert.isFalse(mercury.connected);
    sockets[1].open();
    await clock.tickAsync(0);
    await secondary.disconnect();
  });

  it('retains the registration retry cap for proxy fallback', async () => {
    webex.internal.device.registered = false;
    mercury.config.initialConnectionMaxRetries = 2;
    webex.internal.device.register.rejects(
      Object.assign(new Error('Unavailable'), {statusCode: 503})
    );
    const pending = assert.isRejected(mercury.connect(originalUrl), 'Unavailable');

    await clock.tickAsync(delay * 10);
    await pending;
    assert.calledThrice(webex.internal.device.register);
    assert.isEmpty(sockets);
    assert.isFalse(mercury.connecting);
  });

  it('ignores a retired connection feature result after a new socket connects', async () => {
    let finishFeatureCheck;
    const firstCheck = new Promise((resolve) => {
      finishFeatureCheck = resolve;
    });
    const feature = webex.internal.feature.getFeature.withArgs(
      'developer',
      'web-high-availability'
    );
    feature.onCall(0).resolves(false);
    feature.onCall(1).returns(firstCheck);
    feature.onCall(2).resolves(false);
    feature.onCall(3).resolves(false);
    await connect();
    const originalSignal = mercury._connectionController.signal;
    sockets[0].close(1006, '');
    await clock.tickAsync(delay);
    sockets[1].open();
    await clock.tickAsync(0);
    const replacementSignal = mercury._connectionController.signal;
    assert.isTrue(originalSignal.aborted);
    assert.isTrue(mercury.connected);
    assert.notStrictEqual(originalSignal, replacementSignal);

    finishFeatureCheck(true);
    await clock.tickAsync(0);

    assert.notCalled(webex.internal.device.refresh);
    assert.strictEqual(mercury._connectionController.signal, replacementSignal);
    assert.isTrue(mercury.connected);
  });

  it('captures refresh ownership before an online listener starts a new connection', async () => {
    const feature = webex.internal.feature.getFeature.withArgs(
      'developer',
      'web-high-availability'
    );
    feature.onCall(0).resolves(false);
    feature.onCall(1).resolves(true);
    feature.onCall(2).resolves(false);
    feature.onCall(3).resolves(false);
    let disconnecting;
    let replacement;
    mercury.once('online', () => {
      disconnecting = mercury.disconnect();
      replacement = mercury.connect(nextUrl);
    });
    await connect();
    await clock.tickAsync(0);
    assert.lengthOf(sockets, 2);
    sockets[1].open();
    await replacement;
    await disconnecting;
    await clock.tickAsync(0);

    assert.notCalled(webex.internal.device.refresh);
    assert.isTrue(mercury.connected);
  });

  it('retries a post-connection WDM refresh using response Retry-After', async () => {
    webex.internal.feature.getFeature.withArgs('developer', 'web-high-availability').resolves(true);
    webex.internal.device.refresh
      .onFirstCall()
      .rejects({statusCode: 429, headers: {'retry-after': '2'}});
    await connect();
    await clock.tickAsync(1999);
    assert.calledOnce(webex.internal.device.refresh);
    await clock.tickAsync(1);
    assert.calledTwice(webex.internal.device.refresh);
    assert.isTrue(mercury.connected);
  });

  it('stops post-connection WDM refresh retries when the receive channel stops', async () => {
    webex.internal.feature.getFeature.withArgs('developer', 'web-high-availability').resolves(true);
    webex.internal.device.refresh.rejects({statusCode: 503});
    await connect();
    await clock.tickAsync(0);
    assert.calledOnce(webex.internal.device.refresh);
    sockets[0].close(4403, 'Forbidden');
    await clock.tickAsync(delay * 10);
    assert.calledOnce(webex.internal.device.refresh);
  });

  it('backs off if refreshing credentials still leaves an expired token', async () => {
    token.isExpired = true;
    const pending = assert.isRejected(mercury.connect(originalUrl), /Aborted/);

    await clock.tickAsync(0);
    assert.calledOnce(webex.credentials.refresh);
    assert.isEmpty(sockets);
    await clock.tickAsync(delay - 1);
    assert.calledOnce(webex.credentials.refresh);
    await mercury.disconnect();
    await pending;
  });

  [
    {code: 1007, expired: false},
    {code: 1008, expired: false},
    {code: 1008, expired: true},
  ].forEach(({code, expired}) => {
    it(`backs off after setup ${code} with ${expired ? 'expired' : 'current'} credentials`, async () => {
      webex.internal.feature.getFeature.withArgs('developer', 'web-high-availability').resolves(true);
      webex.credentials.refresh.callsFake(async () => {
        token.isExpired = false;
      });
      const pending = mercury.connect(originalUrl).catch((error) => error);

      await clock.tickAsync(0);
      beginAuthorization(sockets[0]);
      sockets[0].close(code, 'Rejected first message');
      token.isExpired = expired;
      await clock.tickAsync(delay - 1);
      assert.lengthOf(sockets, 1);
      assert.calledOnce(webex.credentials.getUserToken);
      assert.notCalled(webex.credentials.refresh);
      assert.notCalled(webex.internal.services.markFailedUrl);

      await clock.tickAsync(1);
      assert.lengthOf(sockets, 2);
      assert.equal(sockets[1].url.split('?')[0], originalUrl);
      assert.callCount(webex.credentials.getUserToken, expired ? 3 : 2);
      assert.callCount(webex.credentials.refresh, expired ? 1 : 0);
      sockets[1].open();
      await pending;
      assert.isTrue(mercury.connected);
    });
  });

  [4400, 4403].forEach((code) => {
    it(`stops setup-time ${code} with an observable terminal reason`, async () => {
      const pending = mercury.connect(originalUrl).catch((error) => error);

      await clock.tickAsync(0);
      sockets[0].close(code, 'Requires correction');
      assert.equal((await pending).code, code);
      await clock.tickAsync(delay * 10);
      assert.lengthOf(sockets, 1);
      assert.calledWith(
        webex.internal.metrics.submitClientMetrics,
        'JS_SDK_MERCURY_RECOVERY_STOPPED',
        {
          fields: {close_code: code, close_reason: 'Requires correction'},
        }
      );
    });
  });

  it('refreshes rejected credentials before retrying a speculative 4401 switchover', async () => {
    await connect();
    const original = mercury.socket;
    let finishRefresh;

    webex.credentials.refresh.callsFake(
      () =>
        new Promise((resolve) => {
          finishRefresh = resolve;
        })
    );
    mercury._handleImminentShutdown();
    await clock.tickAsync(0);
    beginAuthorization(sockets[1]);
    sockets[1].close(4401, 'Rejected current credentials');
    await clock.tickAsync(delay);

    assert.calledOnceWithExactly(webex.credentials.refresh, {force: true});
    assert.lengthOf(sockets, 2);
    assert.strictEqual(mercury.socket, original);
    assert.isTrue(mercury.connected);
    assert.notCalled(webex.internal.device.clear);
    assert.notCalled(webex.internal.device.register);

    token = {isExpired: false, toString: () => 'Bearer fixture-rotated'};
    finishRefresh();
    await clock.tickAsync(delay - 1);
    assert.lengthOf(sockets, 2);
    await clock.tickAsync(1);
    assert.lengthOf(sockets, 3);
    assert.strictEqual(mercury.socket, original);
    sockets[2].open();
    await clock.tickAsync(0);

    assert.notStrictEqual(mercury.socket, original);
    assert.strictEqual(mercury.socket.token, 'Bearer fixture-rotated');
    assert.isTrue(mercury.connected);
  });

  it('does not retry a speculative 4401 after disconnect during credential refresh', async () => {
    await connect();
    let finishRefresh;

    webex.credentials.refresh.callsFake(
      () =>
        new Promise((resolve) => {
          finishRefresh = resolve;
        })
    );
    mercury._handleImminentShutdown();
    await clock.tickAsync(0);
    beginAuthorization(sockets[1]);
    sockets[1].close(4401, 'Rejected current credentials');
    await clock.tickAsync(0);
    assert.calledOnceWithExactly(webex.credentials.refresh, {force: true});

    await mercury.disconnect();
    finishRefresh();
    await clock.tickAsync(delay * 2);

    assert.lengthOf(sockets, 2);
    assert.isFalse(mercury.connected);
  });

  [4400, 4403].forEach((code) => {
    it(`stops the speculative ${code} switchover while keeping the authorized socket`, async () => {
      await connect();
      const original = mercury.socket;
      const failed = sinon.spy();
      const permanent = sinon.spy();

      mercury.on('event:mercury_shutdown_switchover_failed', failed);
      mercury.on('offline.permanent', permanent);
      mercury._handleImminentShutdown();
      await clock.tickAsync(0);
      beginAuthorization(sockets[1]);
      sockets[1].close(code, 'Requires correction');
      await clock.tickAsync(delay * 10);

      assert.lengthOf(sockets, 2);
      assert.calledOnce(failed);
      assert.equal(failed.firstCall.args[0].reason.code, code);
      assert.notCalled(permanent);
      assert.notCalled(webex.internal.device.clear);
      assert.notCalled(webex.internal.device.register);
      assert.notCalled(webex.credentials.refresh);
      assert.strictEqual(mercury.socket, original);
      assert.isTrue(mercury.connected);

      sockets[0].close(4001, 'Replaced during shutdown.');
      await clock.tickAsync(delay);
      assert.lengthOf(sockets, 3);
      sockets[2].open();
      await clock.tickAsync(0);
      assert.isTrue(mercury.connected);
    });
  });

  it('reports a protected setup close during automatic reconnect as terminal', async () => {
    const permanent = sinon.spy();

    await connect();
    mercury.on('offline.permanent', permanent);
    sockets[0].close(1006, 'Network lost');
    await clock.tickAsync(delay);
    sockets[1].close(4403, 'Access forbidden');
    await clock.tickAsync(delay * 10);

    assert.calledOnce(permanent);
    assert.equal(permanent.firstCall.args[0].code, 4403);
    assert.lengthOf(sockets, 2);
    assert.isFalse(mercury.connecting);
  });
});
