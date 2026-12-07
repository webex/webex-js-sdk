/*!
 * Copyright (c) 2015-2026 Cisco Systems, Inc. See LICENSE file.
 */

import * as pkijs from 'pkijs';
import * as asn1js from 'asn1js';
import {fromByteArray, toByteArray} from 'base64-js';

import {
  CSR_SIGNATURE_HASH_ALGORITHM,
  CUSTOMER_CERTIFICATE_SIGNATURE_ALGORITHM_OIDS,
  ECDSA_P256_KEY_ALGORITHM,
  ECDSA_SHA256_SIGN_ALGORITHM,
  GENERAL_NAME_TYPE_RFC822_NAME,
  OID_BASIC_CONSTRAINTS,
  OID_COMMON_NAME,
  OID_EKU_EMAIL_PROTECTION,
  OID_EKU_WEBEX_ZERO_TRUST_IDENTITY,
  OID_EMAIL_ADDRESS,
  OID_EXTENDED_KEY_USAGE,
  OID_P256_CURVE,
  OID_SUBJECT_ALT_NAME,
  RAW_EC_P256_KEY_LENGTH,
} from './constants';
import type {CertSigningRequest, IdentityCredentials} from './types';

export const CERTIFICATE_RENEWAL_WINDOW_MS = 24 * 60 * 60 * 1000;

const CERTIFICATE_PEM_BLOCK_REGEX = /-----BEGIN CERTIFICATE-----[\s\S]*?-----END CERTIFICATE-----/g;

export type CertificateLogger = {
  info: (...args: unknown[]) => void;
  warn: (...args: unknown[]) => void;
};

/**
 * Returns whether an X.509 certificate is valid now and remains valid beyond the given threshold.
 * When a logger is provided, the validity window and the comparison details are logged.
 * @param {Uint8Array} certificateDer
 * @param {number} [minimumRemainingValidityMs]
 * @param {number} [now]
 * @param {CertificateLogger} [logger]
 * @param {string} [label] - names the certificate in log messages, e.g. its position in a chain
 * @returns {boolean}
 */
export function isCertificateValid(
  certificateDer: Uint8Array,
  minimumRemainingValidityMs = 0,
  now = Date.now(),
  logger: CertificateLogger | undefined = undefined,
  label = 'certificate'
): boolean {
  try {
    const {offset, result} = asn1js.fromBER(certificateDer);

    if (offset === -1) {
      logger?.warn(`identity: isCertificateValid: failed to parse ${label} DER (BER offset -1)`);

      return false;
    }

    const certificate = new pkijs.Certificate({schema: result});

    const notBefore = certificate.notBefore.value.getTime();
    const notAfter = certificate.notAfter.value.getTime();

    const isNotYetValid = notBefore > now;
    const isExpired = notAfter <= now;
    const remainingValidityMs = notAfter - now;
    const isRemainingValidityTooShort = remainingValidityMs < minimumRemainingValidityMs;
    const isValid = !isNotYetValid && !isExpired && !isRemainingValidityTooShort;

    const details = [
      `valid=${isValid}`,
      `now=${new Date(now).toISOString()} (${now})`,
      `notBefore=${new Date(notBefore).toISOString()} (${notBefore})`,
      `notAfter=${new Date(notAfter).toISOString()} (${notAfter})`,
      `remainingValidityMs=${remainingValidityMs}`,
      `minimumRemainingValidityMs=${minimumRemainingValidityMs}`,
      `notYetValid=${isNotYetValid}`,
      `expired=${isExpired}`,
      `remainingValidityTooShort=${isRemainingValidityTooShort}`,
    ].join(', ');

    if (!isValid) {
      logger?.warn(`identity: isCertificateValid: ${label}: ${details}`);
    }

    return isValid;
  } catch (error) {
    logger?.warn(`identity: isCertificateValid: failed to parse ${label}: ${error}`);

    return false;
  }
}

/**
 * Generates an EC P-256 key pair and a matching PKCS#10 CSR (subject CN = "email:<contactId>").
 * @param {string} contactId
 * @returns {Promise<CertSigningRequest>}
 */
export async function generateCsr(contactId: string): Promise<CertSigningRequest> {
  const keyPair = await crypto.subtle.generateKey(ECDSA_P256_KEY_ALGORITHM, true, [
    'sign',
    'verify',
  ]);

  const privKeyDer = await crypto.subtle.exportKey('pkcs8', keyPair.privateKey);
  const pkcs10 = new pkijs.CertificationRequest();

  pkcs10.subject.typesAndValues.push(
    new pkijs.AttributeTypeAndValue({
      type: OID_COMMON_NAME,
      value: new asn1js.Utf8String({value: `email:${contactId}`}),
    })
  );

  await pkcs10.subjectPublicKeyInfo.importKey(keyPair.publicKey);
  await pkcs10.sign(keyPair.privateKey, CSR_SIGNATURE_HASH_ALGORITHM);

  const csrDer = new Uint8Array(pkcs10.toSchema().toBER(false));
  const csrBase64 = fromByteArray(csrDer);
  const csrPem = `-----BEGIN CERTIFICATE REQUEST-----\n${csrBase64
    .match(/.{1,64}/g)
    ?.join('\n')}\n-----END CERTIFICATE REQUEST-----`;

  return {privKeyDer: new Uint8Array(privKeyDer), csr: csrBase64, csrPem};
}

/**
 * Converts one PEM certificate block to DER bytes.
 * @param {string} pem
 * @returns {Uint8Array}
 */
export function pemToUint8Array(pem: string): Uint8Array {
  const contents = pem.replace(/-----(BEGIN|END) CERTIFICATE-----/g, '').replace(/\s+/g, '');

  return toByteArray(contents);
}

/**
 * Converts concatenated PEM certificates to DER byte arrays.
 * @param {string} pemString
 * @returns {Uint8Array[]}
 */
export function pemToUint8Arrays(pemString: string): Uint8Array[] {
  const matches = pemString.match(CERTIFICATE_PEM_BLOCK_REGEX) ?? [];

  return matches.map(pemToUint8Array);
}

/**
 * Validates concatenated PEM CA certificates and returns their DER encodings.
 * @param {string} pemString
 * @returns {Uint8Array[]}
 */
export function validatePemCertificateRoots(pemString: string): Uint8Array[] {
  if (pemString === '') {
    return [];
  }

  const pemBlocks = pemString.match(CERTIFICATE_PEM_BLOCK_REGEX) ?? [];
  const remainder = pemString.replace(CERTIFICATE_PEM_BLOCK_REGEX, '');

  if (pemBlocks.length === 0) {
    throw new Error(
      'Customer trust roots contain no PEM certificate blocks; expected one or more "-----BEGIN CERTIFICATE-----" / "-----END CERTIFICATE-----" blocks'
    );
  }

  if (remainder.trim() !== '') {
    throw new Error(
      'Customer trust roots contain unexpected content outside the PEM certificate blocks, or a malformed block'
    );
  }

  return pemBlocks.map((pemBlock) => {
    const [certificateDer] = pemToUint8Arrays(pemBlock);
    const {offset, result} = asn1js.fromBER(certificateDer);

    if (offset === -1) {
      throw new Error('Customer trust root is not a valid X.509 certificate');
    }

    const certificate = new pkijs.Certificate({schema: result});
    const basicConstraints = certificate.extensions?.find(
      (extension) => extension.extnID === OID_BASIC_CONSTRAINTS
    )?.parsedValue as pkijs.BasicConstraints | undefined;

    if (!basicConstraints?.cA) {
      throw new Error('Customer trust root must be a CA certificate');
    }

    return certificateDer;
  });
}

/**
 * Verifies the customer certificate chain and that the leaf represents the requested user.
 * The leaf must include an accepted identity EKU and use an RSA or ECDSA signature with SHA-256,
 * SHA-384, or SHA-512.
 * @param {Uint8Array[]} certificateChainDer
 * @param {string} rootsPem
 * @param {string} email
 * @returns {Promise<void>}
 */
export async function verifyIdentityCertificateChain(
  certificateChainDer: Uint8Array[],
  rootsPem: string,
  email: string
): Promise<void> {
  const certificates = certificateChainDer.map((certificateDer) => {
    const {offset, result} = asn1js.fromBER(certificateDer);

    if (offset === -1) {
      throw new Error('Customer certificate chain contains invalid DER');
    }

    return new pkijs.Certificate({schema: result});
  });
  const [leafCertificate] = certificates;
  const extendedKeyUsage = leafCertificate.extensions?.find(
    (extension) => extension.extnID === OID_EXTENDED_KEY_USAGE
  )?.parsedValue as pkijs.ExtKeyUsage | undefined;

  if (
    !extendedKeyUsage?.keyPurposes.some(
      (oid) => oid === OID_EKU_EMAIL_PROTECTION || oid === OID_EKU_WEBEX_ZERO_TRUST_IDENTITY
    )
  ) {
    throw new Error('Customer certificate EKU does not allow identity use');
  }

  if (
    !CUSTOMER_CERTIFICATE_SIGNATURE_ALGORITHM_OIDS.has(leafCertificate.signature.algorithmId) ||
    !CUSTOMER_CERTIFICATE_SIGNATURE_ALGORITHM_OIDS.has(
      leafCertificate.signatureAlgorithm.algorithmId
    )
  ) {
    throw new Error('Customer certificate signature algorithm is not supported');
  }

  const normalizedEmail = email.toLowerCase();
  const hasEmailAddress = leafCertificate.subject.typesAndValues.some(
    ({type, value}) =>
      type === OID_EMAIL_ADDRESS &&
      typeof value.valueBlock.value === 'string' &&
      value.valueBlock.value.toLowerCase() === normalizedEmail
  );
  const subjectAlternativeName = leafCertificate.extensions?.find(
    (extension) => extension.extnID === OID_SUBJECT_ALT_NAME
  )?.parsedValue as pkijs.AltName | undefined;
  const hasEmailSan = subjectAlternativeName?.altNames.some(
    (name) =>
      name.type === GENERAL_NAME_TYPE_RFC822_NAME && name.value.toLowerCase() === normalizedEmail
  );

  if (!hasEmailAddress && !hasEmailSan) {
    throw new Error('Customer certificate identity does not match the current user email');
  }

  const trustedCerts = validatePemCertificateRoots(rootsPem).map((certificateDer) => {
    const {result} = asn1js.fromBER(certificateDer);

    return new pkijs.Certificate({schema: result});
  });

  if (trustedCerts.length === 0) {
    throw new Error('Customer trust roots must be configured to validate customer certificates');
  }

  const validation = await new pkijs.CertificateChainValidationEngine({
    certs: certificates.slice().reverse(),
    trustedCerts,
    checkDate: new Date(),
  }).verify();

  if (!validation.result) {
    throw new Error(`Customer certificate chain validation failed: ${validation.resultMessage}`);
  }
}

/**
 * Extracts the raw private scalar from a PKCS#8-encoded EC P-256 private key.
 * @param {Uint8Array} privateKeyPkcs8Der
 * @returns {Uint8Array | undefined} the 32-byte key, or undefined if the input is not a P-256 key
 */
function extractRawP256PrivateKey(privateKeyPkcs8Der: Uint8Array): Uint8Array | undefined {
  try {
    // Malformed input makes pkijs throw, which is handled below.
    const {result} = asn1js.fromBER(privateKeyPkcs8Der);
    // pkijs parses the inner ECPrivateKey only for id-ecPublicKey with a named curve in the
    // algorithm parameters (as RFC 5915 requires), and copies that curve to namedCurve.
    const {parsedKey} = new pkijs.PrivateKeyInfo({schema: result});

    if (!(parsedKey instanceof pkijs.ECPrivateKey) || parsedKey.namedCurve !== OID_P256_CURVE) {
      return undefined;
    }

    const privateKey = new Uint8Array(parsedKey.privateKey.valueBlock.valueHexView);

    return privateKey.length === RAW_EC_P256_KEY_LENGTH ? privateKey : undefined;
  } catch (_error) {
    return undefined;
  }
}

/**
 * Builds meeting credentials from a PKCS#8 P-256 key and a leaf-first certificate chain.
 * @param {Uint8Array} privateKeyPkcs8Der
 * @param {Uint8Array[]} certChain
 * @returns {IdentityCredentials}
 */
export function parseIdentityCredentials(
  privateKeyPkcs8Der: Uint8Array,
  certChain: Uint8Array[],
  debug: 'webex' | 'custom'
): IdentityCredentials {
  if (certChain.length === 0 || certChain.some((certificate) => certificate.length === 0)) {
    const responseSource =
      debug === 'webex' ? 'Certificate authority' : 'Customer certificate provider';

    throw new Error(`${responseSource} response did not contain a certificate chain (${debug})`);
  }

  const privateKey = extractRawP256PrivateKey(privateKeyPkcs8Der);

  if (!privateKey) {
    throw new Error(`Private key must be an EC P-256 key (${debug})`);
  }

  return {privateKey, certChain};
}

/**
 * Checks that an SDK-generated P-256 private key matches the leaf certificate.
 * @param {Uint8Array} privateKeyPkcs8Der
 * @param {Uint8Array} leafCertificateDer
 * @returns {Promise<void>}
 */
export async function verifyIdentityCredentials(
  privateKeyPkcs8Der: Uint8Array,
  leafCertificateDer: Uint8Array
): Promise<void> {
  const privateKey = await crypto.subtle.importKey(
    'pkcs8',
    privateKeyPkcs8Der.slice().buffer as ArrayBuffer,
    ECDSA_P256_KEY_ALGORITHM,
    false,
    ['sign']
  );

  const {offset, result} = asn1js.fromBER(leafCertificateDer);

  if (offset === -1) {
    throw new Error('Leaf certificate is not valid DER');
  }

  const leafCertificate = new pkijs.Certificate({schema: result});
  const publicKeyDer = leafCertificate.subjectPublicKeyInfo.toSchema().toBER(false);
  const publicKey = await crypto.subtle.importKey(
    'spki',
    publicKeyDer,
    ECDSA_P256_KEY_ALGORITHM,
    false,
    ['verify']
  );
  const challenge = crypto.getRandomValues(new Uint8Array(32));
  const signature = await crypto.subtle.sign(ECDSA_SHA256_SIGN_ALGORITHM, privateKey, challenge);
  const keyMatchesCertificate = await crypto.subtle.verify(
    ECDSA_SHA256_SIGN_ALGORITHM,
    publicKey,
    signature,
    challenge
  );

  if (!keyMatchesCertificate) {
    throw new Error('Private key does not match the leaf certificate');
  }
}
