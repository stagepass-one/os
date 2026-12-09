/**
 * Throwaway self-signed X.509 certs for unit tests (node:crypto only).
 * Never talks to the System keychain. Private keys stay in memory.
 */
import { createSign, generateKeyPairSync, randomBytes, X509Certificate } from 'node:crypto';

function encodeLength(len) {
  if (len < 0x80) return Buffer.from([len]);
  if (len <= 0xff) return Buffer.from([0x81, len]);
  if (len <= 0xffff) return Buffer.from([0x82, (len >> 8) & 0xff, len & 0xff]);
  throw new Error('DER length too large');
}

function tlv(tag, content) {
  const body = Buffer.isBuffer(content) ? content : Buffer.concat(content);
  return Buffer.concat([Buffer.from([tag]), encodeLength(body.length), body]);
}

const SEQUENCE = (c) => tlv(0x30, c);
const SET = (c) => tlv(0x31, c);
const INTEGER = (buf) => tlv(0x02, buf);
const OID = (bytes) => tlv(0x06, bytes);
const UTF8 = (s) => tlv(0x0c, Buffer.from(s, 'utf8'));
/** BIT STRING, unused-bits = 0 (octet-aligned RSA signatures). */
const BITSTRING = (buf) => tlv(0x03, Buffer.concat([Buffer.from([0x00]), buf]));
const OCTETSTRING = (buf) => tlv(0x04, buf);
const BOOL = (v) => tlv(0x01, Buffer.from([v ? 0xff : 0x00]));
const CONTEXT = (n, buf) => tlv(0xa0 | n, buf);

/**
 * DER INTEGER for a non-negative value (X.509 serial, version, ECDSA r/s).
 * Minimal encoding: strip redundant leading 0x00; prepend 0x00 only when the
 * high bit of the remaining value is set. Empty / all-zero → a single 0x00.
 * Non-minimal leading zeros are ERR_OSSL_ASN1_ILLEGAL_PADDING on OpenSSL 3.
 *
 * @param {Buffer|Uint8Array|number[]} [bytes]
 * @returns {Buffer} complete INTEGER TLV
 */
export function encodeDerInteger(bytes) {
  let buf = Buffer.from(bytes ?? []);
  if (buf.length === 0) {
    return INTEGER(Buffer.from([0x00]));
  }
  let start = 0;
  while (
    start < buf.length - 1 &&
    buf[start] === 0x00 &&
    (buf[start + 1] & 0x80) === 0
  ) {
    start += 1;
  }
  buf = buf.subarray(start);
  if (buf[0] & 0x80) {
    buf = Buffer.concat([Buffer.from([0x00]), buf]);
  }
  return INTEGER(buf);
}

// 1.2.840.113549.1.1.11 sha256WithRSAEncryption
const OID_SHA256_RSA = Buffer.from([0x2a, 0x86, 0x48, 0x86, 0xf7, 0x0d, 0x01, 0x01, 0x0b]);
const OID_CN = Buffer.from([0x55, 0x04, 0x03]); // 2.5.4.3
const OID_SAN = Buffer.from([0x55, 0x1d, 0x11]); // 2.5.29.17
const OID_BC = Buffer.from([0x55, 0x1d, 0x13]); // 2.5.29.19

function algorithmIdentifier() {
  return SEQUENCE([OID(OID_SHA256_RSA), Buffer.from([0x05, 0x00])]);
}

function nameCn(cn) {
  return SEQUENCE([SET([SEQUENCE([OID(OID_CN), UTF8(cn)])])]);
}

function encodeTime(date) {
  const y = date.getUTCFullYear();
  const mm = String(date.getUTCMonth() + 1).padStart(2, '0');
  const dd = String(date.getUTCDate()).padStart(2, '0');
  const hh = String(date.getUTCHours()).padStart(2, '0');
  const mi = String(date.getUTCMinutes()).padStart(2, '0');
  const ss = String(date.getUTCSeconds()).padStart(2, '0');
  if (y >= 1950 && y <= 2049) {
    return tlv(0x17, Buffer.from(`${String(y).slice(-2)}${mm}${dd}${hh}${mi}${ss}Z`));
  }
  return tlv(0x18, Buffer.from(`${String(y).padStart(4, '0')}${mm}${dd}${hh}${mi}${ss}Z`));
}

function extension(oid, critical, value) {
  const parts = [OID(oid)];
  if (critical) parts.push(BOOL(true));
  parts.push(OCTETSTRING(value));
  return SEQUENCE(parts);
}

function sanExtension(dnsNames) {
  const names = dnsNames.map((d) => tlv(0x82, Buffer.from(String(d), 'ascii')));
  return extension(OID_SAN, false, SEQUENCE(names));
}

function basicConstraintsExtension(isCa) {
  return extension(OID_BC, true, isCa ? SEQUENCE([BOOL(true)]) : SEQUENCE([]));
}

function toPem(der) {
  const b64 = der.toString('base64');
  const lines = b64.match(/.{1,64}/g) || [];
  return `-----BEGIN CERTIFICATE-----\n${lines.join('\n')}\n-----END CERTIFICATE-----\n`;
}

/**
 * Build a self-signed RSA certificate.
 *
 * @param {object} [opts]
 * @param {string} [opts.cn]
 * @param {string[]} [opts.dnsNames]
 * @param {boolean} [opts.isCa]
 * @param {Date} [opts.notBefore]
 * @param {Date} [opts.notAfter]
 * @param {Date} [opts.now]
 * @param {number} [opts.validDays]
 * @param {Buffer|Uint8Array|number[]} [opts.serial] unsigned serial bytes
 * @param {{ publicKey: import('node:crypto').KeyObject, privateKey: import('node:crypto').KeyObject }} [opts.keys]
 * @param {number} [opts.modulusLength]
 * @returns {{ pem: string, cert: X509Certificate, fingerprint256: string, fingerprint: string }}
 */
export function makeSelfSignedCertificate(opts = {}) {
  const now = opts.now || new Date();
  const cn = opts.cn || 'Stagepass Test CA';
  const dnsNames = Array.isArray(opts.dnsNames) ? opts.dnsNames : [];
  const isCa = opts.isCa !== false;
  const notBefore =
    opts.notBefore || new Date(now.getTime() - 24 * 60 * 60 * 1000);
  const notAfter =
    opts.notAfter ||
    new Date(
      now.getTime() + (opts.validDays ?? 400) * 24 * 60 * 60 * 1000
    );

  const { publicKey, privateKey } =
    opts.keys ||
    generateKeyPairSync('rsa', {
      modulusLength: opts.modulusLength ?? 2048,
    });
  const spki = publicKey.export({ type: 'spki', format: 'der' });

  const exts = [basicConstraintsExtension(isCa)];
  if (dnsNames.length > 0) exts.push(sanExtension(dnsNames));

  const serial =
    opts.serial != null ? encodeDerInteger(opts.serial) : encodeDerInteger(randomBytes(8));

  const tbs = SEQUENCE([
    CONTEXT(0, encodeDerInteger([0x02])),
    serial,
    algorithmIdentifier(),
    nameCn(cn),
    SEQUENCE([encodeTime(notBefore), encodeTime(notAfter)]),
    nameCn(cn),
    spki,
    CONTEXT(3, SEQUENCE(exts)),
  ]);

  const signer = createSign('SHA256');
  signer.update(tbs);
  const signature = signer.sign(privateKey);

  const der = SEQUENCE([tbs, algorithmIdentifier(), BITSTRING(signature)]);
  const pem = toPem(der);
  const cert = new X509Certificate(pem);
  return {
    pem,
    cert,
    fingerprint256: cert.fingerprint256,
    fingerprint: cert.fingerprint,
  };
}

/**
 * Fake `security find-certificate -a -Z` stdout from in-memory certs.
 * @param {{ fingerprint256: string, fingerprint?: string, label?: string }[]} entries
 */
export function formatSecurityFindCertificate(entries) {
  return entries
    .map((e) => {
      const sha256 = String(e.fingerprint256 || '').replace(/:/g, '');
      const sha1 = String(e.fingerprint || '').replace(/:/g, '');
      const label = e.label || 'Caddy Local Authority - test ECC Root';
      return [
        'keychain: "/Library/Keychains/System.keychain"',
        'version: 256',
        'class: 0x80001000',
        'attributes:',
        `    "alis"<blob>="${label}"`,
        `SHA-256 hash: ${sha256}`,
        sha1 ? `SHA-1 hash: ${sha1}` : '',
      ]
        .filter(Boolean)
        .join('\n');
    })
    .join('\n\n');
}
