/*!
 * Copyright (c) 2026 Cisco Systems, Inc. See LICENSE file.
 */
import {assert} from '@webex/test-helper-chai';
import sinon from 'sinon';
import Authorization from '@webex/plugin-authorization-browser';

describe('JWT exchange client-metrics context', () => {
  [false, true].forEach((suppress) => {
    it(`preserves the JWT header with telemetry context ${suppress}`, async () => {
      const request = sinon.stub().resolves({body: {token: 'synthetic-token', expiresIn: 60}});
      const fixture = {
        request,
        internal: {
          services: {
            get: () => 'https://hydra.example.com/v1',
            initServiceCatalogs: sinon.stub().resolves(),
          },
        },
        credentials: {set: sinon.spy()},
      };
      const context = suppress ? {$skipClientMetrics: true} : {};
      await Authorization.prototype.requestAccessTokenFromJwt.call(
        {webex: fixture},
        {
          jwt: 'synthetic-jwt',
          ...context,
        }
      );
      assert.calledOnceWithExactly(request, {
        method: 'POST',
        uri: 'https://hydra.example.com/v1/jwt/login',
        headers: {authorization: 'synthetic-jwt'},
        ...context,
      });
    });
  });
});
