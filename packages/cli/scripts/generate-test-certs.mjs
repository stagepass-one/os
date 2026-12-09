#!/usr/bin/env node
/**
 * Regenerate throwaway cert fixtures used by CLI unit tests.
 * Run from repo: node packages/cli/scripts/generate-test-certs.mjs
 * Private keys are never written.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  formatSecurityFindCertificate,
  makeSelfSignedCertificate,
} from '../src/lib/__tests__/helpers/make-test-cert.js';

const fixturesDir = path.join(
  path.dirname(fileURLToPath(import.meta.url)),
  '../src/lib/__tests__/fixtures'
);

const now = new Date('2026-11-01T20:24:44Z');

const ca = makeSelfSignedCertificate({
  cn: 'Stagepass Test CA (throwaway)',
  now,
  notBefore: now,
  notAfter: new Date('2027-11-01T20:24:44Z'),
  isCa: true,
});

const short = makeSelfSignedCertificate({
  cn: 'Stagepass Test CA Short (throwaway)',
  now,
  notBefore: now,
  notAfter: new Date('2026-12-01T20:24:44Z'),
  isCa: true,
});

const site = makeSelfSignedCertificate({
  cn: 'my-project.sp',
  dnsNames: ['my-project.sp'],
  now,
  notBefore: now,
  notAfter: new Date('2027-11-01T20:24:44Z'),
  isCa: false,
});

fs.writeFileSync(path.join(fixturesDir, 'test-ca.crt'), ca.pem);
fs.writeFileSync(path.join(fixturesDir, 'test-ca-short.crt'), short.pem);
fs.writeFileSync(path.join(fixturesDir, 'test-site.crt'), site.pem);

const orphan = makeSelfSignedCertificate({
  cn: 'Caddy Local Authority - 2021 ECC Root',
  now,
  isCa: true,
});

fs.writeFileSync(
  path.join(fixturesDir, 'security-find-certificate.txt'),
  `${formatSecurityFindCertificate([
    {
      fingerprint256: ca.fingerprint256,
      fingerprint: ca.fingerprint,
      label: 'Caddy Local Authority - 2024 ECC Root',
    },
    {
      fingerprint256: orphan.fingerprint256,
      fingerprint: orphan.fingerprint,
      label: 'Caddy Local Authority - 2021 ECC Root',
    },
  ])}\n`
);

console.log('Wrote throwaway cert fixtures to', fixturesDir);
console.log('CA SHA-256', ca.fingerprint256);
