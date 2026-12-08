/*!
 * Copyright (c) 2026 Cisco Systems, Inc. See LICENSE file.
 */
const assert = require('assert');
const {default: WebexCore, AuthInterceptor, Token} = require('@webex/webex-core');
require('@webex/internal-plugin-metrics');

const scenario = process.argv[2];
const client = new WebexCore({
  config: {
    logger: {level: 'silent'},
    services: {skipPreauthCatalogOnUnauthenticated: true},
    metrics: {batcherWait: 10, batcherMaxWait: 20, waitForServiceTimeout: 0.01},
  },
});

setImmediate(async () => {
  const {services} = client.internal;
  const catalog = services._getCatalog();
  const entry = (id, serviceName) => ({
    id,
    serviceName,
    serviceUrls: [{baseUrl: `https://${serviceName}.example.com/api/v1`, priority: 1}],
  });
  await services.updateCatalog('postauth', {
    services: [entry('conv-cluster', 'conversation'), entry('metrics-cluster', 'metrics')],
    activeServices: {conversation: 'conv-cluster', metrics: 'metrics-cluster'},
    timestamp: '100',
  });
  catalog.isReady = true;

  if (scenario === 'downscope-failure') {
    // Only the HTTP boundary is fake. Auth, credential fallback and batching are real.
    services.initServiceCatalogs = () => Promise.resolve();
    client.config.credentials.client_id = 'fixture-client';
    client.config.credentials.scope = 'scope1 spark:kms';
    client.credentials.supertoken = new Token(
      {
        access_token: 'fixture-access-token',
        scope: 'scope1 spark:kms',
      },
      {parent: client.credentials}
    );
    let grantAttempts = 0;
    let deliveryAttempts = 0;
    const auth = new AuthInterceptor({webex: client});
    Object.defineProperty(client, 'request', {
      value: (options) => {
        if (options.service === 'metrics') {
          deliveryAttempts += 1;

          return auth
            .onRequest(options)
            .then(() => Promise.reject(new Error('fixture delivery failed')));
        }
        grantAttempts += 1;

        return Promise.reject(
          Object.assign(new Error('fixture downscope denied'), {statusCode: 401})
        );
      },
    });
    await assert.rejects(
      client.internal.metrics.submitClientMetrics('test.fixture.metric'),
      /fixture delivery failed/
    );
    await new Promise((resolve) => setImmediate(resolve));
    assert.strictEqual(client.internal.metrics.clientMetricsBatcher.queue.length, 1);
    client.internal.metrics.shutdownBatchers();

    process.once('beforeExit', () => {
      assert.strictEqual(grantAttempts, 1);
      assert.strictEqual(deliveryAttempts, 1);
    });
    process.stdout.write(`fixture complete: ${scenario}\n`);

    return;
  }

  // Queue before mutating the fixture: real batches resolve their route at send time.
  const delivery = assert.rejects(
    client.internal.metrics.submitClientMetrics('test.fixture.pending.metric'),
    /'metrics' is not a known service/
  );
  switch (scenario) {
    case 'active-map':
      // ServicesV2 #get() replaces this map with only its conversation test entry.
      services._activeServices = {conversation: 'conv-cluster'};
      break;
    case 'clean-catalog':
      // ServicesV2 #markFailedUrl() cleans all authenticated groups.
      catalog.clean();
      break;
    case 'replace-postauth':
      // ServiceCatalogV2 #waitForCatalog() installs a hostmap with no metrics entry.
      await services.updateCatalog('postauth', {
        services: [entry('conv-cluster', 'conversation')],
        activeServices: {conversation: 'conv-cluster'},
        timestamp: '101',
      });
      break;
    default:
      throw new Error('Unknown fixture scenario');
  }
  assert.strictEqual(services.get('metrics'), undefined);
  await delivery;
  await new Promise((resolve) => setImmediate(resolve));
  assert.strictEqual(client.internal.metrics.clientMetricsBatcher.queue.length, 1);
  client.internal.metrics.shutdownBatchers();
  process.stdout.write(`fixture complete: ${scenario}\n`);
  // The child must exit naturally once the metrics batchers shut down.
});
