/*!
 * Copyright (c) 2015-2026 Cisco Systems, Inc. See LICENSE file.
 */
import 'jsdom-global/register';
import {assert} from '@webex/test-helper-chai';
import MockWebex from '@webex/test-helper-mock-webex';
import sinon from 'sinon';
import {
  WEBEX_CA_FEDRAMP_ROOTS,
  WEBEX_CA_INTEGRATION_ROOTS,
  WEBEX_CA_PRODUCTION_ROOTS,
} from '@webex/internal-plugin-identity/src/constants';
import * as identityUtils from '../../../src/utils';
import Identity from '../../../src/identity';

// Fake DER certificates. Their content only matters for identifying which source issued a
// credential: the first byte of each leaf maps to a source in LEAF_SOURCES.
const WEBEX_LEAF_PEM = '-----BEGIN CERTIFICATE-----\nQUJD\n-----END CERTIFICATE-----'; // 'ABC'
const NEW_WEBEX_LEAF_PEM = '-----BEGIN CERTIFICATE-----\nSktM\n-----END CERTIFICATE-----'; // 'JKL'
const CUSTOM_LEAF_PEM = '-----BEGIN CERTIFICATE-----\nR0hJ\n-----END CERTIFICATE-----'; // 'GHI'
const NEW_CUSTOM_LEAF_PEM = '-----BEGIN CERTIFICATE-----\nTU5P\n-----END CERTIFICATE-----'; // 'MNO'
const INTERMEDIATE_PEM = '-----BEGIN CERTIFICATE-----\nREVG\n-----END CERTIFICATE-----'; // 'DEF'

const WEBEX_LEAF_BYTE = 65;
const CUSTOM_LEAF_BYTE = 71;
const INTERMEDIATE_BYTE = 68;
const LEAF_SOURCES = {65: 'webex', 74: 'new webex', 71: 'custom', 77: 'new custom'};

const WEBEX_CHAIN_PEM = `${WEBEX_LEAF_PEM}\n${INTERMEDIATE_PEM}`;
const NEW_WEBEX_CHAIN_PEM = `${NEW_WEBEX_LEAF_PEM}\n${INTERMEDIATE_PEM}`;
const CUSTOM_CHAIN_PEM = `${CUSTOM_LEAF_PEM}\n${INTERMEDIATE_PEM}`;
const NEW_CUSTOM_CHAIN_PEM = `${NEW_CUSTOM_LEAF_PEM}\n${INTERMEDIATE_PEM}`;

// Any valid CA certificate PEM is accepted as customer roots; chain validation itself is stubbed.
const CUSTOMER_ROOTS_PEM = WEBEX_CA_INTEGRATION_ROOTS;
const USER_EMAIL = 'user@example.com';

/** Names the source of each credential by its leaf certificate. */
function sourcesOf(credentials): string[] {
  return credentials.map(({certChain}) => LEAF_SOURCES[certChain[0][0]]);
}

describe('plugin-identity', () => {
  describe('Identity', () => {
    let webex;
    let webexRequest;
    let generateCsrStub;
    let identity;
    let privKeyDer;
    let rawPrivateKey;

    beforeAll(async () => {
      const keyPair = await crypto.subtle.generateKey({name: 'ECDSA', namedCurve: 'P-256'}, true, [
        'sign',
      ]);
      const {d} = await crypto.subtle.exportKey('jwk', keyPair.privateKey);

      privKeyDer = new Uint8Array(await crypto.subtle.exportKey('pkcs8', keyPair.privateKey));
      rawPrivateKey = Buffer.from(d, 'base64url');
    });

    beforeEach(() => {
      generateCsrStub = sinon
        .stub(identityUtils, 'generateCsr')
        .resolves({privKeyDer, csr: 'BASE64CSR', csrPem: 'PEMCSR'});
      webex = MockWebex();
      webexRequest = sinon.stub().resolves({body: WEBEX_CHAIN_PEM});
      webex.request = webexRequest;
      webex.internal = {
        services: {isIntegrationEnvironment: sinon.stub().returns(false)},
      };
      identity = new Identity({webex}, {parent: webex});
      sinon.stub(identityUtils, 'isCertificateValid').returns(true);
    });

    afterEach(() => {
      sinon.restore();
    });

    /** Registers a customer provider, customer roots, and a Hydra current user with an email. */
    function setUpCustomProvider() {
      const provider = {
        issueCertificate: sinon.stub().resolves({certificateChainPem: CUSTOM_CHAIN_PEM}),
      };

      webex.people = {get: sinon.stub().resolves({emails: [USER_EMAIL]})};
      sinon.stub(identityUtils, 'verifyIdentityCredentials').resolves();
      sinon.stub(identityUtils, 'verifyIdentityCertificateChain').resolves();
      identity.setUserIdentityRoots({userIdentityRootsPem: CUSTOMER_ROOTS_PEM});
      identity.setUserIdentityCertificateProvider(provider);

      return provider;
    }

    function makeReplacementProvider() {
      return {
        issueCertificate: sinon.stub().resolves({certificateChainPem: NEW_CUSTOM_CHAIN_PEM}),
      };
    }

    /**
     * Makes the leaf with the given first byte expire within the renewal window. With
     * `alreadyExpired`, it is not currently valid either. Other certificates stay valid.
     */
    function makeLeafExpire(leafByte: number, {alreadyExpired = false} = {}) {
      identityUtils.isCertificateValid.callsFake(
        (certificate, minimumRemainingValidityMs = 0) =>
          certificate[0] !== leafByte || (!alreadyExpired && minimumRemainingValidityMs === 0)
      );
    }

    /** Makes the intermediate expire, or expire within the renewal window. Leaves stay valid. */
    function makeIntermediateExpire({withinRenewalWindowOnly = false} = {}) {
      identityUtils.isCertificateValid.callsFake(
        (certificate, minimumRemainingValidityMs = 0) =>
          certificate[0] !== INTERMEDIATE_BYTE ||
          (withinRenewalWindowOnly && minimumRemainingValidityMs === 0)
      );
    }

    /** Makes the first Webex CA request fail so that a custom failure rejects the whole call. */
    function rejectWebexRequestThenSucceed() {
      webexRequest.onFirstCall().rejects(new Error('Webex CA down'));
    }

    /** Holds `webex.people.get('me')` pending until the returned function is called. */
    function deferCurrentUser(): (user: object) => void {
      let resolveUser;

      webex.people.get.returns(
        new Promise((resolve) => {
          resolveUser = resolve;
        })
      );

      return (user) => resolveUser(user);
    }

    /** Holds the provider's certificate response pending until `resolveCertificate` is called. */
    function deferIssuance(provider) {
      let resolveCertificate;
      let resolveIssueStarted;
      const issueStarted = new Promise<void>((resolve) => {
        resolveIssueStarted = resolve;
      });

      provider.issueCertificate.callsFake(() => {
        resolveIssueStarted();

        return new Promise((resolve) => {
          resolveCertificate = resolve;
        });
      });

      return {issueStarted, resolveCertificate: (result) => resolveCertificate(result)};
    }

    describe('constructor', () => {
      it('creates a separate credential cache for each plugin instance', () => {
        const secondWebex = MockWebex();
        const secondIdentity = new Identity({webex: secondWebex}, {parent: secondWebex});

        assert.notStrictEqual(identity.credentialsCache, secondIdentity.credentialsCache);
      });
    });

    describe('getTrustAnchors', () => {
      it('returns the production and FedRAMP Webex CA roots outside integration environments', () => {
        assert.deepEqual(identity.getTrustAnchors(), {
          webexCaRoots: `${WEBEX_CA_PRODUCTION_ROOTS}\n${WEBEX_CA_FEDRAMP_ROOTS}`,
          userIdentityRoots: '',
        });
      });

      it('returns the integration CA roots for integration environments', () => {
        webex.internal.services.isIntegrationEnvironment.returns(true);

        assert.deepEqual(identity.getTrustAnchors(), {
          webexCaRoots: WEBEX_CA_INTEGRATION_ROOTS,
          userIdentityRoots: '',
        });
      });

      it('defaults to production trust anchors when the environment cannot be determined', () => {
        webex.internal = undefined;

        assert.deepEqual(identity.getTrustAnchors(), {
          webexCaRoots: `${WEBEX_CA_PRODUCTION_ROOTS}\n${WEBEX_CA_FEDRAMP_ROOTS}`,
          userIdentityRoots: '',
        });
      });
    });

    describe('setUserIdentityRoots', () => {
      it('returns the customer roots as trust anchors until they are cleared', () => {
        identity.setUserIdentityRoots({userIdentityRootsPem: CUSTOMER_ROOTS_PEM});
        assert.equal(identity.getTrustAnchors().userIdentityRoots, CUSTOMER_ROOTS_PEM);

        identity.setUserIdentityRoots({userIdentityRootsPem: ''});
        assert.equal(identity.getTrustAnchors().userIdentityRoots, '');
      });

      [
        {
          input: 'text that is not PEM',
          roots: {userIdentityRootsPem: 'not a certificate'},
          error: /^Customer trust roots contain no PEM certificate blocks; expected one or more/,
        },
        {
          input: 'a missing roots object',
          roots: undefined,
          error: /^Customer trust roots must be provided as a PEM string$/,
        },
        {
          input: 'a PEM value that is not a string',
          roots: {userIdentityRootsPem: 123},
          error: /^Customer trust roots must be provided as a PEM string$/,
        },
      ].forEach(({input, roots, error}) => {
        it(`rejects ${input} and keeps the previous roots`, () => {
          identity.setUserIdentityRoots({userIdentityRootsPem: CUSTOMER_ROOTS_PEM});

          assert.throws(() => identity.setUserIdentityRoots(roots as any), error);
          assert.equal(identity.getTrustAnchors().userIdentityRoots, CUSTOMER_ROOTS_PEM);
        });
      });
    });

    describe('setUserIdentityCertificateProvider', () => {
      [
        {input: 'an object without issueCertificate', provider: {}},
        {input: 'undefined', provider: undefined},
      ].forEach(({input, provider}) => {
        it(`rejects ${input}`, () => {
          assert.throws(
            () => identity.setUserIdentityCertificateProvider(provider as any),
            /^A user identity certificate provider with issueCertificate is required$/
          );
        });
      });
    });

    describe('getCredentials with Webex credentials only', () => {
      it('requests a certificate for a new CSR from the Webex CA and returns the key and chain', async () => {
        const credentials = await identity.getCredentials('user-1');

        assert.calledOnceWithExactly(generateCsrStub, 'user-1');
        assert.calledOnceWithExactly(webexRequest, {
          method: 'POST',
          service: 'webex-certificate-authority',
          resource: 'certificates',
          headers: {'include-root-cert': 'false'},
          body: {csr: 'BASE64CSR'},
        });
        assert.deepEqual(sourcesOf(credentials), ['webex']);
        assert.deepEqual(
          credentials[0].certChain.map((certificate) => Array.from(certificate)),
          [
            [65, 66, 67],
            [68, 69, 70],
          ]
        );
        assert.deepEqual(Array.from(credentials[0].privateKey), Array.from(rawPrivateKey));
      });

      it('caches credentials separately for each contact', async () => {
        const [first] = await identity.getCredentials('user-1');
        const [cached] = await identity.getCredentials('user-1');
        const [otherContact] = await identity.getCredentials('user-2');

        assert.strictEqual(cached, first);
        assert.notStrictEqual(otherContact, first);
        assert.deepEqual(generateCsrStub.args, [['user-1'], ['user-2']]);
        assert.calledTwice(webexRequest);
      });

      it('shares a single request for concurrent cache-miss callers', async () => {
        const [[first], [second]] = await Promise.all([
          identity.getCredentials('user-1'),
          identity.getCredentials('user-1'),
        ]);

        assert.strictEqual(first, second);
        assert.calledOnce(generateCsrStub);
        assert.calledOnce(webexRequest);
      });

      it('rejects a CA response without a certificate chain and does not cache it', async () => {
        webexRequest.onFirstCall().resolves({body: '<html>certificate not found</html>'});

        await assert.isRejected(
          identity.getCredentials('user-1'),
          /^Certificate authority response did not contain a certificate chain \(webex\)$/
        );
        assert.deepEqual(sourcesOf(await identity.getCredentials('user-1')), ['webex']);
        assert.calledTwice(webexRequest);
      });

      it('rejects a Webex certificate that is not currently valid and does not cache it', async () => {
        makeLeafExpire(WEBEX_LEAF_BYTE, {alreadyExpired: true});
        webexRequest.onSecondCall().resolves({body: NEW_WEBEX_CHAIN_PEM});

        await assert.isRejected(
          identity.getCredentials('user-1'),
          /^Webex certificate is not currently valid$/
        );
        assert.deepEqual(sourcesOf(await identity.getCredentials('user-1')), ['new webex']);
        assert.calledTwice(webexRequest);
      });

      it('does not call the CA or cache anything when CSR generation fails', async () => {
        generateCsrStub.onFirstCall().rejects(new Error('CSR failed'));

        await assert.isRejected(identity.getCredentials('user-1'), /^CSR failed$/);
        assert.notCalled(webexRequest);

        assert.deepEqual(sourcesOf(await identity.getCredentials('user-1')), ['webex']);
        assert.calledTwice(generateCsrStub);
        assert.calledOnce(webexRequest);
      });

      it('does not cache a failed CA request', async () => {
        rejectWebexRequestThenSucceed();

        await assert.isRejected(identity.getCredentials('user-1'), /^Webex CA down$/);

        assert.deepEqual(sourcesOf(await identity.getCredentials('user-1')), ['webex']);
        assert.calledTwice(webexRequest);
      });
    });

    describe('getCredentials renewal of Webex credentials', () => {
      beforeEach(() => {
        webexRequest.onSecondCall().resolves({body: NEW_WEBEX_CHAIN_PEM});
      });

      it('renews credentials whose leaf expires within the renewal window and caches the renewal', async () => {
        const [first] = await identity.getCredentials('user-1');

        makeLeafExpire(WEBEX_LEAF_BYTE);
        const [renewed] = await identity.getCredentials('user-1');
        const [cachedRenewal] = await identity.getCredentials('user-1');

        assert.deepEqual(sourcesOf([first, renewed]), ['webex', 'new webex']);
        assert.strictEqual(cachedRenewal, renewed);
        assert.calledTwice(webexRequest);
        assert.calledWith(
          identityUtils.isCertificateValid,
          first.certChain[0],
          identityUtils.CERTIFICATE_RENEWAL_WINDOW_MS
        );
      });

      it('shares one renewal between concurrent callers', async () => {
        await identity.getCredentials('user-1');
        makeLeafExpire(WEBEX_LEAF_BYTE);

        const [[first], [second]] = await Promise.all([
          identity.getCredentials('user-1'),
          identity.getCredentials('user-1'),
        ]);

        assert.strictEqual(first, second);
        assert.deepEqual(sourcesOf([first]), ['new webex']);
        assert.calledTwice(webexRequest);
      });

      it('returns the cached credentials when renewal fails while they are still valid', async () => {
        const [first] = await identity.getCredentials('user-1');

        makeLeafExpire(WEBEX_LEAF_BYTE);
        webexRequest.onSecondCall().rejects(new Error('Webex CA down'));
        const [afterFailedRenewal] = await identity.getCredentials('user-1');

        assert.strictEqual(afterFailedRenewal, first);
        assert.calledTwice(webexRequest);
        assert.calledWithMatch(
          identity.logger.warn,
          /^identity: webex credential renewal failed for contactId=user-1; returning the still-valid cached certificate$/
        );
      });

      it('renews credentials whose intermediate has expired although the leaf is still valid', async () => {
        const [first] = await identity.getCredentials('user-1');

        makeIntermediateExpire();
        const [renewed] = await identity.getCredentials('user-1');

        assert.deepEqual(sourcesOf([first, renewed]), ['webex', 'new webex']);
        assert.calledTwice(webexRequest);
      });

      it('does not apply the renewal window to the intermediate', async () => {
        const [first] = await identity.getCredentials('user-1');

        makeIntermediateExpire({withinRenewalWindowOnly: true});
        const [cached] = await identity.getCredentials('user-1');

        assert.strictEqual(cached, first);
        assert.calledOnce(webexRequest);
      });

      it('does not return cached credentials with an expired intermediate when renewal fails', async () => {
        await identity.getCredentials('user-1');

        makeIntermediateExpire();
        webexRequest.onSecondCall().rejects(new Error('Webex CA down'));

        await assert.isRejected(identity.getCredentials('user-1'), /^Webex CA down$/);
      });

      it('rejects when renewal fails and the cached credentials are no longer valid', async () => {
        await identity.getCredentials('user-1');

        makeLeafExpire(WEBEX_LEAF_BYTE, {alreadyExpired: true});
        webexRequest.onSecondCall().rejects(new Error('Webex CA down'));

        await assert.isRejected(identity.getCredentials('user-1'), /^Webex CA down$/);
        assert.notCalled(identity.logger.warn);
      });
    });

    describe('getCredentials with a customer certificate provider', () => {
      it('issues custom credentials for the current user and verifies the key and chain', async () => {
        const provider = setUpCustomProvider();

        const credentials = await identity.getCredentials('user-1');

        assert.deepEqual(generateCsrStub.args, [['user-1'], ['user-1']]);
        assert.calledOnceWithExactly(webex.people.get, 'me');
        assert.calledOnceWithExactly(provider.issueCertificate, {
          contactId: 'user-1',
          identity: {email: USER_EMAIL},
          csrPem: 'PEMCSR',
        });
        assert.calledOnceWithExactly(
          identityUtils.verifyIdentityCredentials,
          privKeyDer,
          credentials[0].certChain[0]
        );
        assert.calledOnceWithExactly(
          identityUtils.verifyIdentityCertificateChain,
          credentials[0].certChain,
          CUSTOMER_ROOTS_PEM,
          USER_EMAIL
        );
      });

      it('returns custom credentials before Webex credentials when both succeed', async () => {
        setUpCustomProvider();

        assert.deepEqual(sourcesOf(await identity.getCredentials('user-1')), ['custom', 'webex']);
      });

      it('labels cache diagnostics with the credential source', async () => {
        setUpCustomProvider();

        await identity.getCredentials('user-1');

        assert.calledWithMatch(
          identity.logger.info,
          /^identity: custom: getCredentials: cache miss/
        );
        assert.calledWithMatch(
          identity.logger.info,
          /^identity: webex: getCredentials: cache miss/
        );
      });

      [
        {user: {emails: ['a@example.com']}, expectedEmail: 'a@example.com'},
        {
          user: {emails: ['a@example.com', 'b@example.com']},
          expectedEmail: 'a@example.com',
        },
      ].forEach(({user, expectedEmail}) => {
        it(`issues for ${expectedEmail} when the current user has ${Object.keys(user).join(
          ', '
        )}`, async () => {
          const provider = setUpCustomProvider();

          webex.people.get.resolves(user);
          await identity.getCredentials('user-1');

          assert.calledOnceWithMatch(provider.issueCertificate, {identity: {email: expectedEmail}});
          assert.calledOnceWithMatch(
            identityUtils.verifyIdentityCertificateChain,
            sinon.match.any,
            sinon.match.any,
            expectedEmail
          );
        });
      });

      it('rejects custom issuance when the current user has no email and retries on the next call', async () => {
        const provider = setUpCustomProvider();

        webex.people.get.onFirstCall().resolves({id: 'user-1'});
        rejectWebexRequestThenSucceed();

        await assert.isRejected(
          identity.getCredentials('user-1'),
          /^Current user email is required for customer identity certificate issuance$/
        );
        assert.notCalled(provider.issueCertificate);

        assert.deepEqual(sourcesOf(await identity.getCredentials('user-1')), ['custom', 'webex']);
        assert.calledOnce(provider.issueCertificate);
      });

      it('caches custom credentials per contact and shares concurrent cache misses', async () => {
        const provider = setUpCustomProvider();

        const [[first], [second]] = await Promise.all([
          identity.getCredentials('user-1'),
          identity.getCredentials('user-1'),
        ]);
        const [otherContact] = await identity.getCredentials('user-2');

        assert.strictEqual(first, second);
        assert.notStrictEqual(otherContact, first);
        assert.deepEqual(
          provider.issueCertificate.args.map(([{contactId}]) => contactId),
          ['user-1', 'user-2']
        );
      });

      it('reuses a still-valid custom certificate even within the renewal window', async () => {
        const provider = setUpCustomProvider();
        const [first] = await identity.getCredentials('user-1');

        makeLeafExpire(CUSTOM_LEAF_BYTE);
        const [cached] = await identity.getCredentials('user-1');

        assert.strictEqual(cached, first);
        assert.calledOnce(provider.issueCertificate);
      });

      it('issues new custom credentials once the intermediate of the cached chain has expired', async () => {
        const provider = setUpCustomProvider();

        provider.issueCertificate
          .onSecondCall()
          .resolves({certificateChainPem: NEW_CUSTOM_CHAIN_PEM});
        await identity.getCredentials('user-1');

        makeIntermediateExpire();

        assert.deepEqual(sourcesOf(await identity.getCredentials('user-1')), [
          'new custom',
          'webex',
        ]);
        assert.calledTwice(provider.issueCertificate);
      });

      it('issues new custom credentials once the cached custom certificate has expired', async () => {
        const provider = setUpCustomProvider();

        provider.issueCertificate
          .onSecondCall()
          .resolves({certificateChainPem: NEW_CUSTOM_CHAIN_PEM});
        await identity.getCredentials('user-1');

        makeLeafExpire(CUSTOM_LEAF_BYTE, {alreadyExpired: true});

        assert.deepEqual(sourcesOf(await identity.getCredentials('user-1')), [
          'new custom',
          'webex',
        ]);
        assert.calledTwice(provider.issueCertificate);
      });

      it('falls back to Webex credentials without caching when the custom certificate is not currently valid', async () => {
        const provider = setUpCustomProvider();

        makeLeafExpire(CUSTOM_LEAF_BYTE, {alreadyExpired: true});

        assert.deepEqual(sourcesOf(await identity.getCredentials('user-1')), ['webex']);
        assert.calledWithMatch(
          identity.logger.warn,
          /^identity: custom credentials request failed: Error: Customer certificate is not currently valid$/
        );
        assert.deepEqual(sourcesOf(await identity.getCredentials('user-1')), ['webex']);
        assert.calledTwice(provider.issueCertificate);
      });

      [
        {
          failure: 'the provider rejects',
          fail: (provider) =>
            provider.issueCertificate.onFirstCall().rejects(new Error('Custom CA down')),
          error: /^Custom CA down$/,
        },
        {
          failure: 'the provider returns no certificate chain',
          fail: (provider) =>
            provider.issueCertificate
              .onFirstCall()
              .resolves({certificateChainPem: 'no certificates'}),
          error:
            /^Customer certificate provider response did not contain a certificate chain \(custom\)$/,
        },
        {
          failure: 'the private key does not match the certificate',
          fail: () =>
            identityUtils.verifyIdentityCredentials
              .onFirstCall()
              .rejects(new Error('key mismatch')),
          error: /^key mismatch$/,
        },
        {
          failure: 'the certificate chain does not validate',
          fail: () =>
            identityUtils.verifyIdentityCertificateChain
              .onFirstCall()
              .rejects(new Error('untrusted chain')),
          error: /^untrusted chain$/,
        },
      ].forEach(({failure, fail, error}) => {
        it(`does not cache custom credentials when ${failure}`, async () => {
          const provider = setUpCustomProvider();

          fail(provider);
          rejectWebexRequestThenSucceed();

          await assert.isRejected(identity.getCredentials('user-1'), error);
          assert.deepEqual(sourcesOf(await identity.getCredentials('user-1')), ['custom', 'webex']);
          assert.calledTwice(provider.issueCertificate);
        });
      });

      it('returns only custom credentials when the Webex request fails', async () => {
        setUpCustomProvider();
        webexRequest.rejects(new Error('Webex CA down'));

        assert.deepEqual(sourcesOf(await identity.getCredentials('user-1')), ['custom']);
        assert.calledWithMatch(
          identity.logger.warn,
          /^identity: webex credentials request failed: Error: Webex CA down$/
        );
      });

      it('returns only Webex credentials when the custom provider fails', async () => {
        const provider = setUpCustomProvider();

        provider.issueCertificate.rejects(new Error('Custom CA down'));

        assert.deepEqual(sourcesOf(await identity.getCredentials('user-1')), ['webex']);
        assert.calledWithMatch(
          identity.logger.warn,
          /^identity: custom credentials request failed: Error: Custom CA down$/
        );
      });

      it('rejects with the custom-provider error and logs both failures when both sources fail', async () => {
        const provider = setUpCustomProvider();

        provider.issueCertificate.rejects(new Error('Custom CA down'));
        webexRequest.rejects(new Error('Webex CA down'));

        await assert.isRejected(identity.getCredentials('user-1'), /^Custom CA down$/);
        assert.calledWithMatch(
          identity.logger.warn,
          /^identity: custom credentials request failed: Error: Custom CA down$/
        );
        assert.calledWithMatch(
          identity.logger.warn,
          /^identity: webex credentials request failed: Error: Webex CA down$/
        );
      });
    });

    describe('getCredentials when the provider changes', () => {
      it('issues through the new provider after the provider is replaced', async () => {
        const firstProvider = setUpCustomProvider();
        const secondProvider = makeReplacementProvider();

        assert.deepEqual(sourcesOf(await identity.getCredentials('user-1')), ['custom', 'webex']);

        identity.setUserIdentityCertificateProvider(secondProvider);

        assert.deepEqual(sourcesOf(await identity.getCredentials('user-1')), [
          'new custom',
          'webex',
        ]);
        assert.calledOnce(firstProvider.issueCertificate);
        assert.calledOnce(secondProvider.issueCertificate);
      });

      it('returns only cached Webex credentials after the provider is removed', async () => {
        const provider = setUpCustomProvider();

        assert.deepEqual(sourcesOf(await identity.getCredentials('user-1')), ['custom', 'webex']);

        identity.setUserIdentityCertificateProvider(null);

        assert.deepEqual(sourcesOf(await identity.getCredentials('user-1')), ['webex']);
        assert.calledOnce(provider.issueCertificate);
        assert.calledOnce(webexRequest);
      });

      it('rejects configuration changes before issuance starts', async () => {
        const firstProvider = setUpCustomProvider();
        const secondProvider = makeReplacementProvider();
        const resolveUser = deferCurrentUser();

        const pendingCredentials = identity.getCredentials('user-1');
        assert.throws(
          () => identity.setUserIdentityCertificateProvider(secondProvider),
          /^Cannot change user identity configuration while credential retrieval is in progress$/
        );
        assert.throws(
          () => identity.setUserIdentityRoots({userIdentityRootsPem: CUSTOMER_ROOTS_PEM}),
          /^Cannot change user identity configuration while credential retrieval is in progress$/
        );
        resolveUser({emails: [USER_EMAIL]});

        assert.deepEqual(sourcesOf(await pendingCredentials), ['custom', 'webex']);
        assert.calledOnce(firstProvider.issueCertificate);
        assert.notCalled(secondProvider.issueCertificate);
      });

      it('rejects configuration changes while the provider is issuing a certificate', async () => {
        const firstProvider = setUpCustomProvider();
        const secondProvider = makeReplacementProvider();
        const {issueStarted, resolveCertificate} = deferIssuance(firstProvider);

        const pendingCredentials = identity.getCredentials('user-1');
        await issueStarted;
        assert.throws(
          () => identity.setUserIdentityCertificateProvider(secondProvider),
          /^Cannot change user identity configuration while credential retrieval is in progress$/
        );
        resolveCertificate({certificateChainPem: CUSTOM_CHAIN_PEM});

        const credentials = await pendingCredentials;

        assert.deepEqual(sourcesOf(credentials), ['custom', 'webex']);
        assert.calledOnce(firstProvider.issueCertificate);
        assert.notCalled(secondProvider.issueCertificate);
        assert.calledOnceWithExactly(
          identityUtils.verifyIdentityCertificateChain,
          credentials[0].certChain,
          CUSTOMER_ROOTS_PEM,
          USER_EMAIL
        );
      });

      it('rejects configuration changes while validating the certificate chain', async () => {
        const firstProvider = setUpCustomProvider();
        const secondProvider = makeReplacementProvider();
        let resolveValidation;
        let resolveValidationStarted;
        const validationStarted = new Promise<void>((resolve) => {
          resolveValidationStarted = resolve;
        });

        identityUtils.verifyIdentityCertificateChain.onFirstCall().callsFake(() => {
          resolveValidationStarted();

          return new Promise<void>((resolve) => {
            resolveValidation = resolve;
          });
        });

        const pendingCredentials = identity.getCredentials('user-1');
        await validationStarted;
        assert.throws(
          () => identity.setUserIdentityCertificateProvider(secondProvider),
          /^Cannot change user identity configuration while credential retrieval is in progress$/
        );
        resolveValidation();

        assert.deepEqual(sourcesOf(await pendingCredentials), ['custom', 'webex']);
        assert.calledOnce(firstProvider.issueCertificate);
        assert.notCalled(secondProvider.issueCertificate);
      });

      it('rejects removing the provider while its certificate is pending', async () => {
        const provider = setUpCustomProvider();
        const {issueStarted, resolveCertificate} = deferIssuance(provider);

        const pendingCredentials = identity.getCredentials('user-1');
        await issueStarted;
        assert.throws(
          () => identity.setUserIdentityCertificateProvider(null),
          /^Cannot change user identity configuration while credential retrieval is in progress$/
        );
        resolveCertificate({certificateChainPem: CUSTOM_CHAIN_PEM});
        const credentials = await pendingCredentials;

        assert.deepEqual(sourcesOf(credentials), ['custom', 'webex']);
        assert.calledOnce(provider.issueCertificate);
        assert.calledOnce(webexRequest);
      });
    });

    describe('logout', () => {
      it('clears cached credentials, the provider and the customer roots', async () => {
        const provider = setUpCustomProvider();

        await identity.getCredentials('user-1');
        webex.trigger('client:logout');

        assert.equal(identity.getTrustAnchors().userIdentityRoots, '');
        assert.deepEqual(sourcesOf(await identity.getCredentials('user-1')), ['webex']);
        assert.calledOnce(provider.issueCertificate);
        assert.calledTwice(webexRequest);
      });

      it('accepts a provider and roots registered again after logout', async () => {
        const provider = setUpCustomProvider();

        webex.trigger('client:logout');
        identity.setUserIdentityRoots({userIdentityRootsPem: CUSTOMER_ROOTS_PEM});
        identity.setUserIdentityCertificateProvider(provider);

        assert.deepEqual(sourcesOf(await identity.getCredentials('user-1')), ['custom', 'webex']);
        assert.equal(identity.getTrustAnchors().userIdentityRoots, CUSTOMER_ROOTS_PEM);
      });

      it('does not issue through the cleared provider when logout happens during issuance', async () => {
        const provider = setUpCustomProvider();
        const resolveUser = deferCurrentUser();

        const pendingCredentials = identity.getCredentials('user-1');
        webex.trigger('client:logout');
        resolveUser({emails: [USER_EMAIL]});

        assert.deepEqual(sourcesOf(await pendingCredentials), ['webex']);
        assert.notCalled(provider.issueCertificate);
      });
    });
  });
});
