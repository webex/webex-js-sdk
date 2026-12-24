/*!
 * Copyright (c) 2026 Cisco Systems, Inc. See LICENSE file.
 */

import Mercury, {config as mercuryConfig, Socket} from '@webex/internal-plugin-mercury';
import {Defer} from '@webex/common';
import {assert} from '@webex/test-helper-chai';
import MockWebex from '@webex/test-helper-mock-webex';
import MockWebSocket from '@webex/test-helper-mock-web-socket';
import sinon from 'sinon';

describe('Mercury recovery hooks', () => {
  const originalUrl = 'wss://example.com/registrations/assignment-a/messages';
  const updatedUrl = 'wss://next.example.com/registrations/assignment-b/messages';
  const backoffDelay = 100;
  const urlSelectionTimeout = 30000;
  let clock;
  let webex;
  let mercury;
  let nativeSockets;
  let outcome;
  let establishedClose;
  let resolveUrl;

  const open = (socket) => {
    socket.readyState = 1;
    socket.emit('open');
  };

  const authorize = (socket) => {
    socket.emit('message', {
      data: JSON.stringify({
        id: 'authorization-status',
        data: {eventType: 'mercury.buffer_state'},
      }),
    });
  };

  const connect = async () => {
    const connection = mercury.connect(originalUrl);

    await clock.tickAsync(0);
    nativeSockets[0].open();
    await connection;
  };

  beforeEach(() => {
    clock = sinon.useFakeTimers();
    nativeSockets = [];
    webex = new MockWebex({children: {mercury: Mercury}});
    webex.config.mercury = {...mercuryConfig.mercury, backoffTimeReset: backoffDelay};
    webex.internal.newMetrics.callDiagnosticMetrics.setMercuryConnectedStatus = sinon.stub();
    webex.internal.metrics.submitClientMetrics = sinon.stub();
    webex.internal.device.refresh = sinon.stub().resolves();
    webex.credentials.refresh = sinon.stub().resolves();
    webex.internal.services = {
      convertUrlToPriorityHostUrl: sinon.stub().callsFake((candidate) => candidate),
      isValidHost: sinon
        .stub()
        .callsFake((host) => ['example.com', 'next.example.com'].includes(host)),
      markFailedUrl: sinon.stub().resolves(),
    };

    /** Records each transport opened by Mercury. */
    class TestSocket extends MockWebSocket {
      /**
       * @param {...*} args Arguments for the native WebSocket constructor.
       */
      constructor(...args) {
        super(...args);
        this.readyState = 0;
        nativeSockets.push(this);
      }
    }

    sinon.stub(Socket, 'getWebSocketConstructor').returns(TestSocket);
    mercury = webex.internal.mercury;
    outcome = sinon.spy(mercury, '_onConnectionAttemptOutcome');
    establishedClose = sinon.spy(mercury, '_onEstablishedSocketClose');
    resolveUrl = sinon.stub(mercury, '_resolveConnectionAttemptUrl');
    resolveUrl.callsFake(({webSocketUrl}) => webSocketUrl);
  });

  afterEach(async () => {
    try {
      await mercury.disconnect();
    } finally {
      sinon.restore();
    }
  });

  [
    {description: 'a close only', code: 4404, reason: 'Registration not found'},
    {description: 'an error followed by a close', code: 1006, reason: '', emitsError: true},
  ].forEach(({description, code, reason, emitsError}) => {
    it(`reports one failed setup from ${description} and resolves the retry URL afresh`, async () => {
      resolveUrl.onSecondCall().resolves(updatedUrl);
      const online = sinon.spy();

      mercury.on('online', online);
      const connection = mercury.connect(originalUrl);

      await clock.tickAsync(0);
      const [firstSocket] = nativeSockets;

      assert.equal(new URL(firstSocket.url).pathname, new URL(originalUrl).pathname);
      if (emitsError) {
        firstSocket.emit('error', new Error('WebSocket setup error'));
        await clock.tickAsync(0);
        assert.notCalled(outcome);
      }
      firstSocket.close(code, reason);
      await clock.tickAsync(0);

      assert.calledOnce(outcome);
      assert.include(outcome.firstCall.args[0], {
        attemptId: resolveUrl.firstCall.args[0].attemptId,
        kind: 'initial',
        status: 'failed',
        phase: 'setup',
        code,
        reason,
      });
      assert.notCalled(establishedClose);

      await clock.tickAsync(backoffDelay);
      const [, secondSocket] = nativeSockets;

      assert.calledTwice(resolveUrl);
      assert.notEqual(
        resolveUrl.firstCall.args[0].attemptId,
        resolveUrl.secondCall.args[0].attemptId
      );
      assert.equal(new URL(secondSocket.url).pathname, new URL(updatedUrl).pathname);

      open(secondSocket);
      await clock.tickAsync(0);
      assert.calledOnce(outcome);

      authorize(secondSocket);
      await connection;
      assert.calledTwice(outcome);
      assert.include(outcome.secondCall.args[0], {
        attemptId: resolveUrl.secondCall.args[0].attemptId,
        kind: 'initial',
        status: 'authorized',
        phase: 'authorized',
      });
      assert.isTrue(outcome.secondCall.calledBefore(online.firstCall));
    });
  });

  it('uses the resolved override instead of the prepared URL for the original assignment', async () => {
    resolveUrl.resolves(updatedUrl);
    const connection = mercury._connect(originalUrl, false, {preparedUrl: originalUrl});

    await clock.tickAsync(0);
    const [socket] = nativeSockets;

    assert.equal(new URL(socket.url).pathname, new URL(updatedUrl).pathname);
    socket.open();
    await connection;
  });

  it('reports preparation errors before any WebSocket opens', async () => {
    const preparationError = Object.assign(new Error('Route unavailable'), {
      code: 404,
      reason: 'Catalog route unavailable',
    });

    resolveUrl.onFirstCall().rejects(preparationError);
    const connection = mercury.connect(originalUrl);

    await clock.tickAsync(0);

    assert.isEmpty(nativeSockets);
    assert.calledOnce(outcome);
    assert.include(outcome.firstCall.args[0], {
      status: 'failed',
      phase: 'preparation',
      code: undefined,
      reason: undefined,
    });
    assert.notCalled(establishedClose);

    await clock.tickAsync(backoffDelay);
    nativeSockets[0].open();
    await connection;
    assert.calledTwice(outcome);
  });

  [
    {description: 'a non-string return', select: () => 123},
    {description: 'a blank return', select: () => '   '},
    {description: 'a non-WebSocket URL', select: () => 'https://next.example.com/'},
    {description: 'a URL with an empty fragment', select: () => `${updatedUrl}#`},
    {description: 'a URL with a nonempty fragment', select: () => `${updatedUrl}#fragment`},
    {
      description: 'a synchronous exception',
      select: () => {
        throw new Error('Unexpected resolver exception');
      },
    },
  ].forEach(({description, select}) => {
    it(`stops after ${description} from URL selection`, async () => {
      const connectionFailed = sinon.spy();

      resolveUrl.callsFake(select);
      mercury.on('connection_failed', connectionFailed);
      const connection = assert.isRejected(mercury.connect(originalUrl));

      await clock.tickAsync(backoffDelay * 3);
      assert.isEmpty(nativeSockets);
      await connection;
      assert.calledOnce(resolveUrl);
      assert.calledOnce(outcome);
      assert.include(outcome.firstCall.args[0], {phase: 'preparation', status: 'failed'});
      assert.notCalled(connectionFailed);
      assert.isFalse(mercury.connecting);
      assert.isFalse(mercury.connected);
    });
  });

  it('reports a falsy rejection as a preparation failure and retries', async () => {
    const online = sinon.spy();

    // eslint-disable-next-line prefer-promise-reject-errors -- Exercise a falsy rejection from a hook.
    resolveUrl.onFirstCall().callsFake(() => Promise.reject(false));
    mercury.on('online', online);
    const connection = mercury.connect(originalUrl);

    await clock.tickAsync(0);
    assert.isEmpty(nativeSockets);
    assert.calledOnce(outcome);
    assert.include(outcome.firstCall.args[0], {phase: 'preparation', status: 'failed'});
    assert.notCalled(online);

    await clock.tickAsync(backoffDelay);
    nativeSockets[0].open();
    await connection;
    assert.calledOnce(online);
  });

  it('times out URL selection, retries, and ignores a late result', async () => {
    let finishUrlSelection;

    resolveUrl.onFirstCall().returns(
      new Promise((resolve) => {
        finishUrlSelection = resolve;
      })
    );
    const connection = mercury.connect(originalUrl);

    await clock.tickAsync(0);
    const {attemptId, signal} = resolveUrl.firstCall.args[0];

    await clock.tickAsync(urlSelectionTimeout - 1);
    assert.isFalse(signal.aborted);
    assert.notCalled(outcome);

    await clock.tickAsync(1);
    assert.isTrue(signal.aborted);
    assert.calledOnce(outcome);
    assert.include(outcome.firstCall.args[0], {attemptId, phase: 'preparation', status: 'failed'});
    assert.isEmpty(nativeSockets);

    finishUrlSelection(updatedUrl);
    await clock.tickAsync(backoffDelay);
    assert.lengthOf(nativeSockets, 1);
    assert.equal(new URL(nativeSockets[0].url).hostname, new URL(originalUrl).hostname);
    nativeSockets[0].open();
    await connection;
    assert.calledTwice(outcome);
  });

  describe('deferred URL selection', () => {
    let ready;
    let selectDeferredUrl;

    beforeEach(() => {
      ready = new Defer();
      selectDeferredUrl = sinon.stub().returns(updatedUrl);
      resolveUrl.onFirstCall().returns({ready: ready.promise, resolveUrl: selectDeferredUrl});
    });

    it('waits for readiness beyond the URL selection deadline', async () => {
      const connection = mercury.connect(originalUrl);

      await clock.tickAsync(urlSelectionTimeout + backoffDelay);
      const {signal} = resolveUrl.firstCall.args[0];

      assert.isFalse(signal.aborted);
      assert.notCalled(selectDeferredUrl);
      assert.notCalled(outcome);
      assert.isEmpty(nativeSockets);

      ready.resolve();
      await clock.tickAsync(0);

      assert.calledOnceWithExactly(selectDeferredUrl);
      assert.lengthOf(nativeSockets, 1);
      assert.equal(new URL(nativeSockets[0].url).pathname, new URL(updatedUrl).pathname);
      nativeSockets[0].open();
      await connection;
      assert.calledOnce(outcome);
      assert.include(outcome.firstCall.args[0], {phase: 'authorized', status: 'authorized'});
    });

    it('aborts the readiness wait without invoking the resolver', async () => {
      const connectionAborted = assert.isRejected(mercury.connect(originalUrl), /Aborted/);

      await clock.tickAsync(0);
      const {attemptId, signal} = resolveUrl.firstCall.args[0];

      await mercury.disconnect();
      await connectionAborted;
      ready.resolve();
      await clock.tickAsync(urlSelectionTimeout + backoffDelay);

      assert.isTrue(signal.aborted);
      assert.notCalled(selectDeferredUrl);
      assert.isEmpty(nativeSockets);
      assert.calledOnce(outcome);
      assert.include(outcome.firstCall.args[0], {
        attemptId,
        phase: 'preparation',
        status: 'cancelled',
      });
    });

    it('aborts a pending resolver on disconnect and ignores its late result', async () => {
      const deferredUrl = new Defer();

      selectDeferredUrl.returns(deferredUrl.promise);
      const connectionAborted = assert.isRejected(mercury.connect(originalUrl), /Aborted/);

      await clock.tickAsync(0);
      const {attemptId, signal} = resolveUrl.firstCall.args[0];

      ready.resolve();
      await clock.tickAsync(0);
      assert.calledOnceWithExactly(selectDeferredUrl);

      await mercury.disconnect();
      await connectionAborted;
      deferredUrl.resolve(updatedUrl);
      await clock.tickAsync(urlSelectionTimeout + backoffDelay);

      assert.isTrue(signal.aborted);
      assert.isEmpty(nativeSockets);
      assert.calledOnce(outcome);
      assert.include(outcome.firstCall.args[0], {
        attemptId,
        phase: 'preparation',
        status: 'cancelled',
      });
    });

    it('starts the URL selection deadline after the deferred attempt is ready', async () => {
      const deferredUrl = new Defer();

      selectDeferredUrl.returns(deferredUrl.promise);
      const connection = mercury.connect(originalUrl);

      await clock.tickAsync(urlSelectionTimeout + backoffDelay);
      const {attemptId, signal} = resolveUrl.firstCall.args[0];

      ready.resolve();
      await clock.tickAsync(urlSelectionTimeout - 1);
      assert.calledOnceWithExactly(selectDeferredUrl);
      assert.isFalse(signal.aborted);
      assert.notCalled(outcome);

      await clock.tickAsync(1);
      assert.isTrue(signal.aborted);
      assert.calledOnce(outcome);
      assert.include(outcome.firstCall.args[0], {
        attemptId,
        phase: 'preparation',
        status: 'failed',
      });
      assert.isEmpty(nativeSockets);

      deferredUrl.resolve(updatedUrl);
      await clock.tickAsync(backoffDelay);
      assert.lengthOf(nativeSockets, 1);
      assert.equal(new URL(nativeSockets[0].url).hostname, new URL(originalUrl).hostname);
      nativeSockets[0].open();
      await connection;
      assert.calledTwice(outcome);
    });
  });

  [true, false].forEach((haEnabled) => {
    it(`accepts a trusted override with HA ${haEnabled ? 'on' : 'off'}`, async () => {
      const {feature, services} = webex.internal;
      const selectedUrl = `${updatedUrl}?channel=%23caption`;
      const priorityUrl = new URL(selectedUrl);

      priorityUrl.hostname = new URL(originalUrl).hostname;

      // The alternate route is selected by HA catalog routing when enabled.
      feature.getFeature.withArgs('developer', 'web-high-availability').resolves(haEnabled);
      services.convertUrlToPriorityHostUrl.withArgs(selectedUrl).returns(priorityUrl.href);
      resolveUrl.returns(selectedUrl);
      const connection = mercury.connect(originalUrl);

      await clock.tickAsync(0);
      const [socket] = nativeSockets;
      const expectedHost = new URL(haEnabled ? priorityUrl.href : updatedUrl).host;
      const socketUrl = new URL(socket.url);

      assert.equal(socketUrl.host, expectedHost);
      assert.equal(socketUrl.pathname, priorityUrl.pathname);
      assert.equal(socketUrl.searchParams.get('channel'), '#caption');
      assert.calledWithExactly(services.isValidHost, expectedHost);
      socket.open();
      await connection;
    });

    it(`rejects a destination outside the catalog with HA ${
      haEnabled ? 'on' : 'off'
    }`, async () => {
      const {feature, services} = webex.internal;

      feature.getFeature.withArgs('developer', 'web-high-availability').resolves(haEnabled);
      services.isValidHost.withArgs('next.example.com').returns(false);
      resolveUrl.returns(updatedUrl);
      const connection = assert.isRejected(mercury.connect(originalUrl));

      await clock.tickAsync(backoffDelay * 3);
      await connection;

      assert.isEmpty(nativeSockets);
      assert.calledWithExactly(services.isValidHost, 'next.example.com');
      assert.calledOnce(outcome);
      assert.include(outcome.firstCall.args[0], {
        phase: 'preparation',
        status: 'failed',
        destinationRejected: true,
      });
    });
  });

  it('rejects an empty fragment introduced by HA routing', async () => {
    const {feature, services} = webex.internal;

    feature.getFeature.withArgs('developer', 'web-high-availability').resolves(true);
    services.convertUrlToPriorityHostUrl.withArgs(updatedUrl).returns(`${updatedUrl}#`);
    resolveUrl.returns(updatedUrl);
    const connection = assert.isRejected(mercury.connect(originalUrl));

    await clock.tickAsync(backoffDelay * 3);
    assert.isEmpty(nativeSockets);
    await connection;
    assert.calledOnce(resolveUrl);
    assert.calledOnce(outcome);
    assert.include(outcome.firstCall.args[0], {phase: 'preparation', status: 'failed'});
  });

  it('keeps existing route handling when the URL hook returns undefined', async () => {
    webex.internal.services.isValidHost.returns(false);
    resolveUrl.returns(undefined);

    await connect();

    assert.notCalled(webex.internal.services.isValidHost);
    assert.equal(new URL(nativeSockets[0].url).host, new URL(originalUrl).host);
  });

  it('ignores a URL that resolves after disconnect', async () => {
    let finishUrlSelection;
    let wasAbortedAtReport;

    resolveUrl.onFirstCall().returns(
      new Promise((resolve) => {
        finishUrlSelection = resolve;
      })
    );
    const connectionAborted = assert.isRejected(mercury.connect(originalUrl), /Aborted/);

    await clock.tickAsync(0);
    assert.calledOnce(resolveUrl);
    const {attemptId, signal} = resolveUrl.firstCall.args[0];

    outcome.restore();
    outcome = sinon.stub(mercury, '_onConnectionAttemptOutcome').callsFake(() => {
      wasAbortedAtReport = signal.aborted;
    });
    assert.isFalse(signal.aborted);

    await mercury.disconnect();
    await connectionAborted;
    assert.isTrue(signal.aborted);
    assert.isTrue(wasAbortedAtReport);
    finishUrlSelection(updatedUrl);
    await clock.tickAsync(urlSelectionTimeout + backoffDelay);

    assert.isEmpty(nativeSockets);
    assert.calledOnce(outcome);
    assert.include(outcome.firstCall.args[0], {
      attemptId,
      status: 'cancelled',
    });
    assert.notCalled(establishedClose);
  });

  it('ignores a preparation rejection after disconnect', async () => {
    let failUrlSelection;

    resolveUrl.returns(
      new Promise((resolve, reject) => {
        failUrlSelection = reject;
      })
    );
    const connectionFailed = sinon.spy();

    mercury.on('connection_failed', connectionFailed);
    const connection = assert.isRejected(mercury.connect(originalUrl), /Aborted/);

    await clock.tickAsync(0);
    await mercury.disconnect();
    await connection;
    failUrlSelection(new Error('Route lookup completed after disconnect'));
    await clock.tickAsync(urlSelectionTimeout + backoffDelay);

    assert.isEmpty(nativeSockets);
    assert.calledOnce(outcome);
    assert.include(outcome.firstCall.args[0], {phase: 'preparation', status: 'cancelled'});
    assert.isUndefined(mercury.lastError);
    assert.notCalled(connectionFailed);
    assert.notCalled(webex.credentials.refresh);
    assert.notCalled(webex.internal.services.markFailedUrl);
  });

  it('does not authorize an attempt after disconnect closes its pending socket', async () => {
    const online = sinon.spy();

    mercury.on('online', online);
    const connectionAborted = assert.isRejected(mercury.connect(originalUrl), /Aborted/);

    await clock.tickAsync(0);
    const [socket] = nativeSockets;

    open(socket);
    await mercury.disconnect();
    await connectionAborted;
    authorize(socket);
    await clock.tickAsync(backoffDelay);

    assert.calledOnce(outcome);
    assert.include(outcome.firstCall.args[0], {phase: 'setup', status: 'cancelled'});
    assert.lengthOf(nativeSockets, 1);
    assert.isFalse(mercury.connected);
    assert.notCalled(online);
    assert.notCalled(establishedClose);
  });

  [
    {
      description: 'runs the existing recovery when the hook leaves the close unhandled',
      retries: 1,
    },
    {
      description: 'leaves the recovery to the hook when it handles the close',
      hook: () => true,
      retries: 0,
    },
    {
      description: 'runs the existing recovery when the close hook throws',
      hook: () => {
        throw new Error('Recovery handler failed');
      },
      retries: 1,
    },
  ].forEach(({description, hook, retries}) => {
    it(description, async () => {
      await connect();
      if (hook) {
        establishedClose.restore();
        establishedClose = sinon.stub(mercury, '_onEstablishedSocketClose').callsFake(hook);
      }
      const reconnect = sinon.stub(mercury, '_reconnect');
      const offline = sinon.spy();
      const offlineTransient = sinon.spy();

      mercury.on('offline', offline);
      mercury.on('offline.transient', offlineTransient);

      nativeSockets[0].close(1001, 'Server shutdown');

      assert.calledOnce(establishedClose);
      assert.include(establishedClose.firstCall.args[0], {
        attemptId: outcome.firstCall.args[0].attemptId,
        code: 1001,
        reason: 'Server shutdown',
      });
      assert.calledOnce(outcome);
      assert.calledOnce(offline);
      assert.calledOnce(offlineTransient);
      assert.callCount(reconnect, retries);
    });
  });

  const unknownRemoteClose = {code: 4410, reason: 'Unrecognized close code'};
  const remoteTerminalCloses = [
    unknownRemoteClose,
    {code: 4001, reason: 'Replaced during shutdown'},
    {code: 1000, reason: 'Unexpected service closure'},
  ];

  [
    ...remoteTerminalCloses,
    {code: 1003, reason: 'Rejected message'},
    {
      code: 4000,
      reason: 'Replaced',
      metric: {action: 'no_action', messageType: 'replaced'},
    },
    {code: 3050, reason: 'Logout'},
    {
      code: 4000,
      reason: 'Unexpected close',
      metric: {action: 'reconnect', messageType: 'other'},
    },
    {code: 4401, reason: 'Unauthorized'},
    {code: 4404, reason: 'Registration not found'},
    {code: 1008, reason: 'Policy violation'},
  ].forEach(({code, reason, metric}) => {
    it(`lets the recovery hook handle remote close ${code} (${reason})`, async () => {
      await connect();
      establishedClose.restore();
      establishedClose = sinon.stub(mercury, '_onEstablishedSocketClose').returns(true);
      const reconnect = sinon.stub(mercury, '_reconnect');
      const emit = sinon.spy(mercury, '_emit');
      const closeEvent = {code, reason};

      nativeSockets[0].close(code, reason);

      assert.calledOnce(establishedClose);
      assert.include(establishedClose.firstCall.args[0], closeEvent);
      assert.deepEqual(emit.args, [
        ['offline', closeEvent],
        ['offline.transient', closeEvent],
      ]);
      assert.isTrue(emit.firstCall.calledBefore(establishedClose.firstCall));
      assert.isTrue(establishedClose.firstCall.calledBefore(emit.secondCall));
      assert.notCalled(reconnect);
      assert.isFalse(mercury.connected);
      assert.isUndefined(mercury.getSocket());

      if (metric) {
        const {action, messageType} = metric;

        assert.calledOnceWithExactly(
          webex.internal.metrics.submitClientMetrics,
          'JS_SDK_MERCURY_CLOSE_4000',
          {
            fields: {
              action,
              close_code: code,
              close_reason: reason,
              is_active_socket: true,
              message_type: messageType,
            },
            tags: {action, message_type: messageType},
          }
        );
      }
    });
  });

  const fallbackCases = [...remoteTerminalCloses, {...unknownRemoteClose, hookThrows: true}];

  fallbackCases.forEach(({code, reason, hookThrows}) => {
    const outcomeDescription = hookThrows ? 'throws' : 'leaves the close unhandled';

    it(`keeps remote close ${code} permanent when the recovery hook ${outcomeDescription}`, async () => {
      await connect();
      if (hookThrows) {
        establishedClose.restore();
        establishedClose = sinon.stub(mercury, '_onEstablishedSocketClose').throws();
      }
      const reconnect = sinon.stub(mercury, '_reconnect');
      const emit = sinon.spy(mercury, '_emit');
      const closeEvent = {code, reason};

      nativeSockets[0].close(code, reason);

      assert.calledOnce(establishedClose);
      assert.include(establishedClose.firstCall.args[0], closeEvent);
      assert.deepEqual(emit.args, [
        ['offline', closeEvent],
        ['offline.permanent', closeEvent],
      ]);
      assert.notCalled(reconnect);
    });
  });

  it('identifies an automatic reconnect when resolving the route and reporting its result', async () => {
    await connect();

    nativeSockets[0].close(1001, 'Server shutdown');
    await clock.tickAsync(0);
    const [, reconnectSocket] = nativeSockets;

    reconnectSocket.open();
    await clock.tickAsync(0);

    assert.calledTwice(resolveUrl);
    assert.include(resolveUrl.secondCall.args[0], {kind: 'reconnect'});
    assert.calledTwice(outcome);
    assert.include(outcome.secondCall.args[0], {
      attemptId: resolveUrl.secondCall.args[0].attemptId,
      kind: 'reconnect',
      status: 'authorized',
    });
  });

  it('ignores a retired socket close and a local disconnect', async () => {
    await connect();
    const [previousSocket] = nativeSockets;

    mercury._handleImminentShutdown();
    await clock.tickAsync(0);
    const [, replacementSocket] = nativeSockets;

    replacementSocket.open();
    await clock.tickAsync(0);
    assert.calledTwice(outcome);
    assert.include(outcome.secondCall.args[0], {kind: 'shutdown', status: 'authorized'});

    previousSocket.close(4001, 'Replaced during shutdown');
    assert.isTrue(mercury.connected);
    await mercury.disconnect();
    assert.notCalled(establishedClose);
  });

  it('cancels a pending shutdown replacement when the close hook handles recovery', async () => {
    await connect();
    establishedClose.restore();
    establishedClose = sinon.stub(mercury, '_onEstablishedSocketClose').returns(true);
    const reconnect = sinon.spy(mercury, '_reconnect');
    const online = sinon.spy();
    const offlineTransient = sinon.spy();

    mercury.on('online', online);
    mercury.on('offline.transient', offlineTransient);
    mercury._handleImminentShutdown();
    await clock.tickAsync(0);
    const [activeSocket, replacementSocket] = nativeSockets;
    const {attemptId} = resolveUrl.secondCall.args[0];

    open(replacementSocket);
    await clock.tickAsync(0);
    assert.calledOnce(outcome);

    activeSocket.close(1006, '');
    authorize(replacementSocket);
    await clock.tickAsync(backoffDelay);

    assert.calledOnce(establishedClose);
    assert.calledOnce(offlineTransient);
    assert.calledOnce(replacementSocket.close);
    assert.calledTwice(outcome);
    assert.include(outcome.secondCall.args[0], {attemptId, kind: 'shutdown', status: 'cancelled'});
    assert.notCalled(reconnect);
    assert.notCalled(online);
    assert.isFalse(mercury.connected);
    assert.isUndefined(mercury.getSocket());
    assert.lengthOf(nativeSockets, 2);
  });

  it('retains the working socket when the shutdown outcome callback starts reconnecting', async () => {
    await connect();
    const healthySocket = mercury.getSocket();
    const online = sinon.spy();
    const offline = sinon.spy();

    mercury.on('online', online);
    mercury.on('offline', offline);
    outcome.restore();
    outcome = sinon.stub(mercury, '_onConnectionAttemptOutcome').callsFake(({kind, status}) => {
      if (kind === 'shutdown' && status === 'authorized') {
        mercury._reconnect(originalUrl);
      }
    });
    mercury._handleImminentShutdown();
    await clock.tickAsync(0);
    const [oldSocket, replacementSocket] = nativeSockets;

    replacementSocket.open();
    await clock.tickAsync(backoffDelay);

    assert.calledOnce(outcome);
    assert.include(outcome.firstCall.args[0], {kind: 'shutdown', status: 'authorized'});
    assert.strictEqual(mercury.getSocket(), healthySocket);
    assert.isTrue(mercury.connected);
    assert.notCalled(oldSocket.close);
    assert.calledOnce(replacementSocket.close);
    assert.notCalled(online);
    assert.notCalled(offline);
    assert.lengthOf(nativeSockets, 2);
  });

  it('can connect when the attempt outcome observer throws', async () => {
    outcome.restore();
    outcome = sinon
      .stub(mercury, '_onConnectionAttemptOutcome')
      .throws(new Error('Observer failed'));

    await connect();

    assert.calledOnce(outcome);
    assert.isTrue(mercury.connected);
  });
});
