/*!
 * Copyright (c) 2026 Cisco Systems, Inc. See LICENSE file.
 */

import sinon from 'sinon';
import {defaults, HttpStatusInterceptor} from '@webex/http-core';
import {assert} from '@webex/test-helper-chai';
import MockWebex from '@webex/test-helper-mock-webex';
import {
  AuthInterceptor,
  Credentials,
  RedirectInterceptor,
  Services,
  ServicesV2,
  Token,
  WebexHttpError,
  grantErrors,
} from '@webex/webex-core';

const gateway = 'wcc-api-gateway';
const gatewayUrl = 'https://gateway.example.com/';
const unknownGateway = `service-interceptor: '${gateway}' is not a known service`;
const gatewayCatalog = {
  activeServices: {[gateway]: gateway},
  hostCatalog: {},
  serviceLinks: {[gateway]: gatewayUrl},
  services: [
    {id: gateway, serviceName: gateway, serviceUrls: [{baseUrl: gatewayUrl, priority: 1}]},
  ],
};

const httpError = (statusCode, options, body) =>
  Object.assign(new Error(`HTTP ${statusCode}`), {statusCode, options, body});

describe.each([
  ['v1', Services],
  ['v2', ServicesV2],
])('Services %s authenticated catalog lookup', (_version, Implementation) => {
  let auth;
  let clock;
  let services;
  let transport;
  let webex;

  const makeToken = (value, refreshToken) =>
    new Token({access_token: value, refresh_token: refreshToken}, {parent: webex});

  const lookupError = (lookup = services.waitForPostauthService(gateway)) =>
    Promise.all([assert.isRejected(lookup), clock.tickAsync(5001)]).then(([error]) => error);

  const holdCatalogResponse = () => {
    let respond;

    transport.withArgs(sinon.match({service: 'u2c', resource: '/catalog'})).returns(
      new Promise((resolve) => {
        respond = resolve;
      })
    );

    return respond;
  };

  beforeEach(async () => {
    clock = sinon.useFakeTimers();
    webex = new MockWebex({children: {services: Implementation, credentials: Credentials}});
    services = webex.internal.services;
    webex.internal.metrics.submitClientMetrics = sinon.stub();
    webex.config.services = {servicesNotNeedValidation: []};
    webex.config.maxAuthenticationReplays = 1;
    webex.credentials.supertoken = makeToken('existing-access-token');
    sinon
      .stub(webex.credentials, 'getUserToken')
      .callsFake(async () => webex.credentials.supertoken);
    auth = new AuthInterceptor({webex});
    transport = sinon.stub();
    webex.request.callsFake(async (options) => {
      await auth.onRequest(options);
      const {statusCode, body} = await transport(options);

      return statusCode >= 400
        ? auth.onResponseError(options, httpError(statusCode, options, body))
        : {body};
    });
    await services.updateCatalog('preauth', {hostCatalog: {}, serviceLinks: {}, services: []});
  });

  afterEach(() => {
    sinon.restore();
    clock.restore();
  });

  it.each([
    [401, 'invalid_access_token'],
    [403, 'access_denied'],
  ])('surfaces a catalog %i only through the authenticated lookup', async (statusCode, reason) => {
    transport.resolves({statusCode});
    await assert.isRejected(services.updateServices());

    const generic = assert.isRejected(services.waitForService({name: 'unknown-service'}));
    const error = await lookupError();

    assert.include(error, {message: reason, reason, statusCode});
    assert.include((await generic).message, "'unknown-service' was not found");
  });

  it.each(['limited', 'signin'])('ignores an auth error from the %s catalog', async (from) => {
    transport.resolves({statusCode: 403});
    await assert.isRejected(services.updateServices({from, query: {orgId: 'org'}}));
    transport.resolves({statusCode: 503});

    assert.strictEqual((await lookupError()).message, unknownGateway);
  });

  it('holds the catalog attempt used by a lookup when a later attempt fails with 503', async () => {
    transport.resolves({statusCode: 403});
    const firstAttempt = assert.isRejected(services.updateServices());
    const pending = services.waitForPostauthService(gateway);

    await firstAttempt;
    transport.resolves({statusCode: 503});
    await assert.isRejected(services.updateServices());

    assert.include(await lookupError(pending), {statusCode: 403, reason: 'access_denied'});
    assert.strictEqual((await lookupError()).message, unknownGateway);
  });

  it('retries discovery on a later lookup after a transient failure', async () => {
    transport.onFirstCall().resolves({statusCode: 503});
    transport.onSecondCall().resolves({statusCode: 200, body: gatewayCatalog});

    assert.strictEqual((await lookupError()).message, unknownGateway);
    assert.strictEqual(await services.waitForPostauthService(gateway), gatewayUrl);
    assert.calledTwice(transport);
  });

  it.each([200, 403])(
    'joins an in-flight catalog request after a preauth-only warm start (%i)',
    async (statusCode) => {
      let respond;

      services._getCatalog().isReady = true;
      transport.callsFake(
        () =>
          new Promise((resolve) => {
            respond = resolve;
          })
      );

      const first = services.waitForPostauthService(gateway).catch((error) => error);
      await clock.tickAsync(0);
      const second = services.waitForPostauthService(gateway).catch((error) => error);

      respond({statusCode, body: gatewayCatalog});
      const results = await Promise.all([first, second]);

      if (statusCode === 403) {
        assert.include(results[0], {statusCode, reason: 'access_denied'});
        assert.include(results[1], {statusCode, reason: 'access_denied'});
      } else {
        assert.deepEqual(results, [gatewayUrl, gatewayUrl]);
      }
      assert.calledOnce(transport);
    }
  );

  it.each([401, 403, 503])(
    'classifies a refresh HTTP %i after a catalog 401',
    async (refreshCode) => {
      webex.credentials.supertoken = makeToken('existing-access-token', 'refresh-token');
      const denied = httpError(refreshCode);
      sinon.stub(webex.credentials, 'refresh').rejects(denied);
      transport.resolves({statusCode: 401});
      const otherRequest = {headers: {}};
      const [catalogError, otherError] = await Promise.all([
        assert.isRejected(services.updateServices()),
        assert.isRejected(auth.onResponseError(otherRequest, httpError(401, otherRequest))),
      ]);

      assert.strictEqual(catalogError, denied);
      assert.strictEqual(otherError, denied);
      assert.strictEqual(otherError.statusCode, refreshCode);
      assert.notProperty(otherError, 'reason');
      const error = await lookupError();

      if (refreshCode === 503) {
        assert.strictEqual(error.message, unknownGateway);
      } else {
        assert.include(error, {statusCode: 401, reason: 'invalid_access_token'});
      }
    }
  );

  it('recognizes an OAuth refresh callback rejection with a Response status', async () => {
    webex.credentials.supertoken = makeToken('existing-access-token', 'refresh-token');
    const denied = Object.assign(new Error('Refresh denied'), {status: 403});

    sinon.stub(webex.credentials, 'refresh').rejects(denied);
    transport.resolves({statusCode: 401});
    await assert.isRejected(services.updateServices(), denied.message);

    assert.include(await lookupError(), {statusCode: 401, reason: 'invalid_access_token'});
  });

  it('reports invalid_grant after credentials clear the rejected token', async () => {
    webex.credentials.supertoken = makeToken('existing-access-token', 'refresh-token');
    sinon
      .stub(webex.credentials.supertoken, 'refresh')
      .rejects(
        new grantErrors.InvalidGrantError({error: 'invalid_grant', error_description: 'revoked'})
      );
    transport.resolves({statusCode: 401});
    await assert.isRejected(services.updateServices(), 'revoked');

    assert.isUndefined(webex.credentials.supertoken);
    assert.include(await lookupError(), {statusCode: 401, reason: 'invalid_access_token'});

    webex.credentials.supertoken = makeToken('new-session');
    transport.resolves({statusCode: 200, body: gatewayCatalog});
    assert.strictEqual(await services.waitForPostauthService(gateway), gatewayUrl);
    assert.calledTwice(transport);
  });

  describe('when an independent OAuth refresh clears the token before the catalog returns 401', () => {
    let respond;
    let catalogRejection;

    beforeEach(async () => {
      const otherRequest = {headers: {}};

      webex.credentials.supertoken = makeToken('existing-access-token', 'refresh-token');
      respond = holdCatalogResponse();
      const refreshRequest = transport.withArgs(
        sinon.match.hasNested('form.grant_type', 'refresh_token')
      );

      refreshRequest.resolves({
        statusCode: 400,
        body: {error: 'invalid_grant', error_description: 'revoked'},
      });
      catalogRejection = assert.isRejected(services.updateServices(), 'HTTP 401');
      await clock.tickAsync(0);
      assert.calledOnceWithMatch(transport, {service: 'u2c', resource: '/catalog'});

      await assert.isRejected(
        auth.onResponseError(otherRequest, httpError(401, otherRequest)),
        grantErrors.InvalidGrantError,
        'revoked'
      );
      assert.calledOnce(refreshRequest);
      assert.isUndefined(webex.credentials.supertoken);
    });

    it('preserves the in-flight catalog denial as invalid_access_token', async () => {
      const lookup = services.getPostauthCatalogAuthError();

      respond({statusCode: 401});
      await catalogRejection;

      assert.include(await lookup, {statusCode: 401, reason: 'invalid_access_token'});
      assert.include(await lookupError(), {statusCode: 401, reason: 'invalid_access_token'});
      assert.calledTwice(transport);
    });

    it.each([
      ['explicit invalidation', () => webex.credentials.invalidate()],
      ['logout', () => webex.trigger('client:logout')],
      [
        'replacement credentials',
        () => {
          webex.credentials.supertoken = makeToken('new-session');
        },
      ],
    ])('ignores the delayed catalog denial after %s', async (_scenario, endSession) => {
      await endSession();
      respond({statusCode: 401});
      await catalogRejection;

      assert.isUndefined(await services.getPostauthCatalogAuthError());
      assert.calledTwice(transport);
    });
  });

  describe('#getPostauthCatalogAuthError()', () => {
    const readSettledOutcome = async () => {
      const settled = sinon.spy();
      const result = services.getPostauthCatalogAuthError();

      result.then(settled, settled);
      await clock.tickAsync(0);
      assert.calledOnce(settled);

      return result;
    };

    it.each([false, true])(
      'reads a settled denial without starting lookup or waiting (catalog ready: %s)',
      async (isReady) => {
        const waitForCatalog = sinon.spy(services, 'waitForCatalog');
        const waitForService = sinon.spy(services, 'waitForService');

        services._getCatalog().isReady = isReady;
        assert.isUndefined(await readSettledOutcome());
        assert.notCalled(transport);

        transport.resolves({statusCode: 403});
        await assert.isRejected(services.updateServices());

        assert.include(await readSettledOutcome(), {
          message: 'access_denied',
          reason: 'access_denied',
          statusCode: 403,
        });
        assert.notCalled(waitForCatalog);
        assert.notCalled(waitForService);
        assert.calledOnceWithMatch(transport, {service: 'u2c', resource: '/catalog'});
      }
    );

    it('returns no auth error when an in-flight catalog request fails with 503', async () => {
      const respond = holdCatalogResponse();
      const failed = assert.isRejected(services.updateServices());
      const settled = sinon.spy();
      const outcome = services.getPostauthCatalogAuthError();

      outcome.then(settled, settled);
      await clock.tickAsync(0);
      assert.notCalled(settled);

      respond({statusCode: 503});
      await failed;

      assert.isUndefined(await outcome);
      assert.calledOnceWithMatch(transport, {service: 'u2c', resource: '/catalog'});
    });

    it('bounds the wait for an existing catalog request without starting another', async () => {
      holdCatalogResponse();
      services.updateServices();

      const outcome = services.getPostauthCatalogAuthError();
      const [result] = await Promise.all([outcome, clock.tickAsync(5001)]);

      assert.isUndefined(result);
      assert.calledOnceWithMatch(transport, {service: 'u2c', resource: '/catalog'});
    });
  });

  it('ignores a late catalog failure after credentials are replaced', async () => {
    let respond;
    transport.callsFake(
      () =>
        new Promise((resolve) => {
          respond = resolve;
        })
    );
    const failed = assert.isRejected(services.updateServices());
    await clock.tickAsync(0);

    webex.credentials.supertoken = makeToken('new-session');
    respond({statusCode: 403});
    await failed;
    transport.resolves({statusCode: 503});

    assert.strictEqual((await lookupError()).message, unknownGateway);
  });

  it('attributes a catalog denial to the credential attached after an async token lookup', async () => {
    let resolveToken;

    webex.credentials.getUserToken.callsFake(
      () =>
        new Promise((resolve) => {
          resolveToken = resolve;
        })
    );
    transport.resolves({statusCode: 403});
    const failed = assert.isRejected(services.updateServices());

    await clock.tickAsync(0);
    webex.credentials.supertoken = makeToken('replacement-token');
    resolveToken(webex.credentials.supertoken);
    await failed;

    assert.include(await lookupError(), {statusCode: 403, reason: 'access_denied'});
  });

  it.each([
    [403, 'the waiting session', false],
    [403, 'a later sign-in', true],
    [200, 'the waiting session', false],
    [200, 'a later sign-in', true],
  ])('handles a rebound catalog HTTP %i for %s', async (statusCode, _scenario, replaceAgain) => {
    const credentials = webex.credentials;
    const userScope = 'spark:widgets';
    const superScope = `spark:kms ${userScope}`;
    const original = makeToken('original-session');
    const bound = makeToken('bound-session');
    const waiting = replaceAgain ? makeToken('waiting-session') : bound;
    const originalChild = makeToken('original-child');
    const boundChild = makeToken('bound-child');
    let resolveOriginalChild;
    const successful = statusCode === 200;

    if (successful) {
      await services.updateCatalog('postauth', {hostCatalog: {}, serviceLinks: {}, services: []});
      services._getCatalog().isReady = true;
    }

    original.scope = superScope;
    bound.scope = superScope;
    originalChild.scope = userScope;
    boundChild.scope = userScope;
    credentials.getUserToken.restore();
    credentials.supertoken = original;
    const originalDownscope = sinon.stub(original, 'downscope').returns(
      new Promise((resolve) => {
        resolveOriginalChild = resolve;
      })
    );
    const boundDownscope = sinon.stub(bound, 'downscope').resolves(boundChild);
    transport.resolves({statusCode, body: successful ? gatewayCatalog : undefined});
    const update = services.updateServices();
    const collection = successful ? update : assert.isRejected(update);

    await clock.tickAsync(0);
    assert.calledOnceWithExactly(originalDownscope, userScope);
    assert.notCalled(transport);
    const earlierRegistration = successful
      ? undefined
      : services.waitForPostauthService(gateway).catch((error) => error);
    credentials.supertoken = waiting;
    const completed = sinon.spy((outcome) => outcome);
    const registration = services.waitForPostauthService(gateway).then(completed, completed);

    await clock.tickAsync(1);
    assert.notCalled(completed);
    if (replaceAgain) credentials.supertoken = bound;
    resolveOriginalChild(originalChild);

    const collectionOutcome = await collection;
    await clock.tickAsync(1);
    assert.calledOnce(completed);
    const result = await registration;
    const authError = {statusCode: 403, reason: 'access_denied'};

    if (successful) {
      assert.strictEqual(services.get(gateway), gatewayUrl);
      assert.isUndefined(await services.getPostauthCatalogAuthError());
    } else {
      assert.include(collectionOutcome, {statusCode: 403});
      assert.strictEqual((await earlierRegistration).message, unknownGateway);
      assert.include(await services.getPostauthCatalogAuthError(), authError);
    }
    if (replaceAgain) {
      assert.strictEqual(result.message, unknownGateway);
    } else if (successful) {
      assert.strictEqual(result, gatewayUrl);
    } else {
      assert.include(result, authError);
    }
    assert.calledOnceWithExactly(boundDownscope, userScope);
    assert.calledOnceWithMatch(transport, {headers: {authorization: boundChild.toString()}});
  });

  it('discards an old downscope result and resolves the gateway under replacement credentials', async () => {
    const userScope = 'spark:widgets';
    const superScope = `spark:kms ${userScope}`;
    const oldSupertoken = makeToken('old-session');
    const replacement = makeToken('replacement-session');
    const oldChild = makeToken('old-child');
    const replacementChild = makeToken('replacement-child');
    let resolveOldToken;

    oldSupertoken.scope = superScope;
    replacement.scope = superScope;
    oldChild.scope = userScope;
    replacementChild.scope = userScope;
    webex.credentials.getUserToken.restore();
    webex.credentials.supertoken = oldSupertoken;
    const oldDownscope = sinon.stub(oldSupertoken, 'downscope').returns(
      new Promise((resolve) => {
        resolveOldToken = resolve;
      })
    );
    const newDownscope = sinon.stub(replacement, 'downscope').resolves(replacementChild);
    transport.withArgs(sinon.match({headers: {authorization: oldChild.toString()}})).resolves({
      statusCode: 403,
    });
    transport
      .withArgs(sinon.match({headers: {authorization: replacementChild.toString()}}))
      .resolves({
        statusCode: 200,
        body: gatewayCatalog,
      });

    const lookup = services.waitForPostauthService(gateway);
    await clock.tickAsync(0);
    assert.calledOnceWithExactly(oldDownscope, userScope);
    webex.credentials.supertoken = replacement;
    resolveOldToken(oldChild);

    assert.strictEqual(await lookup, gatewayUrl);
    assert.calledOnceWithExactly(newDownscope, userScope);
    assert.calledOnce(transport);
    assert.strictEqual(webex.credentials.userTokens.get(userScope), replacementChild);
  });

  it('reselects a catalog token if credentials change between selection and header attachment', async () => {
    const oldSupertoken = webex.credentials.supertoken;
    const replacement = makeToken('replacement-session');
    const getUserToken = webex.credentials.getUserToken.callsFake(async () => replacement);

    getUserToken.onFirstCall().callsFake(async () => {
      webex.credentials.supertoken = replacement;

      return oldSupertoken;
    });
    transport.resolves({statusCode: 200, body: gatewayCatalog});

    await services.updateServices();

    assert.calledTwice(getUserToken);
    assert.calledOnceWithMatch(transport, {headers: {authorization: replacement.toString()}});
  });

  it('discovers the gateway for re-login while the canceled session is still downscoping', async () => {
    const userScope = 'spark:widgets';
    const superScope = `spark:kms ${userScope}`;
    const original = makeToken('old-session');
    const replacement = makeToken('replacement-session');
    const originalChild = makeToken('old-child');
    const replacementChild = makeToken('replacement-child');
    let resolveOriginalChild;

    original.scope = superScope;
    replacement.scope = superScope;
    originalChild.scope = userScope;
    replacementChild.scope = userScope;
    webex.credentials.getUserToken.restore();
    webex.credentials.supertoken = original;
    const originalDownscope = sinon.stub(original, 'downscope').returns(
      new Promise((resolve) => {
        resolveOriginalChild = resolve;
      })
    );
    const replacementDownscope = sinon.stub(replacement, 'downscope').resolves(replacementChild);
    transport.resolves({statusCode: 200, body: gatewayCatalog});
    const canceledUpdate = assert.isRejected(
      services.updateServices(),
      'catalog request no longer belongs to the current session'
    );
    await clock.tickAsync(0);
    assert.calledOnceWithExactly(originalDownscope, userScope);
    const canceledLookup = assert.isRejected(
      services.waitForPostauthService(gateway),
      unknownGateway
    );
    const pendingOutcome = services.getPostauthCatalogAuthError();

    await webex.credentials.invalidate();
    webex.credentials.supertoken = replacement;
    const lookup = services.waitForPostauthService(gateway);
    const [url] = await Promise.all([lookup, clock.tickAsync(0)]);
    assert.strictEqual(url, gatewayUrl);
    assert.calledOnceWithExactly(replacementDownscope, userScope);

    resolveOriginalChild(originalChild);
    await Promise.all([canceledUpdate, canceledLookup]);
    assert.isUndefined(await pendingOutcome);
    assert.calledOnceWithMatch(transport, {
      headers: {authorization: replacementChild.toString()},
    });
  });

  it.each([
    ['invalidation', 'warm', 200, 200],
    ['invalidation', 'warm', 401, 200],
    ['credential replacement', 'cold', 403, 200],
    ['credential replacement', 'warm', 200, 200],
    ['credential replacement', 'warm', 401, 200],
    ['credential replacement', 'warm', 403, 403],
  ])(
    'rediscovers the gateway after %s (%s catalog, HTTP %i and %i)',
    async (transition, catalog, originalStatus, replacementStatus) => {
      const credentials = webex.credentials;
      const original = credentials.supertoken;
      const replacement = makeToken('replacement-session', 'replacement-refresh');
      let respondOriginal;
      let respondReplacement;

      if (catalog === 'warm') {
        await services.updateCatalog('postauth', {hostCatalog: {}, serviceLinks: {}, services: []});
      }
      assert.strictEqual(services._getCatalog().status.postauth.ready, catalog === 'warm');
      transport.onFirstCall().returns(
        new Promise((resolve) => {
          respondOriginal = resolve;
        })
      );
      transport.onSecondCall().returns(
        new Promise((resolve) => {
          respondReplacement = resolve;
        })
      );
      const formatHostmap = sinon.spy(services, '_formatReceivedHostmap');
      const refresh = sinon.stub(credentials, 'refresh').rejects(new Error('unexpected refresh'));
      const originalUpdate = services.updateServices().catch((error) => error);

      await clock.tickAsync(0);
      assert.calledOnceWithMatch(transport, {headers: {authorization: original.toString()}});

      if (transition === 'invalidation') await credentials.invalidate();
      credentials.supertoken = replacement;
      assert.isTrue(credentials.canRefresh);
      const completed = sinon.spy((result) => result);
      const lookups = [
        services.waitForPostauthService(gateway).then(completed, completed),
        services.waitForPostauthService(gateway).then(completed, completed),
      ];

      await clock.tickAsync(0);
      assert.calledTwice(transport);
      assert.calledWithMatch(transport, {headers: {authorization: replacement.toString()}});
      assert.notCalled(completed);

      respondOriginal({statusCode: originalStatus, body: gatewayCatalog});
      const originalFailure = await originalUpdate;

      assert.instanceOf(originalFailure, Error);
      if (originalStatus !== 403) {
        assert.include(
          originalFailure.message,
          'catalog request no longer belongs to the current session'
        );
      }
      assert.notCalled(formatHostmap);
      assert.notCalled(refresh);
      assert.notCalled(completed);
      assert.isTrue(services._getCatalog().status.postauth.collecting);
      assert.isUndefined(services.get(gateway));

      respondReplacement({statusCode: replacementStatus, body: gatewayCatalog});
      await clock.tickAsync(1);
      assert.calledTwice(completed);
      const results = await Promise.all(lookups);
      const authError = await services.getPostauthCatalogAuthError();

      if (replacementStatus === 403) {
        const denial = {statusCode: 403, reason: 'access_denied'};

        results.forEach((result) => assert.include(result, denial));
        assert.include(authError, denial);
      } else {
        assert.deepEqual(results, [gatewayUrl, gatewayUrl]);
        assert.isUndefined(authError);
      }
      assert.isFalse(services._getCatalog().status.postauth.collecting);
      assert.calledTwice(transport);
      assert.strictEqual(credentials.supertoken, replacement);
    }
  );

  it('rediscovers a warm catalog after sign-in replaces a credential with a settled denial', async () => {
    await services.updateCatalog('postauth', {hostCatalog: {}, serviceLinks: {}, services: []});
    transport.onFirstCall().resolves({statusCode: 403});
    transport.onSecondCall().resolves({statusCode: 200, body: gatewayCatalog});
    await assert.isRejected(services.updateServices());
    assert.include(await services.getPostauthCatalogAuthError(), {
      statusCode: 403,
      reason: 'access_denied',
    });

    const replacement = makeToken('replacement-session');

    webex.credentials.supertoken = replacement;
    const completed = sinon.spy((result) => result);
    const lookup = services.waitForPostauthService(gateway).then(completed, completed);

    await clock.tickAsync(1);
    assert.calledOnce(completed);
    assert.strictEqual(await lookup, gatewayUrl);
    assert.calledTwice(transport);
    assert.calledWithMatch(transport, {headers: {authorization: replacement.toString()}});
    assert.isUndefined(await services.getPostauthCatalogAuthError());
  });

  it('ignores a replacement session response after its bound credential is replaced again', async () => {
    const credentials = webex.credentials;
    const replacement = makeToken('replacement-session');
    const later = makeToken('later-session');
    let respondOriginal;
    let respondReplacement;

    transport.onFirstCall().returns(
      new Promise((resolve) => {
        respondOriginal = resolve;
      })
    );
    transport.onSecondCall().returns(
      new Promise((resolve) => {
        respondReplacement = resolve;
      })
    );
    const originalUpdate = assert.isRejected(services.updateServices());

    await clock.tickAsync(0);
    assert.calledOnce(transport);
    credentials.supertoken = replacement;
    const completed = sinon.spy((result) => result);
    const first = services.waitForPostauthService(gateway).then(completed, completed);

    await clock.tickAsync(0);
    assert.calledTwice(transport);
    assert.calledWithMatch(transport, {headers: {authorization: replacement.toString()}});
    const second = services.waitForPostauthService(gateway).then(completed, completed);

    credentials.supertoken = later;
    respondReplacement({statusCode: 200, body: gatewayCatalog});

    await clock.tickAsync(1);
    assert.calledTwice(completed);
    assert.strictEqual((await first).message, unknownGateway);
    assert.strictEqual((await second).message, unknownGateway);

    respondOriginal({statusCode: 403});
    await originalUpdate;
    assert.calledTwice(transport);
    assert.isUndefined(await services.getPostauthCatalogAuthError());
  });

  it.each([
    ['becomes ready before a superseded request fails', 403, 200, false],
    ['waits for the replacement after a superseded request fails', 403, 200, true],
    ['records replacement failure before a superseded request succeeds', 200, 403, false],
  ])(
    '%s during cold catalog initialization',
    async (_scenario, originalStatus, replacementStatus, originalFinishesFirst) => {
      const {credentials} = webex;
      const original = credentials.supertoken;
      const replacement = makeToken('replacement-session');
      const catalog = services._getCatalog();
      const initializationState = () => ({ready: catalog.isReady, failed: services.initFailed});
      const initialState = {ready: false, failed: false};
      let respondOriginal;
      let respondReplacement;

      sinon.stub(credentials, 'getOrgId').returns('org');
      sinon.stub(services, 'collectPreauthCatalog').resolves();
      transport.onFirstCall().returns(
        new Promise((resolve) => {
          respondOriginal = resolve;
        })
      );
      transport.onSecondCall().returns(
        new Promise((resolve) => {
          respondReplacement = resolve;
        })
      );
      assert.isFalse(catalog.status.postauth.ready);
      const initialized = sinon.spy((result) => result);
      const initialization = services.initServiceCatalogs().then(initialized, initialized);

      await clock.tickAsync(0);
      assert.calledOnceWithMatch(transport, {headers: {authorization: original.toString()}});
      assert.deepEqual(initializationState(), initialState);

      credentials.supertoken = replacement;
      const completed = sinon.spy((result) => result);
      const lookup = services.waitForPostauthService(gateway).then(completed, completed);

      await clock.tickAsync(0);
      assert.calledTwice(transport);
      assert.calledWithMatch(transport, {headers: {authorization: replacement.toString()}});
      assert.notCalled(initialized);
      assert.notCalled(completed);

      if (originalFinishesFirst) {
        respondOriginal({statusCode: originalStatus, body: gatewayCatalog});
        await clock.tickAsync(1);
        assert.notCalled(initialized);
        assert.notCalled(completed);
        assert.deepEqual(initializationState(), initialState);
      }

      respondReplacement({statusCode: replacementStatus, body: gatewayCatalog});
      await clock.tickAsync(1);
      assert.calledOnce(initialized);
      assert.isUndefined(await initialization);
      assert.calledOnce(completed);

      const succeeded = replacementStatus === 200;
      const expectedState = {ready: succeeded, failed: !succeeded};

      if (succeeded) {
        assert.strictEqual(await lookup, gatewayUrl);
      } else {
        assert.include(await lookup, {statusCode: 403, reason: 'access_denied'});
      }
      assert.deepEqual(initializationState(), expectedState);

      if (!originalFinishesFirst) {
        respondOriginal({statusCode: originalStatus, body: gatewayCatalog});
        await clock.tickAsync(1);
        assert.deepEqual(initializationState(), expectedState);
      }
      assert.calledTwice(transport);
    }
  );

  it('drops the recorded failure after logout', async () => {
    transport.resolves({statusCode: 403});
    await assert.isRejected(services.updateServices());
    webex.credentials.unset('supertoken');
    webex.trigger('client:logout');

    assert.strictEqual((await lookupError()).message, unknownGateway);
  });

  it('resolves the service after authentication refresh and a successful replay', async () => {
    webex.credentials.supertoken = makeToken('existing-access-token', 'refresh-token');
    const refresh = sinon.stub(webex.credentials, 'refresh').callsFake(async () => {
      webex.credentials.supertoken = makeToken('refreshed-access-token');
    });
    transport.onFirstCall().resolves({statusCode: 401});
    transport.onSecondCall().resolves({
      statusCode: 200,
      body: gatewayCatalog,
    });

    await services.updateServices();

    assert.strictEqual(await services.waitForPostauthService(gateway), gatewayUrl);
    assert.calledOnceWithExactly(refresh);
    assert.calledTwice(transport);
  });

  it('retains a catalog 401 after authentication replay is exhausted', async () => {
    webex.credentials.supertoken = makeToken('existing-access-token', 'refresh-token');
    const refreshed = makeToken('refreshed-access-token', 'refresh-token');
    const refreshedAgain = makeToken('next-refreshed-access-token', 'refresh-token');

    sinon.stub(webex.credentials, 'scheduleRefresh');
    const refresh = sinon.spy(webex.credentials, 'refresh');

    sinon.stub(webex.credentials.supertoken, 'refresh').resolves(refreshed);
    sinon.stub(refreshed, 'refresh').resolves(refreshedAgain);
    transport.resolves({statusCode: 401});
    await assert.isRejected(services.updateServices(), 'Failed after 1 replay attempts');

    assert.include(await lookupError(), {statusCode: 401, reason: 'invalid_access_token'});
    assert.calledTwice(refresh);
    assert.calledTwice(transport);
  });

  describe('when U2C redirects the catalog request', () => {
    const catalogUrl = 'https://u2c.example.com/catalog';
    const redirectedUrl = 'https://redirect.example.com/catalog';
    const nextRedirectUrl = 'https://second-redirect.example.com/catalog';
    const redirectTo = (uri) => ({statusCode: 307, headers: {'cisco-location': uri}});
    const redirectResponse = redirectTo(redirectedUrl);
    const brokerRefresh = sinon.match.hasNested('form.grant_type', 'refresh_token');
    let sent;

    beforeEach(() => {
      sent = [];
      webex.config.maxAppLevelRedirects = 2;
      const request = defaults({
        interceptors: [
          auth,
          new RedirectInterceptor({webex}),
          HttpStatusInterceptor.create({error: WebexHttpError}),
        ],
        request: async (options) => {
          sent.push({uri: options.uri, authorization: options.headers.authorization});

          return {options, headers: {}, body: {}, ...(await transport(options))};
        },
      });

      webex.request.callsFake((options) => {
        options.uri ??= catalogUrl;

        return request(options);
      });
    });

    it.each([
      [403, 'access_denied', 1, [redirectedUrl, nextRedirectUrl]],
      [401, 'invalid_access_token', 2, [redirectedUrl]],
    ])(
      'reports the terminal %i after refresh and replay on the redirected request',
      async (statusCode, reason, refreshCount, redirects) => {
        const original = makeToken('session', 'refresh-token');
        const refreshed = makeToken('refreshed-session', 'refreshed-refresh-token');
        const rotatedAgain = makeToken('rotated-again');

        webex.credentials.supertoken = original;
        sinon.stub(original, 'refresh').resolves(refreshed);
        sinon.stub(refreshed, 'refresh').resolves(rotatedAgain);
        sinon.stub(webex.credentials, 'scheduleRefresh');
        const refresh = sinon.spy(webex.credentials, 'refresh');
        redirects.forEach((uri, index) => transport.onCall(index).resolves(redirectTo(uri)));
        transport.onCall(redirects.length).resolves({statusCode: 401});
        transport.onCall(redirects.length + 1).resolves({statusCode});

        const collection = assert.isRejected(services.updateServices());
        const registration = lookupError();

        assert.include(await collection, {statusCode});
        assert.include(await registration, {statusCode, reason});
        assert.include(await services.getPostauthCatalogAuthError(), {statusCode, reason});
        assert.include(await lookupError(), {statusCode, reason});
        assert.callCount(refresh, refreshCount);
        assert.deepEqual(sent, [
          ...[catalogUrl, ...redirects].map((uri) => ({uri, authorization: original.toString()})),
          {uri: redirects.at(-1), authorization: refreshed.toString()},
        ]);
      }
    );

    it('publishes the redirected catalog after a successful refresh and replay', async () => {
      const original = makeToken('session', 'refresh-token');
      const refreshed = makeToken('refreshed-session');

      webex.credentials.supertoken = original;
      sinon.stub(webex.credentials, 'scheduleRefresh');
      sinon.stub(original, 'refresh').resolves(refreshed);
      transport.onFirstCall().resolves(redirectResponse);
      transport.onSecondCall().resolves({statusCode: 401});
      transport.onThirdCall().resolves({statusCode: 200, body: gatewayCatalog});
      const lookup = services.waitForPostauthService(gateway);

      await clock.tickAsync(0);
      assert.strictEqual(await lookup, gatewayUrl);
      assert.isUndefined(await services.getPostauthCatalogAuthError());
      assert.deepEqual(sent, [
        {uri: catalogUrl, authorization: original.toString()},
        {uri: redirectedUrl, authorization: original.toString()},
        {uri: redirectedUrl, authorization: refreshed.toString()},
      ]);
    });

    it.each([
      ['replays with the rotated token', 1, false, undefined],
      ['honors the replay limit', 0, false, 'Failed after 0 replay attempts'],
      [
        'stops when a replacement session rotates',
        1,
        true,
        'credentials: catalog request no longer belongs to the current session',
      ],
    ])('%s after a late redirected 401', async (_scenario, maxReplays, replace, errorMessage) => {
      const credentials = webex.credentials;
      const original = makeToken('session', 'refresh-token');
      const rotating = replace
        ? makeToken('replacement-session', 'replacement-refresh-token')
        : original;
      let respond;

      credentials.supertoken = original;
      webex.config.maxAuthenticationReplays = maxReplays;
      sinon.stub(credentials, 'scheduleRefresh');
      transport.onFirstCall().resolves(redirectResponse);
      transport.onSecondCall().returns(
        new Promise((resolve) => {
          respond = resolve;
        })
      );
      transport.onCall(3).resolves({statusCode: 200, body: gatewayCatalog});
      const broker = transport.withArgs(brokerRefresh).resolves({
        statusCode: 200,
        body: {access_token: 'rotated-access-token'},
      });

      const update = services.updateServices().catch((error) => error);
      const registration = services.waitForPostauthService(gateway).catch((error) => error);

      await clock.tickAsync(0);
      if (replace) credentials.supertoken = rotating;
      await credentials.refresh();
      const rotated = credentials.supertoken;

      assert.strictEqual(rotated.access_token, 'rotated-access-token');

      respond({statusCode: 401});
      const result = await update;
      await clock.tickAsync(1);
      const catalogRequests = sent.filter(
        (_, index) => !brokerRefresh.test(transport.getCall(index).args[0])
      );
      const expectedRequests = [
        {uri: catalogUrl, authorization: original.toString()},
        {uri: redirectedUrl, authorization: original.toString()},
      ];

      if (errorMessage) {
        assert.strictEqual(result.message, errorMessage);

        if (!maxReplays) assert.strictEqual(result.statusCode, 401);

        assert.strictEqual((await registration).message, unknownGateway);
        assert.isUndefined(services.get(gateway));
      } else {
        assert.strictEqual(await registration, gatewayUrl);
        assert.strictEqual(await services.waitForService({name: gateway}), gatewayUrl);
        expectedRequests.push({uri: redirectedUrl, authorization: rotated.toString()});
      }

      assert.strictEqual(credentials.supertoken, rotated);
      assert.calledOnceWithMatch(broker, {
        method: 'POST',
        form: {refresh_token: rotating.refresh_token},
      });
      assert.deepEqual(catalogRequests, expectedRequests);
      assert.callCount(transport, expectedRequests.length + 1);
      assert.isUndefined(await services.getPostauthCatalogAuthError());
    });

    it.each([
      ['the original session refreshes independently', false, false],
      ['the original session refreshes between redirect hops', false, true],
      ['a replacement session refreshes independently', true, false],
    ])(
      'handles a late redirected catalog success after %s',
      async (_scenario, replace, moreHops) => {
        const credentials = webex.credentials;
        const original = makeToken('session', 'refresh-token');
        const rotating = replace ? makeToken('new-session', 'new-refresh-token') : original;
        const rotatedAccessToken = 'rotated-access-token';
        let respondRedirected;

        await services.updateCatalog('postauth', {hostCatalog: {}, serviceLinks: {}, services: []});
        credentials.supertoken = original;
        sinon.stub(credentials, 'scheduleRefresh');
        transport.onFirstCall().resolves(redirectResponse);
        transport.onSecondCall().returns(
          new Promise((resolve) => {
            respondRedirected = resolve;
          })
        );
        const broker = transport.withArgs(brokerRefresh).resolves({
          statusCode: 200,
          body: {access_token: rotatedAccessToken},
        });
        const update = services.updateServices();
        const collection = replace
          ? assert.isRejected(update, 'catalog request no longer belongs to the current session')
          : update;
        const lookup = services.waitForPostauthService(gateway);
        const registration = replace ? assert.isRejected(lookup, unknownGateway) : lookup;

        await clock.tickAsync(0);
        assert.deepEqual(sent, [
          {uri: catalogUrl, authorization: original.toString()},
          {uri: redirectedUrl, authorization: original.toString()},
        ]);
        if (replace) credentials.supertoken = rotating;
        await credentials.refresh();
        assert.strictEqual(credentials.supertoken.access_token, rotatedAccessToken);
        assert.calledOnceWithMatch(broker, {
          method: 'POST',
          form: {refresh_token: rotating.refresh_token},
        });
        const lateLookupSettled = sinon.spy((result) => result);
        const lateRegistration = replace
          ? undefined
          : services.waitForPostauthService(gateway).then(lateLookupSettled, lateLookupSettled);

        await clock.tickAsync(1);
        assert.notCalled(lateLookupSettled);

        const success = {statusCode: 200, body: gatewayCatalog};

        if (moreHops) transport.onCall(3).resolves(success);
        respondRedirected(moreHops ? redirectTo(nextRedirectUrl) : success);
        await collection;

        if (replace) {
          await registration;
          assert.isUndefined(services.get(gateway));
        } else {
          assert.strictEqual(await registration, gatewayUrl);
          assert.strictEqual(await lateRegistration, gatewayUrl);
          assert.strictEqual(services.get(gateway), gatewayUrl);
          assert.strictEqual(await services.waitForService({name: gateway}), gatewayUrl);
        }
        assert.isUndefined(await services.getPostauthCatalogAuthError());
        if (moreHops) {
          assert.deepEqual(sent.at(-1), {
            uri: nextRedirectUrl,
            authorization: original.toString(),
          });
        }
        assert.callCount(transport, moreHops ? 4 : 3);
      }
    );

    it.each([
      ['the first redirect after rotation', false],
      ['a direct response after a later sign-in', true],
    ])('keeps a lookup pending for %s', async (_scenario, replace) => {
      const credentials = webex.credentials;
      const original = makeToken('session', 'refresh-token');
      const rotatedAccessToken = 'rotated-access-token';
      let respondOriginal;
      let respondRedirected;

      await services.updateCatalog('postauth', {hostCatalog: {}, serviceLinks: {}, services: []});
      services._getCatalog().isReady = true;
      credentials.supertoken = original;
      sinon.stub(credentials, 'scheduleRefresh');
      const originalRequest = transport.withArgs(sinon.match({uri: catalogUrl})).returns(
        new Promise((resolve) => {
          respondOriginal = resolve;
        })
      );
      const redirectedRequest = transport.withArgs(sinon.match({uri: redirectedUrl})).returns(
        new Promise((resolve) => {
          respondRedirected = resolve;
        })
      );
      const broker = transport.withArgs(brokerRefresh).resolves({
        statusCode: 200,
        body: {access_token: rotatedAccessToken},
      });
      const collection = services.updateServices();

      await clock.tickAsync(0);
      assert.calledOnce(originalRequest);
      assert.notCalled(redirectedRequest);
      await credentials.refresh();
      assert.strictEqual(credentials.supertoken.access_token, rotatedAccessToken);
      assert.calledOnceWithMatch(broker, {
        method: 'POST',
        form: {refresh_token: original.refresh_token},
      });

      const completed = sinon.spy((outcome) => outcome);
      const registration = services.waitForPostauthService(gateway).then(completed, completed);

      await clock.tickAsync(1);
      assert.notCalled(completed);
      const success = {statusCode: 200, body: gatewayCatalog};

      if (replace) {
        credentials.supertoken = makeToken('replacement-session');
        respondOriginal(success);
      } else {
        respondOriginal(redirectResponse);
        await clock.tickAsync(1);
        assert.calledOnceWithMatch(redirectedRequest, {
          headers: {authorization: original.toString()},
        });
        assert.notCalled(completed);
        respondRedirected(success);
      }

      await collection;
      const result = await registration;

      if (replace) {
        assert.strictEqual(result.message, unknownGateway);
        assert.notCalled(redirectedRequest);
      } else {
        assert.strictEqual(result, gatewayUrl);
      }
      assert.isUndefined(await services.getPostauthCatalogAuthError());
      assert.callCount(transport, replace ? 2 : 3);
    });

    it('retains a catalog 401 when an independent OAuth denial precedes the redirect', async () => {
      const credentials = webex.credentials;
      const original = makeToken('session', 'refresh-token');
      let respondOriginal;

      credentials.supertoken = original;
      transport.onFirstCall().returns(
        new Promise((resolve) => {
          respondOriginal = resolve;
        })
      );
      const broker = transport.withArgs(brokerRefresh).resolves({
        statusCode: 400,
        body: {error: 'invalid_grant', error_description: 'session revoked'},
      });
      transport.onThirdCall().resolves({statusCode: 401});
      const collection = assert.isRejected(services.updateServices());
      const registration = assert.isRejected(services.waitForPostauthService(gateway));

      await clock.tickAsync(0);
      await assert.isRejected(credentials.refresh(), grantErrors.InvalidGrantError);
      assert.isUndefined(credentials.supertoken);
      respondOriginal(redirectResponse);

      await clock.tickAsync(1);
      assert.include(await collection, {statusCode: 401});
      assert.include(await registration, {statusCode: 401, reason: 'invalid_access_token'});
      assert.include(await services.getPostauthCatalogAuthError(), {
        statusCode: 401,
        reason: 'invalid_access_token',
      });
      assert.deepEqual(sent.at(-1), {uri: redirectedUrl, authorization: original.toString()});
      assert.calledOnce(broker);
      assert.calledThrice(transport);
    });

    it('reports invalid_grant from a redirected request after refresh clears the token', async () => {
      const original = makeToken('session', 'refresh-token');
      const denial = new grantErrors.InvalidGrantError({
        error: 'invalid_grant',
        error_description: 'revoked',
      });

      webex.credentials.supertoken = original;
      const refresh = sinon.stub(original, 'refresh').rejects(denial);
      transport.onFirstCall().resolves(redirectResponse);
      transport.onSecondCall().resolves({statusCode: 401});
      const collection = assert.isRejected(services.updateServices(), 'revoked');
      const registration = lookupError();

      assert.strictEqual(await collection, denial);
      assert.isUndefined(webex.credentials.supertoken);
      assert.include(await registration, {statusCode: 401, reason: 'invalid_access_token'});
      assert.include(await services.getPostauthCatalogAuthError(), {
        statusCode: 401,
        reason: 'invalid_access_token',
      });
      assert.calledOnce(refresh);
      assert.deepEqual(sent, [
        {uri: catalogUrl, authorization: original.toString()},
        {uri: redirectedUrl, authorization: original.toString()},
      ]);
    });

    it.each([401, 403])(
      'reports a catalog 401 while preserving the source broker HTTP %i',
      async (brokerStatus) => {
        const original = makeToken('session', 'refresh-token');
        const brokerBody = {message: 'Broker denied the refresh'};

        webex.credentials.supertoken = original;
        transport.onFirstCall().resolves(redirectResponse);
        transport.onSecondCall().resolves({statusCode: 401});
        const broker = transport
          .withArgs(brokerRefresh)
          .resolves({statusCode: brokerStatus, body: brokerBody});
        const collection = assert.isRejected(services.updateServices());
        const registration = lookupError();

        const raw = await collection;

        assert.calledOnceWithMatch(broker, {
          method: 'POST',
          form: {refresh_token: original.refresh_token},
          shouldRefreshAccessToken: false,
        });
        assert.instanceOf(raw, WebexHttpError);
        assert.strictEqual(raw.options, broker.firstCall.args[0]);
        assert.strictEqual(raw.statusCode, brokerStatus);
        assert.strictEqual(raw.body, brokerBody);
        assert.strictEqual(webex.credentials.supertoken, original);
        assert.include(await registration, {statusCode: 401, reason: 'invalid_access_token'});
        assert.include(await services.getPostauthCatalogAuthError(), {
          statusCode: 401,
          reason: 'invalid_access_token',
        });
        assert.calledThrice(transport);
      }
    );

    it('does not refresh replacement credentials installed as the catalog refresh starts', async () => {
      const credentials = webex.credentials;
      const original = makeToken('session', 'refresh-token');
      const replacement = makeToken('replacement-session', 'replacement-refresh-token');
      const installReplacement = sinon.spy(() => {
        credentials.supertoken = replacement;
      });

      credentials.supertoken = original;
      credentials.once('change:isRefreshing', installReplacement);
      transport.onFirstCall().resolves(redirectResponse);
      transport.onSecondCall().resolves({statusCode: 401});
      const broker = transport.withArgs(brokerRefresh).resolves({statusCode: 403});

      await assert.isRejected(services.updateServices());
      assert.calledOnce(installReplacement);
      assert.notCalled(broker);
      assert.strictEqual(credentials.supertoken, replacement);
      assert.isTrue(credentials.canRefresh);
      assert.isFalse(credentials.isRefreshing);
      assert.isUndefined(await services.getPostauthCatalogAuthError());
      assert.deepEqual(sent, [
        {uri: catalogUrl, authorization: original.toString()},
        {uri: redirectedUrl, authorization: original.toString()},
      ]);
    });

    it('does not dispatch the redirected catalog request after credentials are replaced', async () => {
      const original = webex.credentials.supertoken;
      const replacement = makeToken('replacement-session');
      let respond;

      transport.onFirstCall().returns(
        new Promise((resolve) => {
          respond = resolve;
        })
      );
      transport.onSecondCall().resolves({statusCode: 403});
      const collection = assert.isRejected(services.updateServices());
      await clock.tickAsync(0);
      webex.credentials.supertoken = replacement;
      respond(redirectResponse);

      await collection;
      assert.isUndefined(await services.getPostauthCatalogAuthError());
      assert.strictEqual(webex.credentials.supertoken, replacement);
      assert.deepEqual(sent, [{uri: catalogUrl, authorization: original.toString()}]);
    });

    it.each([
      ['credential replacement', 401, () => {}],
      ['credential replacement', 200, () => {}],
      ['credential invalidation', 401, () => webex.credentials.invalidate()],
      ['client logout', 401, () => webex.trigger('client:logout')],
      ['client logout', 200, () => webex.trigger('client:logout')],
    ])(
      'ignores a redirected response after %s (HTTP %i)',
      async (_event, statusCode, endSession) => {
        const original = webex.credentials.supertoken;
        const replacement = makeToken('replacement-session', 'replacement-refresh-token');
        let respond;

        transport.onFirstCall().resolves(redirectResponse);
        transport.onSecondCall().returns(
          new Promise((resolve) => {
            respond = resolve;
          })
        );
        const refresh = sinon
          .stub(webex.credentials, 'refresh')
          .rejects(new Error('unexpected refresh'));
        const collection = assert.isRejected(services.updateServices());
        await clock.tickAsync(0);
        assert.deepEqual(sent, [
          {uri: catalogUrl, authorization: original.toString()},
          {uri: redirectedUrl, authorization: original.toString()},
        ]);

        await endSession();
        webex.credentials.supertoken = replacement;
        assert.isTrue(webex.credentials.canRefresh);
        respond({statusCode, body: gatewayCatalog});

        await collection;
        assert.notCalled(refresh);
        assert.strictEqual(webex.credentials.supertoken, replacement);
        assert.isUndefined(await services.getPostauthCatalogAuthError());
        assert.isUndefined(services.get(gateway));
        assert.calledTwice(transport);
      }
    );
  });

  it('starts postauth discovery with a preauth-only warm catalog', async () => {
    services._getCatalog().isReady = true;
    transport.resolves({statusCode: 403});

    assert.include(await lookupError(), {statusCode: 403, reason: 'access_denied'});
    assert.calledOnceWithMatch(transport, {service: 'u2c', resource: '/catalog'});
  });

  it('bounds the lookup when the postauth fetch does not finish', async () => {
    transport.returns(new Promise(() => {}));

    assert.strictEqual((await lookupError()).message, unknownGateway);
  });
});
