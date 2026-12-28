/*!
 * Copyright (c) 2026 Cisco Systems, Inc. See LICENSE file.
 */

import sinon from 'sinon';
import {assert} from '@webex/test-helper-chai';
import {CATALOG_INIT_TIMEOUT, finishCatalogInit} from '../../../../src/lib/services/catalog-init';

describe('finishCatalogInit', () => {
  let services;
  let makeInitTimeout;
  let finalizeReady;

  const finish = (collectCatalog) =>
    finishCatalogInit(services, collectCatalog, 'preauth', 'Catalog init failed');

  beforeEach(() => {
    makeInitTimeout = sinon.stub().returns(new Promise(() => {}));
    finalizeReady = sinon.stub().callsFake((publish) => Promise.resolve().then(publish));
    services = {
      webex: {credentials: {supertoken: {access_token: 'initial-token'}}},
      initFailed: false,
      logger: {error: sinon.stub()},
      _makeInitTimeout: makeInitTimeout,
      _finalizeReady: finalizeReady,
    };
  });

  it('finalizes successful startup without reporting an error', async () => {
    await finish(sinon.stub().resolves());

    assert.calledOnce(finalizeReady);
    assert.isUndefined(services.catalogInitError);
    assert.isFalse(services.initFailed);
    assert.notCalled(services.logger.error);
  });

  it('publishes only the reported failure stage and HTTP status during finalization', async () => {
    const error = Object.assign(new Error('Catalog denied'), {
      statusCode: 401,
      options: {headers: {authorization: 'Bearer synthetic-token'}},
    });

    await finish((recordFailure) => {
      recordFailure('postauth', error);

      return Promise.resolve();
    });

    assert.deepEqual(services.catalogInitError, {stage: 'postauth', statusCode: 401});
  });

  it.each([
    [403, {stage: 'preauth', statusCode: 403}],
    ['401', {stage: 'preauth'}],
    [undefined, {stage: 'preauth'}],
  ])('uses the fallback stage for a rejection with status %s', async (statusCode, expected) => {
    const error = Object.assign(new Error('Request rejected'), {statusCode});

    await finish(sinon.stub().rejects(error));

    assert.deepEqual(services.catalogInitError, expected);
    assert.isTrue(services.initFailed);
    assert.calledOnceWithExactly(services.logger.error, 'Catalog init failed, Request rejected');
  });

  it('keeps the timeout when a late catalog failure arrives during finalization', async () => {
    let resolveCatalog;
    const collectCatalog = sinon.stub().returns(
      new Promise((resolve) => {
        resolveCatalog = resolve;
      })
    );

    makeInitTimeout.rejects(Object.assign(new Error('Timed out'), {code: CATALOG_INIT_TIMEOUT}));
    finalizeReady.callsFake((publish) => {
      const [recordFailure] = collectCatalog.firstCall.args;

      recordFailure('postauth', Object.assign(new Error('Late rejection'), {statusCode: 401}));
      resolveCatalog();

      return Promise.resolve().then(publish);
    });

    await finish(collectCatalog);

    assert.deepEqual(services.catalogInitError, {stage: 'startup', code: 'timeout'});
    assert.isTrue(services.initFailed);
  });

  it.each([
    [
      'credentials object changes',
      (webex) => {
        webex.credentials = {...webex.credentials};
      },
    ],
    [
      'supertoken object changes',
      (webex) => {
        webex.credentials.supertoken = {...webex.credentials.supertoken};
      },
    ],
    [
      'access token value changes',
      (webex) => {
        webex.credentials.supertoken.access_token = 'replacement-token';
      },
    ],
  ])('discards the failure if the %s during finalization', async (_description, replace) => {
    finalizeReady.callsFake((publish) => {
      replace(services.webex);

      return Promise.resolve().then(publish);
    });

    await finish((recordFailure) => {
      recordFailure('postauth', Object.assign(new Error('Catalog denied'), {statusCode: 401}));

      return Promise.resolve();
    });

    assert.calledOnce(finalizeReady);
    assert.isUndefined(services.catalogInitError);
  });
});
