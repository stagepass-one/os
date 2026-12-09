import { describe, it, expect, vi, afterEach } from 'vitest';
import { certsCheck } from '../certs.js';
import {
  formatSecurityFindCertificate,
  makeSelfSignedCertificate,
} from '../../lib/__tests__/helpers/make-test-cert.js';

afterEach(() => {
  vi.restoreAllMocks();
});

describe('certs check command (read-only)', () => {
  it('exits 1 when the root is missing and never calls sudo', async () => {
    const calls = [];
    const lines = [];
    vi.spyOn(console, 'log').mockImplementation((msg) => {
      lines.push(String(msg));
    });
    const code = await certsCheck({
      skipHandshake: true,
      brewPrefix: null,
      projectsPath: '/tmp/sp-certs-check-projects.json',
      loadProjects: async () => ({ projects: {} }),
      rootPath: '/tmp/sp-missing-root.crt',
      pathExists: async () => false,
      exec: async (file, args = []) => {
        calls.push({ file, args });
        if (file === 'sudo') throw new Error('certs check must never call sudo');
        return { stdout: '', stderr: '', code: 0 };
      },
    });
    expect(code).toBe(1);
    expect(calls.some((c) => c.file === 'sudo')).toBe(false);
    expect(lines.join('\n')).toMatch(/Root CA/);
  });

  it('prints JSON ok when a generated root is trusted (fixture keychain)', async () => {
    const root = makeSelfSignedCertificate({ cn: 'Caddy Local Authority' });
    const now = new Date(
      new Date(root.cert.validFrom).getTime() + 24 * 60 * 60 * 1000
    );
    const lines = [];
    vi.spyOn(console, 'log').mockImplementation((msg) => {
      lines.push(String(msg));
    });
    const calls = [];
    const code = await certsCheck({
      json: true,
      skipHandshake: true,
      brewPrefix: null,
      now,
      projectsPath: '/tmp/sp-certs-check-projects.json',
      loadProjects: async () => ({ projects: { 'demo.sp': { root: '/tmp/demo' } } }),
      rootPath: '/tmp/generated-root.crt',
      pathExists: async (p) => p === '/tmp/generated-root.crt',
      readFile: async () => root.pem,
      exec: async (file, args = []) => {
        calls.push({ file, args });
        if (file === 'sudo') throw new Error('certs check must never call sudo');
        if (file === 'security') {
          expect(args).toContain('find-certificate');
          expect(args).not.toContain('delete-certificate');
          return {
            stdout: formatSecurityFindCertificate([root]),
            stderr: '',
            code: 0,
          };
        }
        return { stdout: '', stderr: '', code: 0 };
      },
    });
    expect(code).toBe(0);
    expect(calls.some((c) => c.file === 'sudo')).toBe(false);
    const payload = JSON.parse(lines.join('\n'));
    expect(payload.ok).toBe(true);
    expect(payload.trust.trusted).toBe(true);
    expect(payload.root.status).toBe('ok');
  });

  it('exits 1 when a TLS handshake fails for a linked domain', async () => {
    const root = makeSelfSignedCertificate({ cn: 'Caddy Local Authority' });
    const now = new Date(
      new Date(root.cert.validFrom).getTime() + 24 * 60 * 60 * 1000
    );
    vi.spyOn(console, 'log').mockImplementation(() => {});
    const code = await certsCheck({
      brewPrefix: null,
      now,
      projectsPath: '/tmp/sp-certs-check-projects.json',
      loadProjects: async () => ({
        projects: { 'demo.sp': { root: '/tmp/demo' } },
      }),
      rootPath: '/tmp/generated-root.crt',
      pathExists: async (p) => p === '/tmp/generated-root.crt',
      readFile: async () => root.pem,
      caddyServing443: true,
      connect: (_opts, onSecure) => {
        const socket = {
          getPeerX509Certificate: () => null,
          destroy() {},
          on() {},
        };
        process.nextTick(() => onSecure());
        return socket;
      },
      exec: async (file) => {
        if (file === 'sudo') throw new Error('certs check must never call sudo');
        if (file === 'security') {
          return {
            stdout: formatSecurityFindCertificate([root]),
            stderr: '',
            code: 0,
          };
        }
        return { stdout: '', stderr: '', code: 0 };
      },
    });
    expect(code).toBe(1);
  });
});
