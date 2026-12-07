/*!
 * Copyright (c) 2026 Cisco Systems, Inc. See LICENSE file.
 */
const assert = require('assert');
const WebexCore = require('@webex/webex-core').default;
require('@webex/internal-plugin-metrics');
require('@babel/register')({ignore: [/[/\\]node_modules[/\\]/]});
const withoutClientMetrics = require('../../fixtures/without-client-metrics').default;

// Mocha observes rejections too; an unhandled rejection must not mask the timer leak.
process.on('unhandledRejection', () => {});
const scenario = process.argv[2];
const guarded = process.argv[3] !== 'unguarded';
const client = new WebexCore({
  config: {
    logger: {level: 'silent'},
    services: {skipPreauthCatalogOnUnauthenticated: true},
    metrics: {batcherWait: 10, batcherMaxWait: 20, waitForServiceTimeout: 0.01},
  },
});
if (guarded) withoutClientMetrics(client);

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

  // Queue before mutating the fixture: real batches resolve their route at send time.
  client.internal.metrics.submitClientMetrics('test.fixture.pending.metric').catch(() => {});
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
  process.stdout.write(`fixture complete: ${scenario}\n`);
  // No process.exit(), forced timer cleanup, or mock clock: Node must exit naturally.
});
