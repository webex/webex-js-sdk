/*!
 * Copyright (c) 2015-2020 Cisco Systems, Inc. See LICENSE file.
 */

import {browserOnly, nodeOnly} from '@webex/test-helper-mocha';
import {assert} from '@webex/test-helper-chai';
import testUsers from '@webex/test-helper-test-users';
import WebexCore from '@webex/webex-core';
import refreshCallback from '@webex/test-helper-refresh-callback';

/* eslint camelcase: [0] */

describe('webex-core', () => {
  describe('Credentials', () => {
    let user;
    const testClients = [];
    const createWebex = (options) => {
      const client = new WebexCore(options);
      testClients.push(client);

      return client;
    };

    afterEach('log out fixture clients', () =>
      Promise.all(testClients.splice(0).map((client) => client.logout({noRedirect: true})))
    );

    before(() =>
      testUsers.create({count: 1}).then(([u]) => {
        user = u;
      })
    );

    describe('#config', () => {
      let webex;

      it('should accept an authorizationString to set authorizeUrl', () => {
        const authorizeUrl = 'https://api.example.com/v1/auth';

        webex = createWebex({
          config: {
            credentials: {
              authorizationString: `${authorizeUrl}?example=value`,
            },
          },
        });

        assert.equal(webex.config.credentials.authorizeUrl, authorizeUrl);
      });
    });

    describe('#determineOrgId()', () => {
      let credentials;
      let webex;

      beforeEach('generate the webex instance', () => {
        webex = createWebex({
          credentials: user.token,
        });

        credentials = webex.credentials;
      });

      it('should return the OrgId of a client authenticated user', () => {
        const orgId = credentials.getOrgId();

        assert.equal(orgId, user.orgId);
      });
    });

    describe('#extractOrgIdFromJWT()', () => {
      let credentials;
      let webex;

      beforeEach('generate a JWT and Webex Instance', () => {
        webex = createWebex({
          credentials: user.token,
        });

        credentials = webex.credentials;
      });

      it('should return the OrgId of the provided JWT', () => {
        // The access token in a client-auth scenario is a JWT.
        const token = user.token.access_token;

        assert.equal(credentials.extractOrgIdFromJWT(token), user.orgId);
      });
    });

    describe('#extractOrgIdFromUserToken()', () => {
      let credentials;
      let webex;

      beforeEach('define webex', () => {
        webex = createWebex({
          credentials: user.token,
        });

        credentials = webex.credentials;
      });

      it('should return the OrgId when the provided token is valid', () => {
        // The refresh token is formatted like a normal user token.
        const token = user.token.refresh_token;

        assert.equal(credentials.extractOrgIdFromUserToken(token), user.orgId);
      });
    });

    describe('#refresh()', () => {
      nodeOnly(it)('refreshes an access token', () => {
        const webex = createWebex({
          credentials: user.token,
        });

        return webex.credentials.refresh().then(() => {
          assert.isDefined(user.token.access_token);
          assert.isDefined(webex.credentials.supertoken.access_token);
          assert.notEqual(webex.credentials.supertoken.access_token, user.token.access_token);
        });
      });

      // FIXME: this test can never pass (both branches assert(false)) and, in browsers,
      // refresh() now resolves without a refreshCallback, so the expectation needs revisiting.
      browserOnly(it.skip)('throws without a refresh callback', async () => {
        const webex = createWebex({
          credentials: user.token,
        });
        await webex.credentials.refresh().then(() => {
          assert(false, 'resolved, should have thrown');
        }).catch((err) => {
          assert(false);
        });
      });

      browserOnly(it)('refreshes with a refresh callback', () => {
        const webex = createWebex({
          credentials: user.token,
          config: {
            credentials: {
              refreshCallback,
            },
          },
        });

        return webex.credentials.refresh().then(() => {
          assert.isDefined(user.token.access_token);
          assert.isDefined(webex.credentials.supertoken.access_token);
          assert.notEqual(webex.credentials.supertoken.access_token, user.token.access_token);
        });
      });
    });
  });
});
