import 'jsdom-global/register';
import {assert} from '@webex/test-helper-chai';
import WebexCore from '@webex/webex-core';
import {Socket} from '@webex/internal-plugin-mercury';
import '@webex/internal-plugin-llm/src';
import '@webex/plugin-meetings/src';
import {config} from '@webex/internal-plugin-llm/src/llm';
import {DATA_CHANNEL_WITH_JWT_TOKEN} from '@webex/internal-plugin-llm/src/constants';
import sinon from 'sinon';

// The Babel runtime shim captures Date.now before Sinon installs the clock.
jest.mock('@babel/runtime-corejs2/core-js/date/now', () => () => new Date().getTime());

describe('LLM registration through the Meetings HTTP pipeline', () => {
  const locusUrl = 'https://locus.example.com/locus/api/v1/loci/meeting';
  const registrationUrl = 'https://llm.example.com/data-channel/locus/meeting/registrations';
  const initialAssignment = {
    webSocketUrl: 'wss://llm.example.com/registrations/a',
    binding: 'binding-a',
  };
  const newAssignment = {
    webSocketUrl: 'wss://llm.example.com/registrations/b',
    binding: 'binding-b',
  };
  // Unsigned synthetic JWT with no expiration claim.
  const dataChannelToken = 'eyJhbGciOiJub25lIn0.eyJzdWIiOiJ0ZXN0In0.';
  const cooldown = 60_000;
  const retryAfter = 120_000;
  const leaveClose = {code: 3050, reason: 'done (permanent)'};
  let clock;
  let webex;
  let channel;
  let registrationRecovery;
  let recoveryResponses;
  let recoveryPosts;
  let refreshDataChannelToken;
  let refreshCredentials;

  beforeEach(() => {
    clock = sinon.useFakeTimers();
    recoveryResponses = [];
    recoveryPosts = [];
    let initialRegistration = true;
    const transport = async (options) => {
      // WebexCore can request its initial service catalog as part of startup.
      if (options.uri !== registrationUrl && !options.isLlmReassignment) {
        return {statusCode: 200, headers: {}, body: {}, options};
      }
      if (!initialRegistration) recoveryPosts.push({at: clock.now, url: options.uri});
      assert.equal(options.method, 'POST');
      assert.equal(options.headers['Data-Channel-Auth-Token'], dataChannelToken);
      assert.includeMembers(
        options.interceptors.map((interceptor) => interceptor.constructor.name),
        ['AuthInterceptor', 'DataChannelAuthTokenInterceptor', 'LocusRetryStatusInterceptor']
      );
      const response = initialRegistration
        ? {statusCode: 200, body: initialAssignment}
        : recoveryResponses.shift();
      initialRegistration = false;

      assert.exists(response, 'unexpected extra recovery POST');

      return {headers: {}, options, ...(await response)};
    };
    const connectionConfig = {
      ...config.llm,
      backoffTimeReset: 1,
      backoffTimeMax: 4,
      maxRetries: 10,
    };
    webex = new WebexCore({
      config: {
        defaultRequestOptions: {request: transport},
        llm: connectionConfig,
        mercury: connectionConfig,
      },
    });

    ['debug', 'info', 'log', 'warn', 'error'].forEach((level) => sinon.stub(webex.logger, level));
    sinon.stub(webex.internal.feature, 'getFeature').resolves(false);
    webex.internal.feature.getFeature
      .withArgs('developer', DATA_CHANNEL_WITH_JWT_TOKEN)
      .resolves(true);
    sinon.stub(webex.internal.services, 'isValidHost').withArgs('llm.example.com').returns(true);
    sinon.stub(webex.internal.services, 'getServiceFromUrl').returns({name: 'data-channel'});
    sinon.stub(webex.internal.services, 'waitForService').resolves(registrationUrl);
    sinon.stub(webex.internal.device, 'register').resolves();
    sinon.stub(webex.credentials, 'getUserToken').resolves('Bearer test-user-token');
    refreshCredentials = sinon.stub(webex.credentials, 'refresh').resolves();
    sinon.stub(Socket.prototype, 'open').callsFake(function open(url) {
      Object.defineProperty(this, 'url', {value: url, configurable: true});

      return Promise.resolve();
    });
    sinon.stub(Socket.prototype, 'close').callsFake(function close(options = leaveClose) {
      this.emit('close', options);

      return Promise.resolve();
    });

    registrationRecovery = {
      datachannelUrl: registrationUrl,
      lookupNotBefore: 0,
      registrationRetry: 'available',
    };
    refreshDataChannelToken = sinon.stub().resolves({body: {token: dataChannelToken}});
    channel = createChannel();
  });

  function createChannel() {
    const nextChannel = webex.internal.llm.createChannel({
      enableFailover: true,
      registrationRecovery,
    });

    nextChannel.setRefreshHandler(refreshDataChannelToken);

    return nextChannel;
  }

  async function recreateChannel() {
    await channel.disconnect(leaveClose);
    channel = createChannel();
  }

  afterEach(async () => {
    try {
      await channel?.disconnect(leaveClose);
      await clock.tickAsync(0);
    } finally {
      sinon.restore();
    }
  });

  async function startRecovery() {
    await channel.registerAndConnect(locusUrl, registrationUrl, dataChannelToken);
    channel.getSocket().emit('close', {code: 4404, reason: 'Registration not found'});
    await clock.tickAsync(5);
    assert.lengthOf(recoveryPosts, 1);
  }

  [429, 503].forEach((statusCode) => {
    it(`honors Retry-After and cooldown after the real pipeline handles HTTP ${statusCode}`, async () => {
      recoveryResponses = [
        {statusCode, headers: {'retry-after': '120'}},
        {statusCode: 200, body: newAssignment},
      ];
      await startRecovery();
      const firstPost = recoveryPosts[0].at;

      await clock.tickAsync(firstPost + cooldown - clock.now);
      assert.lengthOf(recoveryPosts, 1);
      await clock.tickAsync(retryAfter - cooldown - 1);
      assert.lengthOf(recoveryPosts, 1);
      await clock.tickAsync(1);

      assert.deepEqual(recoveryPosts, [
        {at: firstPost, url: registrationUrl},
        {at: firstPost + retryAfter, url: registrationUrl},
      ]);
      assert.equal(channel.getBinding(), newAssignment.binding);
      assert.notCalled(refreshDataChannelToken);
      assert.notCalled(refreshCredentials);
    });
  });

  [403, 410].forEach((statusCode) => {
    it(`stops registration retries after the real pipeline handles HTTP ${statusCode}`, async () => {
      recoveryResponses = [{statusCode}];
      await startRecovery();
      await clock.tickAsync(retryAfter * 2);

      assert.lengthOf(recoveryPosts, 1);
      assert.isTrue(channel.isRegistrationRetryStopped());
      assert.notCalled(refreshDataChannelToken);
      assert.notCalled(refreshCredentials);
    });
  });

  it('retries HTTP 404 once on the same URL after cooldown, then stops on a second 404', async () => {
    recoveryResponses = [{statusCode: 404}, {statusCode: 404}];
    await startRecovery();
    const firstPost = recoveryPosts[0].at;

    await clock.tickAsync(firstPost + cooldown - 1 - clock.now);
    assert.lengthOf(recoveryPosts, 1);
    await clock.tickAsync(retryAfter);

    assert.lengthOf(recoveryPosts, 2);
    assert.equal(recoveryPosts[1].url, recoveryPosts[0].url);
    assert.isTrue(channel.isRegistrationRetryStopped());
    assert.notCalled(refreshDataChannelToken);
    assert.notCalled(refreshCredentials);
  });

  it('carries the HTTP 404 cooldown and retry limit across channel recreation', async () => {
    recoveryResponses = [{statusCode: 404}, {statusCode: 404}];
    await startRecovery();
    const firstPost = recoveryPosts[0].at;

    await clock.tickAsync(firstPost + 20_000 - clock.now);
    await recreateChannel();
    channel.registerAndConnect(locusUrl, registrationUrl, dataChannelToken).catch(() => undefined);
    await clock.tickAsync(firstPost + cooldown - 1 - clock.now);
    assert.lengthOf(recoveryPosts, 1);
    await clock.tickAsync(1);

    assert.deepEqual(recoveryPosts, [
      {at: firstPost, url: registrationUrl},
      {at: firstPost + cooldown, url: registrationUrl},
    ]);
    assert.isTrue(channel.isRegistrationRetryStopped());
    assert.isFalse(channel.isConnected());

    await recreateChannel();
    channel.registerAndConnect(locusUrl, registrationUrl, dataChannelToken).catch(() => undefined);
    await clock.tickAsync(cooldown * 2);

    assert.lengthOf(recoveryPosts, 2);
    assert.isTrue(channel.isRegistrationRetryStopped());
    assert.isFalse(channel.isConnected());
  });

  it('does not retry a second time if the allowed 404 retry times out during recreation', async () => {
    let timeOutRetry;

    recoveryResponses = [
      {statusCode: 404},
      new Promise((resolve, reject) => {
        timeOutRetry = reject;
      }),
      {statusCode: 200, body: newAssignment},
    ];
    await startRecovery();
    const firstPost = recoveryPosts[0].at;

    await clock.tickAsync(firstPost + cooldown - clock.now);
    assert.deepEqual(recoveryPosts, [
      {at: firstPost, url: registrationUrl},
      {at: firstPost + cooldown, url: registrationUrl},
    ]);

    await recreateChannel();
    const connection = channel
      .registerAndConnect(locusUrl, registrationUrl, dataChannelToken)
      .catch(() => undefined);

    timeOutRetry(Object.assign(new Error('XMLHttpRequest timeout'), {statusCode: 0}));
    await clock.tickAsync(cooldown * 2);
    await connection;

    assert.lengthOf(recoveryPosts, 2);
    assert.isTrue(channel.isRegistrationRetryStopped());
    assert.isFalse(channel.isConnected());
  });

  it('starts the 404 cooldown at the POST dispatch after a delayed token refresh', async () => {
    const tokenRefreshDelay = 10_000;
    // An unsigned synthetic JWT with exp set to one second, inside the expiry buffer.
    const expiringToken = 'eyJhbGciOiJub25lIn0.eyJleHAiOjF9.';

    await channel.registerAndConnect(locusUrl, registrationUrl, dataChannelToken);
    channel.setDatachannelToken(expiringToken);
    refreshDataChannelToken.callsFake(
      () =>
        new Promise((resolve) => {
          setTimeout(
            () => resolve({body: {datachannelToken: dataChannelToken}}),
            tokenRefreshDelay
          );
        })
    );
    recoveryResponses = [{statusCode: 404}, {statusCode: 200, body: newAssignment}];

    const closedAt = clock.now;

    channel.getSocket().emit('close', {code: 4404, reason: 'Registration not found'});
    await clock.tickAsync(tokenRefreshDelay - 1);
    assert.calledOnce(refreshDataChannelToken);
    assert.isEmpty(recoveryPosts);
    await clock.tickAsync(1);
    assert.deepEqual(recoveryPosts, [{at: closedAt + tokenRefreshDelay, url: registrationUrl}]);
    const firstPost = recoveryPosts[0].at;

    await clock.tickAsync(20_000);
    await recreateChannel();
    const retry = channel.registerAndConnect(locusUrl, registrationUrl, dataChannelToken);

    await clock.tickAsync(firstPost + cooldown - 1 - clock.now);
    assert.lengthOf(recoveryPosts, 1);
    await clock.tickAsync(1);
    await retry;

    assert.deepEqual(recoveryPosts, [
      {at: firstPost, url: registrationUrl},
      {at: firstPost + cooldown, url: registrationUrl},
    ]);
    assert.equal(channel.getBinding(), newAssignment.binding);
  });

  it('honors the prior registration Retry-After deadline after channel recreation', async () => {
    recoveryResponses = [
      {statusCode: 503, headers: {'retry-after': '120'}},
      {statusCode: 200, body: newAssignment},
    ];
    await startRecovery();
    const firstPost = recoveryPosts[0].at;

    await recreateChannel();
    const retry = channel.registerAndConnect(locusUrl, registrationUrl, dataChannelToken);

    await clock.tickAsync(firstPost + retryAfter - 1 - clock.now);
    assert.lengthOf(recoveryPosts, 1);
    await clock.tickAsync(1);
    await retry;

    assert.deepEqual(recoveryPosts, [
      {at: firstPost, url: registrationUrl},
      {at: firstPost + retryAfter, url: registrationUrl},
    ]);
    assert.equal(channel.getBinding(), newAssignment.binding);
  });

  it('waits for the prior request to settle before the replacement channel registers', async () => {
    let finishRequest;

    recoveryResponses = [
      new Promise((resolve) => {
        finishRequest = resolve;
      }),
      {statusCode: 200, body: newAssignment},
    ];
    await startRecovery();
    const firstPost = recoveryPosts[0].at;
    const retiredChannel = channel;

    await recreateChannel();
    const retry = channel.registerAndConnect(locusUrl, registrationUrl, dataChannelToken);

    await clock.tickAsync(firstPost + cooldown + 1 - clock.now);
    assert.lengthOf(recoveryPosts, 1);
    finishRequest({statusCode: 200, body: initialAssignment});
    await clock.tickAsync(0);
    await retry;

    assert.deepEqual(recoveryPosts, [
      {at: firstPost, url: registrationUrl},
      {at: firstPost + cooldown + 1, url: registrationUrl},
    ]);
    assert.isFalse(retiredChannel.isConnected());
    assert.equal(channel.getBinding(), newAssignment.binding);
  });

  it('cancels a replacement channel waiting to retry the same registration when leaving', async () => {
    recoveryResponses = [{statusCode: 404}];
    await startRecovery();
    await recreateChannel();
    const retry = channel
      .registerAndConnect(locusUrl, registrationUrl, dataChannelToken)
      .catch(() => undefined);

    await clock.tickAsync(0);
    await channel.disconnect(leaveClose);
    await clock.tickAsync(cooldown * 2);
    await retry;

    assert.lengthOf(recoveryPosts, 1);
    assert.isFalse(channel.isConnected());
  });
});
