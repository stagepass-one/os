import { describe, it, expect, vi } from 'vitest';
import path from 'node:path';
import os from 'node:os';
import fs from 'node:fs';
import {
  DESTRUCTIVE_CERT_OPS,
  assertReadOnlyCertOps,
  assertDestructiveCertOpAllowed,
  buildSecurityDeleteCertificateArgs,
  normalizeSha1Fingerprint,
  resolveSafeSiteCertDir,
  renewSiteCertificates,
  moveLocalCaAuthorityToBackup,
  deleteKeychainCertificateBySha1,
  domainsNeedingSiteCertRenewal,
} from '../certs.js';

describe('destructive cert ops guard', () => {
  it('keeps permanent deletes disabled and gates renew ops', () => {
    expect(DESTRUCTIVE_CERT_OPS.deleteRoot).toBe(false);
    expect(DESTRUCTIVE_CERT_OPS.deleteKeychainItemByCn).toBe(false);
    expect(DESTRUCTIVE_CERT_OPS.deleteKeychainItem).toBe(false);
    expect(DESTRUCTIVE_CERT_OPS.renewRoot).toBe(false);
    expect(DESTRUCTIVE_CERT_OPS.renewRootMoveBackup).toBe(true);
    expect(DESTRUCTIVE_CERT_OPS.renewSiteCertDir).toBe(true);
    expect(DESTRUCTIVE_CERT_OPS.deleteKeychainItemBySha1).toBe(true);
    expect(assertReadOnlyCertOps()).toBe(true);
    expect(assertDestructiveCertOpAllowed('renewSiteCertDir')).toBe(true);
  });

  it('throws for permanent root delete and CN-wildcard keychain delete', () => {
    expect(() => assertDestructiveCertOpAllowed('deleteRoot')).toThrow(
      /disabled: deleteRoot/
    );
    expect(() =>
      assertDestructiveCertOpAllowed('deleteKeychainItemByCn')
    ).toThrow(/disabled: deleteKeychainItemByCn/);
    expect(() => assertDestructiveCertOpAllowed('deleteKeychainItem')).toThrow(
      /disabled: deleteKeychainItem/
    );
    expect(() => assertDestructiveCertOpAllowed('renewRoot')).toThrow(
      /disabled: renewRoot/
    );
  });
});

describe('SHA-1 delete args', () => {
  it('builds security delete-certificate -Z args only', () => {
    const built = buildSecurityDeleteCertificateArgs(
      'aa:bb:cc:dd:ee:ff:00:11:22:33:44:55:66:77:88:99:aa:bb:cc:dd'
    );
    expect(built.ok).toBe(true);
    expect(built.args).toEqual([
      'delete-certificate',
      '-Z',
      'AABBCCDDEEFF00112233445566778899AABBCCDD',
      '/Library/Keychains/System.keychain',
    ]);
    expect(built.args.includes('-c')).toBe(false);
    expect(built.args.some((a) => a === '-c' || a.startsWith('-c '))).toBe(false);
  });

  it('rejects invalid SHA-1', () => {
    expect(normalizeSha1Fingerprint('deadbeef').ok).toBe(false);
    expect(buildSecurityDeleteCertificateArgs('nope').ok).toBe(false);
  });

  it('rejects an empty keychain path and never uses -c', () => {
    const built = buildSecurityDeleteCertificateArgs(
      'AABBCCDDEEFF00112233445566778899AABBCCDD',
      ''
    );
    expect(built.ok).toBe(false);
    const cnLike = buildSecurityDeleteCertificateArgs('Caddy Local Authority');
    expect(cnLike.ok).toBe(false);
    expect(JSON.stringify(cnLike)).not.toMatch(/"-c"/);
  });
});

/**
 * Throwaway store under os.tmpdir(). Tests inject `remove` / `move` so the
 * production delete/move path never runs; fixture cleanup is rmSync only.
 * @param {(base: string) => Promise<void>} fn
 */
async function withTempCertStore(fn) {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'sp-certs-local-'));
  try {
    await fn(base);
  } finally {
    fs.rmSync(base, { recursive: true, force: true });
  }
}

describe('resolveSafeSiteCertDir', () => {
  it('rejects unlinked domains before touching the filesystem', async () => {
    const lstat = vi.fn();
    const pathExists = vi.fn(async () => true);
    const result = await resolveSafeSiteCertDir({
      domain: 'other.sp',
      linkedDomains: ['demo.sp'],
      certificatesLocalDir: '/tmp/sp-certs-local',
      pathExists,
      lstat,
    });
    expect(result.ok).toBe(false);
    expect(result.error).toMatch(/not a linked Stagepass project/);
    expect(pathExists).not.toHaveBeenCalled();
    expect(lstat).not.toHaveBeenCalled();
  });

  it('rejects traversal-like and non-DNS domains before any path join', async () => {
    for (const domain of [
      '../etc',
      '..',
      'demo.sp/../../etc',
      '/etc/passwd',
      'foo/bar',
      'Caddy Local Authority',
    ]) {
      const pathExists = vi.fn();
      const result = await resolveSafeSiteCertDir({
        domain,
        linkedDomains: [domain, 'demo.sp'],
        certificatesLocalDir: '/tmp/sp-certs-local',
        pathExists,
        lstat: vi.fn(),
      });
      expect(result.ok).toBe(false);
      expect(result.error).toMatch(/invalid characters|DNS-safe|empty/i);
      expect(pathExists).not.toHaveBeenCalled();
    }
  });

  it('rejects a missing directory, a file, and a symlink (real tmpdir)', async () => {
    await withTempCertStore(async (base) => {
      const missing = await resolveSafeSiteCertDir({
        domain: 'demo.sp',
        linkedDomains: ['demo.sp'],
        certificatesLocalDir: base,
      });
      expect(missing.ok).toBe(false);
      expect(missing.error).toMatch(/does not exist/);

      const filePath = path.join(base, 'demo.sp');
      fs.writeFileSync(filePath, 'not a dir');
      const asFile = await resolveSafeSiteCertDir({
        domain: 'demo.sp',
        linkedDomains: ['demo.sp'],
        certificatesLocalDir: base,
      });
      expect(asFile.ok).toBe(false);
      expect(asFile.error).toMatch(/not a directory/);
      fs.unlinkSync(filePath);

      const target = path.join(base, 'target');
      fs.mkdirSync(target);
      fs.symlinkSync(target, filePath);
      const asLink = await resolveSafeSiteCertDir({
        domain: 'demo.sp',
        linkedDomains: ['demo.sp'],
        certificatesLocalDir: base,
      });
      expect(asLink.ok).toBe(false);
      expect(asLink.error).toMatch(/symlink/i);
    });
  });

  it('rejects when lstat throws', async () => {
    const result = await resolveSafeSiteCertDir({
      domain: 'demo.sp',
      linkedDomains: ['demo.sp'],
      certificatesLocalDir: '/tmp/sp-certs-local',
      pathExists: async () => true,
      lstat: async () => {
        throw new Error('EACCES');
      },
    });
    expect(result.ok).toBe(false);
    expect(result.error).toMatch(/Could not lstat/);
    expect(result.error).toMatch(/EACCES/);
  });

  it('accepts a linked directory that is a direct child of the local store', async () => {
    await withTempCertStore(async (base) => {
      const dir = path.join(base, 'demo.sp');
      fs.mkdirSync(dir);
      fs.writeFileSync(path.join(dir, 'demo.sp.crt'), 'leaf');
      fs.writeFileSync(path.join(dir, 'intermediate.crt'), 'intermediate');
      const result = await resolveSafeSiteCertDir({
        domain: 'demo.sp',
        linkedDomains: ['demo.sp'],
        certificatesLocalDir: base,
      });
      expect(result.ok).toBe(true);
      expect(result.dir).toBe(path.resolve(dir));
      expect(path.dirname(result.dir)).toBe(path.resolve(base));
      expect(result.dir.startsWith(`${path.resolve(base)}${path.sep}`)).toBe(
        true
      );
      expect(result.dir.includes('..')).toBe(false);
    });
  });
});

describe('renewSiteCertificates', () => {
  it('deletes only resolved dirs and reloads caddy', async () => {
    const removed = [];
    const exec = vi.fn(async () => ({ stdout: '', stderr: '', code: 0 }));
    const result = await renewSiteCertificates({
      domains: ['demo.sp'],
      linkedDomains: ['demo.sp'],
      certificatesLocalDir: '/tmp/sp-certs-local',
      caddyfilePath: '/tmp/Caddyfile',
      caddyServing443: true,
      pathExists: async () => true,
      lstat: async () => ({
        isSymbolicLink: () => false,
        isDirectory: () => true,
      }),
      remove: async (p) => {
        removed.push(p);
      },
      exec,
    });
    expect(removed).toEqual([path.join('/tmp/sp-certs-local', 'demo.sp')]);
    expect(exec).toHaveBeenCalledWith('caddy', [
      'reload',
      '--config',
      '/tmp/Caddyfile',
    ]);
    expect(result.reloaded).toBe(true);
    expect(result.reloadDeferred).toBe(false);
  });

  it('[M-1] defers reload when Caddy is not serving :443', async () => {
    const removed = [];
    const exec = vi.fn(async () => ({ stdout: '', stderr: '', code: 0 }));
    const result = await renewSiteCertificates({
      domains: ['demo.sp'],
      linkedDomains: ['demo.sp'],
      certificatesLocalDir: '/tmp/sp-certs-local',
      caddyfilePath: '/tmp/Caddyfile',
      caddyServing443: false,
      pathExists: async () => true,
      lstat: async () => ({
        isSymbolicLink: () => false,
        isDirectory: () => true,
      }),
      remove: async (p) => {
        removed.push(p);
      },
      exec,
    });
    expect(removed).toEqual([path.join('/tmp/sp-certs-local', 'demo.sp')]);
    expect(exec).not.toHaveBeenCalledWith(
      'caddy',
      expect.arrayContaining(['reload'])
    );
    expect(result.reloaded).toBe(false);
    expect(result.reloadDeferred).toBe(true);
    expect(result.reloadError).toBeNull();
  });

  it('does not call remove for unlinked, missing, or traversal domains', async () => {
    const removed = [];
    const exec = vi.fn(async () => ({ stdout: '', stderr: '', code: 0 }));
    const result = await renewSiteCertificates({
      domains: ['other.sp', '../etc', 'demo.sp'],
      linkedDomains: ['demo.sp'],
      certificatesLocalDir: '/tmp/sp-certs-local',
      caddyfilePath: '/tmp/Caddyfile',
      caddyServing443: true,
      pathExists: async (p) => p === path.join('/tmp/sp-certs-local', 'demo.sp'),
      lstat: async () => ({
        isSymbolicLink: () => false,
        isDirectory: () => true,
      }),
      remove: async (p) => {
        removed.push(p);
      },
      exec,
    });
    expect(removed).toEqual([path.join('/tmp/sp-certs-local', 'demo.sp')]);
    expect(result.errors.map((e) => e.domain).sort()).toEqual([
      '../etc',
      'other.sp',
    ]);
    expect(result.deleted).toEqual([
      { domain: 'demo.sp', dir: path.join('/tmp/sp-certs-local', 'demo.sp') },
    ]);
  });

  it('leaves the fixture on disk when remove is injected (never default fs.remove)', async () => {
    await withTempCertStore(async (base) => {
      const dir = path.join(base, 'demo.sp');
      fs.mkdirSync(dir);
      fs.writeFileSync(path.join(dir, 'demo.sp.crt'), 'leaf');
      fs.writeFileSync(path.join(dir, 'intermediate.crt'), 'chain');
      const removed = [];
      const exec = vi.fn(async () => ({ stdout: '', stderr: '', code: 0 }));
      const result = await renewSiteCertificates({
        domains: ['demo.sp'],
        linkedDomains: ['demo.sp'],
        certificatesLocalDir: base,
        caddyfilePath: '/tmp/Caddyfile',
        caddyServing443: true,
        remove: async (p) => {
          removed.push(p);
        },
        exec,
      });
      expect(removed).toEqual([path.resolve(dir)]);
      expect(result.reloaded).toBe(true);
      expect(fs.existsSync(path.join(dir, 'demo.sp.crt'))).toBe(true);
      expect(fs.existsSync(path.join(dir, 'intermediate.crt'))).toBe(true);
    });
  });

  it('records reloadError and does not claim reloaded when caddy reload throws', async () => {
    const exec = vi.fn(async (file, args) => {
      if (file === 'caddy' && args?.[0] === 'reload') {
        throw new Error('reload boom');
      }
      return { stdout: '', stderr: '', code: 0 };
    });
    const result = await renewSiteCertificates({
      domains: ['demo.sp'],
      linkedDomains: ['demo.sp'],
      certificatesLocalDir: '/tmp/sp-certs-local',
      caddyfilePath: '/tmp/Caddyfile',
      caddyServing443: true,
      pathExists: async () => true,
      lstat: async () => ({
        isSymbolicLink: () => false,
        isDirectory: () => true,
      }),
      remove: async () => {},
      exec,
    });
    expect(result.reloaded).toBe(false);
    expect(result.reloadDeferred).toBe(false);
    expect(result.reloadError).toMatch(/reload boom/);
  });

  it('does not reload when every domain is rejected', async () => {
    const exec = vi.fn(async () => ({ stdout: '', stderr: '', code: 0 }));
    const remove = vi.fn();
    const result = await renewSiteCertificates({
      domains: ['other.sp'],
      linkedDomains: ['demo.sp'],
      certificatesLocalDir: '/tmp/sp-certs-local',
      caddyServing443: true,
      remove,
      exec,
    });
    expect(remove).not.toHaveBeenCalled();
    expect(exec).not.toHaveBeenCalled();
    expect(result.deleted).toEqual([]);
    expect(result.reloaded).toBe(false);
  });
});

describe('moveLocalCaAuthorityToBackup', () => {
  it('moves the CA folder and never deletes it', async () => {
    const moves = [];
    const result = await moveLocalCaAuthorityToBackup({
      authorityDir: '/tmp/caddy/pki/authorities/local',
      now: new Date('2026-01-02T03:04:05.678Z'),
      pathExists: async (p) => p === '/tmp/caddy/pki/authorities/local',
      lstat: async () => ({
        isSymbolicLink: () => false,
        isDirectory: () => true,
      }),
      move: async (src, dest) => {
        moves.push({ src, dest });
      },
    });
    expect(result.ok).toBe(true);
    expect(moves).toHaveLength(1);
    expect(moves[0].src).toBe('/tmp/caddy/pki/authorities/local');
    expect(moves[0].dest).toMatch(/local\.backup\.2026-01-02T03-04-05-678Z$/);
    expect(moves[0].dest).not.toBe(moves[0].src);
  });

  // Mutant: `return { ok: false, error: '…not a directory.' }` -> `return undefined`
  it('returns ok:false (not undefined) when the CA path is a file', async () => {
    const move = vi.fn();
    const result = await moveLocalCaAuthorityToBackup({
      authorityDir: '/tmp/caddy/pki/authorities/local',
      pathExists: async () => true,
      lstat: async () => ({
        isSymbolicLink: () => false,
        isDirectory: () => false,
      }),
      move,
    });
    expect(result).toEqual({
      ok: false,
      error: 'CA authority path is not a directory.',
    });
    expect(move).not.toHaveBeenCalled();
  });

  it('refuses a missing, symlinked, or already-backed-up CA folder', async () => {
    const move = vi.fn();
    const missing = await moveLocalCaAuthorityToBackup({
      authorityDir: '/tmp/caddy/pki/authorities/local',
      pathExists: async () => false,
      move,
    });
    expect(missing.ok).toBe(false);
    expect(missing.error).toMatch(/not found/);
    expect(move).not.toHaveBeenCalled();

    const linked = await moveLocalCaAuthorityToBackup({
      authorityDir: '/tmp/caddy/pki/authorities/local',
      pathExists: async () => true,
      lstat: async () => ({
        isSymbolicLink: () => true,
        isDirectory: () => false,
      }),
      move,
    });
    expect(linked.ok).toBe(false);
    expect(linked.error).toMatch(/symlink/i);
    expect(move).not.toHaveBeenCalled();

    const exists = new Set([
      '/tmp/caddy/pki/authorities/local',
      '/tmp/caddy/pki/authorities/local.backup.2026-01-02T03-04-05-678Z',
    ]);
    const collision = await moveLocalCaAuthorityToBackup({
      authorityDir: '/tmp/caddy/pki/authorities/local',
      now: new Date('2026-01-02T03:04:05.678Z'),
      pathExists: async (p) => exists.has(p),
      lstat: async () => ({
        isSymbolicLink: () => false,
        isDirectory: () => true,
      }),
      move,
    });
    expect(collision.ok).toBe(false);
    expect(collision.error).toMatch(/Backup path already exists/);
    expect(move).not.toHaveBeenCalled();
  });

  it('leaves a real tmp CA dir in place when move is injected', async () => {
    await withTempCertStore(async (base) => {
      fs.writeFileSync(path.join(base, 'root.crt'), 'ca');
      const moves = [];
      const result = await moveLocalCaAuthorityToBackup({
        authorityDir: base,
        now: new Date('2026-06-07T08:09:10.111Z'),
        move: async (src, dest) => {
          moves.push({ src, dest });
        },
      });
      expect(result.ok).toBe(true);
      expect(moves).toEqual([
        {
          src: path.resolve(base),
          dest: `${path.resolve(base)}.backup.2026-06-07T08-09-10-111Z`,
        },
      ]);
      expect(fs.existsSync(path.join(base, 'root.crt'))).toBe(true);
    });
  });
});

describe('deleteKeychainCertificateBySha1', () => {
  it('invokes security with -Z only', async () => {
    const exec = vi.fn(async () => ({ stdout: '', stderr: '', code: 0 }));
    const result = await deleteKeychainCertificateBySha1({
      sha1: 'AABBCCDDEEFF00112233445566778899AABBCCDD',
      exec,
    });
    expect(result.ok).toBe(true);
    expect(exec).toHaveBeenCalledWith('security', [
      'delete-certificate',
      '-Z',
      'AABBCCDDEEFF00112233445566778899AABBCCDD',
      '/Library/Keychains/System.keychain',
    ]);
    expect(exec.mock.calls[0][1].includes('-c')).toBe(false);
    expect(exec.mock.calls[0][1].includes('Caddy Local Authority')).toBe(false);
  });

  it('does not call exec for an invalid SHA-1 or CN string', async () => {
    const exec = vi.fn();
    const invalid = await deleteKeychainCertificateBySha1({
      sha1: 'Caddy Local Authority',
      exec,
    });
    expect(invalid.ok).toBe(false);
    expect(exec).not.toHaveBeenCalled();
    const short = await deleteKeychainCertificateBySha1({
      sha1: 'deadbeef',
      exec,
    });
    expect(short.ok).toBe(false);
    expect(exec).not.toHaveBeenCalled();
  });

  it('returns ok:false when security throws (never the real keychain)', async () => {
    const exec = vi.fn(async () => {
      throw new Error('security: denied');
    });
    const result = await deleteKeychainCertificateBySha1({
      sha1: 'AABBCCDDEEFF00112233445566778899AABBCCDD',
      exec,
    });
    expect(result.ok).toBe(false);
    expect(result.error).toMatch(/denied/);
    expect(result.args[1]).toBe('-Z');
  });
});

describe('domainsNeedingSiteCertRenewal', () => {
  it('returns failing handshake server names', () => {
    expect(
      domainsNeedingSiteCertRenewal([
        { status: 'ok', servername: 'a.sp' },
        { status: 'fail', servername: 'b.sp', reason: 'expired' },
      ])
    ).toEqual(['b.sp']);
  });

  it('[M-1] ignores skip handshake results', () => {
    expect(
      domainsNeedingSiteCertRenewal([
        {
          status: 'skip',
          servername: 'a.sp',
          reason: 'Caddy is not serving :443; TLS not checkable.',
        },
        { status: 'fail', servername: 'b.sp', reason: 'expired' },
      ])
    ).toEqual(['b.sp']);
  });
});
