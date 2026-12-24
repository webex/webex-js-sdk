/*!
 * Copyright (c) 2015-2020 Cisco Systems, Inc. See LICENSE file.
 */

import {assert} from '@webex/test-helper-chai';
import MockWebex from '@webex/test-helper-mock-webex';
import sinon from 'sinon';
import {ServicesV2} from '@webex/webex-core';
import {NewMetrics} from '@webex/internal-plugin-metrics';
import {formattedServiceHostmapV2, serviceHostmapV2} from '../../../fixtures/host-catalog-v2';
import fedRampServices from '../../../../src/lib/services-v2/service-fed-ramp';

const waitForAsync = () =>
  new Promise<void>((resolve) =>
    setImmediate(() => {
      return resolve();
    })
  );

describe('webex-core', () => {
  describe('ServicesV2', () => {
    let webex;
    let services;
    let catalog;

    beforeEach(() => {
      webex = MockWebex({
        children: {
          services: ServicesV2,
          newMetrics: NewMetrics,
        },
      });
      services = webex.internal.services;
      catalog = services._getCatalog();
    });

    describe('#initConfig', () => {
      it.each([
        'https://u2c.gov.ciscospark.com/u2c/api/v1',
        'https://u2c.svc.webexgov.us/u2c/api/v1',
        'https://u2c.example.com/u2c/api/v1',
        'https://u2c.svc.webex.com/u2c/api/v1',
      ])('preserves the existing FedRAMP U2C discovery URL %s', (u2c) => {
        const discovery = {
          hydra: 'https://hydra.example.com/v1',
          u2c,
          sqdiscovery: 'https://region.example.com/v1/region',
        };
        const defaults = {...fedRampServices};
        webex.config = {
          fedramp: true,
          services: {discovery, allowedDomains: ['webexgov.us'], validateDomains: true},
        };

        services.initConfig();

        assert.deepEqual(webex.config.services.discovery, {...defaults, u2c});
        assert.strictEqual(services.get('u2c', 'discovery'), u2c);
        assert.strictEqual(services.get('hydra', 'discovery'), defaults.hydra);
        assert.strictEqual(services.get('sqdiscovery', 'discovery'), defaults.sqdiscovery);
        assert.notStrictEqual(webex.config.services.discovery, fedRampServices);
        assert.deepEqual(fedRampServices, defaults);
        assert.deepEqual(catalog.getAllowedDomains(), ['webexgov.us']);
        assert.isTrue(services.validateDomains);
      });

      it.each([undefined, null, {}, {u2c: undefined}, {u2c: null}, {u2c: ''}])(
        'uses the FedRAMP defaults when discovery has no U2C URL: %p',
        (discovery) => {
          webex.config = {
            fedramp: true,
            services: {discovery, allowedDomains: [], validateDomains: true},
          };

          services.initConfig();

          assert.deepEqual(webex.config.services.discovery, fedRampServices);
          assert.strictEqual(services.get('u2c', 'discovery'), fedRampServices.u2c);
          assert.notStrictEqual(webex.config.services.discovery, fedRampServices);
        }
      );

      it('leaves commercial discovery configuration unchanged', () => {
        const discovery = {
          hydra: 'https://api.ciscospark.com/v1',
          u2c: 'https://u2c.svc.webex.com/u2c/api/v1',
          sqdiscovery: 'https://ds.ciscospark.com/v1/region',
        };
        webex.config = {
          fedramp: false,
          services: {discovery, allowedDomains: [], validateDomains: true},
        };

        services.initConfig();

        assert.strictEqual(webex.config.services.discovery, discovery);
        assert.strictEqual(services.get('u2c', 'discovery'), discovery.u2c);
        assert.strictEqual(services.get('hydra', 'discovery'), discovery.hydra);
        assert.strictEqual(services.get('sqdiscovery', 'discovery'), discovery.sqdiscovery);
      });

      it('keeps FedRAMP discovery URLs isolated between instances', () => {
        const oldU2c = 'https://u2c.gov.ciscospark.com/u2c/api/v1';
        const newU2c = 'https://u2c.svc.webexgov.us/u2c/api/v1';
        const defaults = {...fedRampServices};
        const otherWebex = MockWebex({children: {services: ServicesV2}});
        webex.config = {
          fedramp: true,
          services: {discovery: {u2c: oldU2c}, allowedDomains: []},
        };
        otherWebex.config = {
          fedramp: true,
          services: {discovery: {u2c: newU2c}, allowedDomains: []},
        };

        services.initConfig();
        otherWebex.internal.services.initConfig();

        assert.deepEqual(webex.config.services.discovery, {...defaults, u2c: oldU2c});
        assert.deepEqual(otherWebex.config.services.discovery, {...defaults, u2c: newU2c});
        assert.strictEqual(services.get('u2c', 'discovery'), oldU2c);
        assert.strictEqual(otherWebex.internal.services.get('u2c', 'discovery'), newU2c);
        assert.notStrictEqual(
          webex.config.services.discovery,
          otherWebex.config.services.discovery
        );
        assert.deepEqual(fedRampServices, defaults);
      });
    });

    describe('#get override precedence', () => {
      const name = 'conversation';
      const override = 'https://override.example.com/conversation/api/v1';

      beforeEach(() => {
        webex.config.services = {discovery: {}, allowedDomains: [], override: {[name]: override}};
        services.initConfig();
        const hostMap = services._formatReceivedHostmap(serviceHostmapV2);
        catalog.updateServiceGroups('postauth', hostMap.services, hostMap.timestamp);
      });

      it.each([undefined, true, false])(
        'prefers the configured service override with unscoped group %p',
        (group) => {
          assert.strictEqual(services.get(name, group), override);
        }
      );

      it('preserves explicit catalog-group selection', () => {
        const clusterId = serviceHostmapV2.activeServices[name];

        assert.strictEqual(services.get(name, 'override'), override);
        assert.strictEqual(services.get(name, 'postauth'), catalog.get(clusterId, 'postauth'));
        assert.isUndefined(services.get(name, 'signin'));
      });

      it('still resolves an explicit cluster ID', () => {
        const clusterId = serviceHostmapV2.activeServices[name];

        assert.strictEqual(services.get(clusterId), catalog.get(clusterId, 'postauth'));
      });
    });

    describe('#initialize', () => {
      it('initFailed is false when initialization succeeds and credentials are available', async () => {
        services.listenToOnce = sinon.stub();
        services.initServiceCatalogs = sinon.stub().returns(Promise.resolve());
        services.webex.credentials = {
          supertoken: {
            access_token: 'token',
          },
        };

        services.initialize();

        // call the onReady callback
        services.listenToOnce.getCall(0).args[2]();
        services.listenToOnce.getCall(1).args[2]();
        await waitForAsync();

        assert.isFalse(services.initFailed);
      });

      it('initFailed is false when initialization succeeds no credentials are available', async () => {
        services.listenToOnce = sinon.stub();
        services.collectPreauthCatalog = sinon.stub().returns(Promise.resolve());

        services.initialize();

        // call the onReady callback
        services.listenToOnce.getCall(0).args[2]();
        services.listenToOnce.getCall(1).args[2]();
        await waitForAsync();

        assert.isFalse(services.initFailed);
      });

      it.each([
        {error: new Error('failed'), expectedMessage: 'failed'},
        {error: undefined, expectedMessage: undefined},
      ])(
        'sets initFailed to true when collectPreauthCatalog errors',
        async ({error, expectedMessage}) => {
          services.collectPreauthCatalog = sinon.stub().callsFake(() => {
            return Promise.reject(error);
          });

          services.listenToOnce = sinon.stub();
          services.logger.error = sinon.stub();

          services.initialize();

          // call the onReady callback
          services.listenToOnce.getCall(0).args[2]();
          services.listenToOnce.getCall(1).args[2]();

          await waitForAsync();

          assert.isTrue(services.initFailed);
          sinon.assert.calledWith(
            services.logger.error,
            `services: failed to init initial services when no credentials available, ${expectedMessage}`
          );
        }
      );

      it.each([
        {error: new Error('failed'), expectedMessage: 'failed'},
        {error: undefined, expectedMessage: undefined},
      ])(
        'sets initFailed to true when initServiceCatalogs errors',
        async ({error, expectedMessage}) => {
          services.initServiceCatalogs = sinon.stub().callsFake(() => {
            return Promise.reject(error);
          });
          services.webex.credentials = {
            supertoken: {
              access_token: 'token',
            },
          };

          services.listenToOnce = sinon.stub();
          services.logger.error = sinon.stub();

          services.initialize();

          // call the onReady callback
          services.listenToOnce.getCall(0).args[2]();
          services.listenToOnce.getCall(1).args[2]();

          await waitForAsync();

          assert.isTrue(services.initFailed);
          sinon.assert.calledWith(
            services.logger.error,
            `services: failed to init initial services when credentials available, ${expectedMessage}`
          );
        }
      );

      it('sets services.ready to true when waitForCatalogInit is disabled (default)', () => {
        services.listenToOnce = sinon.stub();
        services.initialize();

        // Fire the change:config handler which decides gated-vs-ungated and, in
        // ungated mode, flips services.ready to true.
        services.listenToOnce.getCall(0).args[2]();

        assert.isTrue(services.ready, 'services.ready should be true so it does not block webex.ready');
      });

      it('listens on the "ready" event when waitForCatalogInit is disabled (default)', () => {
        services.listenToOnce = sinon.stub();
        services.initialize();

        // Fire change:config to trigger the mode-specific listener registration.
        services.listenToOnce.getCall(0).args[2]();

        const [, event] = services.listenToOnce.getCall(1).args;
        assert.equal(event, 'ready', 'default path listens on webex ready');
      });

      it('skips preauth catalog collection when skipPreauthCatalogOnUnauthenticated is true and no credentials', async () => {
        services.webex.config = {
          ...(services.webex.config || {}),
          services: {skipPreauthCatalogOnUnauthenticated: true},
        };
        services.listenToOnce = sinon.stub();
        services.collectPreauthCatalog = sinon.stub().returns(Promise.resolve());
        services.logger.info = sinon.stub();

        services.initialize();
        services.listenToOnce.getCall(0).args[2]();
        services.listenToOnce.getCall(1).args[2]();
        await waitForAsync();

        assert.isFalse(
          services.collectPreauthCatalog.called,
          'must not collect preauth catalog while unauthenticated when option is enabled'
        );
        assert.isFalse(services.initFailed);
        sinon.assert.calledWith(
          services.logger.info,
          'services: skipping preauth catalog collection while unauthenticated as per the config'
        );
      });

      it('still collects preauth catalog when skipPreauthCatalogOnUnauthenticated is false (default)', async () => {
        services.webex.config = {
          ...(services.webex.config || {}),
          services: {skipPreauthCatalogOnUnauthenticated: false},
        };
        services.listenToOnce = sinon.stub();
        services.collectPreauthCatalog = sinon.stub().returns(Promise.resolve());

        services.initialize();
        services.listenToOnce.getCall(0).args[2]();
        services.listenToOnce.getCall(1).args[2]();
        await waitForAsync();

        assert.isTrue(
          services.collectPreauthCatalog.called,
          'must collect preauth catalog when option is disabled'
        );
      });
    });

    describe('#initialize (waitForCatalogInit=true)', () => {
      let clock;

      beforeEach(() => {
        services.webex.config = {
          ...(services.webex.config || {}),
          services: {waitForCatalogInit: true, catalogInitTimeout: 15000},
        };
        // Reset ready flag: the outer beforeEach constructs services which
        // runs initialize() once with no config (ungated path, flips ready to
        // true). We reset here so tests that call initialize() a second time
        // with the flag enabled observe the gated behavior from a clean state.
        services.ready = false;
        // The gated path schedules a real 15s setTimeout via _makeInitTimeout()
        // that is not cleared when the init race resolves. Fake only setTimeout/
        // clearTimeout (leaving setImmediate real so waitForAsync still works)
        // so restoring in afterEach clears the pending timer and Jest can exit.
        clock = sinon.useFakeTimers({toFake: ['setTimeout', 'clearTimeout']});
      });

      afterEach(() => {
        clock.restore();
      });

      it('leaves services.ready=false after initialize (does not flip until finalize)', () => {
        services.listenToOnce = sinon.stub();
        services.initialize();

        assert.isFalse(services.ready, 'services.ready should block webex.ready until finalize');
      });

      it('listens on the "loaded" event (not "ready") to avoid deadlock', () => {
        services.listenToOnce = sinon.stub();
        services.initialize();

        // Fire change:config to trigger the mode-specific listener registration.
        services.listenToOnce.getCall(0).args[2]();

        const [, event] = services.listenToOnce.getCall(1).args;
        assert.equal(event, 'loaded', 'gated path must listen on loaded to avoid deadlock');
      });

      it('flips services.ready=true after init succeeds with credentials', async () => {
        services.listenToOnce = sinon.stub();
        services.initServiceCatalogs = sinon.stub().returns(Promise.resolve());
        services.webex.credentials = {
          supertoken: {access_token: 'token'},
        };

        services.initialize();
        services.listenToOnce.getCall(0).args[2]();
        services.listenToOnce.getCall(1).args[2]();
        await waitForAsync();

        assert.isTrue(services.ready);
      });

      it('flips services.ready=true after init succeeds without credentials (preauth path)', async () => {
        services.listenToOnce = sinon.stub();
        services.collectPreauthCatalog = sinon.stub().returns(Promise.resolve());

        services.initialize();
        services.listenToOnce.getCall(0).args[2]();
        services.listenToOnce.getCall(1).args[2]();
        await waitForAsync();

        assert.isTrue(services.ready);
      });

      it('flips services.ready=true even when initServiceCatalogs errors, so webex.ready can fire', async () => {
        services.listenToOnce = sinon.stub();
        services.initServiceCatalogs = sinon.stub().returns(Promise.reject(new Error('boom')));
        services.webex.credentials = {
          supertoken: {access_token: 'token'},
        };
        services.logger.error = sinon.stub();

        services.initialize();
        services.listenToOnce.getCall(0).args[2]();
        services.listenToOnce.getCall(1).args[2]();
        await waitForAsync();

        assert.isTrue(services.initFailed);
        assert.isTrue(services.ready);
      });

      it('flips services.ready=true even when collectPreauthCatalog errors', async () => {
        services.listenToOnce = sinon.stub();
        services.collectPreauthCatalog = sinon.stub().returns(Promise.reject(new Error('boom')));
        services.logger.error = sinon.stub();

        services.initialize();
        services.listenToOnce.getCall(0).args[2]();
        services.listenToOnce.getCall(1).args[2]();
        await waitForAsync();

        assert.isTrue(services.initFailed);
        assert.isTrue(services.ready);
      });

      it('flips services.ready=true when init times out', async () => {
        services.listenToOnce = sinon.stub();
        services.initServiceCatalogs = sinon.stub().returns(new Promise(() => {}));
        services.webex.credentials = {
          supertoken: {access_token: 'token'},
        };
        services.logger.error = sinon.stub();

        services.initialize();
        services.listenToOnce.getCall(0).args[2]();
        services.listenToOnce.getCall(1).args[2]();

        await clock.tickAsync(15_001);

        assert.isTrue(services.initFailed);
        assert.isTrue(services.ready);
        sinon.assert.calledWithMatch(
          services.logger.error,
          /services: init timed out after 15000ms/
        );
      });

      it('awaits an in-flight credentials refresh before flipping services.ready=true', async () => {
        services.listenToOnce = sinon.stub();
        services.initServiceCatalogs = sinon.stub().returns(Promise.resolve());

        let onChangeIsRefreshing: (() => void) | undefined;
        services.webex.credentials = {
          supertoken: {access_token: 'token'},
          isRefreshing: true,
          once: sinon.stub().callsFake((event: string, cb: () => void) => {
            if (event === 'change:isRefreshing') onChangeIsRefreshing = cb;
          }),
        };

        services.initialize();
        services.listenToOnce.getCall(0).args[2]();
        services.listenToOnce.getCall(1).args[2]();
        await waitForAsync();

        assert.isFalse(services.ready, 'must not flip ready while refresh is in flight');
        assert.isFunction(onChangeIsRefreshing, 'must subscribe to change:isRefreshing');
        sinon.assert.calledWith(services.webex.credentials.once, 'change:isRefreshing');

        onChangeIsRefreshing!();
        await waitForAsync();

        assert.isTrue(services.ready);
      });

      it('registers a change:canAuthorize listener when there is no supertoken (fresh-login path)', async () => {
        services.listenToOnce = sinon.stub();
        services.collectPreauthCatalog = sinon.stub().returns(Promise.resolve());
        services.initServiceCatalogs = sinon.stub().returns(Promise.resolve());

        services.initialize();
        // initialize() creates a new catalog and replaces the WeakMap entry.
        const currentCatalog = services._getCatalog();
        services.listenToOnce.getCall(0).args[2]();
        services.listenToOnce.getCall(1).args[2]();
        await waitForAsync();

        const freshLoginCall = services.listenToOnce
          .getCalls()
          .find((call: any) => call.args[1] === 'change:canAuthorize');
        assert.isDefined(freshLoginCall, 'expected change:canAuthorize listener to be registered');

        services.webex.canAuthorize = true;
        currentCatalog.status.postauth.ready = false;
        freshLoginCall!.args[2]();

        assert.isTrue(
          services.initServiceCatalogs.called,
          'expected postauth catalog init after canAuthorize flips'
        );

        // `catalog.isReady` is now set inside initServiceCatalogs (after the
        // postauth updateServices) rather than by this listener, so it is not
        // asserted here where initServiceCatalogs is stubbed.
        await waitForAsync();
      });

      it('does not re-init postauth catalog when canAuthorize fires but catalog is already ready', async () => {
        services.listenToOnce = sinon.stub();
        services.collectPreauthCatalog = sinon.stub().returns(Promise.resolve());
        services.initServiceCatalogs = sinon.stub().returns(Promise.resolve());

        services.initialize();
        // initialize() creates a new catalog; grab the current one.
        const currentCatalog = services._getCatalog();
        services.listenToOnce.getCall(0).args[2]();
        services.listenToOnce.getCall(1).args[2]();
        await waitForAsync();

        const freshLoginCall = services.listenToOnce
          .getCalls()
          .find((call: any) => call.args[1] === 'change:canAuthorize');

        services.webex.canAuthorize = true;
        currentCatalog.status.postauth.ready = true;
        freshLoginCall!.args[2]();

        assert.isFalse(
          services.initServiceCatalogs.called,
          'must not re-fetch postauth catalog if it is already ready'
        );
      });

      it('finalizes ready when cache is warm (skips network fetch)', async () => {
        services.listenToOnce = sinon.stub();
        services._loadCatalogFromCache = sinon.stub().returns(Promise.resolve(true));
        services.initServiceCatalogs = sinon.stub().returns(Promise.resolve());
        services.collectPreauthCatalog = sinon.stub().returns(Promise.resolve());

        services.initialize();
        services.listenToOnce.getCall(0).args[2]();
        services.listenToOnce.getCall(1).args[2]();
        await waitForAsync();
        await waitForAsync();

        assert.isTrue(services.ready);
        assert.isFalse(
          services.initServiceCatalogs.called,
          'must skip network fetch when cache is warm'
        );
        assert.isFalse(
          services.collectPreauthCatalog.called,
          'must skip preauth fetch when cache is warm'
        );
      });
    });

    describe('#initialize (waitForCatalogInit=true, skipPreauthCatalogOnUnauthenticated=true)', () => {
      beforeEach(() => {
        services.webex.config = {
          ...(services.webex.config || {}),
          services: {
            waitForCatalogInit: true,
            catalogInitTimeout: 15000,
            skipPreauthCatalogOnUnauthenticated: true,
          },
        };
        services.ready = false;
      });

      it('skips preauth catalog collection but still finalizes services.ready when unauthenticated', async () => {
        services.listenToOnce = sinon.stub();
        services.collectPreauthCatalog = sinon.stub().returns(Promise.resolve());
        services.logger.info = sinon.stub();

        services.initialize();
        services.listenToOnce.getCall(0).args[2]();
        services.listenToOnce.getCall(1).args[2]();
        await waitForAsync();

        assert.isFalse(
          services.collectPreauthCatalog.called,
          'must not collect preauth catalog while unauthenticated when option is enabled'
        );
        assert.isTrue(services.ready, 'must still finalize ready so webex.ready is not stalled');
        sinon.assert.calledWith(
          services.logger.info,
          'services: skipping preauth catalog collection while unauthenticated as per the config'
        );
      });

      it('still registers a change:canAuthorize listener when skipping preauth (fresh-login path)', async () => {
        services.listenToOnce = sinon.stub();
        services.collectPreauthCatalog = sinon.stub().returns(Promise.resolve());
        services.initServiceCatalogs = sinon.stub().returns(Promise.resolve());

        services.initialize();
        const currentCatalog = services._getCatalog();
        services.listenToOnce.getCall(0).args[2]();
        services.listenToOnce.getCall(1).args[2]();
        await waitForAsync();

        const freshLoginCall = services.listenToOnce
          .getCalls()
          .find((call: any) => call.args[1] === 'change:canAuthorize');
        assert.isDefined(freshLoginCall, 'expected change:canAuthorize listener to be registered');

        services.webex.canAuthorize = true;
        currentCatalog.status.postauth.ready = false;
        freshLoginCall!.args[2]();

        assert.isTrue(
          services.initServiceCatalogs.called,
          'expected postauth catalog init after canAuthorize flips'
        );
        await waitForAsync();
      });

      it('does not schedule an init timeout when skipping preauth (no stray timer/rejection)', async () => {
        const clock = sinon.useFakeTimers();
        services.listenToOnce = sinon.stub();
        services.collectPreauthCatalog = sinon.stub().returns(Promise.resolve());
        services.logger.error = sinon.stub();

        services.initialize();
        services.listenToOnce.getCall(0).args[2]();
        services.listenToOnce.getCall(1).args[2]();

        // Advance well past the configured init timeout; since no timeout was
        // scheduled in skip mode, no timeout error should ever be logged.
        await clock.tickAsync(30_000);
        clock.restore();

        sinon.assert.neverCalledWithMatch(
          services.logger.error,
          /services: init timed out/
        );
      });
    });

    describe('#_finalizeReady', () => {
      beforeEach(() => {
        // Outer beforeEach construction already ran initialize() (ungated,
        // sets ready=true). Reset so _finalizeReady's flip is observable.
        services.ready = false;
      });

      it('sets ready=true immediately when credentials are not refreshing', async () => {
        services.webex.credentials = {isRefreshing: false};
        assert.isFalse(services.ready);

        await services._finalizeReady();

        assert.isTrue(services.ready);
      });

      it('sets ready=true when credentials are missing', async () => {
        services.webex.credentials = undefined;

        await services._finalizeReady();

        assert.isTrue(services.ready);
      });

      it('awaits change:isRefreshing before setting ready=true', async () => {
        let onChangeIsRefreshing: (() => void) | undefined;
        services.webex.credentials = {
          isRefreshing: true,
          once: sinon.stub().callsFake((event: string, cb: () => void) => {
            if (event === 'change:isRefreshing') onChangeIsRefreshing = cb;
          }),
        };

        const settled = services._finalizeReady();
        await waitForAsync();

        assert.isFalse(services.ready, 'ready must not flip while refresh is in flight');
        assert.isFunction(onChangeIsRefreshing);

        onChangeIsRefreshing!();
        await settled;

        assert.isTrue(services.ready);
      });
    });

    describe('#initServiceCatalogs', () => {
      it('does not set initFailed to true when updateServices succeeds', async () => {
        services.webex.credentials = {
          getOrgId: sinon.stub().returns('orgId'),
          canAuthorize: true,
        };

        services.collectPreauthCatalog = sinon.stub().callsFake(() => {
          return Promise.resolve();
        });

        services.updateServices = sinon.stub().callsFake(() => {
          return Promise.resolve();
        });

        services.logger.error = sinon.stub();

        await services.initServiceCatalogs();

        assert.isFalse(services.initFailed);

        sinon.assert.calledWith(services.collectPreauthCatalog, {orgId: 'orgId'});
        sinon.assert.notCalled(services.logger.warn);
      });

      it('sets initFailed to true when updateServices errors', async () => {
        const error = new Error('failed');

        services.webex.credentials = {
          getOrgId: sinon.stub().returns('orgId'),
          canAuthorize: true,
        };

        services.collectPreauthCatalog = sinon.stub().callsFake(() => {
          return Promise.resolve();
        });

        services.updateServices = sinon.stub().callsFake(() => {
          return Promise.reject(error);
        });

        services.logger.error = sinon.stub();

        await services.initServiceCatalogs();

        assert.isTrue(services.initFailed);

        sinon.assert.calledWith(services.collectPreauthCatalog, {orgId: 'orgId'});
        sinon.assert.calledWith(services.logger.warn, 'services: cannot retrieve postauth catalog');
      });
    });

    describe('#namespace', () => {
      it('is accurate to plugin name', () => {
        assert.equal(services.namespace, 'Services');
      });
    });

    describe('#_catalogs', () => {
      it('is a weakmap', () => {
        assert.typeOf(services._catalogs, 'weakmap');
      });
    });

    describe('#validateDomains', () => {
      it('is a boolean', () => {
        assert.isBoolean(services.validateDomains);
      });
    });

    describe('#initFailed', () => {
      it('is a boolean', () => {
        assert.isFalse(services.initFailed);
      });
    });

    describe('#fetchClientRegionInfo', () => {
      beforeEach(() => {
        services.webex.config = {
          services: {
            discovery: {
              sqdiscovery: 'https://test.ciscospark.com/v1/region',
            },
          },
        };
      });

      it('successfully resolves with undefined if fetch request failed', () => {
        webex.request = sinon.stub().returns(Promise.reject());

        return services.fetchClientRegionInfo().then((r) => {
          assert.isUndefined(r);
        });
      });

      it('successfully resolves with true if fetch request succeeds', () => {
        webex.request = sinon.stub().returns(Promise.resolve({body: true}));

        return services.fetchClientRegionInfo().then((r) => {
          assert.equal(r, true);
          assert.calledWith(webex.request, {
            uri: 'https://test.ciscospark.com/v1/region',
            addAuthHeader: false,
            headers: {'spark-user-agent': null},
            timeout: 5000,
          });
        });
      });
    });

    describe('#getMeetingPreferences', () => {
      it('Fetch login users information ', async () => {
        const userPreferences = {userPreferences: 'userPreferences'};

        webex.request = sinon.stub().returns(Promise.resolve({body: userPreferences}));

        const res = await services.getMeetingPreferences();

        assert.calledWith(webex.request, {
          method: 'GET',
          service: 'hydra',
          resource: 'meetingPreferences',
        });
        assert.isDefined(res);
        assert.equal(res, userPreferences);
      });

      it('Resolve getMeetingPreferences if the api request fails ', async () => {
        webex.request = sinon.stub().returns(Promise.reject());

        const res = await services.getMeetingPreferences();

        assert.calledWith(webex.request, {
          method: 'GET',
          service: 'hydra',
          resource: 'meetingPreferences',
        });
        assert.isUndefined(res);
      });
    });

    describe('#switchActiveClusterIds', () => {
      let serviceHostmap;
      let formattedHM;

      beforeEach(() => {
        serviceHostmap = serviceHostmapV2;
        formattedHM = services._formatReceivedHostmap(serviceHostmap);
        catalog.updateServiceGroups('postauth', formattedHM.services, formattedHM.timestamp);

        services.initServiceCatalogs = sinon.stub().returns(Promise.resolve());
        services.webex.credentials = {
          getOrgId: sinon.stub().returns('')
        };
      });

      it('switches properly when id exists', async () => {
        services._updateActiveServices = sinon.stub().callsFake((data) => {
          Object.assign(services._activeServices, data);
        });

        await services.switchActiveClusterIds({
          conversation: 'urn:TEAM:me-central-1_d:conversation',
        });

        assert.notCalled(services.initServiceCatalogs);

        assert.calledWith(services._updateActiveServices, {
          conversation: 'urn:TEAM:me-central-1_d:conversation',
        });

        assert.equal(services._activeServices.conversation, 'urn:TEAM:me-central-1_d:conversation');
      });

      [
        {names: ['whiteboardWebappUrl'], remove: false, refresh: true},
        {names: ['whiteboardWebappUrl', 'board'], remove: false, refresh: false},
        {names: ['board'], remove: true, refresh: true},
      ].forEach(({names, remove, refresh}) => {
        it(`validates the current named destination for ${names.join(', ')}${
          remove ? ' after removal' : ''
        }`, async () => {
          const clusterId = 'urn:TEAM:remote:board';
          services.updateCatalog('postauth', {
            services: names.map((serviceName) => ({
              id: clusterId,
              serviceName,
              serviceUrls: [{baseUrl: `https://board.example.com/${serviceName}`, priority: 1}],
            })),
          });
          if (remove) catalog.updateServiceGroups('postauth', []);
          const previous = {...services._activeServices};

          await services.switchActiveClusterIds({board: clusterId});

          if (refresh) {
            assert.calledOnceWithExactly(services.initServiceCatalogs, true);
            assert.deepEqual(services._activeServices, previous);
          } else {
            assert.notCalled(services.initServiceCatalogs);
            assert.equal(services._activeServices.board, clusterId);
          }
        });
      });

      it('makes request to fetch when id does not exist', async () => {
        services._updateActiveServices = sinon.stub().callsFake((data) => {
          Object.assign(services._activeServices, data);
        });

        await services.switchActiveClusterIds({
          conversation: 'urn:TEAM:me-central-1_asdf:conversation',
        });

        assert.calledOnce(services.initServiceCatalogs);
      });
    });

    describe('#updateCatalog', () => {
      it('updates the catalog', async () => {
        const serviceGroup = 'postauth';
        const hostmap = {services: [{hostmap: 'hostmap'}]};

        services._formatReceivedHostmap = sinon.stub().returns({services : [{some: 'hostmap'}]});

        catalog.updateServiceGroups = sinon.stub().returns(Promise.resolve([{some: 'value'}]));

        const result = await services.updateCatalog(serviceGroup, hostmap);

        assert.calledWith(services._formatReceivedHostmap, hostmap);

        assert.calledWith(catalog.updateServiceGroups, serviceGroup, [{some: 'hostmap'}]);

        assert.deepEqual(result, [{some: 'value'}]);
      });
      it('updates the catalog with empty hostmap', async () => {
        const serviceGroup = 'postauth';
        const hostmap = {};

        services._formatReceivedHostmap = sinon.stub().returns({services : undefined});

        catalog.updateServiceGroups = sinon.stub().returns(Promise.resolve([{some: 'value'}]));

        const result = await services.updateCatalog(serviceGroup, hostmap);

        assert.calledWith(services._formatReceivedHostmap, hostmap);

        assert.calledWith(catalog.updateServiceGroups, serviceGroup, undefined);
      });
    });

    describe('#collectPreauthCatalogForSubmittedEmail', () => {
      const email = 'person@example.com';
      const requestName = 'client.u2c.limited-catalog.request';
      const responseName = 'client.u2c.limited-catalog.response';
      const diagnostics = {
        correlationId: '9d2afc19-e975-4c27-a459-6d90fe12982a',
        preLoginId: 'test-prelogin-id',
        loginInfo: {
          loginType: 'web-client',
          signInSignUpType: 'sign-in',
          method: 'social',
        },
        oauthProvider: 'google',
        telemetryOptOut: 'manual',
        markAsTestEvent: true,
      } as const;
      let request: sinon.SinonStub;
      let submitEvent: sinon.SinonStub;

      const createLookupError = (statusCode?: number) =>
        Object.assign(new Error(`Catalog lookup failed for ${email}`), {
          ...(statusCode === undefined ? {} : {statusCode}),
          body: {message: email},
          options: {url: 'https://u2c.example.com/limited/catalog?emailhash=test-hash'},
        });

      beforeEach(() => {
        request = sinon.stub(services, 'request').resolves({body: serviceHostmapV2});
        submitEvent = sinon.stub(webex.internal.newMetrics, 'submitAuthClientEvent').resolves();
      });

      afterEach(() => {
        sinon.restore();
      });

      it('reports the request before discovery and success after the response', async () => {
        let resolveRequest!: (response: {body: typeof serviceHostmapV2}) => void;

        request.returns(
          new Promise((resolve) => {
            resolveRequest = resolve;
          })
        );

        const context = {
          ...diagnostics,
          loginInfo: {
            ...diagnostics.loginInfo,
            signInSignUpType: diagnostics.loginInfo.signInSignUpType as 'sign-in' | 'sign-up',
          },
        };
        const collectPreauthCatalog = sinon.spy(services, 'collectPreauthCatalog');
        const lookup = services.collectPreauthCatalogForSubmittedEmail(email, context);

        assert.calledOnceWithExactly(collectPreauthCatalog, {email});
        assert.strictEqual(lookup, collectPreauthCatalog.firstCall.returnValue);
        assert.calledOnceWithExactly(submitEvent, {name: requestName, authContext: diagnostics});
        assert.calledOnce(request);
        assert.callOrder(submitEvent, collectPreauthCatalog, request);

        context.correlationId = '153ddc57-a75b-4973-8e73-4ed799bb29ee';
        context.loginInfo.signInSignUpType = 'sign-up';
        resolveRequest({body: serviceHostmapV2});

        assert.isUndefined(await lookup);
        assert.deepEqual(submitEvent.args, [
          [{name: requestName, authContext: diagnostics}],
          [{name: responseName, authContext: diagnostics}],
        ]);
        assert.isTrue(catalog.status.preauth.ready);
        assert.isFalse(catalog.status.preauth.collecting);
      });

      it.each([503, 0, undefined])(
        'passes safe failure details and preserves the lookup rejection for status %s',
        async (statusCode) => {
          const error = createLookupError(statusCode);
          request.rejects(error);

          const lookup = services.collectPreauthCatalogForSubmittedEmail(email, diagnostics);

          assert.strictEqual(await assert.isRejected(lookup), error);
          assert.deepEqual(submitEvent.args, [
            [{name: requestName, authContext: diagnostics}],
            [
              {
                name: responseName,
                authContext: diagnostics,
                failure: {
                  statusCode,
                  fatal: false,
                  errorDescription: 'Limited catalog lookup failed',
                },
              },
            ],
          ]);
          assert.isFalse(catalog.status.preauth.ready);
          assert.isFalse(catalog.status.preauth.collecting);
        }
      );

      it('passes on the context when the caller provides only required fields', async () => {
        const context = {
          correlationId: diagnostics.correlationId,
          loginInfo: {loginType: 'web-client', signInSignUpType: 'sign-up'},
        } as const;

        await services.collectPreauthCatalogForSubmittedEmail(email, context);

        assert.deepEqual(submitEvent.args, [
          [{name: requestName, authContext: context}],
          [{name: responseName, authContext: context}],
        ]);
      });

      it('collects the catalog without diagnostics when the caller does not opt in', async () => {
        assert.isUndefined(await services.collectPreauthCatalog({email}));
        assert.calledOnce(request);
        assert.notCalled(submitEvent);
      });

      it('uses the ordinary catalog lookup for a submitted email without context', async () => {
        const collectPreauthCatalog = sinon.spy(services, 'collectPreauthCatalog');

        const lookup = services.collectPreauthCatalogForSubmittedEmail(email);

        assert.calledOnceWithExactly(collectPreauthCatalog, {email});
        assert.strictEqual(lookup, collectPreauthCatalog.firstCall.returnValue);
        assert.isUndefined(await lookup);
        assert.calledOnce(request);
        assert.notCalled(submitEvent);
      });

      it('forwards force refresh from the ordinary catalog lookup', async () => {
        const result = Promise.resolve();
        const updateServices = sinon.stub(services, 'updateServices').returns(result);

        const lookup = services.collectPreauthCatalog({email}, true);

        assert.strictEqual(lookup, result);
        assert.isUndefined(await lookup);
        assert.calledOnceWithExactly(updateServices, {
          from: 'limited',
          query: {email},
          forceRefresh: true,
        });
        assert.notCalled(submitEvent);
      });

      describe('shared auth reporter', () => {
        const options = {
          diagnosticType: 'auth',
          correlationId: diagnostics.correlationId,
          preLoginId: diagnostics.preLoginId,
        };
        const payload = {
          loginInfo: diagnostics.loginInfo,
          oauthProvider: diagnostics.oauthProvider,
          telemetryOptOut: diagnostics.telemetryOptOut,
          eventData: {markAsTestEvent: true},
        };
        let submitClientEvent: sinon.SinonStub;

        beforeEach(() => {
          const metrics = webex.internal.newMetrics;
          submitEvent.restore();
          metrics.isReady = true;
          submitClientEvent = sinon.stub(metrics, 'submitClientEvent').resolves();
        });

        it('submits the request and successful response', async () => {
          assert.isUndefined(
            await services.collectPreauthCatalogForSubmittedEmail(email, diagnostics)
          );
          assert.deepEqual(submitClientEvent.args, [
            [{name: requestName, options, payload}],
            [{name: responseName, options, payload}],
          ]);
        });

        it('submits a sanitized failed response and preserves the original rejection', async () => {
          const error = createLookupError(503);
          request.rejects(error);

          const lookup = services.collectPreauthCatalogForSubmittedEmail(email, diagnostics);

          assert.strictEqual(await assert.isRejected(lookup), error);
          assert.deepEqual(submitClientEvent.args, [
            [{name: requestName, options, payload}],
            [
              {
                name: responseName,
                options,
                payload: {
                  ...payload,
                  errors: [
                    {
                      name: 'other',
                      category: 'other',
                      fatal: false,
                      shownToUser: false,
                      errorDescription: 'Limited catalog lookup failed',
                      httpCode: 503,
                    },
                  ],
                },
              },
            ],
          ]);
        });
      });

      it('collects the catalog with an older metrics plugin that has no auth reporter', async () => {
        const metrics = webex.internal.newMetrics;
        submitEvent.restore();
        sinon.stub(metrics, 'submitAuthClientEvent').value(undefined);
        const submitClientEvent = sinon.stub(metrics, 'submitClientEvent').resolves();
        const warn = services.logger.warn;

        assert.isUndefined(
          await services.collectPreauthCatalogForSubmittedEmail(email, diagnostics)
        );
        assert.calledOnce(request);
        assert.notCalled(submitClientEvent);
        assert.notCalled(warn);
        assert.isTrue(catalog.status.preauth.ready);
      });

      it('reports the tracked lookup while it waits for an existing request', async () => {
        let resolveRequest!: (response: {body: typeof serviceHostmapV2}) => void;

        request.returns(
          new Promise((resolve) => {
            resolveRequest = resolve;
          })
        );

        const existingLookup = services.collectPreauthCatalog({email});
        const trackedLookup = services.collectPreauthCatalogForSubmittedEmail(email, diagnostics);

        assert.calledOnce(request);
        assert.calledOnceWithExactly(submitEvent, {name: requestName, authContext: diagnostics});

        resolveRequest({body: serviceHostmapV2});

        assert.deepEqual(await Promise.all([existingLookup, trackedLookup]), [
          undefined,
          undefined,
        ]);
        assert.deepEqual(submitEvent.args, [
          [{name: requestName, authContext: diagnostics}],
          [{name: responseName, authContext: diagnostics}],
        ]);
      });

      it.each([
        {
          outcome: 'throws',
          stubSubmission: (submit: sinon.SinonStub) =>
            submit.throws(new Error('Metrics unavailable')),
        },
        {
          outcome: 'rejects',
          stubSubmission: (submit: sinon.SinonStub) =>
            submit.rejects(new Error('Metrics unavailable')),
        },
        {
          outcome: 'does not settle',
          stubSubmission: (submit: sinon.SinonStub) => submit.returns(new Promise(() => undefined)),
        },
      ])('collects the catalog when diagnostics submission $outcome', async ({stubSubmission}) => {
        stubSubmission(submitEvent);

        assert.isUndefined(
          await services.collectPreauthCatalogForSubmittedEmail(email, diagnostics)
        );
        assert.calledTwice(submitEvent);
        assert.calledOnce(request);
        assert.isTrue(catalog.status.preauth.ready);
      });
    });

    describe('#_fetchNewServiceHostmap()', () => {
      beforeEach(() => {
        sinon.spy(webex.internal.newMetrics.callDiagnosticLatencies, 'measureLatency');
      });

      afterEach(() => {
        sinon.restore();
      });

      it('checks service request resolves', async () => {
        const mapResponse = 'map response';

        sinon.stub(services, '_formatReceivedHostmap').resolves(mapResponse);
        sinon.stub(services, 'request').resolves({});

        const mapResult = await services._fetchNewServiceHostmap({from: 'limited'});

        assert.deepEqual(mapResult, mapResponse);

        assert.calledOnceWithExactly(services.request, {
          method: 'GET',
          service: 'u2c',
          resource: '/limited/catalog',
          qs: {format: 'U2CV2'},
          headers: {},
        });
        assert.calledOnceWithExactly(
          webex.internal.newMetrics.callDiagnosticLatencies.measureLatency,
          sinon.match.func,
          'internal.get.u2c.time'
        );
      });

      it('includes the catalog override query when configured', async () => {
        services.webex.config.services = {useCatalogOverride: true};
        sinon.stub(services, '_formatReceivedHostmap').resolves('map response');
        sinon.stub(services, 'request').resolves({});

        await services._fetchNewServiceHostmap({from: 'limited'});

        assert.calledOnceWithExactly(services.request, {
          method: 'GET',
          service: 'u2c',
          resource: '/limited/catalog',
          qs: {format: 'U2CV2', useCatalogOverride: true},
          headers: {},
        });
      });

      it('busts the HTTP cache on a forced refresh without sending timestamp', async () => {
        sinon.stub(services, '_formatReceivedHostmap').resolves('map response');
        sinon.stub(services, 'request').resolves({});

        await services._fetchNewServiceHostmap({from: 'limited', forceRefresh: true});

        const {qs} = services.request.firstCall.args[0];

        assert.notProperty(qs, 'timestamp');
        assert.isNumber(qs._);
      });

      it('checks service request rejects', async () => {
        const error = new Error('some error');

        sinon.spy(services, '_formatReceivedHostmap');
        sinon.stub(services, 'request').rejects(error);

        const promise = services._fetchNewServiceHostmap({from: 'limited'});
        const rejectedValue = await assert.isRejected(promise);

        assert.deepEqual(rejectedValue, error);

        assert.notCalled(services._formatReceivedHostmap);

        assert.calledOnceWithExactly(services.request, {
          method: 'GET',
          service: 'u2c',
          resource: '/limited/catalog',
          qs: {format: 'U2CV2'},
          headers: {},
        });
        assert.calledOnceWithExactly(
          webex.internal.newMetrics.callDiagnosticLatencies.measureLatency,
          sinon.match.func,
          'internal.get.u2c.time'
        );
      });
    });

    describe('replaceHostFromHostmap', () => {
      it('returns the same uri if the hostmap is not set', () => {
        services._hostCatalog = null;

        const uri = 'http://example.com';

        assert.equal(services.replaceHostFromHostmap(uri), uri);
      });

      it('returns the same uri if the hostmap does not contain the host', () => {
        catalog.updateServiceGroups('preauth', [
          {
            id: 'example-1',
            serviceName: 'example-1',
            serviceUrls: [{host: 'example-1.com', baseUrl: 'http://example-1.com', priority: 1}],
          },
        ]);

        const uri = 'http://example.com';

        assert.equal(services.replaceHostFromHostmap(uri), uri);
      });

      it('returns the replaces the host in the uri with the host from the hostmap', () => {
        catalog.updateServiceGroups('preauth', [
          {
            id: 'example-1',
            serviceName: 'example-1',
            serviceUrls: [
              {host: 'example-1.com', baseUrl: 'http://example-1.com', priority: 1},
              {host: 'example.com', baseUrl: 'http://example.com', priority: 2},
            ],
          },
        ]);

        const uri = 'http://example.com/somepath';

        assert.equal(services.replaceHostFromHostmap(uri), 'http://example-1.com/somepath');
      });
    });

    describe('#getServiceFromUrl()', () => {
      it('matches an exact service URL when the catalog URL has a trailing slash', () => {
        const baseUrl = 'https://example.com/api/v1/';

        catalog.updateServiceGroups('preauth', [
          {
            id: 'example',
            serviceName: 'example',
            serviceUrls: [{host: 'example.com', baseUrl, priority: 1}],
          },
        ]);

        assert.deepEqual(services.getServiceFromUrl('https://example.com/api/v1'), {
          name: 'example',
          priorityUrl: baseUrl,
          defaultUrl: baseUrl,
        });
      });
    });

    describe('#_formatReceivedHostmap()', () => {
      let serviceHostmap;
      let formattedHM;

      beforeEach(() => {
        serviceHostmap = serviceHostmapV2;
      });

      it('creates a formmatted hostmap that contains the same amount of entries as the original received hostmap', () => {
        formattedHM = services._formatReceivedHostmap(serviceHostmap);

        assert(
          serviceHostmap.services.length >= formattedHM.services.length,
          'length is not equal or less than'
        );
      });

      it('has all keys in host map hosts', () => {
        formattedHM = services._formatReceivedHostmap(serviceHostmap);

        formattedHM.services.forEach((service) => {
          assert.hasAllKeys(
            service,
            ['id', 'serviceName', 'serviceUrls'],
            `${service.serviceName} has an invalid host shape`
          );
          service.serviceUrls.forEach((serviceUrl) => {
            assert.hasAllKeys(
              serviceUrl,
              ['host', 'baseUrl', 'priority'],
              `${service.serviceName} has an invalid host shape`
            );
          });
        });
      });

      it('creates a formmated host map containing all received host map service entries', () => {
        formattedHM = services._formatReceivedHostmap(serviceHostmap);

        formattedHM.services.forEach((service) => {
          const foundServiceKey = Object.keys(serviceHostmap.activeServices).find(
            (key) => service.serviceName === key
          );

          assert.isDefined(foundServiceKey);
        });
      });

      it('creates the expected formatted host map', () => {
        formattedHM = services._formatReceivedHostmap(serviceHostmap);

        assert.deepEqual(formattedHM.services, formattedServiceHostmapV2);
      });

      it('has hostCatalog updated', () => {
        services._services = [
          {id: 'urn:TEAM:us-east-2_a:conversation', serviceName: 'conversation'},
          {id: 'test-left-over-services'},
        ];
        services._formatReceivedHostmap(serviceHostmap);

        assert.deepStrictEqual(services._services, [
          ...serviceHostmapV2.services,
          {id: 'test-left-over-services'},
        ]);
      });
    });

    describe('#updateCredentialsConfig()', () => {
      // updateCredentialsConfig must remove `/` if exist. so expected serviceList must be.
      const expectedServiceList = {
        idbroker: 'https://idbroker.webex.com',
        identity: 'https://identity.webex.com',
      };

      beforeEach(async () => {
        const servicesList = [
          {
            id: 'idbroker',
            name: 'idbroker',
            serviceUrls: [
              {baseUrl: 'https://idbroker.webex.com/', host: 'idbroker.webex.com', priority: 1},
            ],
          },
          {
            id: 'identity',
            name: 'identity',
            serviceUrls: [
              {baseUrl: 'https://identity.webex.com/', host: 'identity.webex.com', priority: 1},
            ],
          },
        ];

        catalog.updateServiceGroups('preauth', servicesList);
        await services.updateCredentialsConfig();
      });

      it('sets the idbroker url properly when trailing slash is not present', () => {
        assert.equal(webex.config.credentials.idbroker.url, expectedServiceList.idbroker);
      });

      it('sets the identity url properly when a trailing slash is present', () => {
        assert.equal(webex.config.credentials.identity.url, expectedServiceList.identity);
      });

      it('sets the authorize url properly when authorization string is not provided', () => {
        assert.equal(
          webex.config.credentials.authorizeUrl,
          `${expectedServiceList.idbroker}/idb/oauth2/v1/authorize`
        );
      });

      it('should retain the authorize url property when authorization string is provided', () => {
        const authUrl = 'http://example-auth-url.com/resource';

        webex.config.credentials.authorizationString = authUrl;
        webex.config.credentials.authorizeUrl = authUrl;

        services.updateCredentialsConfig();

        assert.equal(webex.config.credentials.authorizeUrl, authUrl);
      });
    });

    describe('#invalidateCache', () => {
      beforeEach( () => {
        services.initServiceCatalogs = sinon.stub().returns(Promise.resolve());
        services.webex.credentials = {
          getOrgId: sinon.stub().returns('')
        };
        catalog.status = {};
      })
      it('should log the timestamp parameter', async () => {
        const timestamp = '1234567890';
        services.logger.info = sinon.stub();
        services._getCatalog = sinon.stub().returns({timestamp: '1234567880'});

        await services.invalidateCache(timestamp);

        assert.calledWith(services.logger.info, 'services: invalidate cache, timestamp:', timestamp);
      });

      it('should call initServiceCatalogs when invalidate timestamp is newer than catalog timestamp', async () => {
        const newTimestamp = '1234567890';
        const oldTimestamp = '1234567880';
        services.logger.info = sinon.stub();
        services._getCatalog = sinon.stub().returns({timestamp: oldTimestamp});

        await services.invalidateCache(newTimestamp);

        assert.calledOnce(services.initServiceCatalogs);
        assert.calledWith(services.logger.info, 'services: invalidateCache, refresh services');
      });

      it('should not call initServiceCatalogs when invalidate timestamp is older than catalog timestamp', async () => {
        const oldTimestamp = '1234567880';
        const newTimestamp = '1234567890';
        services._getCatalog = sinon.stub().returns({timestamp: newTimestamp});
        await services.invalidateCache(oldTimestamp);

        assert.notCalled(services.initServiceCatalogs);
      });

      it('should not call initServiceCatalogs when invalidate timestamp equals catalog timestamp', async () => {
        const timestamp = '1234567890';
        services._getCatalog = sinon.stub().returns({timestamp: timestamp});

        await services.invalidateCache(timestamp);

        assert.notCalled(services.initServiceCatalogs);
      });

      it('should handle numeric timestamp strings correctly', async () => {
        const newTimestamp = '1700000000';
        const oldTimestamp = '1600000000';
        services._getCatalog = sinon.stub().returns({timestamp: oldTimestamp});

        await services.invalidateCache(newTimestamp);

        assert.calledOnce(services.initServiceCatalogs);
      });

      it('should handle undefined catalog gracefully', async () => {
        const timestamp = '1234567890';
        services._getCatalog = sinon.stub().returns(undefined);

        await services.invalidateCache(timestamp);

        assert.calledOnce(services.initServiceCatalogs);
      });

      it('should handle catalog without timestamp gracefully', async () => {
        const timestamp = '1234567890';
        services._getCatalog = sinon.stub().returns({});

        await services.invalidateCache(timestamp);

        assert.calledOnce(services.initServiceCatalogs);
      });

      it('should handle null catalog timestamp gracefully', async () => {
        const timestamp = '1234567890';
        services._getCatalog = sinon.stub().returns({timestamp: null});

        await services.invalidateCache(timestamp);

        assert.calledOnce(services.initServiceCatalogs);
      });

      it('should handle undefined timestamp parameter gracefully', async () => {
        services._getCatalog = sinon.stub().returns({timestamp: '1234567890'});

        await services.invalidateCache(undefined);

        assert.notCalled(services.initServiceCatalogs);
      });

      it('should handle null timestamp parameter gracefully', async () => {
        services._getCatalog = sinon.stub().returns({timestamp: '1234567890'});

        await services.invalidateCache(null);

        assert.notCalled(services.initServiceCatalogs);
      });

      it('should handle empty string timestamp parameter gracefully', async () => {
        services._getCatalog = sinon.stub().returns({timestamp: '1234567890'});

        await services.invalidateCache('');

        assert.notCalled(services.initServiceCatalogs);
      });

      it('should handle non-numeric timestamp strings gracefully', async () => {
        const invalidTimestamp = 'not-a-number';
        services._getCatalog = sinon.stub().returns({timestamp: '1234567890'});

        await services.invalidateCache(invalidTimestamp);

        assert.notCalled(services.initServiceCatalogs);
      });

      it('should handle non-numeric catalog timestamp gracefully', async () => {
        const timestamp = '1234567890';
        services._getCatalog = sinon.stub().returns({timestamp: 'not-a-number'});

        await services.invalidateCache(timestamp);

        assert.calledOnce(services.initServiceCatalogs);
      });

      it('should return a resolved Promise', async () => {
        const timestamp = '1234567890';
        services._getCatalog = sinon.stub().returns({timestamp: '1234567880'});

        const result = await services.invalidateCache(timestamp);

        assert.isUndefined(result);
      });
    });

    describe('#getMobiusClusters', () => {
      it('returns unique mobius entries derived from serviceUrls baseUrl', () => {
        // Arrange: seed internal _services with mobius (including duplicate baseUrl)
        services._services = [
          {
            "id": "urn:TEAM:us-east-2_a:mobius",
            "serviceName": 'mobius',
            "serviceUrls": [
              {"baseUrl": 'https://mobius-us-east-2.prod.infra.webex.com/api/v1', "priority": 5},
              {"baseUrl": 'https://mobius-eu-central-1.prod.infra.webex.com/api/v1', "priority": 10},
              {"baseUrl": 'https://mobius-ap-southeast-2.prod.infra.webex.com/api/v1', "priority": 15}, // duplicate
            ],
          },
          {
            "id": "urn:TEAM:ap-southeast-2_m:mobius",
            "serviceName": "mobius",
            "serviceUrls": [
                {
                    "baseUrl": "https://mobius-me-central-1.prod.infra.webex.com/api/v1",
                    "priority": 5
                },
                {
                    "baseUrl": "https://mobius-eu-central-1.prod.infra.webex.com/api/v1",
                    "priority": 10
                },
                {
                    "baseUrl": "https://mobius-ap-southeast-2.prod.infra.webex.com/api/v1",
                    "priority": 15
                },
            ],
          },
          // Non-mobius service should be ignored by getMobiusClusters
          {
            id: 'urn:TEAM:us-east-2_a:wdm',
            serviceName: 'wdm',
            serviceUrls: [{baseUrl: 'https://wdm-a.webex.com/api/v1', priority: 5}],
          },
        ];

        // Act
        const clusters = services.getMobiusClusters();

        // Assert (v2 currently pushes baseUrl into host field and dedups by baseUrl)
        assert.deepEqual(
          clusters.map(({host, id, ttl, priority}) => ({host, id, ttl, priority})),
          [
            {host: 'mobius-us-east-2.prod.infra.webex.com', id: 'urn:TEAM:us-east-2_a:mobius', ttl: 0, priority: 5},
            {host: 'mobius-eu-central-1.prod.infra.webex.com', id: 'urn:TEAM:us-east-2_a:mobius', ttl: 0, priority: 10},
            {host: 'mobius-ap-southeast-2.prod.infra.webex.com', id: 'urn:TEAM:us-east-2_a:mobius', ttl: 0, priority: 15},
            {host: 'mobius-me-central-1.prod.infra.webex.com', id: 'urn:TEAM:ap-southeast-2_m:mobius', ttl: 0, priority: 5},
          ]
        );
      });
    });
    
    describe('#isValidHost', () => {
      beforeEach(() => {
        // Setting up a mock services list
         services._services = [{
            "id": "urn:IDENTITY:PC75:adminAudit",
            "serviceName": "adminAudit",
            "serviceUrls": [
                {
                    "baseUrl": "https://audit-ci-r.wbx2.com/audit-ci/api/v2",
                    "priority": 5
                },
                 {
                    "baseUrl": "https://audit-ci-t.wbx2.com/audit-ci/api/v2",
                    "priority": 10
                }
            ]
        },
         {
            "id": "urn:IDENTITY:PC75:cdf",
            "serviceName": "cdf",
            "serviceUrls": [
                {
                    "baseUrl": "https://wapdavis.webex.com/davis/api/v1",
                    "priority": 5
                }
            ]
        }];
      });
      afterAll(() => {
        // Clean up the mock services list
        services._services = [];
      });
      it('returns true if the host is in the services list', () => {
        assert.isTrue(services.isValidHost('wapdavis.webex.com'));
      });

      it('returns false if the host is not in the services list', () => {
        assert.isFalse(services.isValidHost('test.com'));
        assert.isFalse(services.isValidHost(''));
        assert.isFalse(services.isValidHost(null));
        assert.isFalse(services.isValidHost(undefined));
      });

      it('returns false for non-string inputs', () => {
        assert.isFalse(services.isValidHost(123));
        assert.isFalse(services.isValidHost({}));
        assert.isFalse(services.isValidHost([]));
      });
    });

    describe('#isIntegrationEnvironment', () => {
      it('uses the integration environment config when set, regardless of the u2c URL', () => {
        services.webex.config = {
          environment: 'integration',
          services: {
            discovery: {
              u2c: 'https://u2c.svc.webex.com/u2c/api/v1',
            },
          },
        };

        assert.isTrue(services.isIntegrationEnvironment());
      });

      it('uses the production environment config when set, regardless of the u2c URL', () => {
        services.webex.config = {
          environment: 'production',
          services: {
            discovery: {
              u2c: 'https://u2c-intb.ciscospark.com/u2c/api/v1',
            },
          },
        };

        assert.isFalse(services.isIntegrationEnvironment());
      });

      it('returns true when u2c URL contains "intb"', () => {
        services.webex.config = {
          services: {
            discovery: {
              u2c: 'https://u2c-intb.ciscospark.com/u2c/api/v1',
            },
          },
        };
        assert.isTrue(services.isIntegrationEnvironment());
      });

      it('returns false when u2c URL does not contain "intb" (production)', () => {
        services.webex.config = {
          services: {
            discovery: {
              u2c: 'https://u2c.svc.webex.com/u2c/api/v1',
            },
          },
        };
        assert.isFalse(services.isIntegrationEnvironment());
      });

      it('returns false when u2c URL is for FedRAMP', () => {
        services.webex.config = {
          services: {
            discovery: {
              u2c: 'https://u2c.gov.ciscospark.com/u2c/api/v1',
            },
          },
        };
        assert.isFalse(services.isIntegrationEnvironment());
      });

      it('returns false when u2c URL is undefined', () => {
        services.webex.config = {
          services: {
            discovery: {
              u2c: undefined,
            },
          },
        };
        assert.isFalse(services.isIntegrationEnvironment());
      });

      it('returns false when config is not available', () => {
        services.webex.config = undefined;
        assert.isFalse(services.isIntegrationEnvironment());
      });
    });

    describe('U2C catalog cache behavior (v2)', () => {
      const CATALOG_CACHE_KEY_V2 = 'services.v2.u2cHostMap';
      let windowBackup;
      let localStorageBackup;

      const makeLocalStorageShim = () => {
        const store = new Map<string, string>();
        return {
          getItem: (k: string) => (store.has(k) ? store.get(k) : null),
          setItem: (k: string, v: string) => store.set(k, v),
          removeItem: (k: string) => store.delete(k),
          _store: store,
        };
      };

      beforeEach(() => {
        // Stub window.localStorage
        windowBackup = global.window;
        if (!global.window) global.window = {} as Window & typeof globalThis;
        localStorageBackup = global.window.localStorage;
        global.window.localStorage = makeLocalStorageShim();
        // Enable U2C caching feature flag for tests that depend on cache writes/reads
        services.webex.config = services.webex.config || {};
        services.webex.config.calling = {...(services.webex.config.calling || {}), cacheU2C: true};
        // Ensure code under test uses our shim via util method
        sinon.stub(services, '_getLocalStorageSafe').returns(global.window.localStorage);
        // default current env
        services.webex.config = services.webex.config || {};
        services.webex.config.services = services.webex.config.services || {discovery: {}};
        services.webex.config.services.servicesNotNeedValidation = [];
        services.webex.config.services.discovery.u2c =
          services.webex.config.services.discovery.u2c || 'https://u2c.svc.webex.com/u2c/api/v1';
        services.webex.config.fedramp =
          typeof services.webex.config.fedramp === 'boolean'
            ? services.webex.config.fedramp
            : false;
      });

      afterEach(() => {
        global.window.localStorage = localStorageBackup || undefined;
        if (!windowBackup) {
          delete global.window;
        } else {
          global.window = windowBackup;
        }
        // Restore util stub if present
        if (services._getLocalStorageSafe && services._getLocalStorageSafe.restore) {
          services._getLocalStorageSafe.restore();
        }
      });

      [false, true].forEach((wrapped) => {
        it(`restores service lookups and host metadata from a ${
          wrapped ? 'wrapped' : 'legacy'
        } cached hostmap`, async () => {
          const hostMap = JSON.parse(JSON.stringify(serviceHostmapV2));
          const clusterId = hostMap.activeServices.conversation;
          const service = hostMap.services.find(({id}) => id === clusterId);
          const expectedUrl = service.serviceUrls[0].baseUrl;
          window.localStorage.setItem(
            CATALOG_CACHE_KEY_V2,
            JSON.stringify({
              cachedAt: Date.now(),
              postauth: wrapped ? {hostMap} : hostMap,
            })
          );

          assert.isTrue(await services._loadCatalogFromCache());
          catalog.isReady = true;

          assert.strictEqual(services.get('conversation'), expectedUrl);
          assert.strictEqual(await services.waitForService({name: 'conversation'}), expectedUrl);
          assert.deepEqual(services._activeServices, hostMap.activeServices);
          assert.deepEqual(services._services, hostMap.services);
          assert.isTrue(services.isValidHost(new URL(expectedUrl).host));
        });
      });

      it('does not restore service mappings from a rejected preauth selection', async () => {
        const hostMap = JSON.parse(JSON.stringify(serviceHostmapV2));
        window.localStorage.setItem(
          CATALOG_CACHE_KEY_V2,
          JSON.stringify({
            cachedAt: Date.now(),
            preauth: {
              hostMap,
              meta: {selectionType: 'mode', selectionValue: 'DEFAULT_BY_PROXIMITY'},
            },
          })
        );

        await services._loadCatalogFromCache();

        assert.deepEqual(services._activeServices, {});
        assert.deepEqual(services._services, []);
        assert.isUndefined(services.get('conversation'));
      });

      it('stores selection metadata and env on cache write for preauth', async () => {
        // Arrange env
        services.webex.config.services.discovery.u2c = 'https://u2c.svc.webex.com/u2c/api/v1';
        services.webex.config.fedramp = false;

        // Act
        await services._cacheCatalog(
          'preauth',
          {services: [], timestamp: Date.now().toString()},
          {selectionType: 'orgId', selectionValue: 'urn:EXAMPLE:org'}
        );

        // Assert
        const raw = window.localStorage.getItem(CATALOG_CACHE_KEY_V2);
        assert.isString(raw);
        const parsed = JSON.parse(raw as string);
        assert.deepEqual(parsed.env, {
          fedramp: false,
          u2cDiscoveryUrl: 'https://u2c.svc.webex.com/u2c/api/v1',
        });
        assert.isObject(parsed.preauth);
        assert.deepEqual(parsed.preauth.meta, {
          selectionType: 'orgId',
          selectionValue: 'urn:EXAMPLE:org',
        });
      });

      it('warms preauth from cache when selection meta matches intended orgId', async () => {
        // Arrange current env and credentials
        services.webex.config.services.discovery.u2c = 'https://u2c.svc.webex.com/u2c/api/v1';
        services.webex.config.fedramp = false;
        services.webex.credentials = {
          canAuthorize: true,
          getOrgId: sinon.stub().returns('urn:EXAMPLE:org'),
        };
        // Seed cache
        window.localStorage.setItem(
          CATALOG_CACHE_KEY_V2,
          JSON.stringify({
            cachedAt: Date.now(),
            env: {fedramp: false, u2cDiscoveryUrl: 'https://u2c.svc.webex.com/u2c/api/v1'},
            preauth: {
              hostMap: {services: [], timestamp: '1'},
              meta: {selectionType: 'orgId', selectionValue: 'urn:EXAMPLE:org'},
            },
          })
        );
        // Spy updateServiceGroups
        const spy = sinon.spy(services._getCatalog(), 'updateServiceGroups');

        // Act
        const warmed = await services._loadCatalogFromCache();

        // Assert
        assert.isTrue(warmed);
        assert.isTrue(
          spy.calledWith('preauth', [], '1'),
          'expected preauth to be warmed when selection matches'
        );
        spy.restore && spy.restore();
      });

      it('does not warm preauth when selection meta is proximity mode', async () => {
        // Arrange env
        services.webex.config.services.discovery.u2c = 'https://u2c.svc.webex.com/u2c/api/v1';
        services.webex.config.fedramp = false;
        window.localStorage.setItem(
          CATALOG_CACHE_KEY_V2,
          JSON.stringify({
            cachedAt: Date.now(),
            env: {fedramp: false, u2cDiscoveryUrl: 'https://u2c.svc.webex.com/u2c/api/v1'},
            preauth: {
              hostMap: {services: [], timestamp: '1'},
              meta: {selectionType: 'mode', selectionValue: 'DEFAULT_BY_PROXIMITY'},
            },
          })
        );
        const spy = sinon.spy(services._getCatalog(), 'updateServiceGroups');

        // Act
        const warmed = await services._loadCatalogFromCache();

        // Assert: overall warm-up succeeds, but preauth is skipped
        assert.isTrue(warmed);
        assert.isFalse(
          spy.calledWith('preauth', sinon.match.any, sinon.match.any),
          'expected preauth not to be warmed for proximity mode'
        );
        spy.restore && spy.restore();
      });

      it('does not warm preauth when selection meta mismatches intended selection', async () => {
        // Arrange env and credentials
        services.webex.config.services.discovery.u2c = 'https://u2c.svc.webex.com/u2c/api/v1';
        services.webex.config.fedramp = false;
        services.webex.credentials = {
          canAuthorize: true,
          getOrgId: sinon.stub().returns('urn:EXAMPLE:org'),
        };
        window.localStorage.setItem(
          CATALOG_CACHE_KEY_V2,
          JSON.stringify({
            cachedAt: Date.now(),
            env: {fedramp: false, u2cDiscoveryUrl: 'https://u2c.svc.webex.com/u2c/api/v1'},
            preauth: {
              hostMap: {services: [], timestamp: '1'},
              meta: {selectionType: 'orgId', selectionValue: 'urn:DIFF:org'},
            },
          })
        );
        const spy = sinon.spy(services._getCatalog(), 'updateServiceGroups');

        const warmed = await services._loadCatalogFromCache();

        assert.isTrue(warmed);
        assert.isFalse(
          spy.calledWith('preauth', sinon.match.any, sinon.match.any),
          'expected preauth not to be warmed on selection mismatch'
        );
        spy.restore && spy.restore();
      });

      it('skips warm entirely when environment fingerprint mismatches', async () => {
        // Cached env differs from current env
        services.webex.config.services.discovery.u2c = 'https://u2c.current.com/u2c/api/v1';
        services.webex.config.fedramp = false;
        window.localStorage.setItem(
          CATALOG_CACHE_KEY_V2,
          JSON.stringify({
            cachedAt: Date.now(),
            env: {fedramp: false, u2cDiscoveryUrl: 'https://u2c.cached.com/u2c/api/v1'},
            preauth: {
              hostMap: {services: [], timestamp: '1'},
              meta: {selectionType: 'orgId', selectionValue: 'urn:EXAMPLE:org'},
            },
          })
        );
        const spy = sinon.spy(services._getCatalog(), 'updateServiceGroups');

        const warmed = await services._loadCatalogFromCache();

        assert.isFalse(warmed, 'env mismatch should skip warm and return false');
        assert.isFalse(spy.called, 'no group should be warmed on env mismatch');
        spy.restore && spy.restore();
      });
    });
  });
});
