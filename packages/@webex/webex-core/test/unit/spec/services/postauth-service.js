/*!
 * Copyright (c) 2026 Cisco Systems, Inc. See LICENSE file.
 */

import {assert} from '@webex/test-helper-chai';
import MockWebex from '@webex/test-helper-mock-webex';
import {Credentials, Services, ServicesV2, Token, grantErrors} from '@webex/webex-core';
import sinon from 'sinon';

const gateway = 'wcc-api-gateway';
const gatewayUrl = 'https://gateway.example.com/';
const catalog = {
  activeServices: {[gateway]: gateway},
  hostCatalog: {},
  serviceLinks: {[gateway]: gatewayUrl},
  services: [
    {id: gateway, serviceName: gateway, serviceUrls: [{baseUrl: gatewayUrl, priority: 1}]},
  ],
};
const emptyCatalog = {hostCatalog: {}, serviceLinks: {}, services: []};

describe.each([
  ['v1', Services],
  ['v2', ServicesV2],
])('Services %s required postauth service', (_version, Implementation) => {
  let services;
  let webex;

  const makeToken = (accessToken, previousToken) =>
    new Token({access_token: accessToken, previousToken}, {parent: webex});

  beforeEach(async () => {
    webex = new MockWebex({children: {credentials: Credentials, services: Implementation}});
    services = webex.internal.services;
    webex.credentials.supertoken = makeToken('original');
    await services.updateCatalog('preauth', emptyCatalog);
  });

  it('uses a cached gateway without collecting again', async () => {
    await services.updateCatalog('postauth', catalog);

    await services.ensurePostauthService(gateway);

    assert.notCalled(webex.request);
  });

  it.each([
    [401, 'invalid_access_token'],
    [403, 'access_denied'],
  ])('returns the auth error from shared discovery (%i)', async (statusCode, reason) => {
    const denial = Object.assign(new Error('Catalog denied'), {statusCode});
    let rejectDiscovery;

    webex.request.returns(
      new Promise((_, reject) => {
        rejectDiscovery = reject;
      })
    );
    const background = assert.isRejected(services.updateServices());
    const registration = assert.isRejected(services.ensurePostauthService(gateway));

    rejectDiscovery(denial);

    assert.strictEqual(await background, denial);
    assert.include(await registration, {statusCode, reason});
    assert.calledOnce(webex.request);
  });

  it('starts fresh discovery after a previous denial', async () => {
    webex.request
      .onFirstCall()
      .rejects(Object.assign(new Error('Catalog denied'), {statusCode: 403}));
    webex.request.onSecondCall().resolves({body: catalog});
    await assert.isRejected(services.updateServices());

    await services.ensurePostauthService(gateway);

    assert.strictEqual(services.get(gateway), gatewayUrl);
    assert.calledTwice(webex.request);
  });

  it('returns the actual transient failure and can retry with a warm catalog', async () => {
    const unavailable = Object.assign(new Error('Catalog unavailable'), {statusCode: 503});

    await services.updateCatalog('postauth', emptyCatalog);
    webex.request.onFirstCall().rejects(unavailable);
    webex.request.onSecondCall().resolves({body: catalog});

    assert.strictEqual(
      await assert.isRejected(services.ensurePostauthService(gateway)),
      unavailable
    );
    await services.ensurePostauthService(gateway);

    assert.calledTwice(webex.request);
  });

  it('reports a missing route following successful discovery', async () => {
    webex.request.resolves({body: emptyCatalog});

    const error = await assert.isRejected(services.ensurePostauthService(gateway));

    assert.include(error.message, 'is not a known service');
    assert.isUndefined(error.statusCode);
  });

  it('reports sign-in required when credentials are gone', async () => {
    webex.credentials.unset('supertoken');

    const error = await assert.isRejected(services.ensurePostauthService(gateway));

    assert.include(error, {statusCode: 401, reason: 'invalid_access_token'});
    assert.notCalled(webex.request);
  });

  it('reports a refresh denial after credential cleanup', async () => {
    const denial = new grantErrors.InvalidGrantError({error: 'invalid_grant'});

    webex.request.callsFake(async () => {
      webex.credentials.unset('supertoken');

      throw denial;
    });

    const error = await assert.isRejected(services.ensurePostauthService(gateway));

    assert.include(error, {statusCode: 401, reason: 'invalid_access_token'});
    assert.calledOnce(webex.request);
  });

  it('accepts token rotations linked to the current discovery', async () => {
    let respond;

    webex.request.returns(
      new Promise((resolve) => {
        respond = resolve;
      })
    );
    const registration = services.ensurePostauthService(gateway);
    const rotation = makeToken('rotated', webex.credentials.supertoken);

    webex.credentials.supertoken = rotation;
    webex.credentials.supertoken = makeToken('rotated-again', rotation);
    respond({body: catalog});

    await registration;
    assert.strictEqual(services.get(gateway), gatewayUrl);
    assert.calledOnce(webex.request);
  });

  it.each([200, 403])('discards an older session result (%i)', async (statusCode) => {
    let settleOriginal;
    let settleReplacement;

    webex.request.onFirstCall().returns(
      new Promise((resolve, reject) => {
        settleOriginal =
          statusCode === 200
            ? () => resolve({body: catalog})
            : () => reject(Object.assign(new Error('Old denial'), {statusCode}));
      })
    );
    webex.request.onSecondCall().returns(
      new Promise((resolve) => {
        settleReplacement = resolve;
      })
    );
    const original = assert.isRejected(services.ensurePostauthService(gateway));

    webex.credentials.supertoken = makeToken('replacement');
    const replacement = services.ensurePostauthService(gateway);

    settleOriginal();
    assert.strictEqual((await original).name, 'AbortError');
    assert.isUndefined(services.get(gateway));
    assert.calledTwice(webex.request);
    settleReplacement({body: catalog});
    await replacement;
  });

  it('bounds the wait for an in-flight lookup', async () => {
    const clock = sinon.useFakeTimers();
    let respond;

    try {
      webex.request.returns(
        new Promise((resolve) => {
          respond = resolve;
        })
      );
      const background = services.updateServices();
      const registration = assert.isRejected(services.ensurePostauthService(gateway));

      await clock.tickAsync(5000);
      assert.include((await registration).message, 'Timed out discovering');
      assert.calledOnce(webex.request);

      respond({body: catalog});
      await background;
    } finally {
      clock.restore();
    }
  });
});
