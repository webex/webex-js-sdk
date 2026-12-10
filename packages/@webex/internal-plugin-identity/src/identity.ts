/*!
 * Copyright (c) 2015-2026 Cisco Systems, Inc. See LICENSE file.
 */

import {WebexPlugin} from '@webex/webex-core';

import {
  CERTIFICATE_AUTHORITY_CERTIFICATES_RESOURCE,
  CERTIFICATE_AUTHORITY_INCLUDE_ROOT_HEADER,
  CERTIFICATE_AUTHORITY_SERVICE,
  WEBEX_CA_FEDRAMP_ROOTS,
  WEBEX_CA_INTEGRATION_ROOTS,
  WEBEX_CA_PRODUCTION_ROOTS,
} from './constants';
import type {
  IdentityCredentials,
  IdentityTrustAnchors,
  UserIdentityCertificateProvider,
  UserIdentityRoots,
} from './types';
import {
  CERTIFICATE_RENEWAL_WINDOW_MS,
  CertificateLogger,
  generateCsr,
  isCertificateValid,
  parseIdentityCredentials,
  pemToUint8Arrays,
  validatePemCertificateRoots,
  verifyIdentityCertificateChain,
  verifyIdentityCredentials,
} from './utils';

/**
 * Returns whether every certificate in the chain is currently valid. Only the leaf must remain
 * valid for `leafMinimumRemainingValidityMs`; an expired intermediate invalidates the whole chain.
 * @param {Uint8Array[]} certChain - leaf first
 * @param {{info: Function, warn: Function}} logger - logs which certificate in the chain is invalid
 * @param {number} [leafMinimumRemainingValidityMs]
 * @returns {boolean}
 */
function isCertChainValid(
  certChain: Uint8Array[],
  logger: CertificateLogger | undefined,
  leafMinimumRemainingValidityMs = 0
): boolean {
  return (
    certChain.length > 0 &&
    certChain.every((certificate, index) =>
      isCertificateValid(
        certificate,
        index === 0 ? leafMinimumRemainingValidityMs : 0,
        Date.now(),
        logger,
        `certChain[${index}]${index === 0 ? ' (leaf)' : ' (intermediate)'}`
      )
    )
  );
}

class Identity extends WebexPlugin {
  namespace = 'Identity';
  credentialsCache: Map<string, Promise<IdentityCredentials>>;
  private userIdentityRoots = ''; // customer-provided CA certificates in PEM format
  private userIdentityCredentials = new Map<string, Promise<IdentityCredentials>>(); // customer-provided identity credentials
  private userIdentityCertificateProvider?: UserIdentityCertificateProvider;
  private inFlightCredentialRetrievals = 0;

  constructor(attrs = {}, options = {}) {
    super(attrs, options);
    this.credentialsCache = new Map();
    this.webex.on('client:logout', this.clearUserIdentityState, this);
  }

  /**
   * @returns {IdentityTrustAnchors} trust anchors for validating member certificates.
   */
  getTrustAnchors(): IdentityTrustAnchors {
    const isIntegrationEnvironment =
      this.webex.internal?.services?.isIntegrationEnvironment?.() ?? false;
    const webexCaRoots = isIntegrationEnvironment
      ? WEBEX_CA_INTEGRATION_ROOTS
      : `${WEBEX_CA_PRODUCTION_ROOTS}\n${WEBEX_CA_FEDRAMP_ROOTS}`;

    this.logger.info(
      `identity: getTrustAnchors returning ${
        isIntegrationEnvironment ? 'integration' : 'production'
      } trust anchors`
    );

    return {
      webexCaRoots,
      userIdentityRoots: this.userIdentityRoots,
    };
  }

  /**
   * Sets the customer CA certificates trusted to verify customer-provided member identity
   * certificates. `userIdentityRootsPem` must contain one or more PEM-encoded CA certificates
   * (each in a `-----BEGIN CERTIFICATE-----` block). Concatenate the PEM blocks when providing
   * multiple roots. Pass an empty string to remove the configured customer roots.
   *
   * These roots are trust anchors for E2EE identity verification. They do not include the
   * member's identity certificate or private key; provide those through the credentials API.
   * This setting cannot be changed while credential retrieval is in progress, so it's best
   * to call it at initialization and before any meeting/call joins, as meetings may require
   * credentials.
   *
   * @param {UserIdentityRoots} roots - Object containing the trusted customer CA certificates.
   */
  public setUserIdentityRoots(roots: UserIdentityRoots): void {
    this.assertNoCredentialRetrievalsInProgress();

    if (!roots || typeof roots.userIdentityRootsPem !== 'string') {
      throw new Error('Customer trust roots must be provided as a PEM string');
    }

    validatePemCertificateRoots(roots.userIdentityRootsPem);

    if (this.userIdentityRoots !== roots.userIdentityRootsPem) {
      this.userIdentityCredentials.clear();
    }

    this.userIdentityRoots = roots.userIdentityRootsPem;
  }

  /**
   * Registers the provider that issues certificates for SDK-generated identity keys.
   * Pass `null` to remove the provider. Logout also clears it, so register it again after the user
   * logs in on the same Webex instance. This setting cannot be changed while credential retrieval
   * is in progress, so best to call it at initialization and before any meeting/call joins.
   *
   * @param {UserIdentityCertificateProvider | null} provider - Customer certificate provider.
   */
  public setUserIdentityCertificateProvider(
    provider: UserIdentityCertificateProvider | null
  ): void {
    this.assertNoCredentialRetrievalsInProgress();

    if (provider !== null && typeof provider?.issueCertificate !== 'function') {
      throw new Error('A user identity certificate provider with issueCertificate is required');
    }

    this.userIdentityCertificateProvider = provider ?? undefined;
    this.userIdentityCredentials.clear();
  }

  private clearUserIdentityState(): void {
    this.credentialsCache.clear();
    this.userIdentityCredentials.clear();
    this.userIdentityCertificateProvider = undefined;
    this.userIdentityRoots = '';
  }

  private assertNoCredentialRetrievalsInProgress(): void {
    if (this.inFlightCredentialRetrievals > 0) {
      throw new Error(
        'Cannot change user identity configuration while credential retrieval is in progress'
      );
    }
  }

  /**
   * Returns customer-provided credentials followed by Webex-issued credentials when available.
   * @param {string} contactId
   * @returns {Promise<IdentityCredentials[]>}
   */
  async getCredentials(contactId: string): Promise<IdentityCredentials[]> {
    this.inFlightCredentialRetrievals += 1;

    try {
      const userIdentityCredentials =
        this.userIdentityCertificateProvider && this.getUserIdentityProviderCredentials(contactId);

      if (userIdentityCredentials) {
        // The SDK's Core-JS 2 Promise shim does not implement allSettled().
        const settle = <T>(promise: Promise<T>) =>
          promise.then(
            (value) => ({status: 'fulfilled' as const, value}),
            (reason: unknown) => ({status: 'rejected' as const, reason})
          );

        const [userResult, webexResult] = await Promise.all([
          settle(userIdentityCredentials),
          settle(this.getWebexCredentials(contactId)),
        ]);

        if (userResult.status === 'rejected') {
          this.logger.warn(
            `identity: custom credentials request failed: ${String(userResult.reason)}`
          );
        }

        if (webexResult.status === 'rejected') {
          this.logger.warn(
            `identity: webex credentials request failed: ${String(webexResult.reason)}`
          );
        }

        if (userResult.status === 'rejected' && webexResult.status === 'rejected') {
          throw userResult.reason;
        }

        const credentials: IdentityCredentials[] = [];

        if (userResult.status === 'fulfilled') {
          credentials.push(userResult.value);
        }

        if (webexResult.status === 'fulfilled') {
          credentials.push(webexResult.value);
        }

        return credentials;
      }

      const credentials = await this.getWebexCredentials(contactId);

      return [credentials];
    } finally {
      this.inFlightCredentialRetrievals -= 1;
    }
  }

  /**
   * Returns customer-issued credentials for the given contact, generating and caching them on
   * first use.
   * @param {string} contactId
   * @returns {Promise<IdentityCredentials>}
   */
  private getUserIdentityProviderCredentials(contactId: string): Promise<IdentityCredentials> {
    const provider = this.userIdentityCertificateProvider;

    if (!provider) {
      return Promise.reject(new Error('No user identity certificate provider is configured'));
    }

    return this.getCachedCredentials(contactId, this.userIdentityCredentials, 'custom', () =>
      this.requestUserIdentityProviderCredentials(contactId)
    );
  }

  /**
   * Requests a customer-signed certificate for an SDK-generated identity key.
   * @param {string} contactId
   * @returns {Promise<IdentityCredentials>}
   */
  private async requestUserIdentityProviderCredentials(
    contactId: string
  ): Promise<IdentityCredentials> {
    const user = await this.webex.people.get('me');
    const email = user?.emails?.[0];

    if (!email) {
      throw new Error('Current user email is required for customer identity certificate issuance');
    }

    const {privKeyDer, csrPem} = await generateCsr(contactId);
    const provider = this.userIdentityCertificateProvider;

    if (!provider) {
      throw new Error('No user identity certificate provider is configured');
    }

    const {certificateChainPem} = await provider.issueCertificate({
      contactId,
      identity: {email},
      csrPem,
    });

    const credentials = this.parseCredentials(privKeyDer, certificateChainPem, 'custom');

    if (!isCertificateValid(credentials.certChain[0], 0, Date.now(), this.logger)) {
      throw new Error('Customer certificate is not currently valid');
    }

    await verifyIdentityCredentials(privKeyDer, credentials.certChain[0]);
    await verifyIdentityCertificateChain(credentials.certChain, this.userIdentityRoots, email);

    return credentials;
  }

  /**
   * Returns Webex-issued credentials for the given contact, generating and caching them on first
   * use.
   * @param {string} contactId
   * @returns {Promise<IdentityCredentials>}
   */
  private getWebexCredentials(contactId: string): Promise<IdentityCredentials> {
    return this.getCachedCredentials(contactId, this.credentialsCache, 'webex', () =>
      this.requestCredentials(contactId)
    );
  }

  /**
   * Returns cached credentials when still valid or requests and caches a replacement.
   * @param {string} contactId
   * @param {Map<string, Promise<IdentityCredentials>>} cache
   * @param {() => Promise<IdentityCredentials>} requestCredentials
   * @returns {Promise<IdentityCredentials>}
   */
  private getCachedCredentials(
    contactId: string,
    cache: Map<string, Promise<IdentityCredentials>>,
    source: 'webex' | 'custom',
    requestCredentials: () => Promise<IdentityCredentials>
  ): Promise<IdentityCredentials> {
    const cachedCredentials = cache.get(contactId);

    if (!cachedCredentials) {
      this.logger.info(
        `identity: ${source}: getCredentials: cache miss for contactId=${contactId}, requesting new credentials`
      );

      return this.cacheCredentials(contactId, cache, requestCredentials);
    }

    this.logger.info(
      `identity: ${source}: getCredentials: checking cached certificate expiry for contactId=${contactId}`
    );

    return cachedCredentials.then((credentials) => {
      const isReusable = isCertChainValid(
        credentials.certChain,
        this.logger,
        cache === this.userIdentityCredentials ? 0 : CERTIFICATE_RENEWAL_WINDOW_MS
      );

      if (isReusable) {
        this.logger.info(`identity: ${source}: getCredentials: returning cached credentials`);

        return credentials;
      }

      this.logger.info(
        `identity: ${source}: getCredentials: cached certificate chain is expired or its leaf expires within ${CERTIFICATE_RENEWAL_WINDOW_MS}ms for contactId=${contactId}, requesting new credentials`
      );

      return this.cacheCredentials(contactId, cache, requestCredentials, cachedCredentials);
    });
  }

  /**
   * Requests credentials and caches the in-flight promise so callers share it.
   * @param {string} contactId
   * @param {Map<string, Promise<IdentityCredentials>>} cache
   * @param {() => Promise<IdentityCredentials>} requestCredentials
   * @param {Promise<IdentityCredentials>} [cachedCredentials]
   * @returns {Promise<IdentityCredentials>}
   */
  private cacheCredentials(
    contactId: string,
    cache: Map<string, Promise<IdentityCredentials>>,
    requestCredentials: () => Promise<IdentityCredentials>,
    cachedCredentials?: Promise<IdentityCredentials>
  ): Promise<IdentityCredentials> {
    // Concurrent callers may reach here with the same stale cachedCredentials promise.
    // Reuse another caller's renewal, or start one if the cache was cleared.
    if (cachedCredentials && cache.get(contactId) !== cachedCredentials) {
      return cache.get(contactId) ?? this.cacheCredentials(contactId, cache, requestCredentials);
    }

    const credentials = requestCredentials().catch((error: unknown) => {
      if (!cachedCredentials) {
        throw error;
      }

      return cachedCredentials.then((previousCredentials) => {
        if (isCertChainValid(previousCredentials.certChain, this.logger)) {
          this.logger.warn(
            `identity: ${
              cache === this.userIdentityCredentials ? 'custom' : 'webex'
            } credential renewal failed for contactId=${contactId}; returning the still-valid cached certificate`
          );

          return previousCredentials;
        }

        throw error;
      });
    });

    cache.set(contactId, credentials);
    credentials.catch(() => {
      if (cache.get(contactId) === credentials) {
        cache.delete(contactId);
      }
    });

    return credentials;
  }

  /**
   * Requests credentials from the CA and returns the certificate chain and raw key.
   * @param {string} contactId
   * @returns {Promise<IdentityCredentials>}
   */
  private async requestCredentials(contactId: string): Promise<IdentityCredentials> {
    this.logger.info(
      `identity: webex: requestCredentials: generating CSR for contactId=${contactId}`
    );
    const {privKeyDer, csr} = await generateCsr(contactId);

    this.logger.info('identity: webex: requestCredentials: requesting certificate from CA');
    const response = await this.webex.request({
      method: 'POST',
      service: CERTIFICATE_AUTHORITY_SERVICE,
      resource: CERTIFICATE_AUTHORITY_CERTIFICATES_RESOURCE,
      headers: {[CERTIFICATE_AUTHORITY_INCLUDE_ROOT_HEADER]: 'false'},
      body: {csr},
    });

    this.logger.info('identity: webex: requestCredentials: received signed certificate from CA');

    const credentials = this.parseCredentials(privKeyDer, response.body, 'webex');

    if (!isCertificateValid(credentials.certChain[0], 0, Date.now(), this.logger)) {
      throw new Error('Webex certificate is not currently valid');
    }

    return credentials;
  }

  /**
   * Parses a certificate response and includes its source in diagnostic logs.
   * @param {Uint8Array} privateKeyPkcs8Der
   * @param {string} certificateChainPem
   * @param {'webex' | 'custom'} debug
   * @returns {IdentityCredentials}
   */
  private parseCredentials(
    privateKeyPkcs8Der: Uint8Array,
    certificateChainPem: string,
    debug: 'webex' | 'custom'
  ): IdentityCredentials {
    this.logger.info(`identity: ${debug}: parsing returned certificate chain`);

    return parseIdentityCredentials(
      privateKeyPkcs8Der,
      pemToUint8Arrays(certificateChainPem),
      debug
    );
  }
}

interface Identity {
  logger: any;
  webex: any;
}

export default Identity;
