/*!
 * Copyright (c) 2026 Cisco Systems, Inc. See LICENSE file.
 */
import {assert} from '@webex/test-helper-chai';
import MockWebex from '@webex/test-helper-mock-webex';
import {ServicesV2, ServiceInterceptor} from '@webex/webex-core';
import sinon from 'sinon';

/**
 * @param {string} url Advertised U2C base URL.
 * @param {string} [timestamp] Catalog version.
 * @returns {object} U2C catalog response body.
 */
function catalog(url, timestamp = '200') {
  return {
    services: [{id: 'global-u2c', serviceName: 'u2c', serviceUrls: [{baseUrl: url, priority: 1}]}],
    activeServices: {u2c: 'global-u2c'},
    timestamp,
    format: 'U2CV2',
  };
}

describe('SE-502 global U2C catalog routing', () => {
  let services;
  let webex;
  let interceptor;
  let destinations;
  let reply;
  const discovery = 'https://bootstrap.example.com/u2c/api/v1';
  beforeEach(() => {
    webex = new MockWebex({children: {services: ServicesV2}});
    services = webex.internal.services;
    webex.credentials.canAuthorize = true;
    webex.credentials.getOrgId = sinon.stub().returns('test-org');
    webex.config.services = {
      ...webex.config.services,
      discovery: {u2c: discovery},
      override: {},
      servicesNotNeedValidation: [],
    };
    services.initConfig();
    services._getCatalog().isReady = true;
    interceptor = new ServiceInterceptor({webex});
    destinations = [];
    reply = catalog('https://u2c.svc.webex.com/u2c/api/v1');
    sinon.stub(services, 'request').callsFake(async (options) => {
      // Exercise the actual request resolver; only the HTTP transport boundary is fake.
      const resolved = await interceptor.onRequest({...options});
      destinations.push(resolved);

      return {statusCode: 200, body: reply};
    });
  });
  afterEach(() => sinon.restore());

  it('uses discovery before a catalog assignment exists', async () => {
    await services._fetchNewServiceHostmap({
      from: 'limited',
      query: {orgId: 'test-org'},
      forceRefresh: true,
    });
    assert.equal(destinations[0].uri, `${discovery}/limited/catalog`);
    assert.property(destinations[0].qs, '_');
    assert.notProperty(destinations[0].qs, 'timestamp');
  });

  [
    'https://u2c.svc.webex.com/u2c/api/v1',
    'https://u2c.gov.ciscospark.com/u2c/api/v1',
    'https://global-int.example.com/u2c/api/v1',
  ].forEach((global) => {
    it(`routes both groups and later refreshes through the advertised global URL ${global}`, async () => {
      reply = catalog(global);
      await services.updateCatalog('postauth', reply);
      await services.refreshCatalog({reason: 'routing-test'});
      await services.refreshCatalog({reason: 'routing-test-again'});
      assert.deepEqual(
        destinations.map(({uri}) => uri),
        [
          `${global}/limited/catalog`,
          `${global}/catalog`,
          `${global}/limited/catalog`,
          `${global}/catalog`,
        ]
      );
      destinations.forEach(({qs}) => {
        assert.property(qs, '_');
        assert.notProperty(qs, 'timestamp');
      });
      assert.equal(services.get('u2c', 'discovery'), discovery);
    });
  });

  it('adopts the refreshed catalog route on the following refresh', async () => {
    const oldUrl = 'https://old-global.example.com/u2c/api/v1';
    const newUrl = 'https://new-global.example.com/u2c/api/v1';
    await services.updateCatalog('postauth', catalog(oldUrl, '100'));
    reply = catalog(newUrl);
    await services.refreshCatalog();
    await services.refreshCatalog();
    assert.deepEqual(
      destinations.map(({uri}) => uri),
      [
        `${oldUrl}/limited/catalog`,
        `${oldUrl}/catalog`,
        `${newUrl}/limited/catalog`,
        `${newUrl}/catalog`,
      ]
    );
  });

  it('exposes the server dependency: a regional catalog entry still routes regionally', async () => {
    const regional = 'https://regional.example.com/u2c/api/v1';
    reply = catalog(regional);
    await services.updateCatalog('postauth', reply);
    await services.refreshCatalog();
    assert.deepEqual(
      destinations.map(({uri}) => uri),
      [`${regional}/limited/catalog`, `${regional}/catalog`]
    );
  });

  it('preserves explicit deployment override routing', async () => {
    const override = 'https://override.example.com/u2c/api/v1';
    webex.config.services.override = {u2c: override};
    services.initConfig();
    await services.updateCatalog('postauth', reply);
    await services.refreshCatalog();
    assert.deepEqual(
      destinations.map(({uri}) => uri),
      [`${override}/limited/catalog`, `${override}/catalog`]
    );
  });
});
