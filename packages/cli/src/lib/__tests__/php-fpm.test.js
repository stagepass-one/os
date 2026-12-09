import { describe, it, expect } from 'vitest';
import { ensurePhpFpm } from '../php-fpm.js';

describe('ensurePhpFpm', () => {
  it('starts Homebrew php via brew services and never sudo', async () => {
    const calls = [];
    const result = await ensurePhpFpm({
      exec: async (file, args, options) => {
        calls.push({ file, args, stdio: options?.stdio });
        return { stdout: '', stderr: '', code: 0 };
      },
    });
    expect(result).toEqual({ ok: true, action: 'start' });
    expect(calls).toEqual([
      { file: 'brew', args: ['services', 'start', 'php'], stdio: 'ignore' },
    ]);
    expect(calls.every((c) => c.file !== 'sudo')).toBe(true);
  });

  it('falls back to brew services restart without sudo', async () => {
    const calls = [];
    const result = await ensurePhpFpm({
      exec: async (file, args) => {
        calls.push({ file, args });
        if (args[1] === 'start') {
          throw new Error('start failed');
        }
        return { stdout: '', stderr: '', code: 0 };
      },
    });
    expect(result).toEqual({ ok: true, action: 'restart' });
    expect(calls).toEqual([
      { file: 'brew', args: ['services', 'start', 'php'] },
      { file: 'brew', args: ['services', 'restart', 'php'] },
    ]);
    expect(calls.every((c) => c.file !== 'sudo')).toBe(true);
  });

  it('returns ok:false when start and restart fail, still never sudo', async () => {
    const calls = [];
    const result = await ensurePhpFpm({
      exec: async (file, args) => {
        calls.push({ file, args });
        throw new Error(`${args.join(' ')} failed`);
      },
    });
    expect(result.ok).toBe(false);
    expect(result.action).toBe('failed');
    expect(result.detail).toMatch(/start/);
    expect(calls.every((c) => c.file === 'brew')).toBe(true);
  });
});
