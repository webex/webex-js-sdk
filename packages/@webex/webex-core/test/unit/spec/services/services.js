/*!
 * Copyright (c) 2015-2020 Cisco Systems, Inc. See LICENSE file.
 */

import {assert} from '@webex/test-helper-chai';
import MockWebex from '@webex/test-helper-mock-webex';
import sinon from 'sinon';
import {Services, ServiceRegistry, ServiceState} from '@webex/webex-core';
import grantErrors from '@webex/webex-core/dist/lib/credentials/grant-errors';
import {NewMetrics} from '@webex/internal-plugin-metrics';

const waitForAsync = () =>
  new Promise((resolve) =>
    setImmediate(() => {
      return resolve();
    })
  );

/* eslint-disable no-underscore-dangle */
describe('webex-core', () => {
  describe('Services', () => {
    let webex;
    let services;
    let catalog;

    beforeEach(() => {
      webex = new MockWebex({
        children: {
          services: Services,
          newMetrics: NewMetrics,
        },
      });
      services = webex.internal.services;
      catalog = services._getCatalog();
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
            `services: failed to init services when no credentials available, ${expectedMessage}`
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
            `services: failed to init services when credentials available, ${expectedMessage}`
          );
        }
      );

      it('sets services.ready to true when waitForCatalogInit is disabled (default)', () => {
        services.listenToOnce = sinon.stub();
        services.initialize();

        // Fire the change:config handler which decides gated-vs-ungated and, in
        // ungated mode, flips services.ready to true.
        services.listenToOnce.getCall(0).args[2]();

        assert.isTrue(
          services.ready,
          'services.ready should be true so it does not block webex.ready'
        );
      });

      it('listens on the "ready" event when waitForCatalogInit is disabled (default)', () => {
        services.listenToOnce = sinon.stub();
        services.initialize();

        // Fire change:config to trigger the mode-specific listener registration.
        services.listenToOnce.getCall(0).args[2]();

        // Call 0 is 'change:config'; call 1 is the catalog init listener.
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

        // Call 0 is 'change:config'; call 1 is the catalog init listener.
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
        // Never resolves - the timeout must win the race.
        services.initServiceCatalogs = sinon.stub().returns(new Promise(() => {}));
        services.webex.credentials = {
          supertoken: {access_token: 'token'},
        };
        services.logger.error = sinon.stub();

        services.initialize();
        services.listenToOnce.getCall(0).args[2]();
        services.listenToOnce.getCall(1).args[2]();

        // Advance past the 15s init timeout and flush microtasks so the
        // rejected timeout can propagate through .catch and .finally into
        // _finalizeReady().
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

        let onChangeIsRefreshing;
        services.webex.credentials = {
          supertoken: {access_token: 'token'},
          isRefreshing: true,
          once: sinon.stub().callsFake((event, cb) => {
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

        // Simulate refresh completing.
        onChangeIsRefreshing();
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
        // Fire the 'loaded' listener (index 1; index 0 was 'change:config').
        services.listenToOnce.getCall(0).args[2]();
        services.listenToOnce.getCall(1).args[2]();
        await waitForAsync();

        const freshLoginCall = services.listenToOnce
          .getCalls()
          .find((call) => call.args[1] === 'change:canAuthorize');
        assert.isDefined(freshLoginCall, 'expected change:canAuthorize listener to be registered');

        // Simulate OAuth completing.
        services.webex.canAuthorize = true;
        currentCatalog.status.postauth.ready = false;
        freshLoginCall.args[2]();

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
          .find((call) => call.args[1] === 'change:canAuthorize');

        services.webex.canAuthorize = true;
        currentCatalog.status.postauth.ready = true; // already collected
        freshLoginCall.args[2]();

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
          .find((call) => call.args[1] === 'change:canAuthorize');
        assert.isDefined(freshLoginCall, 'expected change:canAuthorize listener to be registered');

        services.webex.canAuthorize = true;
        currentCatalog.status.postauth.ready = false;
        freshLoginCall.args[2]();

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

        sinon.assert.neverCalledWithMatch(services.logger.error, /services: init timed out/);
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
        let onChangeIsRefreshing;
        services.webex.credentials = {
          isRefreshing: true,
          once: sinon.stub().callsFake((event, cb) => {
            if (event === 'change:isRefreshing') onChangeIsRefreshing = cb;
          }),
        };

        const settled = services._finalizeReady();
        // Let the async body reach its await point.
        await waitForAsync();

        assert.isFalse(services.ready, 'ready must not flip while refresh is in flight');
        assert.isFunction(onChangeIsRefreshing);

        onChangeIsRefreshing();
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
        assert.isNull(services._getCatalogAuthFailure());
      });

      it.each([
        {statusField: 'statusCode', status: 401, reason: 'invalid_access_token'},
        {statusField: 'status', status: 403, reason: 'access_denied'},
      ])(
        'stores $reason when the postauth catalog fails with $status',
        async ({statusField, status, reason}) => {
          const error = new Error('catalog failed');

          error[statusField] = status;

          services.webex.credentials = {
            getOrgId: sinon.stub().returns('orgId'),
            canAuthorize: true,
          };
          services.collectPreauthCatalog = sinon.stub().resolves();
          sinon.stub(services, '_fetchNewServiceHostmap').rejects(error);
          services.logger.error = sinon.stub();

          await services.initServiceCatalogs();

          assert.isTrue(services.initFailed);
          sinon.assert.calledWith(services.logger.warn, 'services: cannot retrieve postauth catalog');
          assert.deepEqual(services._getCatalogAuthFailure(), {status, reason});
        }
      );

      it.each([
        {statusField: 'statusCode', status: 401, reason: 'invalid_access_token'},
        {statusField: 'status', status: 403, reason: 'access_denied'},
      ])(
        'keeps a stored $reason when a second init times out during the postauth fetch',
        async ({statusField, status, reason}) => {
          let rejectFetch;
          const fetchPromise = new Promise((resolve, reject) => {
            rejectFetch = reject;
          });
          const clock = sinon.useFakeTimers({toFake: ['setTimeout', 'clearTimeout']});

          services.webex.credentials = {
            getOrgId: sinon.stub().returns('orgId'),
            canAuthorize: true,
            supertoken: {access_token: 'token'},
          };
          services.collectPreauthCatalog = sinon.stub().resolves();
          sinon.stub(services, '_fetchNewServiceHostmap').returns(fetchPromise);

          try {
            const firstInit = services.initServiceCatalogs();

            await waitForAsync();
            assert.isTrue(catalog.status.postauth.collecting);

            const secondInit = services.initServiceCatalogs();

            await waitForAsync();
            assert.calledOnce(services._fetchNewServiceHostmap);

            const error = new Error('catalog failed');

            error[statusField] = status;
            rejectFetch(error);
            await firstInit;

            assert.deepEqual(services._getCatalogAuthFailure(), {status, reason});

            clock.tick(60 * 1000);
            await secondInit;

            assert.deepEqual(services._getCatalogAuthFailure(), {status, reason});
          } finally {
            clock.restore();
          }
        }
      );
    });

    describe('#updateServices catalog auth failure', () => {
      const emptyHostmap = {
        serviceLinks: {},
        hostCatalog: {},
      };

      const recordAuthFailure = (status) => {
        services._recordCatalogAuthFailure(
          Object.assign(new Error('catalog failed'), {statusCode: status})
        );
      };

      it.each([
        {status: 401, reason: 'invalid_access_token'},
        {status: 403, reason: 'access_denied'},
      ])(
        'clears a stored $reason after a successful postauth update and reports a missing service as unknown',
        async ({status}) => {
          services.webex.config.services = {
            servicesNotNeedValidation: [],
          };
          services.webex.internal.metrics = {
            submitClientMetrics: sinon.stub(),
          };
          recordAuthFailure(status);
          sinon.stub(services, '_fetchNewServiceHostmap').resolves(emptyHostmap);

          await services.updateServices();

          assert.isNull(services._getCatalogAuthFailure());
          catalog.isReady = true;

          try {
            await services.waitForService({name: 'wcc-api-gateway'});
            assert.fail('expected waitForService to reject');
          } catch (error) {
            assert.equal(
              error.message,
              "services: service 'wcc-api-gateway' was not found in any of the catalogs"
            );
            assert.isUndefined(error.reason);
          }
        }
      );

      it.each([
        {status: 401, reason: 'invalid_access_token'},
        {status: 403, reason: 'access_denied'},
      ])(
        'clears a stored $reason when waitForCatalog(postauth) reloads through updateServices',
        async ({status}) => {
          services.webex.credentials = {
            supertoken: {
              access_token: 'token',
            },
          };
          catalog.status.preauth.ready = true;
          catalog.status.postauth.ready = false;
          catalog.status.postauth.collecting = false;
          recordAuthFailure(status);
          sinon.stub(services, 'initServiceCatalogs');
          sinon.stub(services, '_fetchNewServiceHostmap').resolves(emptyHostmap);

          await services.waitForCatalog('postauth');

          assert.notCalled(services.initServiceCatalogs);
          assert.isNull(services._getCatalogAuthFailure());
        }
      );

      it.each([
        {statusField: 'statusCode', status: 401, reason: 'invalid_access_token'},
        {statusField: 'status', status: 403, reason: 'access_denied'},
      ])(
        'stores $reason when a direct postauth update fails with $status',
        async ({statusField, status, reason}) => {
          const error = new Error('catalog failed');

          error[statusField] = status;
          sinon.stub(services, '_fetchNewServiceHostmap').rejects(error);
          sinon.spy(services, 'initServiceCatalogs');

          try {
            await services.updateServices();
            assert.fail('expected updateServices to reject');
          } catch (rejected) {
            assert.equal(rejected, error);
          }

          assert.notCalled(services.initServiceCatalogs);
          assert.deepEqual(services._getCatalogAuthFailure(), {status, reason});
        }
      );

      it('stores invalid_access_token when a refresh 403 replaced a catalog 401', async () => {
        const error = new Error('forbidden');

        error.statusCode = 403;
        error.catalogAuthStatus = 401;
        sinon.stub(services, '_fetchNewServiceHostmap').rejects(error);

        try {
          await services.updateServices();
          assert.fail('expected updateServices to reject');
        } catch (rejected) {
          assert.equal(rejected, error);
          assert.equal(rejected.statusCode, 403);
        }

        assert.deepEqual(services._getCatalogAuthFailure(), {
          status: 401,
          reason: 'invalid_access_token',
        });
      });

      it('stores invalid_access_token when a postauth update fails with InvalidGrantError', async () => {
        const error = new grantErrors.InvalidGrantError({
          body: {
            error: 'invalid_grant',
            error_description: 'The refresh token is invalid',
          },
        });

        sinon.stub(services, '_fetchNewServiceHostmap').rejects(error);

        try {
          await services.updateServices();
          assert.fail('expected updateServices to reject');
        } catch (rejected) {
          assert.equal(rejected, error);
        }

        assert.deepEqual(services._getCatalogAuthFailure(), {
          status: 401,
          reason: 'invalid_access_token',
        });
      });

      it('stores invalid_access_token when a postauth update fails after the auth replay limit', async () => {
        const error = new Error('Failed after 1 replay attempts');

        sinon.stub(services, '_fetchNewServiceHostmap').rejects(error);

        try {
          await services.updateServices();
          assert.fail('expected updateServices to reject');
        } catch (rejected) {
          assert.equal(rejected, error);
        }

        assert.deepEqual(services._getCatalogAuthFailure(), {
          status: 401,
          reason: 'invalid_access_token',
        });
      });

      it('clears a stored auth failure when a postauth update fails with a statusless error', async () => {
        const error = new Error('catalog failed');

        recordAuthFailure(401);
        sinon.stub(services, '_fetchNewServiceHostmap').rejects(error);

        try {
          await services.updateServices();
          assert.fail('expected updateServices to reject');
        } catch (rejected) {
          assert.equal(rejected, error);
        }

        assert.isNull(services._getCatalogAuthFailure());
      });

      it.each([
        {label: 'preauth', args: {from: 'limited', query: {orgId: 'urn:EXAMPLE:org'}}},
        {label: 'signin', args: {from: 'signin', query: {email: 'user@example.com'}}},
      ])('leaves a postauth auth failure in place after a successful $label update', async ({args}) => {
        recordAuthFailure(401);
        sinon.stub(services, '_fetchNewServiceHostmap').resolves(emptyHostmap);

        await services.updateServices(args);

        assert.deepEqual(services._getCatalogAuthFailure(), {
          status: 401,
          reason: 'invalid_access_token',
        });
      });
    });

    describe('#waitForService', () => {
      it('rejects with invalid_access_token when the postauth catalog failed with 401 and the service is missing', async () => {
        services.webex.config.services = {
          servicesNotNeedValidation: [],
        };
        services.webex.internal.metrics = {
          submitClientMetrics: sinon.stub(),
        };
        services._recordCatalogAuthFailure(
          Object.assign(new Error('unauthorized'), {statusCode: 401})
        );
        catalog.isReady = true;

        try {
          await services.waitForService({name: 'wcc-api-gateway'});
          assert.fail('expected waitForService to reject');
        } catch (error) {
          assert.equal(error.reason, 'invalid_access_token');
          assert.equal(error.statusCode, 401);
          assert.equal(error.message, 'invalid_access_token');
        }
      });

      it('rejects with access_denied when the postauth catalog failed with 403 and the service is missing', async () => {
        services.webex.config.services = {
          servicesNotNeedValidation: [],
        };
        services.webex.internal.metrics = {
          submitClientMetrics: sinon.stub(),
        };
        services._recordCatalogAuthFailure(Object.assign(new Error('forbidden'), {statusCode: 403}));
        catalog.isReady = true;

        try {
          await services.waitForService({name: 'wcc-api-gateway'});
          assert.fail('expected waitForService to reject');
        } catch (error) {
          assert.equal(error.reason, 'access_denied');
          assert.equal(error.statusCode, 403);
          assert.equal(error.message, 'access_denied');
        }
      });
    });

    describe('class members', () => {
      describe('#registries', () => {
        it('should be a weakmap', () => {
          assert.instanceOf(services.registries, WeakMap);
        });
      });

      describe('#states', () => {
        it('should be a weakmap', () => {
          assert.instanceOf(services.states, WeakMap);
        });
      });
    });

    describe('class methods', () => {
      describe('#getRegistry', () => {
        it('should be a service registry', () => {
          assert.instanceOf(services.getRegistry(), ServiceRegistry);
        });
      });

      describe('#getState', () => {
        it('should be a service state', () => {
          assert.instanceOf(services.getState(), ServiceState);
        });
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

    describe('#list()', () => {
      let serviceList;

      beforeEach(() => {
        serviceList = services.list();
      });

      it('must return an object', () => {
        assert.typeOf(serviceList, 'object');
      });

      it('returned list must be of shape {Record<string, string>}', () => {
        Object.keys(serviceList).forEach((key) => {
          assert.typeOf(key, 'string');
          assert.typeOf(serviceList[key], 'string');
        });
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

    describe('#updateCatalog', () => {
      it('updates the catalog', async () => {
        const serviceGroup = 'postauth';
        const hostmap = {hostmap: 'hostmap'};

        services._formatReceivedHostmap = sinon.stub().returns({some: 'hostmap'});

        catalog.updateServiceUrls = sinon.stub().returns(Promise.resolve({some: 'value'}));

        const result = await services.updateCatalog(serviceGroup, hostmap);

        assert.calledWith(services._formatReceivedHostmap, hostmap);

        assert.calledWith(catalog.updateServiceUrls, serviceGroup, {some: 'hostmap'});

        assert.deepEqual(result, {some: 'value'});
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

        assert.calledOnceWithExactly(services.request, {
          method: 'GET',
          service: 'u2c',
          resource: '/limited/catalog',
          qs: {format: 'hostmap'},
        });
        assert.calledOnceWithExactly(
          webex.internal.newMetrics.callDiagnosticLatencies.measureLatency,
          sinon.match.func,
          'internal.get.u2c.time'
        );
      });

      it('busts the HTTP cache on a forced refresh without sending timestamp', async () => {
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
          qs: {format: 'hostmap'},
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
        services._hostCatalog = {
          'not-example.com': [
            {
              host: 'example-1.com',
              ttl: -1,
              priority: 5,
              id: '0:0:0:example',
            },
          ],
        };

        const uri = 'http://example.com';

        assert.equal(services.replaceHostFromHostmap(uri), uri);
      });

      it('returns the original uri if the hostmap has no hosts for the host', () => {
        services._hostCatalog = {
          'example.com': [],
        };

        const uri = 'http://example.com';

        assert.equal(services.replaceHostFromHostmap(uri), uri);
      });

      it('returns the replaces the host in the uri with the host from the hostmap', () => {
        services._hostCatalog = {
          'example.com': [
            {
              host: 'example-1.com',
              ttl: -1,
              priority: 5,
              id: '0:0:0:example',
            },
          ],
        };

        const uri = 'http://example.com/somepath';

        assert.equal(services.replaceHostFromHostmap(uri), 'http://example-1.com/somepath');
      });
    });

    describe('#_formatReceivedHostmap()', () => {
      let serviceHostmap;
      let formattedHM;

      beforeEach(() => {
        serviceHostmap = {
          serviceLinks: {
            'example-a': 'https://example-a.com/api/v1',
            'example-b': 'https://example-b.com/api/v1',
            'example-c': 'https://example-c.com/api/v1',
            'example-d': 'https://example-d.com/api/v1',
            'example-e': 'https://example-e.com/api/v1',
            'example-f': 'https://example-f.com/api/v1',
            'example-g': 'https://example-g.com/api/v1',
          },
          hostCatalog: {
            'example-a.com': [
              {
                host: 'example-a-1.com',
                ttl: -1,
                priority: 5,
                id: '0:0:0:example-a',
              },
              {
                host: 'example-a-2.com',
                ttl: -1,
                priority: 3,
                id: '0:0:0:example-a',
              },
              {
                host: 'example-a-3.com',
                ttl: -1,
                priority: 1,
                id: '0:0:0:example-a-x',
              },
            ],
            'example-b.com': [
              {
                host: 'example-b-1.com',
                ttl: -1,
                priority: 5,
                id: '0:0:0:example-b',
              },
              {
                host: 'example-b-2.com',
                ttl: -1,
                priority: 3,
                id: '0:0:0:example-b',
              },
              {
                host: 'example-b-3.com',
                ttl: -1,
                priority: 1,
                id: '0:0:0:example-b-x',
              },
            ],
            'example-c.com': [
              {
                host: 'example-c-1.com',
                ttl: -1,
                priority: 5,
                id: '0:0:0:example-c',
              },
              {
                host: 'example-c-2.com',
                ttl: -1,
                priority: 3,
                id: '0:0:0:example-c',
              },
              {
                host: 'example-c-3.com',
                ttl: -1,
                priority: 1,
                id: '0:0:0:example-c-x',
              },
            ],
            'example-d.com': [
              {
                host: 'example-c-1.com',
                ttl: -1,
                priority: 5,
                id: '0:0:0:example-d',
              },
              {
                host: 'example-c-2.com',
                ttl: -1,
                priority: 3,
                id: '0:0:0:example-d',
              },
              {
                host: 'example-c-3.com',
                ttl: -1,
                priority: 1,
                id: '0:0:0:example-d-x',
              },
            ],
            'example-e.com': [
              {
                host: 'example-e-1.com',
                ttl: -1,
                priority: 5,
                id: '0:0:0:different-e',
              },
              {
                host: 'example-e-2.com',
                ttl: -1,
                priority: 3,
                id: '0:0:0:different-e',
              },
              {
                host: 'example-e-3.com',
                ttl: -1,
                priority: 1,
                id: '0:0:0:different-e',
              },
            ],
            'example-e-1.com': [
              {
                host: 'example-e-4.com',
                ttl: -1,
                priority: 5,
                id: '0:0:0:different-e',
              },
              {
                host: 'example-e-5.com',
                ttl: -1,
                priority: 3,
                id: '0:0:0:different-e',
              },
              {
                host: 'example-e-3.com',
                ttl: -1,
                priority: 1,
                id: '0:0:0:different-e-x',
              },
            ],
            'example-f.com': [],
          },
          format: 'hostmap',
        };
      });

      it('creates a formmatted host map that contains the same amount of entries as the original received hostmap', () => {
        formattedHM = services._formatReceivedHostmap(serviceHostmap);

        assert(
          Object.keys(serviceHostmap.serviceLinks).length >= formattedHM.length,
          'length is not equal or less than'
        );
      });

      it('creates an array of equal or less length of hostMap', () => {
        formattedHM = services._formatReceivedHostmap(serviceHostmap);

        assert(
          Object.keys(serviceHostmap.hostCatalog).length >= formattedHM.length,
          'length is not equal or less than'
        );
      });

      it('creates an array with matching url data', () => {
        formattedHM = services._formatReceivedHostmap(serviceHostmap);

        formattedHM.forEach((entry) => {
          assert.equal(serviceHostmap.serviceLinks[entry.name], entry.defaultUrl);
        });
      });

      it('has all keys in host map hosts', () => {
        formattedHM = services._formatReceivedHostmap(serviceHostmap);

        formattedHM.forEach((service) => {
          service.hosts.forEach((host) => {
            assert.hasAllKeys(
              host,
              ['homeCluster', 'host', 'id', 'priority', 'ttl'],
              `${service.name} has an invalid host shape`
            );
          });
        });
      });

      it('creates a formmated host map containing all received host map service entries', () => {
        formattedHM = services._formatReceivedHostmap(serviceHostmap);

        formattedHM.forEach((service) => {
          const foundServiceKey = Object.keys(serviceHostmap.serviceLinks).find(
            (key) => service.name === key
          );

          assert.isDefined(foundServiceKey);
        });
      });

      it('creates an array with matching names', () => {
        formattedHM = services._formatReceivedHostmap(serviceHostmap);

        assert.hasAllKeys(
          serviceHostmap.serviceLinks,
          formattedHM.map((item) => item.name)
        );
      });

      it('creates the expected formatted host map', () => {
        formattedHM = services._formatReceivedHostmap(serviceHostmap);

        assert.deepEqual(formattedHM, [
          {
            defaultHost: 'example-a.com',
            defaultUrl: 'https://example-a.com/api/v1',
            hosts: [
              {
                homeCluster: true,
                host: 'example-a-1.com',
                id: '0:0:0:example-a',
                priority: 5,
                ttl: -1,
              },
              {
                homeCluster: true,
                host: 'example-a-2.com',
                id: '0:0:0:example-a',
                priority: 3,
                ttl: -1,
              },
            ],
            name: 'example-a',
          },
          {
            defaultHost: 'example-b.com',
            defaultUrl: 'https://example-b.com/api/v1',
            hosts: [
              {
                homeCluster: true,
                host: 'example-b-1.com',
                id: '0:0:0:example-b',
                priority: 5,
                ttl: -1,
              },
              {
                homeCluster: true,
                host: 'example-b-2.com',
                id: '0:0:0:example-b',
                priority: 3,
                ttl: -1,
              },
            ],
            name: 'example-b',
          },
          {
            defaultHost: 'example-c.com',
            defaultUrl: 'https://example-c.com/api/v1',
            hosts: [
              {
                homeCluster: true,
                host: 'example-c-1.com',
                id: '0:0:0:example-c',
                priority: 5,
                ttl: -1,
              },
              {
                homeCluster: true,
                host: 'example-c-2.com',
                id: '0:0:0:example-c',
                priority: 3,
                ttl: -1,
              },
            ],
            name: 'example-c',
          },
          {
            defaultHost: 'example-d.com',
            defaultUrl: 'https://example-d.com/api/v1',
            hosts: [
              {
                homeCluster: true,
                host: 'example-c-1.com',
                id: '0:0:0:example-d',
                priority: 5,
                ttl: -1,
              },
              {
                homeCluster: true,
                host: 'example-c-2.com',
                id: '0:0:0:example-d',
                priority: 3,
                ttl: -1,
              },
            ],
            name: 'example-d',
          },
          {
            defaultHost: 'example-e.com',
            defaultUrl: 'https://example-e.com/api/v1',
            hosts: [
              {
                homeCluster: true,
                host: 'example-e-1.com',
                id: '0:0:0:different-e',
                priority: 5,
                ttl: -1,
              },
              {
                homeCluster: true,
                host: 'example-e-2.com',
                id: '0:0:0:different-e',
                priority: 3,
                ttl: -1,
              },
              {
                homeCluster: true,
                host: 'example-e-3.com',
                id: '0:0:0:different-e',
                priority: 1,
                ttl: -1,
              },
              {
                homeCluster: false,
                host: 'example-e-4.com',
                id: '0:0:0:different-e',
                priority: 5,
                ttl: -1,
              },
              {
                homeCluster: false,
                host: 'example-e-5.com',
                id: '0:0:0:different-e',
                priority: 3,
                ttl: -1,
              },
            ],
            name: 'example-e',
          },
          {
            defaultHost: 'example-f.com',
            defaultUrl: 'https://example-f.com/api/v1',
            hosts: [],
            name: 'example-f',
          },
          {
            defaultHost: 'example-g.com',
            defaultUrl: 'https://example-g.com/api/v1',
            hosts: [],
            name: 'example-g',
          },
        ]);
      });

      it('has hostCatalog updated', () => {
        services._formatReceivedHostmap(serviceHostmap);

        assert.deepStrictEqual(services._hostCatalog, serviceHostmap.hostCatalog);
      });
    });

    describe('#updateCredentialsConfig()', () => {
      // updateCredentialsConfig must remove `/` if exist. so expected serviceList must be.
      const expectedServiceList = {
        idbroker: 'https://idbroker.webex.com',
        identity: 'https://identity.webex.com',
      };

      beforeEach(async () => {
        const servicesList = {
          idbroker: 'https://idbroker.webex.com',
          identity: 'https://identity.webex.com/',
        };

        catalog.list = sinon.stub().returns(servicesList);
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

    describe('#getMobiusClusters', () => {
      it('returns unique mobius host entries from hostCatalog', () => {
        // Arrange: two hostCatalog keys, with duplicate mobius host across keys
        services._hostCatalog = {
          'mobius-us-east-2.prod.infra.webex.com': [
            {
              host: 'mobius-us-east-2.prod.infra.webex.com',
              ttl: -1,
              priority: 5,
              id: 'urn:TEAM:xyz:mobius',
            },
            {
              host: 'mobius-eu-central-1.prod.infra.webex.com',
              ttl: -1,
              priority: 10,
              id: 'urn:TEAM:xyz:mobius',
            },
          ],

          'mobius-eu-central-1.prod.infra.webex.com': [
            {
              host: 'mobius-us-east-2.prod.infra.webex.com',
              ttl: -1,
              priority: 7,
              id: 'urn:TEAM:xyz:mobius',
            }, // duplicate host
          ],
          'wdm-a.webex.com': [
            {host: 'wdm-a.webex.com', ttl: -1, priority: 5, id: 'urn:TEAM:xyz:wdm'},
          ],
        };

        // Act
        const clusters = services.getMobiusClusters();

        // Assert
        // deduped; only mobius entries; keeps first seen mobius-a, then mobius-b
        assert.deepEqual(
          clusters.map(({host, id, ttl, priority}) => ({host, id, ttl, priority})),
          [
            {
              host: 'mobius-us-east-2.prod.infra.webex.com',
              id: 'urn:TEAM:xyz:mobius',
              ttl: -1,
              priority: 5,
            },
            {
              host: 'mobius-eu-central-1.prod.infra.webex.com',
              id: 'urn:TEAM:xyz:mobius',
              ttl: -1,
              priority: 10,
            },
          ]
        );
      });
    });

    describe('#isValidHost', () => {
      beforeEach(() => {
        // Setting up a mock host catalog
        services._hostCatalog = {
          'audit-ci-m.wbx2.com': [
            {
              host: 'audit-ci-m.wbx2.com',
              ttl: -1,
              priority: 5,
              id: 'urn:IDENTITY:PA61:adminAudit',
            },
            {
              host: 'audit-ci-m.wbx2.com',
              ttl: -1,
              priority: 5,
              id: 'urn:IDENTITY:PA61:adminAuditV2',
            },
          ],
          'mercury-connection-partition0-r.wbx2.com': [
            {
              host: 'mercury-connection-partition0-r.wbx2.com',
              ttl: -1,
              priority: 5,
              id: 'urn:TEAM:us-west-2_r:mercuryConnectionPartition0',
            },
          ],
          'empty.com': [],
        };
      });
      afterAll(() => {
        // Clean up the mock host catalog
        services._hostCatalog = {};
      });
      it('returns true if the host is in the host catalog', () => {
        assert.isTrue(services.isValidHost('mercury-connection-partition0-r.wbx2.com'));
      });

      it('recognises a logical host even when its entries contain only alternate hosts', () => {
        services._hostCatalog = {
          'logical.example.com': [{host: 'alternate.example.com', priority: 1}],
        };

        assert.isTrue(services.isValidHost('logical.example.com'));
        assert.isTrue(services.isValidHost('alternate.example.com'));
      });

      it('does not scan catalog entries again for repeated checks', () => {
        const readHost = sinon.spy(() => 'alternate.example.com');
        const entry = {priority: 1};

        Object.defineProperty(entry, 'host', {get: readHost, enumerable: true});
        services._updateHostCatalog({'logical.example.com': [entry]});

        assert.isTrue(services.isValidHost('alternate.example.com'));
        assert.called(readHost);
        readHost.resetHistory();

        assert.isTrue(services.isValidHost('logical.example.com'));
        assert.isTrue(services.isValidHost('alternate.example.com'));
        assert.isFalse(services.isValidHost('unknown.example.com'));
        assert.isFalse(services.isValidHost('unknown.example.com'));
        assert.notCalled(readHost);
      });

      it('refreshes recognised hosts when a catalog entry is replaced', () => {
        services._updateHostCatalog({
          'logical.example.com': [{host: 'old.example.com', priority: 1}],
        });
        assert.isTrue(services.isValidHost('old.example.com'));
        assert.isFalse(services.isValidHost('new.example.com'));

        services._updateHostCatalog({
          'logical.example.com': [{host: 'new.example.com', priority: 1}],
        });

        assert.isFalse(services.isValidHost('old.example.com'));
        assert.isTrue(services.isValidHost('new.example.com'));
        assert.isTrue(services.isValidHost('logical.example.com'));
        assert.isTrue(services.isValidHost('mercury-connection-partition0-r.wbx2.com'));
      });

      it('drops the index when the host catalog is cleared', () => {
        assert.isTrue(services.isValidHost('mercury-connection-partition0-r.wbx2.com'));
        services._hostCatalog = {};

        assert.isFalse(services.isValidHost('mercury-connection-partition0-r.wbx2.com'));
      });

      it('keeps recognised hosts separate between SDK instances', () => {
        const otherServices = new MockWebex({children: {services: Services}}).internal.services;

        services._updateHostCatalog({
          'logical.example.com': [{host: 'alternate.example.com', priority: 1}],
        });
        otherServices._updateHostCatalog({
          'other.example.com': [{host: 'other-alternate.example.com', priority: 1}],
        });

        assert.isTrue(services.isValidHost('alternate.example.com'));
        assert.isFalse(otherServices.isValidHost('alternate.example.com'));
        assert.isTrue(otherServices.isValidHost('other-alternate.example.com'));
        assert.isFalse(services.isValidHost('other-alternate.example.com'));
      });

      it.each([1, 255, 0, -1])(
        'accepts an alternate host declared with priority %s',
        (priority) => {
          // Live INT U2C hostmaps declare the migrated host under the legacy key.
          services._hostCatalog = {
            'llm1-connection-intb.ciscospark.com': [
              {
                host: 'llm1-connection-intb.ciscospark.com',
                priority: 1,
                id: 'urn:TEAM:us-east-1_int13:llm1Connection',
                ttl: -1,
              },
              {
                host: 'int-first-mercury.svc.webex.com',
                priority,
                id: 'urn:TEAM:us-east-1_int13:llm1Connection',
                ttl: -1,
              },
            ],
          };

          assert.isTrue(services.isValidHost('int-first-mercury.svc.webex.com'));
          assert.isTrue(services.isValidHost('llm1-connection-intb.ciscospark.com'));
          assert.isFalse(services.isValidHost('int-first-mercury.svc.webex.com.example'));
          assert.isFalse(services.isValidHost('fake-int-first-mercury.svc.webex.com'));
          assert.isFalse(services.isValidHost('wss://int-first-mercury.svc.webex.com'));
        }
      );

      it.each([null, undefined, {}])('returns false without host catalog entries: %p', (hostCatalog) => {
        services._hostCatalog = hostCatalog;

        assert.isFalse(services.isValidHost('int-first-mercury.svc.webex.com'));
      });

      it.each([
        {toString: () => 'mercury-connection-partition0-r.wbx2.com'},
        'constructor',
        '__proto__',
      ])('rejects values that do not identify a declared host: %p', (host) => {
        assert.isFalse(services.isValidHost(host));
      });

      it('returns false if the host is not in the host catalog or has an empty entry list', () => {
        assert.isFalse(services.isValidHost('test.com'));
        assert.isFalse(services.isValidHost(''));
        assert.isFalse(services.isValidHost(null));
        assert.isFalse(services.isValidHost(undefined));
        assert.isFalse(services.isValidHost('empty.com'));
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

    describe('U2C catalog cache behavior', () => {
      let webex;
      let services;
      let catalog;
      let localStorageBackup;
      let windowBackup;

      const makeLocalStorageShim = () => {
        const store = new Map();
        return {
          getItem: (k) => (store.has(k) ? store.get(k) : null),
          setItem: (k, v) => store.set(k, v),
          removeItem: (k) => store.delete(k),
          _store: store,
        };
      };

      beforeEach(() => {
        // Build a fresh webex instance
        webex = new MockWebex({
          children: {services: Services},
          config: {credentials: {federation: true}},
        });
        services = webex.internal.services;
        catalog = services._getCatalog();

        // enable U2C caching feature flag in tests that rely on localStorage writes/reads
        services.webex.config = services.webex.config || {};
        services.webex.config.calling = {...(services.webex.config.calling || {}), cacheU2C: true};

        // stub window.localStorage
        windowBackup = global.window;
        if (!global.window) global.window = {};
        localStorageBackup = global.window.localStorage;
        global.window.localStorage = makeLocalStorageShim();
        // Ensure code under test uses our shim via util method
        sinon.stub(services, '_getLocalStorageSafe').returns(global.window.localStorage);

        // Stub the formatter so we don't need a full hostmap payload in tests
        sinon
          .stub(services, '_formatReceivedHostmap')
          .callsFake(() => [
            {name: 'hydra', defaultUrl: 'https://api.ciscospark.com/v1', hosts: []},
          ]);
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

      it('invokes initServiceCatalogs on ready, caches catalog, and stores in localStorage', async () => {
        // Arrange: authenticated credentials and spies
        services.webex.credentials = {
          getOrgId: sinon.stub().returns('urn:EXAMPLE:org'),
          canAuthorize: true,
          supertoken: {access_token: 'token'},
        };
        const initSpy = sinon.spy(services, 'initServiceCatalogs');
        const cacheSpy = sinon.spy(services, '_cacheCatalog');
        const setItemSpy = sinon.spy(global.window.localStorage, 'setItem');
        // Make fetch return a hostmap object and allow formatter to reduce it
        sinon.stub(services, 'request').resolves({
          body: {
            services: [],
            activeServices: {},
            timestamp: Date.now().toString(),
            orgId: 'urn:EXAMPLE:org',
            format: 'U2CV2',
          },
        });
        // Cause ready callback to run immediately
        services.listenToOnce = sinon.stub().callsFake((ctx, event, cb) => {
          if (event === 'change:config' || event === 'ready') cb();
        });

        // Act
        services.initialize();
        await waitForAsync();

        // Assert: initServiceCatalogs was called because there was no cache
        assert.isTrue(initSpy.called, 'expected initServiceCatalogs to be invoked on ready');
        // _cacheCatalog is called at least once (preauth/postauth flows)
        assert.isTrue(cacheSpy.called, 'expected _cacheCatalog to be called');
        assert.isTrue(setItemSpy.called, 'expected localStorage.setItem to be called');

        // Cleanup spies
        services.request.restore();
        initSpy.restore();
        cacheSpy.restore();
        setItemSpy.restore();
      });

      it('does not invoke initServiceCatalogs on ready when cache exists and uses cached catalog', async () => {
        // Arrange: put a valid cache
        const CATALOG_CACHE_KEY_V1 = 'services.v1.u2cHostMap';
        const cached = {
          orgId: 'urn:EXAMPLE:org',
          cachedAt: Date.now(),
          preauth: {serviceLinks: {}, hostCatalog: {}},
          postauth: {serviceLinks: {}, hostCatalog: {}},
        };
        global.window.localStorage.setItem(CATALOG_CACHE_KEY_V1, JSON.stringify(cached));

        // authenticated credentials
        services.webex.credentials = {
          getOrgId: sinon.stub().returns('urn:EXAMPLE:org'),
          canAuthorize: true,
          supertoken: {access_token: 'token'},
        };

        const initSpy = sinon.spy(services, 'initServiceCatalogs');
        const cacheSpy = sinon.spy(services, '_cacheCatalog');
        // Cause ready callback to run immediately
        services.listenToOnce = sinon.stub().callsFake((ctx, event, cb) => {
          if (event === 'change:config' || event === 'ready') cb();
        });

        // Act
        services.initialize();
        await waitForAsync();

        // Assert: ready path found cache and skipped initServiceCatalogs
        assert.isFalse(
          initSpy.called,
          'expected initServiceCatalogs to be skipped with cache present'
        );
        assert.isTrue(
          services._getCatalog().status.preauth.ready,
          'preauth should be ready from cache'
        );
        assert.isTrue(
          services._getCatalog().status.postauth.ready,
          'postauth should be ready from cache'
        );
        assert.isFalse(cacheSpy.called, 'should not write cache during warm-up-only path');

        // Cleanup
        initSpy.restore();
        cacheSpy.restore();
      });

      it('expires cached catalog after TTL and clears the entry', async () => {
        const CATALOG_CACHE_KEY_V1 = 'services.v1.u2cHostMap';
        const staleCached = {
          orgId: 'urn:EXAMPLE:org',
          cachedAt: Date.now() - (24 * 60 * 60 * 1000 + 1000), // past TTL
          preauth: {serviceLinks: {}, hostCatalog: {}},
          postauth: {serviceLinks: {}, hostCatalog: {}},
        };

        window.localStorage.setItem(CATALOG_CACHE_KEY_V1, JSON.stringify(staleCached));

        const warmed = await services._loadCatalogFromCache();

        assert.isFalse(warmed, 'stale cache must not warm');
        assert.isNull(
          window.localStorage.getItem(CATALOG_CACHE_KEY_V1),
          'expired cache must be cleared'
        );
        assert.isFalse(catalog.status.preauth.ready);
        assert.isFalse(catalog.status.postauth.ready);
      });

      it('clearCatalogCache() removes the cached entry', async () => {
        const CATALOG_CACHE_KEY_V1 = 'services.v1.u2cHostMap';
        window.localStorage.setItem(CATALOG_CACHE_KEY_V1, JSON.stringify({cachedAt: Date.now()}));

        await services.clearCatalogCache();

        assert.isNull(window.localStorage.getItem(CATALOG_CACHE_KEY_V1), 'cache should be cleared');
      });

      it('still fetches when forceRefresh=true even if ready', async () => {
        const CATALOG_CACHE_KEY_V1 = 'services.v1.u2cHostMap';
        window.localStorage.setItem(
          CATALOG_CACHE_KEY_V1,
          JSON.stringify({
            orgId: 'urn:EXAMPLE:org',
            cachedAt: Date.now(),
            preauth: {serviceLinks: {}, hostCatalog: {}},
            postauth: {serviceLinks: {}, hostCatalog: {}},
          })
        );

        // warm from cache
        const warmed = await services._loadCatalogFromCache();
        assert.isTrue(warmed);
        assert.isTrue(catalog.status.preauth.ready);
        assert.isTrue(catalog.status.postauth.ready);

        const fetchSpy = sinon.spy(services, '_fetchNewServiceHostmap');

        // with forceRefresh we should fetch despite ready=true
        await services.updateServices({
          from: 'limited',
          query: {orgId: 'urn:EXAMPLE:org'},
          forceRefresh: true,
        });
        // pass an empty query to avoid spreading undefined in qs construction
        await services.updateServices({forceRefresh: true});

        assert.isTrue(fetchSpy.called, 'forceRefresh should bypass cache short-circuit');
        fetchSpy.restore();
      });

      it('stores selection metadata and env on cache write for preauth', async () => {
        const CATALOG_CACHE_KEY_V1 = 'services.v1.u2cHostMap';
        // arrange config for env fingerprint
        services.webex.config = services.webex.config || {};
        services.webex.config.services = services.webex.config.services || {discovery: {}};
        services.webex.config.services.discovery.u2c = 'https://u2c.svc.webex.com/u2c/api/v1';
        services.webex.config.fedramp = false;

        // write cache with meta
        await services._cacheCatalog(
          'preauth',
          {serviceLinks: {}, hostCatalog: {}},
          {selectionType: 'orgId', selectionValue: 'urn:EXAMPLE:org'}
        );

        const raw = window.localStorage.getItem(CATALOG_CACHE_KEY_V1);
        assert.isString(raw);
        const parsed = JSON.parse(raw);
        assert.equal(parsed.orgId, undefined, 'orgId not set without credentials');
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
        const CATALOG_CACHE_KEY_V1 = 'services.v1.u2cHostMap';
        // stub credentials
        services.webex.credentials = {
          canAuthorize: true,
          getOrgId: sinon.stub().returns('urn:EXAMPLE:org'),
        };
        // set current env to match cached env
        services.webex.config = services.webex.config || {};
        services.webex.config.services = services.webex.config.services || {discovery: {}};
        services.webex.config.services.discovery.u2c = 'https://u2c.svc.webex.com/u2c/api/v1';
        services.webex.config.fedramp = false;
        // cache with matching orgId selection
        window.localStorage.setItem(
          CATALOG_CACHE_KEY_V1,
          JSON.stringify({
            cachedAt: Date.now(),
            env: {fedramp: false, u2cDiscoveryUrl: 'https://u2c.svc.webex.com/u2c/api/v1'},
            preauth: {
              hostMap: {serviceLinks: {}, hostCatalog: {}},
              meta: {selectionType: 'orgId', selectionValue: 'urn:EXAMPLE:org'},
            },
          })
        );
        // formatter returns at least one entry to mark ready
        services._formatReceivedHostmap.restore && services._formatReceivedHostmap.restore();
        sinon
          .stub(services, '_formatReceivedHostmap')
          .callsFake(() => [
            {name: 'hydra', defaultUrl: 'https://api.ciscospark.com/v1', hosts: []},
          ]);

        const warmed = await services._loadCatalogFromCache();
        assert.isTrue(warmed);
        assert.isTrue(catalog.status.preauth.ready, 'preauth should be warmed on match');
      });

      it('does not warm preauth when selection meta is proximity mode', async () => {
        const CATALOG_CACHE_KEY_V1 = 'services.v1.u2cHostMap';
        // cache with proximity mode selection
        window.localStorage.setItem(
          CATALOG_CACHE_KEY_V1,
          JSON.stringify({
            cachedAt: Date.now(),
            env: {fedramp: false, u2cDiscoveryUrl: 'https://u2c.svc.webex.com/u2c/api/v1'},
            preauth: {
              hostMap: {serviceLinks: {}, hostCatalog: {}},
              meta: {selectionType: 'mode', selectionValue: 'DEFAULT_BY_PROXIMITY'},
            },
          })
        );
        services._formatReceivedHostmap.restore && services._formatReceivedHostmap.restore();
        sinon
          .stub(services, '_formatReceivedHostmap')
          .callsFake(() => [
            {name: 'hydra', defaultUrl: 'https://api.ciscospark.com/v1', hosts: []},
          ]);

        const warmed = await services._loadCatalogFromCache();
        // function returns true if overall cache path succeeded; we only verify group readiness
        assert.isFalse(catalog.status.preauth.ready, 'preauth should not warm for proximity mode');
      });

      it('does not warm preauth when selection meta mismatches intended selection', async () => {
        const CATALOG_CACHE_KEY_V1 = 'services.v1.u2cHostMap';
        // authorized with org X
        services.webex.credentials = {
          canAuthorize: true,
          getOrgId: sinon.stub().returns('urn:EXAMPLE:org'),
        };
        // cache points to a different org
        window.localStorage.setItem(
          CATALOG_CACHE_KEY_V1,
          JSON.stringify({
            cachedAt: Date.now(),
            env: {fedramp: false, u2cDiscoveryUrl: 'https://u2c.svc.webex.com/u2c/api/v1'},
            preauth: {
              hostMap: {serviceLinks: {}, hostCatalog: {}},
              meta: {selectionType: 'orgId', selectionValue: 'urn:DIFF:org'},
            },
          })
        );
        services._formatReceivedHostmap.restore && services._formatReceivedHostmap.restore();
        sinon
          .stub(services, '_formatReceivedHostmap')
          .callsFake(() => [
            {name: 'hydra', defaultUrl: 'https://api.ciscospark.com/v1', hosts: []},
          ]);

        await services._loadCatalogFromCache();
        assert.isFalse(
          catalog.status.preauth.ready,
          'preauth should not warm on selection mismatch'
        );
      });

      it('skips warming when environment fingerprint mismatches', async () => {
        const CATALOG_CACHE_KEY_V1 = 'services.v1.u2cHostMap';
        // cached env differs from current env (different U2C URL)
        window.localStorage.setItem(
          CATALOG_CACHE_KEY_V1,
          JSON.stringify({
            cachedAt: Date.now(),
            env: {fedramp: false, u2cDiscoveryUrl: 'https://u2c.other.com/u2c/api/v1'},
            preauth: {
              hostMap: {serviceLinks: {}, hostCatalog: {}},
              meta: {selectionType: 'mode', selectionValue: 'DEFAULT_BY_PROXIMITY'},
            },
          })
        );
        // current env
        services.webex.config = services.webex.config || {};
        services.webex.config.services = services.webex.config.services || {discovery: {}};
        services.webex.config.services.discovery.u2c = 'https://u2c.svc.webex.com/u2c/api/v1';
        services.webex.config.fedramp = false;

        const warmed = await services._loadCatalogFromCache();
        assert.isFalse(warmed, 'env mismatch should skip warm and return false');
        assert.isFalse(catalog.status.preauth.ready);
        assert.isFalse(catalog.status.postauth.ready);
      });
    });
  });
});
/* eslint-enable no-underscore-dangle */
