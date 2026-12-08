import { describe, it, expect } from 'vitest';
import {
  validateOriginEntry,
  buildOriginAllowlistRegex,
  originMatchesAllowlist,
  isBroadWebflowWildcard,
  DEFAULT_ORIGIN_ALTERNATIVES,
  ORIGIN_PORT_ERROR,
} from '../origins.js';

describe('validateOriginEntry', () => {
  it('accepts hostnames, wildcards, and https origins', () => {
    expect(validateOriginEntry('Example.COM')).toEqual({
      ok: true,
      value: 'example.com',
    });
    expect(validateOriginEntry('*.example.com')).toEqual({
      ok: true,
      value: '*.example.com',
    });
    expect(validateOriginEntry('https://www.example.com')).toEqual({
      ok: true,
      value: 'www.example.com',
      normalised: true,
    });
  });

  it('extracts a hostname from pasted URLs (path, query, fragment, trailing slash)', () => {
    expect(validateOriginEntry('https://1k5-partner.webflow.io/')).toEqual({
      ok: true,
      value: '1k5-partner.webflow.io',
      normalised: true,
    });
    expect(validateOriginEntry('http://example.com/path?x=1#frag')).toEqual({
      ok: true,
      value: 'example.com',
      normalised: true,
    });
    expect(validateOriginEntry('https://*.example.com/')).toEqual({
      ok: true,
      value: '*.example.com',
      normalised: true,
    });
    expect(validateOriginEntry('example.com/path')).toEqual({
      ok: true,
      value: 'example.com',
      normalised: true,
    });
  });

  it('strips :443 and rejects other ports', () => {
    expect(validateOriginEntry('https://example.com:443/')).toEqual({
      ok: true,
      value: 'example.com',
      normalised: true,
    });
    expect(validateOriginEntry('example.com:443')).toEqual({
      ok: true,
      value: 'example.com',
      normalised: true,
    });
    const bad = validateOriginEntry('https://example.com:8443');
    expect(bad.ok).toBe(false);
    expect(bad.error).toBe(ORIGIN_PORT_ERROR);
  });

  it('accepts full Webflow staging hostnames and explicit wildcards', () => {
    expect(validateOriginEntry('my-project.webflow.io')).toEqual({
      ok: true,
      value: 'my-project.webflow.io',
    });
    expect(validateOriginEntry('https://my-project.webflow.io')).toEqual({
      ok: true,
      value: 'my-project.webflow.io',
      normalised: true,
    });
    expect(validateOriginEntry('*.webflow.io')).toEqual({
      ok: true,
      value: '*.webflow.io',
    });
    expect(validateOriginEntry('*.webflow.com')).toEqual({
      ok: true,
      value: '*.webflow.com',
    });
  });

  it.each([
    ['https://evil.com#@example.com', 'evil.com'],
    ['https://x.webflow.io/?mail=a@b.c', 'x.webflow.io'],
    ['https://host/@user', 'host'],
    ['evil.com#@example.com', 'evil.com'],
    ['x.webflow.io/?mail=a@b.c', 'x.webflow.io'],
    ['host/@user', 'host'],
  ])('ignores @ in path/query/fragment so %s yields %s', (input, host) => {
    expect(validateOriginEntry(input)).toEqual({
      ok: true,
      value: host,
      normalised: true,
    });
  });

  it.each([
    ['https://user:pass@host'],
    ['https://user@host'],
    ['user@host'],
    ['https://user@host/path'],
    ['https://a@b@host'],
    ['user:pass@host'],
    ['user@host/path'],
    ['a@b@host'],
  ])('rejects credentials in the authority of %s', (input) => {
    const r = validateOriginEntry(input);
    expect(r.ok).toBe(false);
    expect(r.error).toBe('Origin must not contain credentials.');
  });

  it('rejects injection and unsafe values', () => {
    for (const bad of [
      'ftp://example.com',
      'user:pass@example.com',
      'https://user:pass@example.com',
      'foo bar',
      'foo{bar}',
      '*.*.com',
      '',
    ]) {
      expect(validateOriginEntry(bad).ok).toBe(false);
    }
    // Fragment is stripped (same as path/query), leaving the hostname.
    expect(validateOriginEntry('example.com#frag')).toEqual({
      ok: true,
      value: 'example.com',
      normalised: true,
    });
  });

  it('rejects hostnames whose labels are not DNS-safe', () => {
    for (const bad of ['foo-.example.com', '-bad.example.com', 'foo_.example.com']) {
      const r = validateOriginEntry(bad);
      expect(r.ok).toBe(false);
      expect(r.error).toBe('Origin hostname labels are not DNS-safe.');
    }
  });

  it('caps origin hostnames at 253 characters (RFC 1035)', () => {
    const host253 = `${'a'.repeat(63)}.${'a'.repeat(63)}.${'a'.repeat(63)}.${'a'.repeat(61)}`;
    expect(host253.length).toBe(253);
    expect(validateOriginEntry(host253)).toEqual({ ok: true, value: host253 });

    const host254 = `${'a'.repeat(63)}.${'a'.repeat(63)}.${'a'.repeat(63)}.${'a'.repeat(62)}`;
    expect(host254.length).toBe(254);
    const over = validateOriginEntry(host254);
    expect(over.ok).toBe(false);
    expect(over.error).toBe('Origin hostname is longer than 253 characters.');

    const manyLabels = 'a.'.repeat(130) + 'com';
    expect(manyLabels.length).toBe(263);
    const many = validateOriginEntry(manyLabels);
    expect(many.ok).toBe(false);
    expect(many.error).toBe('Origin hostname is longer than 253 characters.');
  });

  it('still accepts IPv4 and localhost origin hostnames', () => {
    expect(validateOriginEntry('127.0.0.1')).toEqual({ ok: true, value: '127.0.0.1' });
    expect(validateOriginEntry('localhost')).toEqual({ ok: true, value: 'localhost' });
  });

  it.each([
    [' example.com'],
    ['example.com '],
    ['example.com\n'],
    ['example.com\t'],
    ['exa\tmple.com'],
    ['exa\nmple.com'],
    ['\u0000example.com'],
  ])('rejects whitespace/controls in %j without trimming (AC-10)', (input) => {
    const r = validateOriginEntry(input);
    expect(r.ok).toBe(false);
    expect(r.error).toMatch(/whitespace|control/i);
  });
});

describe('isBroadWebflowWildcard', () => {
  it('detects only the broad Webflow wildcards', () => {
    expect(isBroadWebflowWildcard('*.webflow.io')).toBe(true);
    expect(isBroadWebflowWildcard('*.webflow.com')).toBe(true);
    expect(isBroadWebflowWildcard('my-project.webflow.io')).toBe(false);
    expect(isBroadWebflowWildcard('*.example.com')).toBe(false);
  });
});

describe('origin allowlist matching', () => {
  it('allows default .sp / localhost origins but not Webflow by default', () => {
    expect(originMatchesAllowlist('https://a.sp')).toBe(true);
    expect(originMatchesAllowlist('http://localhost:3000')).toBe(true);
    expect(originMatchesAllowlist('https://127.0.0.1')).toBe(true);
    expect(originMatchesAllowlist('https://foo.webflow.io')).toBe(false);
    expect(originMatchesAllowlist('https://x.y.webflow.com')).toBe(false);
    expect(DEFAULT_ORIGIN_ALTERNATIVES.some((p) => p.includes('webflow'))).toBe(
      false
    );
  });

  it('rejects lookalike and unrelated origins', () => {
    expect(originMatchesAllowlist('https://attacker.example')).toBe(false);
    expect(originMatchesAllowlist('https://evilwebflow.example')).toBe(false);
    expect(originMatchesAllowlist('https://evil-webflow.example')).toBe(false);
    expect(originMatchesAllowlist('https://webflow.io.attacker.example')).toBe(false);
  });

  it('allows configured live domains including explicit Webflow entries', () => {
    expect(
      originMatchesAllowlist('https://www.example.com', ['www.example.com'])
    ).toBe(true);
    expect(
      originMatchesAllowlist('https://shop.example.com', ['*.example.com'])
    ).toBe(true);
    expect(
      originMatchesAllowlist('https://other.example.com', ['www.example.com'])
    ).toBe(false);
    expect(
      originMatchesAllowlist('https://my-project.webflow.io', [
        'my-project.webflow.io',
      ])
    ).toBe(true);
    expect(
      originMatchesAllowlist('https://any.webflow.io', ['*.webflow.io'])
    ).toBe(true);
  });

  it('builds a non-empty anchored regex', () => {
    const re = buildOriginAllowlistRegex(['example.com']);
    expect(re.startsWith('(?i)^')).toBe(true);
    expect(re.endsWith(')$')).toBe(true);
    expect(re).toContain('example\\.com');
    expect(re).not.toContain('webflow');
  });
});
