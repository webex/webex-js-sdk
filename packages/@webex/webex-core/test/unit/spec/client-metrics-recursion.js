/*!
 * Copyright (c) 2026 Cisco Systems, Inc. See LICENSE file.
 */
import {assert} from '@webex/test-helper-chai';
import MockWebex from '@webex/test-helper-mock-webex';
import {
  AuthInterceptor,
  Services,
  ServicesV2,
  Credentials,
  Token,
  WebexHttpError,
} from '@webex/webex-core';
import ServiceInterceptor from '@webex/webex-core/dist/lib/interceptors/service';
import ServerErrorInterceptor from '@webex/webex-core/dist/lib/interceptors/server-error';
import {
  clientMetricsContext,
  reportClientMetric,
} from '@webex/webex-core/dist/lib/client-metrics-context';
import sinon from 'sinon';

const context = {$skipClientMetrics: true};

[Services, ServicesV2].forEach((Plugin, version) => {
  describe(`client metrics recursion protection, services v${version + 1}`, () => {
    let webex;
    let services;
    let metric;
    let clock;
    beforeEach(() => {
      clock = sinon.useFakeTimers();
      webex = new MockWebex({children: {services: Plugin}});
      services = webex.internal.services;
      webex.config.services = {discovery: {}, allowedDomains: [], servicesNotNeedValidation: []};
      services.initConfig();
      metric = sinon.stub().resolves();
      webex.internal.metrics = {submitClientMetrics: metric};
      services._getCatalog().isReady = true;
    });
    afterEach(() => sinon.restore());

    ['metrics', 'unifiedtelemetry', 'unifiedTelemetry'].forEach((name) => {
      it(`rejects missing ${name} without generating another diagnostic`, async () => {
        await assert.isRejected(services.waitForService({name}), 'was not found');
        assert.notCalled(metric);
      });
      it(`suppresses ${name} diagnostics after a catalog wait times out`, async () => {
        services._getCatalog().isReady = false;
        const result = assert.isRejected(
          services.waitForService({name, timeout: 0.01}),
          'was not found'
        );
        await clock.tickAsync(20);
        await result;
        assert.notCalled(metric);
      });
    });

    it('keeps ordinary request diagnostics while a telemetry lookup is waiting', async () => {
      services._getCatalog().isReady = false;
      const telemetry = assert.isRejected(
        services.waitForService({name: 'metrics', timeout: 0.01})
      );
      services._getCatalog().isReady = true;
      await assert.isRejected(services.waitForService({name: 'conversation'}));
      assert.calledOnceWithExactly(metric, 'JS_SDK_SERVICE_NOT_FOUND', {
        fields: {service_name: 'conversation'},
      });
      await clock.tickAsync(20);
      await telemetry;
      assert.calledOnce(metric);
    });

    it('observes a failed diagnostic without changing the original service rejection', async () => {
      metric.rejects(new Error('delivery failed'));
      await assert.isRejected(
        services.waitForService({name: 'conversation'}),
        "service 'conversation'"
      );
      await clock.tickAsync(0);
      assert.calledOnce(metric);
      assert.calledWith(webex.logger.warn, 'client metrics: diagnostic submission failed');
    });
  });
});

describe('request-scoped client metrics diagnostics', () => {
  let webex;
  let metric;
  beforeEach(() => {
    webex = new MockWebex({children: {credentials: Credentials}});
    metric = sinon.stub().resolves();
    webex.logger.trace = sinon.stub();
    webex.internal.metrics = {submitClientMetrics: metric};
  });
  afterEach(() => sinon.restore());

  it('identifies named and catalog-resolved telemetry and preserves inherited context', () => {
    webex.internal.services = {getServiceFromUrl: () => ({name: 'metrics'})};
    [
      {service: 'metrics'},
      {api: 'unifiedtelemetry'},
      {uri: 'https://metrics.example.com'},
      context,
    ].forEach((options) => assert.deepEqual(clientMetricsContext(webex, options), context));
    assert.isUndefined(clientMetricsContext(webex, {service: 'conversation'}));
  });

  it('catches synchronous diagnostic adapter failures', () => {
    metric.throws(new Error('adapter failed'));
    assert.doesNotThrow(() => reportClientMetric(webex, 'test', {}));
    assert.calledOnce(metric);
    assert.calledWith(webex.logger.warn, 'client metrics: diagnostic submission failed');
  });

  it('propagates context through routing without suppressing ordinary lookups', async () => {
    const lookup = sinon.stub().resolves('https://metrics.example.com');
    webex.internal.services = {waitForService: lookup};
    const routing = new ServiceInterceptor({webex});
    await routing.onRequest({service: 'metrics', resource: 'clientmetrics'});
    assert.calledWithExactly(lookup, {name: 'metrics', timeout: undefined, ...context});
    await routing.onRequest({service: 'conversation', resource: 'messages'});
    assert.calledWithExactly(lookup, {name: 'conversation', timeout: undefined});
  });

  ['metrics', 'conversation'].forEach((service) => {
    it(`preserves authorization and downscope fallback for ${service}`, async () => {
      const {credentials} = webex;
      credentials.supertoken = new Token(
        {access_token: 'fixture', scope: 'scope1 spark:kms'},
        {parent: credentials}
      );
      sinon.stub(credentials.supertoken, 'downscope').rejects(new Error('downscope failed'));
      webex.internal.services = {
        getServiceFromUrl: () => ({name: service}),
        waitForService: sinon.stub().resolves('https://example.com'),
        hasAllowedDomains: () => false,
      };
      const auth = new AuthInterceptor({webex});
      const result = await auth.onRequest({service, resource: 'test'});
      assert.equal(result.headers.authorization, 'Bearer fixture');
      if (service === 'metrics') {
        assert.notCalled(metric);
        assert.calledWithExactly(credentials.supertoken.downscope, 'scope1', context);
      } else {
        assert.calledOnce(metric);
        assert.calledWithExactly(credentials.supertoken.downscope, 'scope1');
      }
    });
  });

  it('does not suppress a concurrent application downscope failure', async () => {
    const {credentials} = webex;
    credentials.supertoken = new Token(
      {access_token: 'fixture', scope: 'scope1 scope2 spark:kms'},
      {parent: credentials}
    );
    const failures = [];
    sinon
      .stub(credentials.supertoken, 'downscope')
      .callsFake(() => new Promise((resolve, reject) => failures.push(reject)));
    const telemetry = credentials.getUserToken('scope1', context);
    const application = credentials.getUserToken('scope2');
    await new Promise((resolve) => setImmediate(resolve));
    assert.lengthOf(failures, 2);
    failures.forEach((reject) => reject(new Error('denied')));
    await Promise.all([telemetry, application]);
    assert.calledOnce(metric);
    assert.equal(metric.firstCall.args[1].fields.requestedScope, 'scope2');
  });

  it('retains context for credential refresh and request replay', async () => {
    const refresh = sinon.stub().resolves();
    webex.credentials = {canRefresh: true, refresh};
    const auth = new AuthInterceptor({webex});
    const replay = sinon.stub(auth, 'replay').resolves();
    const options = {service: 'metrics', headers: {authorization: 'Bearer fixture'}};
    const error = {statusCode: 401, options};
    await auth.onResponseError(options, error);
    assert.calledOnceWithExactly(refresh, context);
    assert.calledOnceWithExactly(replay, options);
  });

  it('forwards JWT refresh context without altering ordinary callback arguments', async () => {
    const callback = sinon.stub().resolves('fixture-jwt');
    webex.config.credentials.jwtRefreshCallback = callback;
    webex.authorization = {requestAccessTokenFromJwt: sinon.stub().resolves()};
    await webex.credentials.refresh(context);
    assert.calledOnceWithExactly(callback, webex, context);
    assert.calledOnceWithExactly(webex.authorization.requestAccessTokenFromJwt, {
      jwt: 'fixture-jwt',
      ...context,
    });
  });

  it('does not let context fields override the JWT or callback contract', async () => {
    const callback = sinon.stub().resolves('actual-jwt');
    webex.config.credentials.jwtRefreshCallback = callback;
    webex.authorization = {requestAccessTokenFromJwt: sinon.stub().resolves()};
    await webex.credentials.refresh({scope: 'unexpected', jwt: 'unexpected'});
    assert.calledOnceWithExactly(callback, webex);
    assert.calledOnceWithExactly(webex.authorization.requestAccessTokenFromJwt, {
      jwt: 'actual-jwt',
    });
  });

  it('keeps context on the real downscope HTTP request', async () => {
    webex.config.credentials.client_id = 'fixture-client';
    const token = new Token(
      {access_token: 'fixture', scope: 'scope1 spark:kms'},
      {parent: webex.credentials}
    );
    const {request} = webex;
    request.rejects(new Error('fixture downscope failure'));
    await assert.isRejected(token.downscope('scope1', context), 'fixture downscope failure');
    assert.isTrue(request.firstCall.args[0].$skipClientMetrics);
    assert.equal(request.firstCall.args[0].form.scope, 'scope1');
    assert.isFalse(request.firstCall.args[0].addAuthHeader);
  });

  ['metrics', 'conversation'].forEach((service) => {
    it(`preserves HA handling but avoids recursive HA diagnostics for ${service}`, async () => {
      webex.internal.device = {features: {developer: {get: () => ({value: true})}}};
      webex.internal.services = {markFailedUrl: sinon.stub().resolves()};
      const interceptor = new ServerErrorInterceptor({webex});
      const error = new WebexHttpError.ServiceUnavailable({
        statusCode: 503,
        headers: {},
        options: {method: 'POST', uri: 'https://example.com', headers: {}},
      });
      await assert.isRejected(
        interceptor.onResponseError({service, uri: 'https://example.com'}, error)
      );
      assert.calledOnceWithExactly(webex.internal.services.markFailedUrl, 'https://example.com');
      if (service === 'metrics') assert.notCalled(metric);
      else assert.calledOnce(metric);
    });
  });
});
