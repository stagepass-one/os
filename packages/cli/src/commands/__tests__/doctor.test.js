import { describe, it, expect, vi, afterEach } from 'vitest';
import { doctor } from '../doctor.js';
import { CHROME_LNA_HINT } from '../../lib/cdn-snippets.js';

afterEach(() => {
  vi.restoreAllMocks();
});

describe('doctor command', () => {
  it('prints pass/warn/fail tags, the Chrome LNA hint, and exits 1 on fail', async () => {
    const lines = [];
    vi.spyOn(console, 'log').mockImplementation((msg) => {
      lines.push(String(msg));
    });
    const code = await doctor({
      runDoctor: async () => ({
        checks: [
          { id: 'homebrew', status: 'ok', message: 'Homebrew found' },
          { id: 'resolver', status: 'fail', message: 'resolver missing', detail: 'setup' },
          { id: 'port443', status: 'warn', message: 'Nothing listening on TCP 443' },
        ],
        summary: { ok: 1, warn: 1, fail: 1, info: 0 },
        exitCode: 1,
        hints: [CHROME_LNA_HINT],
      }),
    });
    expect(code).toBe(1);
    const text = lines.join('\n');
    expect(text).toMatch(/\[.*ok.*\].*Homebrew found/);
    expect(text).toMatch(/\[.*fail.*\].*resolver missing/);
    expect(text).toMatch(/setup/);
    expect(text).toMatch(/\[.*warn.*\].*Nothing listening/);
    expect(text).toMatch(/Local Network Access/);
    expect(text).toMatch(/Summary: 1 ok, 1 warn, 1 fail \(exit 1\)/);
  });

  it('prints JSON and forwards injectables to runDoctor', async () => {
    const lines = [];
    vi.spyOn(console, 'log').mockImplementation((msg) => {
      lines.push(String(msg));
    });
    let received;
    const code = await doctor({
      json: true,
      skipSite: true,
      exec: async () => ({ stdout: '', stderr: '', code: 0 }),
      runDoctor: async (opts) => {
        received = opts;
        return {
          checks: [{ id: 'homebrew', status: 'ok', message: 'Homebrew found' }],
          summary: { ok: 1, warn: 0, fail: 0, info: 0 },
          exitCode: 0,
          hints: [CHROME_LNA_HINT],
        };
      },
    });
    expect(code).toBe(0);
    expect(received.skipSite).toBe(true);
    expect(typeof received.exec).toBe('function');
    const payload = JSON.parse(lines.join('\n'));
    expect(payload.ok).toBe(true);
    expect(payload.hints[0]).toMatch(/Local Network Access/);
    expect(payload.checks[0].id).toBe('homebrew');
  });
});
