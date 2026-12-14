/*!
 * Copyright (c) 2026 Cisco Systems, Inc. See LICENSE file.
 */

import sinon from 'sinon';
import {assert} from '@webex/test-helper-chai';
import MockWebex from '@webex/test-helper-mock-webex';
import {
  AuthInterceptor,
  Credentials,
  Services,
  ServicesV2,
  Token,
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

  it.each([200, 401])(
    'replaces a warm catalog with no gateway and ignores a late canceled %s',
    async (statusCode) => {
      let respondOriginal;
      let respondReplacement;

      await services.updateCatalog('postauth', {hostCatalog: {}, serviceLinks: {}, services: []});
      assert.isTrue(services._getCatalog().status.postauth.ready);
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
      const refresh = sinon
        .stub(webex.credentials, 'refresh')
        .rejects(new Error('unexpected refresh'));
      const canceledUpdate = assert.isRejected(
        services.updateServices(),
        'catalog request no longer belongs to the current session'
      );
      await clock.tickAsync(0);
      assert.calledOnce(transport);

      await webex.credentials.invalidate();
      const replacement = makeToken('replacement-session', 'replacement-refresh');

      webex.credentials.supertoken = replacement;
      assert.isTrue(webex.credentials.canRefresh);
      const lookup = services.waitForPostauthService(gateway).catch((error) => error);
      await clock.tickAsync(0);
      assert.calledTwice(transport);

      respondOriginal({statusCode, body: gatewayCatalog});
      await canceledUpdate;
      assert.notCalled(formatHostmap);
      assert.notCalled(refresh);
      assert.isTrue(services._getCatalog().status.postauth.collecting);
      assert.isUndefined(services.get(gateway));

      respondReplacement({statusCode: 200, body: gatewayCatalog});
      assert.strictEqual(await lookup, gatewayUrl);
      assert.isFalse(services._getCatalog().status.postauth.collecting);
      assert.isUndefined(await services.getPostauthCatalogAuthError());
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
