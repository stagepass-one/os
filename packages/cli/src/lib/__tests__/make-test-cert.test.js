import { describe, it, expect } from 'vitest';
import { generateKeyPairSync, X509Certificate } from 'node:crypto';
import {
  encodeDerInteger,
  makeSelfSignedCertificate,
} from './helpers/make-test-cert.js';

describe('encodeDerInteger', () => {
  it('uses a minimal encoding (strip redundant 0x00; pad only for high bit)', () => {
    const cases = [
      [[], [0x02, 0x01, 0x00]],
      [[0x00], [0x02, 0x01, 0x00]],
      [[0x00, 0x00], [0x02, 0x01, 0x00]],
      [[0x01], [0x02, 0x01, 0x01]],
      [[0x7f], [0x02, 0x01, 0x7f]],
      [[0x80], [0x02, 0x02, 0x00, 0x80]],
      [[0xff], [0x02, 0x02, 0x00, 0xff]],
      [[0x00, 0x01], [0x02, 0x01, 0x01]],
      [[0x00, 0x7f], [0x02, 0x01, 0x7f]],
      [[0x00, 0x80], [0x02, 0x02, 0x00, 0x80]],
      [[0x00, 0xff], [0x02, 0x02, 0x00, 0xff]],
      [[0x00, 0x00, 0x01], [0x02, 0x01, 0x01]],
      [[0x00, 0x00, 0x80], [0x02, 0x02, 0x00, 0x80]],
      [[0x00, 0x00, 0x00, 0x01], [0x02, 0x01, 0x01]],
      [[0x7f, 0x00], [0x02, 0x02, 0x7f, 0x00]],
      [[0x80, 0x00], [0x02, 0x03, 0x00, 0x80, 0x00]],
      [[0xff, 0x00], [0x02, 0x03, 0x00, 0xff, 0x00]],
      [[0x00, 0x80, 0x00], [0x02, 0x03, 0x00, 0x80, 0x00]],
    ];
    for (const [input, expected] of cases) {
      expect(encodeDerInteger(input), `input ${JSON.stringify(input)}`).toEqual(
        Buffer.from(expected)
      );
    }
  });
});

/**
 * Serial byte patterns that used to trigger ERR_OSSL_ASN1_ILLEGAL_PADDING
 * (leading 0x00 when the next byte does not have the high bit set).
 * @returns {Buffer[]}
 */
function serialPatterns() {
  /** @type {Buffer[]} */
  const serials = [];
  for (let i = 0; i < 256; i++) {
    serials.push(Buffer.from([0x00, i]));
  }
  for (let i = 0; i < 16; i++) {
    serials.push(Buffer.from([i]));
    serials.push(Buffer.from([0x80 | i]));
  }
  serials.push(Buffer.from([0x00, 0x00, 0x01]));
  serials.push(Buffer.from([0x00, 0x00, 0x80]));
  serials.push(Buffer.from([0x00, 0x00, 0x00, 0x01]));
  serials.push(Buffer.alloc(8, 0x00));
  serials.push(Buffer.alloc(8, 0xff));
  serials.push(Buffer.from([0x00, 0x80, 0x00, 0x00, 0x00, 0x00, 0x00, 0x01]));
  return serials;
}

describe('generated certificates parse with X509Certificate', () => {
  it('parses 200+ certs with crafted serials (one RSA key, no keychain)', () => {
    const serials = serialPatterns();
    expect(serials.length).toBeGreaterThanOrEqual(200);
    const keys = generateKeyPairSync('rsa', { modulusLength: 1024 });
    for (let i = 0; i < serials.length; i++) {
      const { pem } = makeSelfSignedCertificate({
        cn: 'padding-test',
        keys,
        serial: serials[i],
        isCa: false,
        validDays: 1,
      });
      const cert = new X509Certificate(pem);
      expect(cert.subject).toMatch(/padding-test/);
    }
  });
});
