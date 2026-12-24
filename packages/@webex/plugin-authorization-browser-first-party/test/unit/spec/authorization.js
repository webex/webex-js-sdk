/*!
 * Copyright (c) 2015-2020 Cisco Systems, Inc. See LICENSE file.
 */

/* eslint camelcase: [0] */

import url from 'url';

import {assert} from '@webex/test-helper-chai';
import sinon from 'sinon';
import MockWebex from '@webex/test-helper-mock-webex';
import {Credentials, Services} from '@webex/webex-core';
import {base64, patterns} from '@webex/common';
import {merge, times} from 'lodash';
import CryptoJS from 'crypto-js';
import Authorization from '@webex/plugin-authorization-browser-first-party';
import {Events, InitialAuthorizationCodeGrantOutcomes} from '../../../src';
import authorizationConfig from '../../../src/config';

// Necessary to require lodash this way in order to stub the method
const lodash = require('lodash');

describe('plugin-authorization-browser-first-party', () => {
  describe('Authorization', () => {
    function makeWebex(
      href = 'https://example.com',
      csrfToken = undefined,
      pkceVerifier = undefined,
      config = {},
      getRandomValues = sinon.stub().callsFake((randomValues) => randomValues.fill(0))
    ) {
      const mockWindow = {
        crypto: {
          getRandomValues,
        },
        history: {
          replaceState(a, b, location) {
            mockWindow.location.href = location;
          },
        },
        location: {
          href,
        },
        sessionStorage: {
          getItem: sinon.stub().onCall(0).returns(pkceVerifier).onCall(1).returns(csrfToken),
          removeItem: sinon.spy(),
          setItem: sinon.spy(),
        },
      };

      sinon.spy(mockWindow.history, 'replaceState');

      const webex = new MockWebex({
        children: {
          authorization: Authorization,
          credentials: Credentials,
          services: Services,
        },
        request: sinon
          .stub()
          .returns(
            Promise.resolve({body: {access_token: 'AT', token_type: 'Fake', refresh_token: 'RT'}})
          ),
        config: merge(
          {
            credentials: {
              idbroker: {
                url: process.env.IDBROKER_BASE_URL,
                defaultUrl: process.env.IDBROKER_BASE_URL,
              },
              identity: {
                url: process.env.IDENTITY_BASE_URL,
                defaultUrl: process.env.IDENTITY_BASE_URL,
              },
              activationUrl: `${
                process.env.IDBROKER_BASE_URL || 'https://idbroker.webex.com'
              }/idb/token/v1/actions/UserActivation/invoke`,
              authorizeUrl: `${
                process.env.IDBROKER_BASE_URL || 'https://idbroker.webex.com'
              }/idb/oauth2/v1/authorize`,
              setPasswordUrl: `${
                process.env.IDBROKER_BASE_URL || 'https://identity.webex.com'
              }/identity/scim/v1/Users`,
              logoutUrl: `${
                process.env.IDBROKER_BASE_URL || 'https://idbroker.webex.com'
              }/idb/oauth2/v1/logout`,
              // eslint-disable-next-line camelcase
              client_id: 'fake',
              // eslint-disable-next-line camelcase
              client_secret: 'fake',
              // eslint-disable-next-line camelcase
              redirect_uri: 'http://example.com',
              // eslint-disable-next-line camelcase
              scope: 'scope:one',
              refreshCallback: () => Promise.resolve(),
            },
          },
          config
        ),
        getWindow() {
          return mockWindow;
        },
      });

      return webex;
    }

    afterEach(() => {
      sinon.restore();
    });

    it('exposes the initial authorization code grant outcome as readonly', () => {
      const webex = makeWebex();
      const changeSpy = sinon.spy();

      webex.authorization.on('change:initialAuthorizationCodeGrantOutcome', changeSpy);

      assert.equal(
        webex.authorization.initialAuthorizationCodeGrantOutcome,
        InitialAuthorizationCodeGrantOutcomes.notAttempted
      );
      assert.throws(() => {
        webex.authorization.initialAuthorizationCodeGrantOutcome =
          InitialAuthorizationCodeGrantOutcomes.success;
      }, /derived property, it can't be set directly/);

      webex.authorization._initialAuthorizationCodeGrantOutcome =
        InitialAuthorizationCodeGrantOutcomes.success;

      assert.equal(
        webex.authorization.initialAuthorizationCodeGrantOutcome,
        InitialAuthorizationCodeGrantOutcomes.success
      );
      assert.calledOnceWithExactly(
        changeSpy,
        webex.authorization,
        InitialAuthorizationCodeGrantOutcomes.success
      );
    });

    describe('#initialize()', () => {
      describe('when there is a code in the url', () => {
        const csrfToken = 'initialization-csrf-token';
        const makeAuthorizationCallbackUrl = (code, state = {}) =>
          `http://example.com/?code=${code}&state=${base64.encode(
            JSON.stringify({...state, csrf_token: csrfToken})
          )}`;

        it('exchanges it for an access token and sets ready', () => {
          const webex = makeWebex(makeAuthorizationCallbackUrl('5'), csrfToken);

          assert.isFalse(webex.authorization.ready);
          assert.isFalse(webex.credentials.canAuthorize);

          return webex.authorization.when('change:ready').then(() => {
            // Webex request gets called twice:
            // once for the pre-auth catalog
            // once for auth token exchange
            assert.calledTwice(webex.request);
            assert.isTrue(webex.authorization.ready);
            assert.isTrue(webex.credentials.canAuthorize);
            assert.equal(
              webex.authorization.initialAuthorizationCodeGrantOutcome,
              InitialAuthorizationCodeGrantOutcomes.success
            );
          });
        });

        it('retains the initialization exchange outcome after logout', async () => {
          const webex = makeWebex(makeAuthorizationCallbackUrl('5'), csrfToken);

          await webex.authorization.when('change:ready');
          webex.authorization.logout({noRedirect: true});

          assert.equal(
            webex.authorization.initialAuthorizationCodeGrantOutcome,
            InitialAuthorizationCodeGrantOutcomes.success
          );
        });

        it('validates the csrf token', () => {
          const csrfToken = 'abcd';

          assert.throws(() => {
            // eslint-disable-next-line no-unused-vars
            const webex = makeWebex(
              `http://example.com/?code=5&state=${base64.encode(
                JSON.stringify({csrf_token: 'someothertoken'})
              )}`,
              csrfToken
            );
          }, /CSRF token someothertoken does not match stored token abcd/);

          assert.throws(() => {
            // eslint-disable-next-line no-unused-vars
            const webex = makeWebex(
              `http://example.com/?code=5&state=${base64.encode(JSON.stringify({}))}`,
              csrfToken
            );
          }, /Expected CSRF token abcd, but not found in redirect query/);

          assert.throws(() => {
            // eslint-disable-next-line no-unused-vars
            const webex = makeWebex('http://example.com/?code=5', csrfToken);
          }, /Expected CSRF token abcd, but not found in redirect query/);

          const webex = makeWebex(
            `http://example.com/?code=5&state=${base64.encode(
              JSON.stringify({csrf_token: csrfToken})
            )}`,
            csrfToken
          );

          return webex.authorization.when('change:ready').then(() => {
            assert.isTrue(webex.credentials.canAuthorize);
            assert.called(webex.getWindow().sessionStorage.removeItem);
          });
        });

        it('removes the oauth parameters from the url', () => {
          const csrfToken = 'abcd';

          const webex = makeWebex(
            `http://example.com/?code=5&state=${base64.encode(
              JSON.stringify({csrf_token: csrfToken, something: true})
            )}`,
            csrfToken
          );

          return webex.authorization.when('change:ready').then(() => {
            assert.isTrue(webex.credentials.canAuthorize);
            assert.called(webex.getWindow().sessionStorage.removeItem);
            assert.called(webex.getWindow().history.replaceState);
            assert.equal(
              webex.getWindow().location.href,
              `http://example.com/?state=${base64.encode(JSON.stringify({something: true}))}`
            );
          });
        });

        it('collects the preauth catalog when emailhash is present in the state', async () => {
          const code = 'authcode_clusterid_theOrgId';
          const webex = makeWebex(
            makeAuthorizationCallbackUrl(code, {emailhash: 'someemailhash'}),
            csrfToken
          );

          const requestAuthorizationCodeGrantStub = sinon.stub(
            Authorization.prototype,
            'requestAuthorizationCodeGrant'
          );
          const collectPreauthCatalogStub = sinon
            .stub(Services.prototype, 'collectPreauthCatalog')
            .resolves();

          await webex.authorization.when('change:ready');

          assert.calledOnce(requestAuthorizationCodeGrantStub);
          assert.calledWith(requestAuthorizationCodeGrantStub, {code, codeVerifier: undefined});
          assert.calledOnce(collectPreauthCatalogStub);
          assert.calledWith(collectPreauthCatalogStub, {emailhash: 'someemailhash'});
        });

        it('collects the preauth catalog no emailhash is present in the state', async () => {
          const code = 'authcode_clusterid_theOrgId';
          const webex = makeWebex(makeAuthorizationCallbackUrl(code), csrfToken);

          const requestAuthorizationCodeGrantStub = sinon.stub(
            Authorization.prototype,
            'requestAuthorizationCodeGrant'
          );
          const collectPreauthCatalogStub = sinon
            .stub(Services.prototype, 'collectPreauthCatalog')
            .resolves();

          await webex.authorization.when('change:ready');

          assert.calledOnce(requestAuthorizationCodeGrantStub);
          assert.calledWith(requestAuthorizationCodeGrantStub, {code, codeVerifier: undefined});
          assert.calledOnce(collectPreauthCatalogStub);
          assert.calledWith(collectPreauthCatalogStub, {orgId: 'theOrgId'});
        });

        it('collects the preauth catalog with no emailhash and no orgId', async () => {
          const code = 'authcode_clusterid';
          const webex = makeWebex(makeAuthorizationCallbackUrl(code), csrfToken);

          const requestAuthorizationCodeGrantStub = sinon.stub(
            Authorization.prototype,
            'requestAuthorizationCodeGrant'
          );
          const collectPreauthCatalogStub = sinon
            .stub(Services.prototype, 'collectPreauthCatalog')
            .resolves();

          await webex.authorization.when('change:ready');

          assert.calledOnce(requestAuthorizationCodeGrantStub);
          assert.calledWith(requestAuthorizationCodeGrantStub, {code, codeVerifier: undefined});
          assert.calledOnce(collectPreauthCatalogStub);
          assert.calledWith(collectPreauthCatalogStub, undefined);
        });

        it('handles an error when exchanging an authorization code and becomes ready', () => {
          const code = 'errors-when-exchanging';
          const error = new Error('something bad happened');
          const requestAuthorizationCodeGrantStub = sinon
            .stub(Authorization.prototype, 'requestAuthorizationCodeGrant')
            .throws(error);

          const webex = makeWebex(makeAuthorizationCallbackUrl(code), csrfToken);

          return webex.authorization.when('change:ready').then(() => {
            assert.calledOnce(requestAuthorizationCodeGrantStub);
            assert.calledWith(requestAuthorizationCodeGrantStub, {code, codeVerifier: undefined});
            assert.calledOnce(webex.logger.warn);
            assert.calledWith(
              webex.logger.warn,
              'authorization: failed initial authorization code grant request',
              error
            );
            assert.equal(
              webex.authorization.initialAuthorizationCodeGrantOutcome,
              InitialAuthorizationCodeGrantOutcomes.failure
            );
          });
        });

        it('retains failure when the automatic exchange promise rejects', async () => {
          const error = new Error('exchange rejected');

          sinon.stub(Authorization.prototype, 'requestAuthorizationCodeGrant').rejects(error);

          const webex = makeWebex(makeAuthorizationCallbackUrl('5'), csrfToken);

          await webex.authorization.when('change:ready');

          assert.equal(
            webex.authorization.initialAuthorizationCodeGrantOutcome,
            InitialAuthorizationCodeGrantOutcomes.failure
          );
          assert.calledOnceWithExactly(
            webex.logger.warn,
            'authorization: failed initial authorization code grant request',
            error
          );
        });

        describe('startup exchange diagnostics', () => {
          const diagnostics = {
            correlationId: '7b06d595-465c-4398-a56c-47fa807bb8fd',
            loginInfo: {loginType: 'web-client', method: 'social', signInSignUpType: 'sign-in'},
            oauthProvider: 'example',
            preLoginId: 'test-pre-login-id',
            telemetryOptOut: 'manual',
            markAsTestEvent: true,
          };
          const config = {credentials: {authorizationCodeGrantDiagnostics: diagnostics}};
          const expectedOptions = {
            correlationId: diagnostics.correlationId,
            diagnosticType: 'auth',
            preLoginId: diagnostics.preLoginId,
          };
          const expectedPayload = {
            loginInfo: {...diagnostics.loginInfo, grantType: 'authorization-code'},
            oauthProvider: diagnostics.oauthProvider,
            telemetryOptOut: diagnostics.telemetryOptOut,
            eventData: {markAsTestEvent: true},
          };

          it('reads config after initialization and preserves checkpoint times', async () => {
            const start = '2026-01-01T00:00:00.000Z';
            const clock = sinon.useFakeTimers({now: Date.parse(start), toFake: ['Date']});
            const submitClientEvent = sinon.stub().resolves();
            const webex = makeWebex(makeAuthorizationCallbackUrl('test-code'), csrfToken);
            // WebexCore can merge config after the authorization plugin initializes.
            webex.config.credentials.authorizationCodeGrantDiagnostics = diagnostics;
            webex.internal.newMetrics = {isReady: false, submitClientEvent};
            let resolveExchange;
            const exchange = new Promise((resolve) => {
              resolveExchange = resolve;
            });

            sinon.stub(Services.prototype, 'collectPreauthCatalog').resolves();
            const requestStarted = new Promise((resolve) => {
              webex.request.callsFake(() => {
                resolve();

                return exchange;
              });
            });

            await requestStarted;
            clock.tick(250);
            resolveExchange({body: {access_token: 'AT', token_type: 'Fake', refresh_token: 'RT'}});
            await webex.authorization.when('change:ready');

            assert.notCalled(submitClientEvent);
            webex.internal.newMetrics.isReady = true;
            webex.trigger('ready');
            await Promise.resolve();

            assert.deepEqual(submitClientEvent.args, [
              [
                {
                  name: 'client.idbroker.exchange-token.request',
                  options: {...expectedOptions, triggeredTime: start},
                  payload: expectedPayload,
                },
              ],
              [
                {
                  name: 'client.idbroker.exchange-token.response',
                  options: {...expectedOptions, triggeredTime: '2026-01-01T00:00:00.250Z'},
                  payload: {...expectedPayload, success: true},
                },
              ],
            ]);
          });

          it('records the HTTP failure without copying the token response error', async () => {
            const webex = makeWebex(
              makeAuthorizationCallbackUrl('test-code'),
              csrfToken,
              undefined,
              config
            );
            const submitClientEvent = sinon.stub().rejects(new Error('Metrics unavailable'));
            const failure = Object.assign(new Error('Token exchange rejected'), {
              statusCode: 400,
              body: {error: 'invalid_grant', error_description: 'Example server error'},
            });
            webex.internal.newMetrics = {isReady: true, submitClientEvent};
            sinon.stub(Services.prototype, 'collectPreauthCatalog').resolves();
            webex.request.rejects(failure);

            await webex.authorization.when('change:ready');

            assert.equal(
              webex.authorization.initialAuthorizationCodeGrantOutcome,
              InitialAuthorizationCodeGrantOutcomes.failure
            );
            assert.calledTwice(submitClientEvent);
            assert.isTrue(submitClientEvent.firstCall.calledBefore(webex.request.firstCall));
            assert.isTrue(webex.request.firstCall.calledBefore(submitClientEvent.secondCall));
            assert.deepEqual(submitClientEvent.secondCall.args[0].payload, {
              ...expectedPayload,
              success: false,
              canProceed: false,
              errors: [
                {
                  name: 'service-api-error',
                  category: 'other',
                  fatal: true,
                  shownToUser: false,
                  errorDescription: 'Authorization code exchange failed',
                  httpCode: 400,
                },
              ],
            });
          });

          it('does not submit a diagnostic for a manual exchange', async () => {
            const webex = makeWebex('https://example.com', undefined, undefined, config);
            const submitClientEvent = sinon.stub().resolves();
            webex.internal.newMetrics = {isReady: true, submitClientEvent};

            await webex.authorization.requestAuthorizationCodeGrant({code: 'test-code'});

            assert.notCalled(submitClientEvent);
          });

          it('does not use diagnostic metadata from returned state', async () => {
            const webex = makeWebex(
              makeAuthorizationCallbackUrl('test-code', {
                authorizationCodeGrantDiagnostics: diagnostics,
              }),
              csrfToken
            );
            const submitClientEvent = sinon.stub().resolves();
            webex.internal.newMetrics = {isReady: true, submitClientEvent};

            await webex.authorization.when('change:ready');

            assert.notCalled(submitClientEvent);
          });
        });
      });
      describe('when the url contains an error', () => {
        it('throws a grant error', () => {
          let err = null;
          try {
            makeWebex(
              'http://127.0.0.1:8000/?error=invalid_scope&error_description=The%20requested%20scope%20is%20invalid.'
            );
          } catch (e) {
            err = e;
          }
          expect(err?.message).toBe('Cannot convert object to primitive value');
        });
      });

      describe('when there is nothing in the url', () => {
        it('sets ready', () => {
          const webex = makeWebex('http://example.com');

          assert.isTrue(webex.authorization.ready);
          assert.isFalse(webex.credentials.canAuthorize);
          assert.equal(
            webex.authorization.initialAuthorizationCodeGrantOutcome,
            InitialAuthorizationCodeGrantOutcomes.notAttempted
          );
        });

        it('does not treat a later authorization-code grant as the initialization exchange', async () => {
          const webex = makeWebex('http://example.com');

          await webex.authorization.requestAuthorizationCodeGrant({code: 'later-code'});

          assert.equal(
            webex.authorization.initialAuthorizationCodeGrantOutcome,
            InitialAuthorizationCodeGrantOutcomes.notAttempted
          );
        });
      });

      describe('when code verifier is present in session storage', () => {
        it('passes codeVerifier to requestAuthorizationCodeGrant', () => {
          const expectedVerifier = 'test verifier';
          const csrfToken = 'initialization-csrf-token';
          const state = base64.encode(JSON.stringify({csrf_token: csrfToken}));

          const webex = makeWebex(
            `http://example.com?code=5&state=${state}`,
            csrfToken,
            expectedVerifier
          );

          return webex.authorization.when('change:ready').then(() => {
            assert.calledTwice(webex.request);
            assert.calledWith(webex.getWindow().sessionStorage.getItem, 'oauth2-code-verifier');
            assert.calledWith(webex.getWindow().sessionStorage.removeItem, 'oauth2-code-verifier');
            assert.equal(webex.request.getCall(1).args[0].form.code_verifier, expectedVerifier);
          });
        });
      });
    });

    describe('#requestAuthorizationCodeGrant()', () => {
      it('uses the client ID in the form for a public client', async () => {
        const webex = makeWebex('http://example.com', undefined, undefined, {
          credentials: {
            clientType: 'public',
            client_id: 'public-client-id',
          },
        });

        await webex.authorization.requestAuthorizationCodeGrant({
          code: 'authorization-code',
          codeVerifier: 'code-verifier',
        });

        assert.calledOnceWithExactly(webex.request, {
          method: 'POST',
          uri: webex.config.credentials.tokenUrl,
          form: {
            grant_type: 'authorization_code',
            redirect_uri: 'http://example.com',
            code: 'authorization-code',
            self_contained_token: true,
            code_verifier: 'code-verifier',
            client_id: 'public-client-id',
          },
          addAuthHeader: false,
          shouldRefreshAccessToken: false,
        });
      });

      it('uses HTTP Basic authentication for a confidential client', async () => {
        const webex = makeWebex('http://example.com', undefined, undefined, {
          credentials: {
            clientType: 'confidential',
            client_id: 'confidential-client-id',
            client_secret: 'confidential-client-secret',
          },
        });

        await webex.authorization.requestAuthorizationCodeGrant({
          code: 'authorization-code',
          codeVerifier: 'code-verifier',
        });

        assert.calledOnceWithExactly(webex.request, {
          method: 'POST',
          uri: webex.config.credentials.tokenUrl,
          form: {
            grant_type: 'authorization_code',
            redirect_uri: 'http://example.com',
            code: 'authorization-code',
            self_contained_token: true,
            code_verifier: 'code-verifier',
          },
          auth: {
            user: 'confidential-client-id',
            pass: 'confidential-client-secret',
            sendImmediately: true,
          },
          shouldRefreshAccessToken: false,
        });
      });
    });

    describe('refreshCallback()', () => {
      const tokenResponse = {
        access_token: 'access-token',
        refresh_token: 'refresh-token',
      };

      it('uses the client ID in the form for a public client', async () => {
        const webex = {request: sinon.stub().resolves({body: tokenResponse})};
        const token = {
          refresh_token: 'current-refresh-token',
          config: {
            clientType: 'public',
            client_id: 'public-client-id',
            redirect_uri: 'http://example.com',
            tokenUrl: 'https://idbroker.example.com/access_token',
          },
        };

        const response = await authorizationConfig.credentials.refreshCallback(webex, token);

        assert.calledOnceWithExactly(webex.request, {
          method: 'POST',
          uri: 'https://idbroker.example.com/access_token',
          form: {
            grant_type: 'refresh_token',
            redirect_uri: 'http://example.com',
            refresh_token: 'current-refresh-token',
            client_id: 'public-client-id',
          },
          addAuthHeader: false,
          shouldRefreshAccessToken: false,
        });
        assert.deepEqual(response, tokenResponse);
      });

      it('uses HTTP Basic authentication for a confidential client', async () => {
        const webex = {request: sinon.stub().resolves({body: tokenResponse})};
        const token = {
          refresh_token: 'current-refresh-token',
          config: {
            clientType: 'confidential',
            client_id: 'confidential-client-id',
            client_secret: 'confidential-client-secret',
            redirect_uri: 'http://example.com',
            tokenUrl: 'https://idbroker.example.com/access_token',
          },
        };

        const response = await authorizationConfig.credentials.refreshCallback(webex, token);

        assert.calledOnceWithExactly(webex.request, {
          method: 'POST',
          uri: 'https://idbroker.example.com/access_token',
          form: {
            grant_type: 'refresh_token',
            redirect_uri: 'http://example.com',
            refresh_token: 'current-refresh-token',
          },
          auth: {
            user: 'confidential-client-id',
            pass: 'confidential-client-secret',
            sendImmediately: true,
          },
          shouldRefreshAccessToken: false,
        });
        assert.deepEqual(response, tokenResponse);
      });

      [
        {
          description: 'uses the upgrade scope when provided',
          options: {upgradeScope: 'scope:one scope:two'},
          form: {upgrade_scope: 'scope:one scope:two'},
        },
        {
          description: 'uses the explicit scope when provided',
          options: {scope: 'scope:one'},
          form: {scope: 'scope:one'},
        },
      ].forEach(({description, options, form}) => {
        it(description, async () => {
          const webex = {request: sinon.stub().resolves({body: tokenResponse})};
          const token = {
            refresh_token: 'current-refresh-token',
            config: {
              clientType: 'public',
              client_id: 'public-client-id',
              redirect_uri: 'http://example.com',
              tokenUrl: 'https://idbroker.example.com/access_token',
            },
          };

          const response = await authorizationConfig.credentials.refreshCallback(
            webex,
            token,
            options
          );

          assert.calledOnceWithExactly(webex.request, {
            method: 'POST',
            uri: 'https://idbroker.example.com/access_token',
            form: {
              grant_type: 'refresh_token',
              redirect_uri: 'http://example.com',
              refresh_token: 'current-refresh-token',
              ...form,
              client_id: 'public-client-id',
            },
            addAuthHeader: false,
            shouldRefreshAccessToken: false,
          });
          assert.deepEqual(response, tokenResponse);
        });
      });
    });

    describe('#initiateLogin()', () => {
      it('calls #initiateAuthorizationCodeGrant()', () => {
        const webex = makeWebex(undefined, undefined, {
          credentials: {
            clientType: 'confidential',
          },
        });

        sinon.spy(webex.authorization, 'initiateAuthorizationCodeGrant');

        return webex.authorization.initiateLogin().then(() => {
          assert.called(webex.authorization.initiateAuthorizationCodeGrant);
          assert.include(webex.getWindow().location, 'response_type=code');
        });
      });

      it('adds a csrf_token to the login url and sessionStorage', () => {
        const webex = makeWebex(undefined, undefined, {
          credentials: {
            clientType: 'confidential',
          },
        });

        sinon.spy(webex.authorization, 'initiateAuthorizationCodeGrant');

        return webex.authorization.initiateLogin().then(() => {
          assert.called(webex.authorization.initiateAuthorizationCodeGrant);
          assert.include(webex.getWindow().location, 'response_type=code');
          const {query} = url.parse(webex.getWindow().location, true);
          let {state} = query;

          state = JSON.parse(base64.decode(state));
          assert.property(state, 'csrf_token');
          assert.isDefined(state.csrf_token);
          assert.match(state.csrf_token, patterns.uuid);
          assert.called(webex.getWindow().sessionStorage.setItem);
          assert.calledWith(
            webex.getWindow().sessionStorage.setItem,
            'oauth2-csrf-token',
            state.csrf_token
          );
        });
      });

      it('adds a pkce code challenge', () => {
        const webex = makeWebex(undefined, undefined, {
          credentials: {
            clientType: 'confidential',
          },
        });

        const expectedCodeChallenge = 'test challenge';

        sinon.spy(webex.authorization, 'initiateAuthorizationCodeGrant');
        sinon.stub(webex.authorization, '_generateCodeChallenge').returns(expectedCodeChallenge);

        return webex.authorization.initiateLogin().then(() => {
          assert.called(webex.authorization.initiateAuthorizationCodeGrant);
          const grantOptions =
            webex.authorization.initiateAuthorizationCodeGrant.getCall(0).args[0];

          assert.equal(grantOptions.code_challenge, expectedCodeChallenge);
          assert.equal(grantOptions.code_challenge_method, 'S256');
          // eslint-disable-next-line no-underscore-dangle
          assert.calledWith(webex.authorization._generateCodeChallenge);
        });
      });

      it('adds emailHash', () => {
        const webex = makeWebex(undefined, undefined, {
          credentials: {
            clientType: 'confidential',
          },
        });

        const expectedEmailHash =
          '73062d872926c2a556f17b36f50e328ddf9bff9d403939bd14b6c3b7f5a33fc2';

        sinon.spy(webex.authorization, 'initiateAuthorizationCodeGrant');

        return webex.authorization.initiateLogin({email: 'test@email.com'}).then(() => {
          assert.called(webex.authorization.initiateAuthorizationCodeGrant);
          const grantOptions =
            webex.authorization.initiateAuthorizationCodeGrant.getCall(0).args[0];

          assert.equal(grantOptions.emailHash, expectedEmailHash);
          assert.isUndefined(grantOptions.email);
        });
      });

      it('sets #isAuthorizing', () => {
        const webex = makeWebex(undefined, undefined, {
          credentials: {
            clientType: 'confidential',
          },
        });

        assert.isFalse(webex.authorization.isAuthorizing);
        const p = webex.authorization.initiateLogin();

        assert.isTrue(webex.authorization.isAuthorizing);

        return p.then(() => assert.isFalse(webex.authorization.isAuthorizing));
      });

      it('sets #isAuthenticating', () => {
        const webex = makeWebex(undefined, undefined, {
          credentials: {
            clientType: 'confidential',
          },
        });

        assert.isFalse(webex.authorization.isAuthenticating);
        const p = webex.authorization.initiateLogin();

        assert.isTrue(webex.authorization.isAuthenticating);

        return p.then(() => assert.isFalse(webex.authorization.isAuthenticating));
      });

      it('Emits an event containing indicating login is initiating', () => {
        const webex = makeWebex();

        const emitSpy = sinon.spy(webex.authorization.eventEmitter, 'emit');
        sinon
          .stub(webex.authorization, 'initiateAuthorizationCodeGrant')
          .returns(Promise.resolve());

        return webex.authorization.initiateLogin().then(() => {
          assert.calledOnceWithExactly(emitSpy, Events.login, {
            eventType: 'initiateLogin',
            data: {hasEmail: false, hasState: false},
          });
        });
      });

      it('Emits an event containing information about email', () => {
        const webex = makeWebex();

        const emitSpy = sinon.spy(webex.authorization.eventEmitter, 'emit');
        sinon
          .stub(webex.authorization, 'initiateAuthorizationCodeGrant')
          .returns(Promise.resolve());

        return webex.authorization.initiateLogin({email: 'test@abc.xyz'}).then(() => {
          assert.calledOnceWithExactly(emitSpy, Events.login, {
            eventType: 'initiateLogin',
            data: {hasEmail: true, hasState: false},
          });
        });
      });

      it('Emits an event containing information about state', () => {
        const webex = makeWebex();

        const emitSpy = sinon.spy(webex.authorization.eventEmitter, 'emit');
        sinon
          .stub(webex.authorization, 'initiateAuthorizationCodeGrant')
          .returns(Promise.resolve());

        return webex.authorization.initiateLogin({state: {}}).then(() => {
          assert.calledOnceWithExactly(emitSpy, Events.login, {
            eventType: 'initiateLogin',
            data: {hasEmail: false, hasState: true},
          });
        });
      });
    });

    describe('#initiateAuthorizationCodeGrant()', () => {
      it('redirects to the login page with response_type=code', () => {
        const webex = makeWebex(undefined, undefined, {
          credentials: {
            clientType: 'confidential',
          },
        });

        sinon.spy(webex.authorization, 'initiateAuthorizationCodeGrant');

        return webex.authorization.initiateLogin().then(() => {
          assert.called(webex.authorization.initiateAuthorizationCodeGrant);
          assert.include(webex.getWindow().location, 'response_type=code');
        });
      });

      it('redirects to the login page in the same window by default', () => {
        const webex = makeWebex();

        return webex.authorization.initiateAuthorizationCodeGrant().then(() => {
          assert.isDefined(webex.getWindow().location);
          assert.isUndefined(webex.getWindow().open);
        });
      });

      it('opens login page in a new window when separateWindow is true', () => {
        const webex = makeWebex();
        webex.getWindow().open = sinon.spy();

        return webex.authorization
          .initiateAuthorizationCodeGrant({separateWindow: true})
          .then(() => {
            assert.called(webex.getWindow().open);
            const openCall = webex.getWindow().open.getCall(0);
            assert.equal(openCall.args[1], '_blank');
            assert.equal(openCall.args[2], 'width=600,height=800');
          });
      });

      it('opens login page in a new window with custom dimensions', () => {
        const webex = makeWebex();
        webex.getWindow().open = sinon.spy();

        const customWindow = {
          width: 800,
          height: 600,
          menubar: 'no',
          toolbar: 'no',
        };

        return webex.authorization
          .initiateAuthorizationCodeGrant({
            separateWindow: customWindow,
          })
          .then(() => {
            assert.called(webex.getWindow().open);
            const openCall = webex.getWindow().open.getCall(0);
            assert.equal(openCall.args[1], '_blank');
            assert.equal(openCall.args[2], 'width=800,height=600,menubar=no,toolbar=no');
          });
      });

      it('preserves other options when using separateWindow', () => {
        const webex = makeWebex();
        webex.getWindow().open = sinon.spy();

        return webex.authorization
          .initiateAuthorizationCodeGrant({
            separateWindow: true,
            state: {},
          })
          .then(() => {
            assert.called(webex.getWindow().open);
            const url = webex.getWindow().open.getCall(0).args[0];
            assert.include(
              url,
              'https://idbrokerbts.webex.com/idb/oauth2/v1/authorize?response_type=code&separateWindow=true&client_id=fake&redirect_uri=http%3A%2F%2Fexample.com&scope=scope%3Aone'
            );
          });
      });

      it('Emits an event containing the login url', () => {
        const testLoginUrl = 'https://test.example.com';
        const webex = makeWebex();

        sinon.stub(webex.credentials, 'buildLoginUrl').returns(testLoginUrl);
        const emitSpy = sinon.spy(webex.authorization.eventEmitter, 'emit');

        return webex.authorization.initiateAuthorizationCodeGrant().then(() => {
          assert.calledOnceWithExactly(emitSpy, Events.login, {
            eventType: 'redirectToLoginUrl',
            data: {loginUrl: testLoginUrl},
          });
        });
      });
    });

    describe('#initiateThirdPartyLogin()', () => {
      it('generates a csrf_token, embeds it in state, and delegates to #initiateThirdPartyLoginRedirect', () => {
        const webex = makeWebex();
        const expected = Promise.resolve();
        const stub = sinon
          .stub(webex.authorization, 'initiateThirdPartyLoginRedirect')
          .returns(expected);
        sinon.stub(webex.authorization, '_generateSecurityToken').returns('csrf-1234');
        const options = {
          oauth2provider: 'google',
          returnURL: 'https://web.webex.com',
        };

        const result = webex.authorization.initiateThirdPartyLogin(options);

        assert.equal(result, expected);
        assert.calledOnce(webex.authorization._generateSecurityToken);
        assert.calledOnce(stub);
        const passed = stub.getCall(0).args[0];

        assert.deepEqual(passed, {
          oauth2provider: 'google',
          returnURL: 'https://web.webex.com',
          state: {csrf_token: 'csrf-1234'},
        });
        // Caller's options object is not mutated
        assert.notProperty(options, 'state');

        return result;
      });

      it('merges generated csrf_token into caller-supplied state without mutating the caller object', () => {
        const webex = makeWebex();
        sinon
          .stub(webex.authorization, 'initiateThirdPartyLoginRedirect')
          .returns(Promise.resolve());
        sinon.stub(webex.authorization, '_generateSecurityToken').returns('csrf-1234');
        const options = {
          oauth2provider: 'google',
          returnURL: 'https://web.webex.com',
          state: {popUpSignIn: true, mode: 'meeting'},
        };

        return webex.authorization.initiateThirdPartyLogin(options).then(() => {
          const passed = webex.authorization.initiateThirdPartyLoginRedirect.getCall(0).args[0];

          assert.deepEqual(passed.state, {
            popUpSignIn: true,
            mode: 'meeting',
            csrf_token: 'csrf-1234',
          });
          // Caller-supplied state is not mutated
          assert.deepEqual(options.state, {popUpSignIn: true, mode: 'meeting'});
        });
      });

      it('throws (before generating a csrf_token) when state is supplied but is not an object', () => {
        const webex = makeWebex();
        const redirectStub = sinon.stub(webex.authorization, 'initiateThirdPartyLoginRedirect');
        const tokenStub = sinon.stub(webex.authorization, '_generateSecurityToken');

        assert.throws(
          () =>
            webex.authorization.initiateThirdPartyLogin({
              oauth2provider: 'google',
              returnURL: 'https://web.webex.com',
              state: 'not-an-object',
            }),
          /`options.state` must be an object/
        );

        assert.notCalled(tokenStub);
        assert.notCalled(redirectStub);
      });
    });

    describe('#initiateThirdPartyLoginRedirect()', () => {
      it('builds the third-party login URL and assigns it to getWindow().location', () => {
        const webex = makeWebex();
        const builtUrl =
          'https://idbroker.webex.com/idb/ThirdPartyLogin?oauth2provider=google&returnURL=https%3A%2F%2Fweb.webex.com';
        sinon.stub(webex.credentials, 'buildThirdPartyLoginUrl').returns(builtUrl);

        return webex.authorization
          .initiateThirdPartyLoginRedirect({
            oauth2provider: 'google',
            returnURL: 'https://web.webex.com',
          })
          .then(() => {
            assert.calledOnceWithExactly(webex.credentials.buildThirdPartyLoginUrl, {
              oauth2provider: 'google',
              returnURL: 'https://web.webex.com',
            });
            assert.equal(webex.getWindow().location, builtUrl);
          });
      });

      it('returns a rejected promise if buildThirdPartyLoginUrl throws', () => {
        const webex = makeWebex();
        sinon
          .stub(webex.credentials, 'buildThirdPartyLoginUrl')
          .throws(new Error('`options.oauth2provider` is required'));

        return assert.isRejected(
          webex.authorization.initiateThirdPartyLoginRedirect({}),
          /`options.oauth2provider` is required/
        );
      });
    });

    describe('#_verifySecurityToken()', () => {
      it('throws when no stored token exists', () => {
        const webex = makeWebex();
        webex.getWindow().sessionStorage.getItem = sinon.stub().returns(null);

        assert.throws(() => {
          webex.authorization._verifySecurityToken({});
        }, /CSRF token missing from session storage/);
      });
    });

    describe('#handleThirdPartyCallback()', () => {
      const buildState = (state) => base64.toBase64Url(JSON.stringify(state));

      // Mirror the SDK behaviour: replaceState writes the cleaned URL to
      // location.href, so we can re-parse it and assert against named query
      // params instead of substring-matching the raw URL.
      const parseLocationQuery = (webex) => url.parse(webex.getWindow().location.href, true).query;

      it('CSRF round-trip succeeds, scrubs sensitive params, and resolves with payload', () => {
        const storedToken = 'csrf-abc';
        const state = {csrf_token: storedToken, popUpSignIn: true, mode: 'meeting'};
        const search = `?id_token=id-1&email=user%40example.com&state=${buildState(state)}`;
        const webex = makeWebex(`http://example.com/${search}`, storedToken);
        webex.getWindow().sessionStorage.getItem = sinon.stub().returns(storedToken);

        const result = webex.authorization.handleThirdPartyCallback();

        assert.deepEqual(result, {
          idToken: 'id-1',
          email: 'user@example.com',
          error: undefined,
          state: {popUpSignIn: true, mode: 'meeting'},
        });
        // Stored token consumed
        assert.calledWith(webex.getWindow().sessionStorage.removeItem, 'oauth2-csrf-token');
        // URL scrubbed: no id_token/email/csrf_token left, residual state re-encoded.
        assert.called(webex.getWindow().history.replaceState);
        const cleanedQuery = parseLocationQuery(webex);

        assert.notProperty(cleanedQuery, 'id_token');
        assert.notProperty(cleanedQuery, 'email');
        assert.deepEqual(JSON.parse(base64.decode(cleanedQuery.state)), {
          popUpSignIn: true,
          mode: 'meeting',
        });
      });

      it('throws when no stored CSRF token (treated as CSRF failure)', () => {
        const search = `?id_token=id-1&state=${buildState({csrf_token: 'csrf-abc'})}`;
        const webex = makeWebex(`http://example.com/${search}`);
        webex.getWindow().sessionStorage.getItem = sinon.stub().returns(null);

        assert.throws(
          () => webex.authorization.handleThirdPartyCallback(),
          /CSRF token missing from session storage/
        );
      });

      it('throws when state.csrf_token does not match stored token', () => {
        const search = `?id_token=id-1&state=${buildState({csrf_token: 'attacker'})}`;
        const webex = makeWebex(`http://example.com/${search}`, 'real-token');
        webex.getWindow().sessionStorage.getItem = sinon.stub().returns('real-token');

        assert.throws(
          () => webex.authorization.handleThirdPartyCallback(),
          /CSRF token attacker does not match stored token real-token/
        );
      });

      it('throws the native decode error (not a wrapped message) when state is malformed', () => {
        // base64('not json') decodes to 'not json' which is not valid JSON
        const search = `?id_token=id-1&state=bm90IGpzb24%3D`;
        const webex = makeWebex(`http://example.com/${search}`, 'csrf-abc');
        webex.getWindow().sessionStorage.getItem = sinon.stub().returns('csrf-abc');

        // _verifySecurityToken is never reached because decode throws first;
        // surface the underlying SyntaxError untouched.
        assert.throws(() => webex.authorization.handleThirdPartyCallback(), SyntaxError);
      });

      it('throws on error responses that lack a valid state (still verifies CSRF)', () => {
        // Social provider returned ?error=... without echoing state. We must
        // not silently treat this as a successful callback.
        const search = `?error=FailedToCallOAuthProvider`;
        const webex = makeWebex('http://example.com', 'csrf-abc');
        webex.getWindow().location.href = `http://example.com/${search}`;
        webex.getWindow().sessionStorage.getItem = sinon.stub().returns('csrf-abc');

        assert.throws(
          () => webex.authorization.handleThirdPartyCallback(),
          /Expected CSRF token csrf-abc, but not found in redirect query/
        );
      });

      it('throws CSRF error when location has no query params at all', () => {
        const webex = makeWebex('http://example.com/', 'csrf-abc');
        webex.getWindow().sessionStorage.getItem = sinon.stub().returns('csrf-abc');

        assert.throws(
          () => webex.authorization.handleThirdPartyCallback(),
          /Expected CSRF token csrf-abc, but not found in redirect query/
        );
      });

      it('throws when state is absent and no stored CSRF token exists', () => {
        const webex = makeWebex('http://example.com/?id_token=id-1');
        webex.getWindow().sessionStorage.getItem = sinon.stub().returns(null);

        assert.throws(
          () => webex.authorization.handleThirdPartyCallback(),
          /CSRF token missing from session storage/
        );
      });

      it('returns error value in the result and preserves non-csrf state', () => {
        const storedToken = 'csrf-abc';
        const search = `?error=FailedToCallOAuthProvider&state=${buildState({
          csrf_token: storedToken,
          popUpSignIn: true,
        })}`;
        const webex = makeWebex('http://example.com', storedToken);
        webex.getWindow().location.href = `http://example.com/${search}`;
        webex.getWindow().sessionStorage.getItem = sinon.stub().returns(storedToken);

        const result = webex.authorization.handleThirdPartyCallback();

        assert.deepEqual(result, {
          idToken: undefined,
          email: undefined,
          error: 'FailedToCallOAuthProvider',
          state: {popUpSignIn: true},
        });
        // `error` is non-sensitive; not scrubbed from the URL.
        assert.equal(parseLocationQuery(webex).error, 'FailedToCallOAuthProvider');
      });
    });

    describe('#_generateQRCodeVerificationUrl()', () => {
      it('should generate a QR code URL when a userCode is present', () => {
        const verificationUrl = 'https://example.com/verify?userCode=123456';
        const oauthHelperUrl = 'https://oauth-helper-a.wbx2.com/helperservice/v1';
        const expectedUrl =
          'https://web.webex.com/deviceAuth?usercode=123456&oauthhelper=https%3A%2F%2Foauth-helper-a.wbx2.com%2Fhelperservice%2Fv1';

        const webex = makeWebex('http://example.com');

        const oauthHelperSpy = sinon.stub(webex.internal.services, 'get').returns(oauthHelperUrl);
        const result = webex.authorization._generateQRCodeVerificationUrl(verificationUrl);

        assert.calledOnce(oauthHelperSpy);
        assert.calledWithExactly(oauthHelperSpy, 'oauth-helper');
        assert.equal(result, expectedUrl);

        oauthHelperSpy.restore();
      });

      it('should return the original verificationUrl when userCode is not present', () => {
        const verificationUrl = 'https://example.com/verify';
        const webex = makeWebex('http://example.com');

        const oauthHelperSpy = sinon.stub(webex.internal.services, 'get');
        const result = webex.authorization._generateQRCodeVerificationUrl(verificationUrl);

        assert.notCalled(oauthHelperSpy);
        assert.equal(result, verificationUrl);

        oauthHelperSpy.restore();
      });
    });

    describe('#initQRCodeLogin()', () => {
      it('should prevent concurrent request if there is already a polling request', async () => {
        const webex = makeWebex('http://example.com');

        webex.authorization.pollingTimer = 1;
        const emitSpy = sinon.spy(webex.authorization.eventEmitter, 'emit');
        webex.authorization.initQRCodeLogin();

        assert.calledOnce(emitSpy);
        assert.equal(emitSpy.getCall(0).args[1].eventType, 'getUserCodeFailure');
        webex.authorization.pollingTimer = null;
      });

      it('should send correct request parameters to the API', async () => {
        const clock = sinon.useFakeTimers();
        const testClientId = 'test-client-id';
        const testScope = 'test-scope';
        const sampleData = {
          device_code: 'test123',
          expires_in: 300,
          user_code: '421175',
          verification_uri: 'http://example.com',
          verification_uri_complete: 'http://example.com',
          interval: 2,
        };

        const webex = makeWebex('http://example.com', undefined, undefined, {
          credentials: {
            client_id: testClientId,
            scope: testScope,
          },
        });
        webex.request.onFirstCall().resolves({statusCode: 200, body: sampleData});
        sinon.spy(webex.authorization, '_startQRCodePolling');
        sinon.spy(webex.authorization, '_generateQRCodeVerificationUrl');
        const emitSpy = sinon.spy(webex.authorization.eventEmitter, 'emit');

        webex.authorization.initQRCodeLogin();
        clock.tick(2000);
        await clock.runAllAsync();

        assert.calledTwice(webex.request);
        assert.calledOnce(webex.authorization._startQRCodePolling);
        assert.calledOnce(webex.authorization._generateQRCodeVerificationUrl);
        assert.equal(emitSpy.getCall(0).args[1].eventType, 'getUserCodeSuccess');

        const request = webex.request.getCall(0);

        assert.equal(request.args[0].form.client_id, testClientId);
        assert.equal(request.args[0].form.scope, testScope);
        clock.restore();
      });

      it('should use POST method and correct endpoint', async () => {
        const clock = sinon.useFakeTimers();
        const webex = makeWebex('http://example.com');
        const sampleData = {
          device_code: 'test123',
          expires_in: 300,
          user_code: '421175',
          verification_uri: 'http://example.com',
          verification_uri_complete: 'http://example.com',
          interval: 2,
        };
        webex.request.resolves().resolves({statusCode: 200, body: sampleData});

        webex.authorization.initQRCodeLogin();
        clock.tick(2000);
        await clock.runAllAsync();

        const request = webex.request.getCall(0);
        assert.equal(request.args[0].method, 'POST');
        assert.equal(request.args[0].service, 'oauth-helper');
        assert.equal(request.args[0].resource, '/actions/device/authorize');
        clock.restore();
      });

      it('should emit getUserCodeFailure event', async () => {
        const clock = sinon.useFakeTimers();
        const webex = makeWebex('http://example.com');
        webex.request.rejects(new Error('API Error'));
        const emitSpy = sinon.spy(webex.authorization.eventEmitter, 'emit');

        webex.authorization.initQRCodeLogin();

        await clock.runAllAsync();

        assert.calledOnce(emitSpy);
        assert.equal(emitSpy.getCall(0).args[1].eventType, 'getUserCodeFailure');
        clock.restore();
      });
    });

    describe('#_startQRCodePolling()', () => {
      it('requires a deviceCode', () => {
        const webex = makeWebex('http://example.com');

        const emitSpy = sinon.spy(webex.authorization.eventEmitter, 'emit');

        webex.authorization._startQRCodePolling({});

        assert.calledOnce(emitSpy);
        assert.equal(emitSpy.getCall(0).args[1].eventType, 'authorizationFailure');
      });

      it('should send correct request parameters to the API', async () => {
        const clock = sinon.useFakeTimers();
        const testClientId = 'test-client-id';
        const testDeviceCode = 'test-device-code';

        const options = {
          device_code: testDeviceCode,
          interval: 2,
          expires_in: 300,
        };

        const webex = makeWebex('http://example.com', undefined, undefined, {
          credentials: {
            client_id: testClientId,
          },
        });

        webex.request.onFirstCall().resolves({statusCode: 200, body: {access_token: 'token'}});
        const emitSpy = sinon.spy(webex.authorization.eventEmitter, 'emit');
        const credentialsSetSpy = sinon.spy(webex.credentials, 'set');
        sinon.spy(webex.authorization, 'cancelQRCodePolling');

        webex.authorization._startQRCodePolling(options);
        clock.tick(2000);
        await clock.runAllAsync();

        assert.calledOnce(webex.request);

        const request = webex.request.getCall(0);

        assert.equal(request.args[0].form.client_id, testClientId);
        assert.equal(request.args[0].form.device_code, testDeviceCode);
        assert.equal(
          request.args[0].form.grant_type,
          'urn:ietf:params:oauth:grant-type:device_code'
        );

        assert.calledOnce(webex.authorization.cancelQRCodePolling);
        assert.calledOnce(credentialsSetSpy);
        assert.calledTwice(emitSpy);
        assert.equal(emitSpy.getCall(0).args[1].eventType, 'authorizationSuccess');
        assert.equal(emitSpy.getCall(1).args[1].eventType, 'pollingCanceled');

        clock.restore();
      });

      it('should respect polling interval', async () => {
        const clock = sinon.useFakeTimers();
        const webex = makeWebex('http://example.com');
        const options = {
          device_code: 'test-device-code',
          interval: 2,
          expires_in: 300,
        };

        webex.request
          .onFirstCall()
          .rejects({statusCode: 428, body: {message: 'authorization_pending'}});
        webex.request.onSecondCall().resolves({statusCode: 200, body: {access_token: 'token'}});
        sinon.spy(webex.authorization, 'cancelQRCodePolling');
        const emitSpy = sinon.spy(webex.authorization.eventEmitter, 'emit');

        webex.authorization._startQRCodePolling(options);
        await clock.tickAsync(4000);
        //await clock.runAllAsync()

        assert.calledTwice(webex.request);
        assert.calledOnce(webex.authorization.cancelQRCodePolling);
        assert.calledThrice(emitSpy);
        assert.equal(emitSpy.getCall(0).args[1].eventType, 'authorizationPending');
        assert.equal(emitSpy.getCall(1).args[1].eventType, 'authorizationSuccess');
        assert.equal(emitSpy.getCall(2).args[1].eventType, 'pollingCanceled');
        clock.restore();
      });

      it('should timeout after expires_in seconds', async () => {
        const clock = sinon.useFakeTimers();
        const webex = makeWebex('http://example.com');
        const options = {
          device_code: 'test-device-code',
          interval: 5,
          expires_in: 9,
        };

        webex.request.rejects({statusCode: 428, body: {message: 'authorizationPending'}});
        sinon.spy(webex.authorization, 'cancelQRCodePolling');
        const emitSpy = sinon.spy(webex.authorization.eventEmitter, 'emit');

        webex.authorization._startQRCodePolling(options);
        await clock.tickAsync(10_000);

        assert.calledOnce(webex.request);
        assert.calledOnce(webex.authorization.cancelQRCodePolling);
        assert.calledTwice(emitSpy);
        assert.equal(emitSpy.getCall(0).args[1].eventType, 'authorizationPending');
        assert.equal(emitSpy.getCall(1).args[1].eventType, 'authorizationFailure');
        clock.restore();
      });

      it('should prevent concurrent polling attempts if this is already a polling request', async () => {
        const webex = makeWebex('http://example.com');
        const options = {
          device_code: 'test-device-code',
          interval: 2,
          expires_in: 300,
        };

        webex.authorization.pollingTimer = 1;

        const emitSpy = sinon.spy(webex.authorization.eventEmitter, 'emit');
        webex.authorization._startQRCodePolling(options);

        assert.calledOnce(emitSpy);
        assert.equal(emitSpy.getCall(0).args[1].eventType, 'authorizationFailure');
        webex.authorization.pollingTimer = null;
      });

      it('should skip a interval when server ask for slow_down', async () => {
        const clock = sinon.useFakeTimers();
        const webex = makeWebex('http://example.com');
        const options = {
          device_code: 'test-device-code',
          interval: 2,
          expires_in: 300,
        };

        webex.request.onFirstCall().rejects({statusCode: 400, body: {message: 'slow_down'}});
        webex.request.onSecondCall().resolves({statusCode: 200, body: {access_token: 'token'}});
        sinon.spy(webex.authorization, 'cancelQRCodePolling');
        const emitSpy = sinon.spy(webex.authorization.eventEmitter, 'emit');
        const credentialsSetSpy = sinon.spy(webex.credentials, 'set');

        webex.authorization._startQRCodePolling(options);
        await clock.tickAsync(4000);

        // Request only once because of slow_down
        assert.calledOnce(webex.request);

        // Wait for next interval
        await clock.tickAsync(2000);

        assert.calledTwice(webex.request);
        assert.calledOnce(webex.authorization.cancelQRCodePolling);
        assert.calledOnce(credentialsSetSpy);
        assert.calledTwice(emitSpy);
        assert.equal(emitSpy.getCall(0).args[1].eventType, 'authorizationSuccess');
        assert.equal(emitSpy.getCall(1).args[1].eventType, 'pollingCanceled');
        clock.restore();
      });

      it('should ignore the response from the previous polling', async () => {
        const clock = sinon.useFakeTimers();
        const webex = makeWebex('http://example.com');
        const options = {
          device_code: 'test-device-code',
          interval: 2,
          expires_in: 300,
        };

        webex.request.onFirstCall().callsFake(() => {
          return new Promise((resolve) => {
            setTimeout(() => {
              resolve({statusCode: 200, body: {access_token: 'token'}});
            }, 1000);
          });
        });

        webex.request
          .onSecondCall()
          .rejects({statusCode: 428, body: {message: 'authorizationPending'}});
        sinon.spy(webex.authorization, 'cancelQRCodePolling');
        const emitSpy = sinon.spy(webex.authorization.eventEmitter, 'emit');

        webex.authorization._startQRCodePolling(options);
        await clock.tickAsync(2500);

        webex.authorization.cancelQRCodePolling();

        // Start new polling

        webex.authorization._startQRCodePolling(options);

        // Wait for next interval
        await clock.tickAsync(3000);

        assert.calledTwice(webex.request);
        assert.calledOnce(webex.authorization.cancelQRCodePolling);
        assert.calledTwice(emitSpy);
        // authorizationSuccess event should not be emitted
        assert.equal(emitSpy.getCall(0).args[1].eventType, 'pollingCanceled');
        assert.equal(emitSpy.getCall(1).args[1].eventType, 'authorizationPending');
        clock.restore();
      });
    });

    describe('#cancelQRCodePolling()', () => {
      it('should stop polling after cancellation', async () => {
        const clock = sinon.useFakeTimers();
        const webex = makeWebex('http://example.com');
        const options = {
          device_code: 'test-device-code',
          interval: 2,
          expires_in: 300,
        };

        webex.request.rejects({statusCode: 428, body: {message: 'authorizationPending'}});
        const emitSpy = sinon.spy(webex.authorization.eventEmitter, 'emit');

        webex.authorization._startQRCodePolling(options);
        // First poll
        clock.tick(2000);
        assert.calledOnce(webex.request);

        webex.authorization.cancelQRCodePolling();
        // Wait for next interval
        clock.tick(2000);

        const eventArgs = emitSpy.getCall(0).args;

        // Verify no additional requests were made
        assert.calledOnce(webex.request);
        assert.calledOnce(emitSpy);
        assert.equal(eventArgs[1].eventType, 'pollingCanceled');
        clock.restore();
      });
      it('should clear interval and reset polling request', () => {
        const clock = sinon.useFakeTimers();
        const webex = makeWebex('http://example.com');

        const options = {
          device_code: 'test_device_code',
          interval: 2,
          expires_in: 300,
        };

        webex.authorization._startQRCodePolling(options);
        assert.isDefined(webex.authorization.pollingTimer);

        webex.authorization.cancelQRCodePolling();
        assert.isNull(webex.authorization.pollingTimer);

        clock.restore();
      });

      it('should handle cancellation when no polling is in progress', () => {
        const webex = makeWebex('http://example.com');
        assert.isNull(webex.authorization.pollingTimer);

        webex.authorization.cancelQRCodePolling();
        assert.isNull(webex.authorization.pollingTimer);
      });
    });

    describe('#_generateCodeChallenge', () => {
      // eslint-disable-next-line no-underscore-dangle
      const safeCharacterMap = CryptoJS.enc.Base64url._safe_map;

      function makeWebexWithRandomValues(fillRandomValues) {
        const getRandomValuesStub = sinon.stub().callsFake((randomValues) => {
          fillRandomValues(randomValues);

          return randomValues;
        });
        const webex = makeWebex(
          'http://example.com',
          undefined,
          undefined,
          {},
          getRandomValuesStub
        );

        getRandomValuesStub.resetHistory();
        webex.getWindow().sessionStorage.setItem.resetHistory();

        return {getRandomValuesStub, webex};
      }

      it('uses a 128-byte CSPRNG and does not use insecure random generators', () => {
        const {getRandomValuesStub, webex} = makeWebexWithRandomValues((randomValues) => {
          randomValues.fill(0);
        });
        const mathRandomStub = sinon.stub(Math, 'random');
        const lodashRandomStub = sinon.stub(lodash, 'random');

        // eslint-disable-next-line no-underscore-dangle
        webex.authorization._generateCodeChallenge();

        const generatedRandomValues = getRandomValuesStub.firstCall.args[0];

        assert.calledOnceWithExactly(getRandomValuesStub, generatedRandomValues);
        assert.instanceOf(generatedRandomValues, Uint8Array);
        assert.lengthOf(generatedRandomValues, 128);
        assert.notCalled(mathRandomStub);
        assert.notCalled(lodashRandomStub);
      });

      it('generates a 128-character verifier from the base64url-safe alphabet', () => {
        const {webex} = makeWebexWithRandomValues((randomValues) => {
          randomValues.set(times(128, (index) => index));
        });
        const expectedVerifier = times(
          128,
          (index) => safeCharacterMap[index & (safeCharacterMap.length - 1)]
        ).join('');

        // eslint-disable-next-line no-underscore-dangle
        webex.authorization._generateCodeChallenge();

        const storedVerifier = webex.getWindow().sessionStorage.setItem.firstCall.args[1];

        assert.match(storedVerifier, /^[A-Za-z0-9_-]{128}$/);
        assert.equal(storedVerifier, expectedVerifier);
      });

      it('stores the verifier and returns its SHA-256 base64url challenge', () => {
        const {webex} = makeWebexWithRandomValues((randomValues) => {
          randomValues.fill(42);
        });
        const expectedVerifier = safeCharacterMap[42 & (safeCharacterMap.length - 1)].repeat(128);
        const expectedChallenge = CryptoJS.SHA256(expectedVerifier).toString(
          CryptoJS.enc.Base64url
        );

        // eslint-disable-next-line no-underscore-dangle
        const codeChallenge = webex.authorization._generateCodeChallenge();

        assert.calledOnceWithExactly(
          webex.getWindow().sessionStorage.setItem,
          'oauth2-code-verifier',
          expectedVerifier
        );
        assert.equal(codeChallenge, expectedChallenge);
      });
    });

    describe('#_cleanUrl()', () => {
      it('removes the state parameter when it has no keys', () => {
        const webex = makeWebex(undefined, undefined, {
          credentials: {
            clientType: 'confidential',
          },
        });
        const location = {
          query: {
            code: 'code',
            state: {
              csrf_token: 'token',
            },
          },
        };

        sinon.spy(webex.authorization, '_cleanUrl');
        webex.authorization._cleanUrl(location);
        assert.called(webex.getWindow().history.replaceState);
        assert.equal(webex.getWindow().location.href, '');
      });

      it('keeps the parameter when it has keys', () => {
        const webex = makeWebex(undefined, undefined, {
          credentials: {
            clientType: 'confidential',
          },
        });
        const location = {
          query: {
            code: 'code',
            state: {
              csrf_token: 'token',
              key: 'value',
            },
          },
        };

        sinon.spy(webex.authorization, '_cleanUrl');
        webex.authorization._cleanUrl(location);
        assert.called(webex.getWindow().history.replaceState);
        const {href} = webex.getWindow().location;

        assert.isDefined(href);
        assert.equal(href, `?state=${base64.encode(JSON.stringify({key: 'value'}))}`);
      });

      it('strips id_token and email from the query string', () => {
        const webex = makeWebex(undefined, undefined, {
          credentials: {
            clientType: 'confidential',
          },
        });
        const location = {
          query: {
            code: 'code',
            id_token: 'id-token-value',
            email: 'user@example.com',
            state: {
              csrf_token: 'token',
              key: 'value',
            },
          },
        };

        webex.authorization._cleanUrl(location);
        assert.called(webex.getWindow().history.replaceState);
        const {href} = webex.getWindow().location;

        assert.notInclude(href, 'id_token');
        assert.notInclude(href, 'email');
        assert.notInclude(href, 'code');
      });
    });

    describe('#_extractOrgIdFromCode', () => {
      it('extracts the orgId from the code', () => {
        const webex = makeWebex(undefined, undefined, {
          credentials: {
            clientType: 'confidential',
          },
        });

        const code = 'authcode_clusterid_theOrgId';
        const orgId = webex.authorization._extractOrgIdFromCode(code);

        assert.equal(orgId, 'theOrgId');
      });

      it('handles an invalid code', () => {
        const webex = makeWebex(undefined, undefined, {
          credentials: {
            clientType: 'confidential',
          },
        });

        const code = 'authcode_clusterid_';
        const orgId = webex.authorization._extractOrgIdFromCode(code);

        assert.isUndefined(orgId);
      });

      it('handles an completely invalid code', () => {
        const webex = makeWebex(undefined, undefined, {
          credentials: {
            clientType: 'confidential',
          },
        });

        const code = 'authcode';
        const orgId = webex.authorization._extractOrgIdFromCode(code);

        assert.isUndefined(orgId);
      });
    });
  });
});
