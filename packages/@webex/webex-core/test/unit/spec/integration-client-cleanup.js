/*!
 * Copyright (c) 2026 Cisco Systems, Inc. See LICENSE file.
 */
import fs from 'fs';
import path from 'path';
import vm from 'vm';
import {transformSync} from '@babel/core';
import Mocha from 'mocha';
import {assert} from '@webex/test-helper-chai';
import sinon from 'sinon';
import * as core from '@webex/webex-core';
import * as mochaHelpers from '@webex/test-helper-mocha';

/**
 * Run actual integration fixture hooks without live Webex accounts or HTTP.
 * @param {string} file Fixture path below integration/spec.
 * @param {RegExp} grep Representative test titles to execute.
 * @param {boolean} stopAtConstruction Capture constructor config without running the test.
 * @returns {Promise<Array>} SDK clients created by the fixture.
 */
async function runFixture(file, grep, stopAtConstruction = false) {
  const constructionComplete = new Error('Fixture configuration captured');
  const clients = [];
  const user = {orgId: 'fixture-org', token: {access_token: 'fixture-token'}};
  /** SDK boundary recorder; assertions run from the real integration files. */
  class FixtureWebex {
    /**
     * Construct a fixture-owned client.
     * @param {Object} options SDK constructor options recorded by the fixture.
     */
    constructor(options) {
      this.options = options;
      this.logout = sinon.stub().resolves();
      this.credentials = {getOrgId: () => user.orgId};
      this.internal = {
        services: {
          _getCatalog: () => ({namespace: 'ServiceCatalog', isReady: false}),
          collectPreauthCatalog: () => {
            assert.notCalled(this.logout);

            return Promise.resolve();
          },
          _fetchNewServiceHostmap: () => {
            assert.notCalled(this.logout);

            return Promise.resolve({
              serviceLinks: {fixture: 'service'},
              hostCatalog: {},
              format: 'hostmap',
            });
          },
          list: () => ({fixture: 'service'}),
          webex: this,
          waitForCatalog: () => Promise.resolve(),
          updateServices: () => Promise.resolve(),
        },
      };
      clients.push(this);
      if (stopAtConstruction) throw constructionComplete;
    }

    /** @returns {Promise<Object>} Controlled HTTP response. */
    request() {
      return Promise.resolve({
        options: {headers: {trackingid: 'webex-js-sdk_00000000-0000-0000-0000-000000000000_1_1'}},
      });
    }
  }
  const filename = path.resolve(__dirname, '../../integration/spec', file);
  const mocha = new Mocha({grep, reporter: class SilentReporter {}});
  const context = {
    console,
    process,
    Buffer,
    Promise,
    setTimeout: (callback) => setImmediate(callback),
    clearTimeout: clearImmediate,
    module: {exports: {}},
    exports: {},
    __filename: filename,
    __dirname: path.dirname(filename),
    require: (name) => {
      if (name === '@webex/webex-core') {
        return {...core, __esModule: true, default: FixtureWebex, registerInternalPlugin: () => {}};
      }
      if (name === '@webex/test-helper-test-users') {
        return {__esModule: true, default: {create: () => Promise.resolve([user])}};
      }
      if (name === '@webex/internal-plugin-device') return {};
      if (name === '@webex/test-helper-mocha') {
        // These lifecycle checks have no live-service flakiness to skip.
        return {...mochaHelpers, flaky: (describeFixture) => describeFixture};
      }
      if (name.endsWith('/services-contract')) return () => {};

      // Resolve only dependencies requested by the repository-owned fixture.
      // eslint-disable-next-line import/no-dynamic-require, global-require
      return require(name.startsWith('.') ? path.resolve(path.dirname(filename), name) : name);
    },
  };
  mocha.suite.emit('pre-require', context, filename, mocha);
  const {code} = transformSync(fs.readFileSync(filename, 'utf8'), {
    filename,
    configFile: path.resolve(__dirname, '../../../babel.config.js'),
  });
  vm.runInNewContext(code, context, {filename});
  const errors = [];
  const failures = await new Promise((resolve) => {
    mocha.run(resolve).on('fail', (test, error) => errors.push(error.message));
  });
  if (stopAtConstruction) {
    assert.strictEqual(failures, 1);
    assert.deepEqual(errors, [constructionComplete.message]);
  } else {
    assert.strictEqual(failures, 0, errors.join('\n'));
  }

  return clients;
}

describe('Core integration fixture ownership', () => {
  it('keeps registered SDK logout hooks when testing custom logout actions', async () => {
    const clients = await runFixture(
      'webex-core.js',
      /Webex #logout\(\) invokes onBeforeLogout handlers$/,
      true
    );
    assert.lengthOf(clients, 1);
    assert.notProperty(clients[0].options.config, 'onBeforeLogout');
  });

  [
    {
      file: 'services/services.js',
      grep: /Services #_getCatalog\(\) returns a catalog$/,
      count: 2,
    },
    {
      file: 'services/services.js',
      grep: /Services #initialize\(\) should not attempt to collect catalogs without authorization$/,
      count: 3,
    },
    {
      file: 'services/services.js',
      grep: /Services #collectPreauthCatalog\(\) updates the preauth catalog (without|with) email$/,
      count: 5,
    },
    {
      file: 'services/services.js',
      grep: /Services (#_getCatalog\(\) returns a catalog$|#_fetchNewServiceHostmap\(\) resolves to (an authed|a limited) u2c hostmap)/,
      count: 6,
    },
    {
      file: 'credentials/credentials.js',
      grep: /Credentials #determineOrgId\(\) should return the OrgId/,
      count: 1,
    },
    {
      file: 'webex-core.js',
      grep: /Webex #request\(\) adds a tracking id/,
      count: 1,
    },
  ].forEach(({file, grep, count}) => {
    it(`logs out every client owned by ${file}`, async () => {
      const clients = await runFixture(file, grep);
      assert.lengthOf(clients, count, 'the representative integration test must run');
      clients.forEach((client) => assert.calledOnceWithExactly(client.logout, {noRedirect: true}));
    });
  });
});
