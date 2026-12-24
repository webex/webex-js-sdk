import {assert} from '@webex/test-helper-chai';
import MockWebex from '@webex/test-helper-mock-webex';
import {ConnectionError, MercuryPlugin, Socket} from '@webex/internal-plugin-mercury';
import {config} from '@webex/internal-plugin-llm/src/llm';
import LLMPlugin from '@webex/internal-plugin-llm/src/llm-plugin';
import {DATA_CHANNEL_WITH_JWT_TOKEN} from '@webex/internal-plugin-llm/src/constants';
import sinon from 'sinon';

// The Babel runtime shim captures Date.now when loaded, before Sinon installs its clock.
jest.mock('@babel/runtime-corejs2/core-js/date/now', () => () => new Date().getTime());

describe('LLM recovery with inherited Mercury', () => {
  const locusUrl = 'https://locus.example.com/meetings/meeting';
  const datachannelUrl = 'https://llm.example.com/datachannels/meeting';
  const freshEndpoint = 'https://llm.example.com/datachannels/updated-meeting';
  const llmSocketUrl = 'wss://llm.example.com/registrations/assignment-a';
  const nextSocketUrl = 'wss://llm.example.com/registrations/assignment-b';
  const originalBinding = 'assignment-a-binding';
  const updatedBinding = 'reassigned-binding';
  const shutdownClose = {code: 1001, reason: 'Server shutdown'};
  const registrationNotFoundClose = {code: 4404, reason: 'Registration not found'};
  const leaveClose = {code: 3050, reason: 'done (permanent)'};
  const cooldownMs = 60_000;
  const settleBackoffMs = 20;
  let webex;
  let channel;
  let request;
  let clock;
  let socketOpen;
  let pendingAuthorization;

  beforeEach(() => {
    clock = sinon.useFakeTimers();
    webex = new MockWebex({children: {mercury: MercuryPlugin, llm: LLMPlugin}});
    webex.config.llm = {
      ...config.llm,
      backoffTimeReset: 1,
      backoffTimeMax: 4,
      maxRetries: 10,
    };
    webex.config.mercury = {...webex.config.llm};
    webex.internal.feature.getFeature.resolves(false);
    webex.internal.feature.getFeature
      .withArgs('developer', DATA_CHANNEL_WITH_JWT_TOKEN)
      .resolves(true);
    webex.internal.newMetrics.callDiagnosticMetrics.setMercuryConnectedStatus = sinon.stub();
    webex.internal.services = {
      isValidHost: sinon.stub().callsFake((host) => host === 'llm.example.com'),
    };

    pendingAuthorization = undefined;
    // Exercise the real connection and retry policy with only the socket and HTTP I/O stubbed.
    socketOpen = sinon.stub(Socket.prototype, 'open').callsFake(function open(socketUrl) {
      Object.defineProperty(this, 'url', {value: socketUrl, configurable: true});
      const result = pendingAuthorization?.promise ?? Promise.resolve();

      pendingAuthorization = undefined;

      return result;
    });
    sinon.stub(Socket.prototype, 'close').callsFake(function close(options = leaveClose) {
      this.emit('close', options);

      return Promise.resolve();
    });
  });

  afterEach(async () => {
    try {
      await webex.internal.llm.disconnectAllChannels(leaveClose);
      await webex.internal.mercury.disconnect(leaveClose);
      await clock.tickAsync(0);
    } finally {
      sinon.restore();
    }
  });

  function deferredResponse() {
    let resolve;
    const promise = new Promise((complete) => {
      resolve = complete;
    });

    return {promise, resolve};
  }

  function assignmentResponse(webSocketUrl = nextSocketUrl, binding = updatedBinding) {
    return {body: {webSocketUrl, binding}};
  }

  function stubRegistrationRequests(target, webSocketUrl, binding) {
    const register = sinon.stub().resolves(assignmentResponse(webSocketUrl, binding));
    sinon.stub(target, 'request').callsFake((options) => {
      options.onRequestDispatch?.();

      return register(options);
    });

    return register;
  }

  async function connectLLM(options = {enableFailover: true}) {
    channel = webex.internal.llm.createChannel(options);
    request = stubRegistrationRequests(channel, llmSocketUrl, originalBinding);
    await channel.registerAndConnect(locusUrl, datachannelUrl);

    return channel.getSocket();
  }

  function rejectSocketOpens(first, count, code = 1006) {
    for (let index = first; index < first + count; index += 1) {
      socketOpen.onCall(index).rejects(new ConnectionError({code}));
    }
  }

  async function closeAndRetry(closeEvent = shutdownClose) {
    channel.getSocket().emit('close', closeEvent);
    await clock.tickAsync(settleBackoffMs);
  }

  function assertSocketAssignment(expected, subchannels = 'transcription') {
    const url = new URL(socketOpen.lastCall.args[0]);

    assert.equal(url.pathname, new URL(expected).pathname);
    assert.equal(url.searchParams.get('subscriptionAwareSubchannels'), subchannels);
  }

  it('recovers an ordinary disconnect on the current assignment with one POST', async () => {
    const originalSocket = await connectLLM();
    const online = sinon.spy(() => channel.getSocket());

    channel.on('online', online);

    await closeAndRetry();

    assert.calledOnce(request);
    assert.calledTwice(socketOpen);
    assert.calledOnce(online);
    assert.strictEqual(online.firstCall.returnValue, channel.getSocket());
    assert.notStrictEqual(channel.getSocket(), originalSocket);
    assert.isTrue(channel.isConnected());
    assert.equal(channel.getBinding(), originalBinding);
    assertSocketAssignment(llmSocketUrl);
  });

  it('resets the failure count after authorizing before the threshold', async () => {
    await connectLLM();
    rejectSocketOpens(1, 2);
    rejectSocketOpens(4, 2);

    await closeAndRetry();
    assert.isTrue(channel.isConnected());
    await closeAndRetry();

    assert.isTrue(channel.isConnected());
    assert.callCount(socketOpen, 7);
    assert.calledOnce(request);
    assertSocketAssignment(llmSocketUrl);
  });

  it('starts a new failure streak after a nonqualifying setup 4401', async () => {
    await connectLLM();
    rejectSocketOpens(1, 1);
    rejectSocketOpens(2, 1, 4401);
    rejectSocketOpens(3, 2);

    await closeAndRetry();

    assert.calledOnce(request);
    assert.callCount(socketOpen, 6);
    assertSocketAssignment(llmSocketUrl);
    assert.isTrue(channel.isConnected());
  });

  it('counts a setup 1008 toward the three consecutive failures', async () => {
    await connectLLM();
    rejectSocketOpens(1, 1);
    rejectSocketOpens(2, 1, 1008);
    rejectSocketOpens(3, 1);
    request.onSecondCall().resolves(assignmentResponse());

    await closeAndRetry();

    assert.calledTwice(request);
    assert.callCount(socketOpen, 5);
    assertSocketAssignment(nextSocketUrl);
    assert.isTrue(channel.isConnected());
  });

  it('counts shutdown replacement failures only after the active socket closes', async () => {
    const originalSocket = await connectLLM();

    rejectSocketOpens(1, 6);
    request.onSecondCall().resolves(assignmentResponse());

    await channel._onmessage({data: {type: 'shutdown'}});
    await clock.tickAsync(3);

    assert.callCount(socketOpen, 4);
    assert.calledOnce(request);
    assert.strictEqual(channel.getSocket(), originalSocket);

    originalSocket.emit('close', {code: 4001, reason: 'replaced during shutdown'});
    await clock.tickAsync(settleBackoffMs);

    assert.callCount(socketOpen, 8);
    assert.calledTwice(request);
    assert.isTrue(channel.isConnected());
    assert.equal(channel.getBinding(), updatedBinding);
    assertSocketAssignment(nextSocketUrl);
  });

  [
    {description: 'error and close events', emitsError: true},
    {description: 'close events alone', emitsError: false},
  ].forEach(({description, emitsError}) => {
    it(`requests one reassignment after three native setup failures with ${description}`, async () => {
      socketOpen.restore();
      Socket.prototype.close.restore();

      const nativeSockets = [];

      // Keep the real Socket handlers and replace only its native transport.
      class NativeSocket {
        constructor(url) {
          this.url = url;
          this.readyState = 0;
          this.send = sinon.stub();
          nativeSockets.push(this);
        }

        authorize() {
          this.readyState = 1;
          this.onopen();
          this.onmessage({
            data: JSON.stringify({
              id: 'authorization-status',
              data: {eventType: 'mercury.buffer_state'},
            }),
          });
        }

        close(code, reason) {
          this.readyState = 3;
          this.onclose({code, reason});
        }
      }

      sinon.stub(Socket, 'getWebSocketConstructor').returns(NativeSocket);

      const connection = connectLLM();

      await clock.tickAsync(0);
      nativeSockets[0].authorize();
      await connection;
      request.onSecondCall().resolves(assignmentResponse());

      const outcome = sinon.spy(channel, '_onConnectionAttemptOutcome');

      nativeSockets[0].close(shutdownClose.code, shutdownClose.reason);
      await clock.tickAsync(settleBackoffMs);

      for (let attempt = 1; attempt <= 3; attempt += 1) {
        const retry = nativeSockets[attempt];

        assert.equal(new URL(retry.url).pathname, new URL(llmSocketUrl).pathname);
        if (emitsError) {
          retry.onerror(new Error('WebSocket setup error'));
          await clock.tickAsync(0);
          assert.callCount(outcome, attempt - 1);
        }
        assert.calledOnce(request);
        retry.close(1006, '');
        await clock.tickAsync(settleBackoffMs);

        assert.callCount(outcome, attempt);
        assert.include(outcome.lastCall.args[0], {status: 'failed', phase: 'setup', code: 1006});
        assert.callCount(request, attempt === 3 ? 2 : 1);
      }

      assert.lengthOf(nativeSockets, 5);
      assert.include(request.secondCall.args[0], {
        method: 'POST',
        url: datachannelUrl,
        isLlmReassignment: true,
      });
      const replacement = nativeSockets[4];

      assert.equal(new URL(replacement.url).pathname, new URL(nextSocketUrl).pathname);
      replacement.authorize();
      await clock.tickAsync(0);

      assert.isTrue(channel.isConnected());
      assert.equal(channel.getBinding(), updatedBinding);
      assert.calledTwice(request);
    });
  });

  [
    {url: llmSocketUrl, binding: originalBinding},
    {url: nextSocketUrl, binding: originalBinding},
    {url: llmSocketUrl, binding: updatedBinding},
    {url: nextSocketUrl, binding: updatedBinding},
  ].forEach(({url: selectedUrl, binding: selectedBinding}) => {
    const registration = selectedUrl === llmSocketUrl ? 'same' : 'different';
    const binding = selectedBinding === originalBinding ? 'unchanged' : 'changed';

    it(`authorizes the ${registration} registration with ${binding} binding after three failed setups`, async () => {
      await connectLLM();
      const online = sinon.spy(() => ({
        binding: channel.getBinding(),
        socket: channel.getSocket(),
      }));
      const authorization = deferredResponse();

      channel.on('online', online);
      channel.setDatachannelToken('current-test-token');
      pendingAuthorization = authorization;
      rejectSocketOpens(1, 3);
      request.onSecondCall().resolves(assignmentResponse(selectedUrl, selectedBinding));

      await closeAndRetry();
      const replacement = socketOpen.lastCall.thisValue;

      assert.calledTwice(request);
      assert.include(request.secondCall.args[0], {
        method: 'POST',
        url: datachannelUrl,
        isLlmReassignment: true,
      });
      assert.deepEqual(request.secondCall.args[0].headers, {
        'Data-Channel-Auth-Token': 'current-test-token',
      });
      assert.callCount(socketOpen, 5);
      assertSocketAssignment(selectedUrl);
      assert.equal(channel.getBinding(), originalBinding);
      assert.isFalse(channel.isConnected());
      assert.notCalled(online);

      authorization.resolve();
      await clock.tickAsync(0);

      assert.calledOnce(online);
      assert.equal(online.firstCall.returnValue.binding, selectedBinding);
      assert.strictEqual(online.firstCall.returnValue.socket, replacement);
      assert.equal(channel.getBinding(), selectedBinding);
      assert.isTrue(channel.isConnected());

      await closeAndRetry();

      assert.calledTwice(request);
      assertSocketAssignment(selectedUrl);
      assert.isTrue(channel.isConnected());

      await channel._onmessage({data: {type: 'shutdown'}});
      await clock.tickAsync(settleBackoffMs);

      assert.calledTwice(request);
      assertSocketAssignment(selectedUrl);
      assert.isTrue(channel.isConnected());
    });
  });

  it('waits for cooldown before looking up again when a returned assignment fails setup', async () => {
    await connectLLM();
    let lookupStarted;

    rejectSocketOpens(1, 4);
    request.onSecondCall().callsFake(async () => {
      lookupStarted = Date.now();

      return assignmentResponse(llmSocketUrl);
    });
    request.onThirdCall().resolves(assignmentResponse());

    await closeAndRetry();
    assert.calledTwice(request);
    assert.callCount(socketOpen, 5);
    assertSocketAssignment(llmSocketUrl);
    assert.equal(channel.getBinding(), originalBinding);

    await clock.tickAsync(lookupStarted + cooldownMs - Date.now() - 1);
    assert.calledTwice(request);
    assert.callCount(socketOpen, 5);

    await clock.tickAsync(settleBackoffMs);
    assert.calledThrice(request);
    assert.callCount(socketOpen, 6);
    assertSocketAssignment(nextSocketUrl);
    assert.equal(channel.getBinding(), updatedBinding);
    assert.isTrue(channel.isConnected());
  });

  it('reassigns meeting and practice channels independently and cancels only the practice lookup', async () => {
    const practiceUrl = 'https://llm.example.com/datachannels/practice';
    const practiceSocketUrl = 'wss://llm.example.com/registrations/practice-a';
    const practiceReplacementUrl = 'wss://llm.example.com/registrations/practice-b';
    const practiceBinding = 'practice-a-binding';
    const practiceReplacementBinding = 'practice-b-binding';
    const practiceToken = 'practice-token';
    const mainToken = 'main-token';

    await connectLLM();
    channel.setDatachannelToken(mainToken);
    const practice = webex.internal.llm.createChannel({enableFailover: true});
    const practiceRequest = stubRegistrationRequests(practice, practiceSocketUrl, practiceBinding);

    await practice.registerAndConnect(locusUrl, practiceUrl, practiceToken);
    const originalPracticeSocket = practice.getSocket();

    request.onSecondCall().resolves(assignmentResponse());
    rejectSocketOpens(socketOpen.callCount, 3);
    await closeAndRetry();

    assert.calledTwice(request);
    assert.include(request.secondCall.args[0], {
      url: datachannelUrl,
      isLlmReassignment: true,
    });
    assert.deepEqual(request.secondCall.args[0].headers, {'Data-Channel-Auth-Token': mainToken});
    assert.equal(channel.getBinding(), updatedBinding);
    assertSocketAssignment(nextSocketUrl);
    const recoveredMainSocket = channel.getSocket();
    assert.calledOnce(practiceRequest);
    assert.strictEqual(practice.getSocket(), originalPracticeSocket);
    assert.equal(practice.getBinding(), practiceBinding);

    practiceRequest
      .onSecondCall()
      .resolves(assignmentResponse(practiceReplacementUrl, practiceReplacementBinding));
    rejectSocketOpens(socketOpen.callCount, 3);
    originalPracticeSocket.emit('close', shutdownClose);
    await clock.tickAsync(settleBackoffMs);

    assert.calledTwice(practiceRequest);
    assert.include(practiceRequest.secondCall.args[0], {
      url: practiceUrl,
      isLlmReassignment: true,
    });
    assert.deepEqual(practiceRequest.secondCall.args[0].headers, {
      'Data-Channel-Auth-Token': practiceToken,
    });
    assert.equal(practice.getBinding(), practiceReplacementBinding);
    assertSocketAssignment(practiceReplacementUrl);
    assert.strictEqual(channel.getSocket(), recoveredMainSocket);

    await clock.tickAsync(cooldownMs);
    const pendingLookup = deferredResponse();
    practiceRequest.onThirdCall().returns(pendingLookup.promise);
    practice.getSocket().emit('close', registrationNotFoundClose);
    await clock.tickAsync(settleBackoffMs);

    assert.calledThrice(practiceRequest);
    const {signal} = practiceRequest.thirdCall.args[0];
    const setupCount = socketOpen.callCount;
    await practice.disconnect(leaveClose);
    assert.isTrue(signal.aborted);
    pendingLookup.resolve(assignmentResponse(practiceReplacementUrl, practiceReplacementBinding));
    await clock.tickAsync(settleBackoffMs);

    assert.callCount(socketOpen, setupCount);
    assert.calledTwice(request);
    assert.isFalse(practice.isConnected());
    assert.isTrue(channel.isConnected());
    assert.strictEqual(channel.getSocket(), recoveredMainSocket);
    assert.equal(channel.getBinding(), updatedBinding);
  });

  ['established close', 'setup failure'].forEach((trigger) => {
    it(`requests a fresh assignment on the first 4404 ${trigger}`, async () => {
      await connectLLM();
      request.onSecondCall().resolves(assignmentResponse());
      if (trigger === 'setup failure') rejectSocketOpens(1, 1, registrationNotFoundClose.code);

      await closeAndRetry(
        trigger === 'established close' ? registrationNotFoundClose : shutdownClose
      );

      assert.calledTwice(request);
      assert.callCount(socketOpen, trigger === 'established close' ? 2 : 3);
      assert.isTrue(channel.isConnected());
      assert.equal(channel.getBinding(), updatedBinding);
      assertSocketAssignment(nextSocketUrl);
    });
  });

  it('pauses the assignment lookup while the browser reports offline', async () => {
    await connectLLM();
    const browser = new EventTarget();

    browser.navigator = {onLine: false};
    request.onSecondCall().resolves(assignmentResponse());
    global.window = browser;

    try {
      await closeAndRetry(registrationNotFoundClose);
      await clock.tickAsync(cooldownMs * 2);
      assert.calledOnce(request);
      assert.calledOnce(socketOpen);

      browser.navigator.onLine = true;
      browser.dispatchEvent(new Event('online'));
      await clock.tickAsync(settleBackoffMs);

      assert.calledTwice(request);
      assert.calledTwice(socketOpen);
      assertSocketAssignment(nextSocketUrl);
      assert.isTrue(channel.isConnected());
    } finally {
      try {
        await channel.disconnect(leaveClose);
      } finally {
        delete global.window;
      }
    }
  });

  [
    {label: 'a malformed URL', url: 'invalid-url'},
    {label: 'a non-WebSocket URL', url: 'https://llm.example.com/registrations/assignment-b'},
    {label: 'an uncataloged host', url: 'wss://other.example.com/registrations/assignment-b'},
    {label: 'a blank URL with token support off', url: '  ', tokenEnabled: false},
    {
      label: 'a non-string URL with token support off',
      url: {path: '/registration'},
      tokenEnabled: false,
    },
  ].forEach(({label, url, tokenEnabled = true}) => {
    it(`discards ${label} and requests another assignment after the cooldown`, async () => {
      webex.internal.feature.getFeature
        .withArgs('developer', DATA_CHANNEL_WITH_JWT_TOKEN)
        .resolves(tokenEnabled);
      await connectLLM();
      let lookupStarted;

      request.onSecondCall().callsFake(async () => {
        lookupStarted = Date.now();

        return assignmentResponse(url, 'rejected-binding');
      });
      request.onThirdCall().resolves(assignmentResponse());

      await closeAndRetry(registrationNotFoundClose);

      assert.calledTwice(request);
      assert.calledOnce(socketOpen);
      assert.equal(channel.getBinding(), originalBinding);

      await clock.tickAsync(lookupStarted + cooldownMs - Date.now() - 1);
      assert.calledTwice(request);
      assert.calledOnce(socketOpen);

      await clock.tickAsync(settleBackoffMs);
      assert.calledThrice(request);
      assert.calledTwice(socketOpen);
      assert.isTrue(channel.isConnected());
      assert.equal(channel.getBinding(), updatedBinding);
      assertSocketAssignment(nextSocketUrl, tokenEnabled ? 'transcription' : null);
    });
  });

  it('requests another assignment when a previously authorized replacement leaves the catalog', async () => {
    await connectLLM();
    const host = 'reassigned.example.com';
    const reassignedUrl = `wss://${host}/registrations/assignment-b`;
    const isValidHost = webex.internal.services.isValidHost.withArgs(host).returns(true);
    let lookupStarted;

    request.onSecondCall().callsFake(async () => {
      lookupStarted = Date.now();

      return assignmentResponse(reassignedUrl);
    });
    request.onThirdCall().resolves(assignmentResponse(nextSocketUrl, 'recovered-binding'));

    await closeAndRetry(registrationNotFoundClose);
    assert.isTrue(channel.isConnected());
    assert.equal(new URL(socketOpen.lastCall.args[0]).host, host);

    isValidHost.returns(false);
    await closeAndRetry();
    await clock.tickAsync(lookupStarted + cooldownMs - Date.now() - 1);

    assert.calledTwice(request);
    assert.calledTwice(socketOpen);
    assert.equal(channel.getBinding(), updatedBinding);

    await clock.tickAsync(settleBackoffMs);
    assert.calledThrice(request);
    assert.calledThrice(socketOpen);
    assertSocketAssignment(nextSocketUrl);
    assert.equal(channel.getBinding(), 'recovered-binding');
    assert.isTrue(channel.isConnected());
  });

  [
    {statusCode: 429, retryAfter: '90', firstRetryMs: 90_000},
    {statusCode: 503, retryAfter: '10', firstRetryMs: cooldownMs},
  ].forEach(({statusCode, retryAfter, firstRetryMs}) => {
    it(`honors Retry-After and the one-minute cooldown after assignment HTTP ${statusCode}`, async () => {
      await connectLLM();
      let lookupStarted;

      request.onSecondCall().callsFake(async () => {
        lookupStarted = Date.now();
        throw Object.assign(new Error('Test assignment retry'), {
          statusCode,
          headers: {'Retry-After': retryAfter},
        });
      });
      request.onThirdCall().resolves(assignmentResponse());

      await closeAndRetry(registrationNotFoundClose);
      assert.calledTwice(request);
      assert.calledOnce(socketOpen);

      await clock.tickAsync(lookupStarted + firstRetryMs - Date.now() - 1);
      assert.calledTwice(request);
      assert.calledOnce(socketOpen);

      await clock.tickAsync(settleBackoffMs);
      assert.calledThrice(request);
      assert.calledTwice(socketOpen);
      assert.isTrue(channel.isConnected());
      assertSocketAssignment(nextSocketUrl);
    });
  });

  it('retries after cooldown when OAuth refresh fails after a registration 401', async () => {
    await connectLLM();
    const oauthError = Object.assign(new Error('Test OAuth refresh failure'), {
      statusCode: 403,
      catalogAuthStatus: 401,
    });
    let lookupStarted;

    request.onSecondCall().callsFake(async () => {
      lookupStarted = Date.now();
      throw oauthError;
    });
    request.onThirdCall().resolves(assignmentResponse());

    await closeAndRetry(registrationNotFoundClose);
    assert.calledTwice(request);

    await clock.tickAsync(lookupStarted + cooldownMs - Date.now() - 1);
    assert.calledTwice(request);
    assert.calledOnce(socketOpen);

    await clock.tickAsync(settleBackoffMs);
    assert.calledThrice(request);
    assert.isTrue(channel.isConnected());
    assertSocketAssignment(nextSocketUrl);
  });

  it('retries a stalled Data Channel POST after its HTTP timeout and the cooldown', async () => {
    await connectLLM();
    const transportTimedOut = sinon.spy();
    const preparationMs = 15_000;
    let lookupStarted;

    request.onSecondCall().callsFake(({timeout}) => {
      lookupStarted = Date.now();

      // Model a browser POST dispatched after asynchronous request interceptors.
      return new Promise((resolve, reject) => {
        if (timeout > 0) {
          setTimeout(() => {
            transportTimedOut();
            reject(Object.assign(new Error('XMLHttpRequest timeout'), {statusCode: 0}));
          }, preparationMs + timeout);
        }
      });
    });
    request.onThirdCall().resolves(assignmentResponse());

    await closeAndRetry(registrationNotFoundClose);
    assert.calledTwice(request);
    assert.calledOnce(socketOpen);
    assert.notProperty(request.firstCall.args[0], 'timeout');
    const {signal, timeout} = request.secondCall.args[0];

    assert.isAbove(timeout, settleBackoffMs);
    assert.isBelow(preparationMs + timeout, cooldownMs);
    await clock.tickAsync(lookupStarted + preparationMs + timeout - Date.now() - 1);
    // Mercury has timed out URL selection, while the browser POST is still in flight.
    assert.isTrue(signal.aborted);
    assert.notCalled(transportTimedOut);
    assert.calledTwice(request);
    assert.calledOnce(socketOpen);

    await clock.tickAsync(1);
    assert.calledOnce(transportTimedOut);
    await clock.tickAsync(lookupStarted + cooldownMs - Date.now() - 1);
    assert.calledTwice(request);
    assert.calledOnce(socketOpen);

    await clock.tickAsync(settleBackoffMs);
    assert.calledThrice(request);
    assert.calledTwice(socketOpen);
    assert.isTrue(channel.isConnected());
    assertSocketAssignment(nextSocketUrl);
  });

  it('retries a registration 404 once on the same URL after the applicable cooldown', async () => {
    await connectLLM();
    let lookupStarted;

    request.onSecondCall().callsFake(async () => {
      lookupStarted = Date.now();
      throw Object.assign(new Error('Test registration not found'), {statusCode: 404});
    });
    request.onThirdCall().resolves(assignmentResponse());

    await closeAndRetry(registrationNotFoundClose);
    await clock.tickAsync(lookupStarted + cooldownMs - Date.now() - 1);
    assert.calledTwice(request);
    assert.calledOnce(socketOpen);

    await clock.tickAsync(cooldownMs * 2);
    assert.calledThrice(request);
    assert.include(request.secondCall.args[0], {method: 'POST', url: datachannelUrl});
    assert.include(request.thirdCall.args[0], {method: 'POST', url: datachannelUrl});
    assert.calledTwice(socketOpen);
    assert.isTrue(channel.isConnected());
    assertSocketAssignment(nextSocketUrl);
  });

  it('allows one 404 retry in a later recovery after a successful reassignment', async () => {
    await connectLLM();
    const notFound = Object.assign(new Error('Test registration not found'), {statusCode: 404});

    request.onSecondCall().rejects(notFound);
    request.onThirdCall().resolves(assignmentResponse());
    request.onCall(3).rejects(notFound);
    request.onCall(4).resolves(assignmentResponse(llmSocketUrl, originalBinding));

    await closeAndRetry(registrationNotFoundClose);
    await clock.tickAsync(cooldownMs * 2);
    assert.calledThrice(request);
    assert.isTrue(channel.isConnected());

    await closeAndRetry(registrationNotFoundClose);
    await clock.tickAsync(cooldownMs * 2);

    assert.callCount(request, 5);
    assert.include(request.lastCall.args[0], {method: 'POST', url: datachannelUrl});
    assert.isTrue(channel.isConnected());
    assertSocketAssignment(llmSocketUrl);
  });

  it('stops after a second registration 404 on the same URL', async () => {
    await connectLLM();
    const notFound = Object.assign(new Error('Test registration not found'), {statusCode: 404});

    request.onSecondCall().rejects(notFound);
    request.onThirdCall().rejects(notFound);

    await closeAndRetry(registrationNotFoundClose);
    await clock.tickAsync(cooldownMs * 3);

    assert.calledThrice(request);
    assert.include(request.thirdCall.args[0], {method: 'POST', url: datachannelUrl});
    assert.calledOnce(socketOpen);
    assert.isFalse(channel.isConnected());
  });

  [403, 410].forEach((statusCode) => {
    it(`stops automatic registration retries after assignment HTTP ${statusCode}`, async () => {
      await connectLLM();
      request
        .onSecondCall()
        .rejects(Object.assign(new Error('Test endpoint failure'), {statusCode}));
      request.onThirdCall().resolves(assignmentResponse());

      await closeAndRetry(registrationNotFoundClose);
      await clock.tickAsync(cooldownMs * 2);

      assert.calledTwice(request);
      assert.calledOnce(socketOpen);
      assert.isFalse(channel.isConnected());
      assert.isTrue(channel.isConnecting());
      channel.registerAndConnect(locusUrl, datachannelUrl);
      await clock.tickAsync(0);
      assert.calledTwice(request);

      await channel.registerAndConnect(locusUrl, freshEndpoint);

      assert.calledThrice(request);
      assert.include(request.thirdCall.args[0], {method: 'POST', url: freshEndpoint});
      assert.isTrue(channel.isConnected());
      assertSocketAssignment(nextSocketUrl);
    });
  });

  [403, 404, 410].forEach((statusCode) => {
    it(`keeps registration stopped after HTTP ${statusCode} on the last Mercury attempt`, async () => {
      webex.config.llm.maxRetries = 1;
      await connectLLM();
      request
        .onSecondCall()
        .rejects(Object.assign(new Error('Test registration not found'), {statusCode: 404}));
      request
        .onThirdCall()
        .rejects(Object.assign(new Error('Test terminal registration response'), {statusCode}));

      await closeAndRetry(registrationNotFoundClose);
      await clock.tickAsync(cooldownMs * 3);

      assert.calledThrice(request);
      assert.isFalse(channel.isConnecting());
      assert.isTrue(channel.isRegistrationRetryStopped());

      await channel.registerAndConnect(locusUrl, datachannelUrl);
      assert.calledThrice(request);
      assert.calledOnce(socketOpen);

      request.onCall(3).resolves(assignmentResponse());
      await channel.registerAndConnect(locusUrl, freshEndpoint);

      assert.callCount(request, 4);
      assert.include(request.lastCall.args[0], {method: 'POST', url: freshEndpoint});
      assert.isTrue(channel.isConnected());
      assert.isFalse(channel.isRegistrationRetryStopped());
    });
  });

  [404, 410].forEach((statusCode) => {
    it(`cancels recovery after registration HTTP ${statusCode} when the meeting is left`, async () => {
      await connectLLM();
      request
        .onSecondCall()
        .rejects(Object.assign(new Error('Test endpoint failure'), {statusCode}));

      await closeAndRetry(registrationNotFoundClose);
      assert.isTrue(channel.isConnecting());

      await channel.disconnect(leaveClose);
      await clock.tickAsync(cooldownMs * 2);

      assert.isFalse(channel.isConnecting());
      assert.calledTwice(request);
      assert.calledOnce(socketOpen);
    });
  });

  it('cancels the scheduled 404 retry when the Data Channel endpoint changes', async () => {
    await connectLLM();
    request
      .onSecondCall()
      .rejects(Object.assign(new Error('Test registration not found'), {statusCode: 404}));
    request.onThirdCall().resolves(assignmentResponse());

    await closeAndRetry(registrationNotFoundClose);
    await channel.registerAndConnect(locusUrl, freshEndpoint);
    await clock.tickAsync(cooldownMs * 2);

    assert.calledThrice(request);
    assert.include(request.thirdCall.args[0], {method: 'POST', url: freshEndpoint});
    assert.calledTwice(socketOpen);
    assert.isTrue(channel.isConnected());
    assertSocketAssignment(nextSocketUrl);
  });

  it('aborts an in-flight lookup on leave and ignores its late response', async () => {
    await connectLLM();
    const delayed = deferredResponse();
    const online = sinon.spy();

    request.onSecondCall().returns(delayed.promise);
    channel.on('online', online);

    await closeAndRetry(registrationNotFoundClose);
    const {signal} = request.secondCall.args[0];

    await channel.disconnect(leaveClose);
    assert.isTrue(signal.aborted);
    delayed.resolve(assignmentResponse());
    await clock.tickAsync(cooldownMs * 2);

    assert.calledTwice(request);
    assert.calledOnce(socketOpen);
    assert.notCalled(online);
    assert.isUndefined(channel.getBinding());
    assert.isFalse(channel.isConnected());
  });

  it('does not publish a replacement binding when authorization completes after leave', async () => {
    await connectLLM();
    const authorization = deferredResponse();
    const online = sinon.spy();

    pendingAuthorization = authorization;
    request.onSecondCall().resolves(assignmentResponse());
    channel.on('online', online);

    await closeAndRetry(registrationNotFoundClose);
    assert.calledTwice(socketOpen);
    assert.equal(channel.getBinding(), originalBinding);

    await channel.disconnect(leaveClose);
    authorization.resolve();
    await clock.tickAsync(0);

    assert.notCalled(online);
    assert.isUndefined(channel.getBinding());
    assert.isFalse(channel.isConnected());
  });

  it('keeps default practice channels on their initial assignment after three failed setups', async () => {
    await connectLLM({});
    rejectSocketOpens(1, 3);

    await closeAndRetry();

    assert.calledOnce(request);
    assert.callCount(socketOpen, 5);
    assert.equal(channel.getBinding(), originalBinding);
    assert.isTrue(channel.isConnected());
    assertSocketAssignment(llmSocketUrl);
  });
});
