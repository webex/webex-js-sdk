/*!
 * Copyright (c) 2015-2026 Cisco Systems, Inc. See LICENSE file.
 */

import 'jsdom-global/register';
import * as asn1js from 'asn1js';
import {fromByteArray, toByteArray} from 'base64-js';
import * as pkijs from 'pkijs';
import {assert} from '@webex/test-helper-chai';
import sinon from 'sinon';

import {
  generateCsr,
  isCertificateValid,
  parseIdentityCredentials,
  pemToUint8Array,
  pemToUint8Arrays,
  validatePemCertificateRoots,
  verifyIdentityCertificateChain,
  verifyIdentityCredentials,
} from '../../../src/utils';

const ONE_DAY_MS = 24 * 60 * 60 * 1000;
const ONE_HOUR_MS = 60 * 60 * 1000;
/** Fixed reference time for tests that pass `now` explicitly to `isCertificateValid`. */
const NOW = new Date('2026-10-08T12:00:00Z');

let nextSerialNumber = 1;

type SignatureHash = 'SHA-256' | 'SHA-384' | 'SHA-512';

interface IssuerSignature {
  hash: SignatureHash;
  keyType: 'ECDSA' | 'RSA';
}

function generateKeyPair(): Promise<CryptoKeyPair> {
  return crypto.subtle.generateKey({name: 'ECDSA', namedCurve: 'P-256'}, true, ['sign', 'verify']);
}

/** WebCrypto binds the hash to an RSA key, so the key has to be generated for the target hash. */
function generateRsaKeyPair(hash: SignatureHash): Promise<CryptoKeyPair> {
  return crypto.subtle.generateKey(
    {
      name: 'RSASSA-PKCS1-v1_5',
      modulusLength: 2048,
      publicExponent: new Uint8Array([1, 0, 1]),
      hash,
    },
    true,
    ['sign', 'verify']
  );
}

interface MakeCertificateOptions {
  /** Defaults to 2026-01-01, which is in the past for every test run. */
  notBefore?: Date;
  /** Defaults to 30 days from the current time. */
  notAfter?: Date;
  keyPair?: CryptoKeyPair;
  emailSan?: string;
  subjectEmail?: string;
  /** Issuer certificate and signing key; the certificate is self-signed when omitted. */
  issuer?: {certificate: pkijs.Certificate; keyPair: CryptoKeyPair};
  isCA?: boolean;
  commonName?: string;
  ekuOids?: string[] | null;
  /** Defaults to SHA-256. Must be supported by the issuer's key. */
  signatureHash?: SignatureHash;
  /** Overwrites the signed (tbsCertificate) algorithm identifier after signing. */
  signedAlgorithmOid?: string;
  /** Overwrites the outer signatureAlgorithm identifier after signing. */
  outerAlgorithmOid?: string;
}

interface TestCertificate {
  certificate: pkijs.Certificate;
  certificateDer: Uint8Array;
  keyPair: CryptoKeyPair;
}

async function makeCertificate({
  notBefore = new Date('2026-01-01T00:00:00Z'),
  notAfter = new Date(new Date().getTime() + 30 * ONE_DAY_MS),
  keyPair,
  emailSan,
  subjectEmail,
  issuer,
  isCA = false,
  commonName = 'Test',
  ekuOids = ['1.3.6.1.5.5.7.3.4'],
  signatureHash = 'SHA-256',
  signedAlgorithmOid,
  outerAlgorithmOid,
}: MakeCertificateOptions = {}): Promise<TestCertificate> {
  const certificate = new pkijs.Certificate();

  certificate.version = 2;
  certificate.serialNumber = new asn1js.Integer({value: nextSerialNumber});
  nextSerialNumber += 1;
  const subject = new pkijs.RelativeDistinguishedNames();

  subject.typesAndValues.push(
    new pkijs.AttributeTypeAndValue({
      type: '2.5.4.3',
      value: new asn1js.Utf8String({value: commonName}),
    })
  );
  if (subjectEmail) {
    subject.typesAndValues.push(
      new pkijs.AttributeTypeAndValue({
        type: '1.2.840.113549.1.9.1',
        value: new asn1js.IA5String({value: subjectEmail}),
      })
    );
  }
  certificate.issuer = issuer?.certificate.subject ?? subject;
  certificate.subject = subject;
  certificate.notBefore.value = notBefore;
  certificate.notAfter.value = notAfter;
  certificate.extensions = [];
  if (isCA) {
    certificate.extensions.push(
      new pkijs.Extension({
        extnID: '2.5.29.19',
        critical: true,
        extnValue: new pkijs.BasicConstraints({cA: true}).toSchema().toBER(false),
      })
    );
  }
  if (emailSan) {
    certificate.extensions.push(
      new pkijs.Extension({
        extnID: pkijs.id_SubjectAltName,
        extnValue: new pkijs.AltName({
          altNames: [new pkijs.GeneralName({type: 1, value: emailSan})],
        })
          .toSchema()
          .toBER(false),
      })
    );
  }
  if (ekuOids) {
    certificate.extensions.push(
      new pkijs.Extension({
        extnID: pkijs.id_ExtKeyUsage,
        extnValue: new pkijs.ExtKeyUsage({keyPurposes: ekuOids}).toSchema().toBER(false),
      })
    );
  }

  const certificateKeyPair = keyPair ?? (await generateKeyPair());

  await certificate.subjectPublicKeyInfo.importKey(certificateKeyPair.publicKey);
  await certificate.sign((issuer?.keyPair ?? certificateKeyPair).privateKey, signatureHash);
  // sign() makes both fields the same object and toSchema() reuses the TBS bytes cached by
  // sign(), so each field gets its own instance and the TBS is re-encoded to change them separately.
  if (signedAlgorithmOid) {
    certificate.signature = new pkijs.AlgorithmIdentifier({algorithmId: signedAlgorithmOid});
    certificate.tbsView = new Uint8Array(certificate.encodeTBS().toBER());
  }
  if (outerAlgorithmOid) {
    certificate.signatureAlgorithm = new pkijs.AlgorithmIdentifier({
      algorithmId: outerAlgorithmOid,
    });
  }

  return {
    certificate,
    certificateDer: new Uint8Array(certificate.toSchema().toBER(false)),
    keyPair: certificateKeyPair,
  };
}

/**
 * Builds a root -> intermediates -> leaf hierarchy valid for 30 days from the current time, so
 * chain validation against the real clock does not depend on the date the tests run.
 * @returns the leaf-first chain without the root, plus the root as DER and PEM.
 */
async function makeChain({
  emailSan,
  subjectEmail,
  intermediateCount = 1,
  forgeLeafSignature = false,
  leafEkuOids,
  leafSignature,
  leafSignedAlgorithmOid,
  leafOuterAlgorithmOid,
}: {
  /** Leaf email as an rfc822Name subject alternative name. */
  emailSan?: string;
  /** Leaf email as an emailAddress attribute in the subject. */
  subjectEmail?: string;
  intermediateCount?: number;
  forgeLeafSignature?: boolean;
  leafEkuOids?: string[] | null;
  /** Signs the leaf with a freshly generated issuer key of this type and hash. */
  leafSignature?: IssuerSignature;
  leafSignedAlgorithmOid?: string;
  leafOuterAlgorithmOid?: string;
}): Promise<{leafFirstChainDer: Uint8Array[]; rootDer: Uint8Array; rootPem: string}> {
  const leafIssuerKeyPair = leafSignature
    ? await (leafSignature.keyType === 'RSA'
        ? generateRsaKeyPair(leafSignature.hash)
        : generateKeyPair())
    : undefined;
  const root = await makeCertificate({
    isCA: true,
    commonName: 'Root',
    keyPair: intermediateCount === 0 ? leafIssuerKeyPair : undefined,
  });
  const intermediates: TestCertificate[] = [];
  let issuer = root;

  for (let i = 0; i < intermediateCount; i += 1) {
    // eslint-disable-next-line no-await-in-loop
    issuer = await makeCertificate({
      issuer,
      isCA: true,
      commonName: `Intermediate ${i + 1}`,
      keyPair: i === intermediateCount - 1 ? leafIssuerKeyPair : undefined,
    });
    intermediates.unshift(issuer);
  }

  const leafIssuer = forgeLeafSignature
    ? {certificate: issuer.certificate, keyPair: await generateKeyPair()}
    : issuer;
  const leaf = await makeCertificate({
    emailSan,
    subjectEmail,
    issuer: leafIssuer,
    commonName: 'Leaf',
    ...(leafEkuOids !== undefined ? {ekuOids: leafEkuOids} : {}),
    signatureHash: leafSignature?.hash,
    signedAlgorithmOid: leafSignedAlgorithmOid,
    outerAlgorithmOid: leafOuterAlgorithmOid,
  });

  return {
    leafFirstChainDer: [leaf, ...intermediates].map(({certificateDer}) => certificateDer),
    rootDer: root.certificateDer,
    rootPem: certificateToPem(root.certificateDer),
  };
}

function certificateToPem(certificateDer: Uint8Array): string {
  const base64 = fromByteArray(certificateDer);

  return `-----BEGIN CERTIFICATE-----\n${base64
    .match(/.{1,64}/g)
    ?.join('\n')}\n-----END CERTIFICATE-----`;
}

async function makePrivateKeyDer(keyPair: CryptoKeyPair): Promise<Uint8Array> {
  return new Uint8Array(await crypto.subtle.exportKey('pkcs8', keyPair.privateKey));
}

const P256_CURVE_OID = '1.2.840.10045.3.1.7';

/**
 * Builds a PKCS#8 EC private key by hand, for key encodings WebCrypto never exports.
 * The curve can be placed in the algorithm parameters, the inner ECPrivateKey, or both.
 */
function makeEcPkcs8({
  curveInAlgorithm,
  curveInKey,
  keyLength = 32,
}: {
  curveInAlgorithm?: string;
  curveInKey?: string;
  keyLength?: number;
}): Uint8Array {
  const ecPrivateKey = new pkijs.ECPrivateKey({
    privateKey: new asn1js.OctetString({valueHex: new Uint8Array(keyLength).fill(7)}),
    ...(curveInKey ? {namedCurve: curveInKey} : {}),
  });
  const privateKeyInfo = new pkijs.PrivateKeyInfo({
    privateKeyAlgorithm: new pkijs.AlgorithmIdentifier({
      algorithmId: '1.2.840.10045.2.1',
      ...(curveInAlgorithm
        ? {algorithmParams: new asn1js.ObjectIdentifier({value: curveInAlgorithm})}
        : {}),
    }),
    privateKey: new asn1js.OctetString({valueHex: ecPrivateKey.toSchema().toBER(false)}),
  });

  return new Uint8Array(privateKeyInfo.toSchema().toBER(false));
}

function base64UrlToBytes(value: string): Uint8Array {
  const base64 = value.replace(/-/g, '+').replace(/_/g, '/');

  return toByteArray(base64.padEnd(Math.ceil(base64.length / 4) * 4, '='));
}

describe('identity utils', () => {
  describe('isCertificateValid', () => {
    [
      {remainingMs: 23 * ONE_HOUR_MS, remaining: '23 hours', expected: false},
      {remainingMs: ONE_DAY_MS - 1000, remaining: '1 day minus 1 second', expected: false},
      {remainingMs: ONE_DAY_MS, remaining: 'exactly 1 day', expected: true},
      {remainingMs: 25 * ONE_HOUR_MS, remaining: '25 hours', expected: true},
    ].forEach(({remainingMs, remaining, expected}) => {
      it(`returns ${expected} for a 1-day threshold with ${remaining} of validity remaining`, async () => {
        const {certificateDer} = await makeCertificate({
          notAfter: new Date(NOW.getTime() + remainingMs),
        });

        assert.strictEqual(isCertificateValid(certificateDer, ONE_DAY_MS, NOW.getTime()), expected);
      });
    });

    [
      {notBeforeOffsetMs: 0, notAfterOffsetMs: ONE_HOUR_MS, period: 'starts now', expected: true},
      {
        notBeforeOffsetMs: 1000,
        notAfterOffsetMs: ONE_HOUR_MS,
        period: 'starts in 1 second',
        expected: false,
      },
      {
        notBeforeOffsetMs: -ONE_HOUR_MS,
        notAfterOffsetMs: 1000,
        period: 'ends in 1 second',
        expected: true,
      },
      {notBeforeOffsetMs: -ONE_HOUR_MS, notAfterOffsetMs: 0, period: 'ends now', expected: false},
    ].forEach(({notBeforeOffsetMs, notAfterOffsetMs, period, expected}) => {
      it(`returns ${expected} with a zero threshold when the validity period ${period}`, async () => {
        const {certificateDer} = await makeCertificate({
          notBefore: new Date(NOW.getTime() + notBeforeOffsetMs),
          notAfter: new Date(NOW.getTime() + notAfterOffsetMs),
        });

        assert.strictEqual(isCertificateValid(certificateDer, 0, NOW.getTime()), expected);
      });
    });

    it('defaults to a zero threshold', async () => {
      const {certificateDer} = await makeCertificate({
        notAfter: new Date(NOW.getTime() + ONE_HOUR_MS),
      });

      assert.isTrue(isCertificateValid(certificateDer, undefined, NOW.getTime()));
    });

    it('uses the current time when no reference time is provided', async () => {
      const currentTime = Date.now();
      const notBefore = new Date(currentTime - ONE_HOUR_MS);
      const validBeyondThreshold = await makeCertificate({
        notBefore,
        notAfter: new Date(currentTime + ONE_DAY_MS + ONE_HOUR_MS),
      });
      const expiresWithinThreshold = await makeCertificate({
        notBefore,
        notAfter: new Date(currentTime + ONE_DAY_MS - ONE_HOUR_MS),
      });

      assert.isTrue(isCertificateValid(validBeyondThreshold.certificateDer, ONE_DAY_MS));
      assert.isFalse(isCertificateValid(expiresWithinThreshold.certificateDer, ONE_DAY_MS));
    });

    it('names the certificate in the warning logged for an invalid certificate', async () => {
      const logger = {info: sinon.spy(), warn: sinon.spy()};
      const {certificateDer} = await makeCertificate({
        notAfter: new Date(NOW.getTime() - ONE_HOUR_MS),
      });

      assert.isFalse(
        isCertificateValid(certificateDer, 0, NOW.getTime(), logger, 'certChain[1] (intermediate)')
      );
      assert.calledOnceWithMatch(
        logger.warn,
        /^identity: isCertificateValid: certChain\[1\] \(intermediate\): valid=false, /
      );
    });

    it('returns false for bytes that are not valid BER', () => {
      assert.isFalse(isCertificateValid(new Uint8Array([1, 2, 3]), 0, NOW.getTime()));
    });

    it('returns false for valid BER that is not an X.509 certificate', () => {
      // A DER-encoded INTEGER parses as BER but fails pkijs certificate construction.
      assert.isFalse(isCertificateValid(new Uint8Array([0x02, 0x01, 0x05]), 0, NOW.getTime()));
    });
  });

  describe('generateCsr', () => {
    const CONTACT_ID = '5f2b0c3e-8d1a-4c7b-9e6f-2a4d8c1b3e7f';

    function parseCsr(csrBase64: string): pkijs.CertificationRequest {
      const {offset, result} = asn1js.fromBER(toByteArray(csrBase64));

      assert.notEqual(offset, -1);

      return new pkijs.CertificationRequest({schema: result});
    }

    it('creates a self-signed CSR whose only subject attribute is CN=email:<contactId>', async () => {
      const request = parseCsr((await generateCsr(CONTACT_ID)).csr);

      assert.deepEqual(
        request.subject.typesAndValues.map(({type, value}) => [type, value.valueBlock.value]),
        [['2.5.4.3', `email:${CONTACT_ID}`]]
      );
      assert.isTrue(await request.verify());
    });

    it('returns the P-256 PKCS#8 private key for the public key in the CSR', async () => {
      const {privKeyDer, csr} = await generateCsr(CONTACT_ID);
      const algorithm = {name: 'ECDSA', namedCurve: 'P-256'};
      const privateKey = await crypto.subtle.importKey('pkcs8', privKeyDer, algorithm, false, [
        'sign',
      ]);
      const publicKey = await crypto.subtle.importKey(
        'spki',
        parseCsr(csr).subjectPublicKeyInfo.toSchema().toBER(false),
        algorithm,
        false,
        ['verify']
      );
      const data = new Uint8Array([1, 2, 3]);
      const signature = await crypto.subtle.sign(
        {name: 'ECDSA', hash: 'SHA-256'},
        privateKey,
        data
      );

      assert.isTrue(
        await crypto.subtle.verify({name: 'ECDSA', hash: 'SHA-256'}, publicKey, signature, data)
      );
    });

    it('returns the CSR as PEM with the base64 body wrapped at 64 characters', async () => {
      const {csr, csrPem} = await generateCsr(CONTACT_ID);
      const lines = csrPem.split('\n');
      const bodyLines = lines.slice(1, -1);

      assert.equal(lines[0], '-----BEGIN CERTIFICATE REQUEST-----');
      assert.equal(lines[lines.length - 1], '-----END CERTIFICATE REQUEST-----');
      assert.isTrue(bodyLines.slice(0, -1).every((line) => line.length === 64));
      assert.isAtMost(bodyLines[bodyLines.length - 1].length, 64);
      assert.equal(bodyLines.join(''), csr);
    });

    it('does not require a global Buffer', async () => {
      const previousBuffer = (globalThis as any).Buffer;

      (globalThis as any).Buffer = undefined;

      try {
        const {csr} = await generateCsr(CONTACT_ID);

        assert.isTrue(await parseCsr(csr).verify());
      } finally {
        (globalThis as any).Buffer = previousBuffer;
      }
    });
  });

  describe('pemToUint8Array', () => {
    it('decodes one PEM certificate block to DER bytes', () => {
      const pem = '-----BEGIN CERTIFICATE-----\nQU\nJD\n-----END CERTIFICATE-----';

      assert.deepEqual(Array.from(pemToUint8Array(pem)), [65, 66, 67]);
    });

    it('decodes a PEM block that uses CRLF line endings', () => {
      const pem = '-----BEGIN CERTIFICATE-----\r\nQUJD\r\n-----END CERTIFICATE-----';

      assert.deepEqual(Array.from(pemToUint8Array(pem)), [65, 66, 67]);
    });

    it('ignores tabs and spaces surrounding base64 lines', () => {
      const pem = '-----BEGIN CERTIFICATE-----\n QUJD \t\n-----END CERTIFICATE-----';

      assert.deepEqual(Array.from(pemToUint8Array(pem)), [65, 66, 67]);
    });
  });

  describe('pemToUint8Arrays', () => {
    const toArrays = (pem: string) =>
      pemToUint8Arrays(pem).map((certificate) => Array.from(certificate));

    it('decodes a single-certificate chain', () => {
      assert.deepEqual(toArrays('-----BEGIN CERTIFICATE-----\nQUJD\n-----END CERTIFICATE-----'), [
        [65, 66, 67],
      ]);
    });

    it('decodes each certificate in a concatenated PEM chain in order', () => {
      const pem = [
        '-----BEGIN CERTIFICATE-----\nQUJD\n-----END CERTIFICATE-----',
        '-----BEGIN CERTIFICATE-----\nREVG\n-----END CERTIFICATE-----',
      ].join('\n');

      assert.deepEqual(toArrays(pem), [
        [65, 66, 67],
        [68, 69, 70],
      ]);
    });

    it('returns an empty chain when the response has no certificate blocks', () => {
      assert.deepEqual(toArrays('no certificates'), []);
    });

    it('splits adjacent certificate blocks that are not newline-separated', () => {
      const pem =
        '-----BEGIN CERTIFICATE-----\nQUJD\n-----END CERTIFICATE----------BEGIN CERTIFICATE-----\nREVG\n-----END CERTIFICATE-----';

      assert.deepEqual(toArrays(pem), [
        [65, 66, 67],
        [68, 69, 70],
      ]);
    });

    it('ignores PEM blocks that are not certificates', () => {
      const pem = [
        '-----BEGIN PRIVATE KEY-----\nREVG\n-----END PRIVATE KEY-----',
        '-----BEGIN CERTIFICATE-----\nQUJD\n-----END CERTIFICATE-----',
      ].join('\n');

      assert.deepEqual(toArrays(pem), [[65, 66, 67]]);
    });
  });

  describe('validatePemCertificateRoots', () => {
    it('returns no roots for an empty string', () => {
      assert.deepEqual(validatePemCertificateRoots(''), []);
    });

    it('returns the DER encoding of each concatenated CA certificate in order', async () => {
      const firstRoot = await makeCertificate({isCA: true, commonName: 'Root 1'});
      const secondRoot = await makeCertificate({isCA: true, commonName: 'Root 2'});
      const pem = [firstRoot, secondRoot]
        .map(({certificateDer}) => certificateToPem(certificateDer))
        .join('\n');

      assert.deepEqual(
        validatePemCertificateRoots(pem).map((certificateDer) => Array.from(certificateDer)),
        [Array.from(firstRoot.certificateDer), Array.from(secondRoot.certificateDer)]
      );
    });

    [
      {
        input: 'text without PEM blocks',
        makePem: () => 'not a certificate',
        error: /^Customer trust roots contain no PEM certificate blocks; expected one or more/,
      },
      {
        input: 'a CA certificate followed by other text',
        makePem: (caPem: string) => `${caPem}\ntrailing text`,
        error:
          /^Customer trust roots contain unexpected content outside the PEM certificate blocks, or a malformed block$/,
      },
      {
        input: 'a certificate block that is not valid DER',
        makePem: () => '-----BEGIN CERTIFICATE-----\nAQID\n-----END CERTIFICATE-----',
        error: /^Customer trust root is not a valid X\.509 certificate$/,
      },
      {
        input: 'a certificate that is not a CA',
        makePem: (_caPem: string, leafPem: string) => leafPem,
        error: /^Customer trust root must be a CA certificate$/,
      },
    ].forEach(({input, makePem, error}) => {
      it(`rejects ${input}`, async () => {
        const caPem = certificateToPem((await makeCertificate({isCA: true})).certificateDer);
        const leafPem = certificateToPem((await makeCertificate()).certificateDer);

        assert.throws(() => validatePemCertificateRoots(makePem(caPem, leafPem)), error);
      });
    });
  });

  describe('parseIdentityCredentials', () => {
    it('extracts the raw P-256 private key from an exported PKCS#8 key', async () => {
      const keyPair = await generateKeyPair();
      const {d} = await crypto.subtle.exportKey('jwk', keyPair.privateKey);
      const credentials = parseIdentityCredentials(
        await makePrivateKeyDer(keyPair),
        [new Uint8Array([1])],
        'webex'
      );

      assert.deepEqual(Array.from(credentials.privateKey), Array.from(base64UrlToBytes(d!)));
    });

    it('returns the certificate chain unchanged', async () => {
      const certChain = [new Uint8Array([1, 2, 3]), new Uint8Array([4, 5, 6])];
      const credentials = parseIdentityCredentials(
        await makePrivateKeyDer(await generateKeyPair()),
        certChain,
        'webex'
      );

      assert.deepEqual(credentials.certChain, [
        new Uint8Array([1, 2, 3]),
        new Uint8Array([4, 5, 6]),
      ]);
    });

    [
      {chain: 'an empty chain', certChain: [], source: 'webex' as const},
      {chain: 'an empty chain', certChain: [], source: 'custom' as const},
      {
        chain: 'a chain with an empty certificate',
        certChain: [new Uint8Array([1]), new Uint8Array()],
        source: 'webex' as const,
      },
      {
        chain: 'a chain with an empty certificate',
        certChain: [new Uint8Array([1]), new Uint8Array()],
        source: 'custom' as const,
      },
    ].forEach(({chain, certChain, source}) => {
      it(`rejects ${chain} from the ${source} source`, () => {
        const responseSource =
          source === 'webex' ? 'Certificate authority' : 'Customer certificate provider';

        assert.throws(
          () => parseIdentityCredentials(new Uint8Array(100), certChain, source),
          `${responseSource} response did not contain a certificate chain (${source})`
        );
      });
    });

    [
      {key: 'bytes that are not BER', makeKeyDer: async () => new Uint8Array([1, 2, 3])},
      {
        key: 'valid BER that is not a PKCS#8 key',
        makeKeyDer: async () => new Uint8Array([0x02, 0x01, 0x05]),
      },
      {
        key: 'a P-384 key',
        makeKeyDer: async () =>
          makePrivateKeyDer(
            await crypto.subtle.generateKey({name: 'ECDSA', namedCurve: 'P-384'}, true, ['sign'])
          ),
      },
      {
        key: 'an Ed25519 key',
        makeKeyDer: async () =>
          makePrivateKeyDer(
            (await crypto.subtle.generateKey({name: 'Ed25519'}, true, ['sign'])) as CryptoKeyPair
          ),
      },
      {
        key: 'a 32-byte key on the secp256k1 curve',
        makeKeyDer: async () => makeEcPkcs8({curveInAlgorithm: '1.3.132.0.10'}),
      },
      {
        key: 'a P-256 key whose curve is only in the inner EC key',
        makeKeyDer: async () => makeEcPkcs8({curveInKey: P256_CURVE_OID}),
      },
      {
        key: 'a P-256 key with a 31-byte private value',
        makeKeyDer: async () => makeEcPkcs8({curveInAlgorithm: P256_CURVE_OID, keyLength: 31}),
      },
    ].forEach(({key, makeKeyDer}) => {
      it(`rejects ${key} as the private key`, async () => {
        const keyDer = await makeKeyDer();

        assert.throws(
          () => parseIdentityCredentials(keyDer, [new Uint8Array([1])], 'custom'),
          /^Private key must be an EC P-256 key \(custom\)$/
        );
      });
    });
  });

  describe('verifyIdentityCredentials', () => {
    it('accepts a private key matching the leaf certificate', async () => {
      const keyPair = await generateKeyPair();
      const {certificateDer} = await makeCertificate({keyPair});

      assert.isUndefined(
        await verifyIdentityCredentials(await makePrivateKeyDer(keyPair), certificateDer)
      );
    });

    it('rejects a private key that does not match the leaf certificate', async () => {
      const {certificateDer} = await makeCertificate({keyPair: await generateKeyPair()});

      await assert.isRejected(
        verifyIdentityCredentials(await makePrivateKeyDer(await generateKeyPair()), certificateDer),
        /^Private key does not match the leaf certificate$/
      );
    });

    it('rejects a leaf certificate that is not valid DER', async () => {
      await assert.isRejected(
        verifyIdentityCredentials(
          await makePrivateKeyDer(await generateKeyPair()),
          new Uint8Array([1, 2, 3])
        ),
        /^Leaf certificate is not valid DER$/
      );
    });
  });

  describe('verifyIdentityCertificateChain', () => {
    const USER_EMAIL = 'user@example.com';

    [
      {keyType: 'RSA', hash: 'SHA-256'},
      {keyType: 'RSA', hash: 'SHA-384'},
      {keyType: 'RSA', hash: 'SHA-512'},
      {keyType: 'ECDSA', hash: 'SHA-256'},
      {keyType: 'ECDSA', hash: 'SHA-384'},
      {keyType: 'ECDSA', hash: 'SHA-512'},
    ].forEach((leafSignature: IssuerSignature) => {
      it(`accepts a leaf signed with ${leafSignature.keyType} and ${leafSignature.hash}`, async () => {
        const {leafFirstChainDer, rootPem} = await makeChain({
          emailSan: USER_EMAIL,
          leafSignature,
        });

        assert.isUndefined(
          await verifyIdentityCertificateChain(leafFirstChainDer, rootPem, USER_EMAIL)
        );
      });
    });

    [
      {ekuOids: ['1.3.6.1.5.5.7.3.4'], name: 'Email Protection'},
      {ekuOids: ['1.3.6.1.4.1.9.21.6.1'], name: 'Webex Zero-Trust Identity'},
      {
        ekuOids: ['1.3.6.1.5.5.7.3.4', '1.3.6.1.4.1.9.21.6.1'],
        name: 'both accepted',
      },
    ].forEach(({ekuOids, name}) => {
      it(`accepts a leaf with ${name} EKU`, async () => {
        const {leafFirstChainDer, rootPem} = await makeChain({
          emailSan: USER_EMAIL,
          leafEkuOids: ekuOids,
        });

        assert.isUndefined(
          await verifyIdentityCertificateChain(leafFirstChainDer, rootPem, USER_EMAIL)
        );
      });
    });

    [
      {ekuOids: null, name: 'without an EKU extension'},
      {ekuOids: ['1.3.6.1.5.5.7.3.1'], name: 'with only serverAuth EKU'},
    ].forEach(({ekuOids, name}) => {
      it(`rejects a leaf ${name}`, async () => {
        const {leafFirstChainDer, rootPem} = await makeChain({
          emailSan: USER_EMAIL,
          leafEkuOids: ekuOids,
        });

        await assert.isRejected(
          verifyIdentityCertificateChain(leafFirstChainDer, rootPem, USER_EMAIL),
          /^Customer certificate EKU does not allow identity use$/
        );
      });
    });

    [
      {
        name: 'both signature algorithm fields',
        fields: {
          leafSignedAlgorithmOid: '1.2.840.113549.1.1.5',
          leafOuterAlgorithmOid: '1.2.840.113549.1.1.5',
        },
      },
      {
        name: 'the signed signature algorithm field only',
        fields: {leafSignedAlgorithmOid: '1.2.840.113549.1.1.5'},
      },
      {
        name: 'the outer signature algorithm field only',
        fields: {leafOuterAlgorithmOid: '1.2.840.113549.1.1.5'},
      },
    ].forEach(({name, fields}) => {
      it(`rejects a leaf with an unsupported algorithm in ${name}`, async () => {
        const {leafFirstChainDer, rootPem} = await makeChain({emailSan: USER_EMAIL, ...fields});

        await assert.isRejected(
          verifyIdentityCertificateChain(leafFirstChainDer, rootPem, USER_EMAIL),
          /^Customer certificate signature algorithm is not supported$/
        );
      });
    });

    [
      {leafEmail: {}, identity: 'no email'},
      {leafEmail: {emailSan: 'other@example.com'}, identity: "another user's email SAN"},
      {leafEmail: {subjectEmail: 'other@example.com'}, identity: "another user's subject email"},
    ].forEach(({leafEmail, identity}) => {
      it(`rejects an otherwise valid chain whose leaf has ${identity}`, async () => {
        const {leafFirstChainDer, rootPem} = await makeChain(leafEmail);

        await assert.isRejected(
          verifyIdentityCertificateChain(leafFirstChainDer, rootPem, USER_EMAIL),
          /^Customer certificate identity does not match the current user email$/
        );
      });
    });

    [
      {location: 'emailSan', certificateEmail: 'user@example.com', userEmail: 'user@example.com'},
      {
        location: 'subjectEmail',
        certificateEmail: 'user@example.com',
        userEmail: 'user@example.com',
      },
      {location: 'emailSan', certificateEmail: 'John.Doe@corp.com', userEmail: 'john.doe@corp.com'},
      {
        location: 'subjectEmail',
        certificateEmail: 'John.Doe@corp.com',
        userEmail: 'john.doe@corp.com',
      },
      {location: 'emailSan', certificateEmail: 'john.doe@corp.com', userEmail: 'John.Doe@CORP.com'},
      {
        location: 'subjectEmail',
        certificateEmail: 'john.doe@corp.com',
        userEmail: 'John.Doe@CORP.com',
      },
    ].forEach(({location, certificateEmail, userEmail}) => {
      it(`accepts a leaf with ${location} ${certificateEmail} for user ${userEmail}`, async () => {
        const {leafFirstChainDer, rootPem} = await makeChain({[location]: certificateEmail});

        assert.isUndefined(
          await verifyIdentityCertificateChain(leafFirstChainDer, rootPem, userEmail)
        );
      });
    });

    [
      {intermediateCount: 1, includeRoot: false},
      {intermediateCount: 2, includeRoot: false},
      {intermediateCount: 1, includeRoot: true},
    ].forEach(({intermediateCount, includeRoot}) => {
      it(`accepts a leaf-first chain with ${intermediateCount} intermediate(s) ${
        includeRoot ? 'and the root appended' : 'and no root'
      } that leads to a trusted root`, async () => {
        const {leafFirstChainDer, rootDer, rootPem} = await makeChain({
          emailSan: USER_EMAIL,
          intermediateCount,
        });
        const chainDer = includeRoot ? [...leafFirstChainDer, rootDer] : leafFirstChainDer;

        assert.isUndefined(await verifyIdentityCertificateChain(chainDer, rootPem, USER_EMAIL));
      });
    });

    it('rejects a leaf certificate whose signature is not from the supplied intermediate', async () => {
      const {leafFirstChainDer, rootPem} = await makeChain({
        emailSan: USER_EMAIL,
        forgeLeafSignature: true,
      });

      await assert.isRejected(
        verifyIdentityCertificateChain(leafFirstChainDer, rootPem, USER_EMAIL),
        /^Customer certificate chain validation failed: No valid certificate paths found$/
      );
    });

    it('rejects a chain that leads to a root that is not trusted', async () => {
      const {leafFirstChainDer} = await makeChain({emailSan: USER_EMAIL});
      const {rootPem: otherRootPem} = await makeChain({emailSan: USER_EMAIL});

      await assert.isRejected(
        verifyIdentityCertificateChain(leafFirstChainDer, otherRootPem, USER_EMAIL),
        /^Customer certificate chain validation failed: No valid certificate paths found$/
      );
    });

    it('rejects a valid chain when no trust roots are configured', async () => {
      const {leafFirstChainDer} = await makeChain({emailSan: USER_EMAIL});

      await assert.isRejected(
        verifyIdentityCertificateChain(leafFirstChainDer, '', USER_EMAIL),
        /^Customer trust roots must be configured to validate customer certificates$/
      );
    });

    it('rejects a chain containing a certificate that is not valid DER', async () => {
      const {leafFirstChainDer, rootPem} = await makeChain({emailSan: USER_EMAIL});

      await assert.isRejected(
        verifyIdentityCertificateChain(
          [leafFirstChainDer[0], new Uint8Array([1, 2, 3])],
          rootPem,
          USER_EMAIL
        ),
        /^Customer certificate chain contains invalid DER$/
      );
    });
  });
});
