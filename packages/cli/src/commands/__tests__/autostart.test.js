import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { autostart } from '../autostart.js';
import { LAUNCH_AGENT_LABEL } from '../../lib/autostart.js';

describe('autostart command', () => {
  let logSpy;

  beforeEach(() => {
    logSpy = vi.spyOn(console, 'log').mockImplementation(() => {});
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  function joined() {
    return logSpy.mock.calls.map((c) => c.join(' ')).join('\n');
  }

  it('status reports installed/loaded/running', async () => {
    const exec = vi.fn(async () => ({ stdout: '', stderr: '', code: 0 }));
    const code = await autostart('status', {
      exec,
      getAutostartStatus: async (opts) => {
        expect(opts.exec).toBe(exec);
        return {
          label: LAUNCH_AGENT_LABEL,
          plistPath: '/tmp/agent.plist',
          installed: true,
          plistExists: true,
          loaded: true,
          running: true,
          logsDir: '/tmp/logs',
        };
      },
    });
    expect(code).toBe(0);
    expect(joined()).toMatch(/Installed:\s+yes/);
    expect(joined()).toMatch(/Loaded:\s+yes/);
    expect(joined()).toMatch(/Running:\s+yes/);
    expect(joined()).toContain(LAUNCH_AGENT_LABEL);
  });

  it('status --json includes installed/loaded/running', async () => {
    await autostart('status', {
      json: true,
      getAutostartStatus: async () => ({
        label: LAUNCH_AGENT_LABEL,
        plistPath: '/tmp/agent.plist',
        installed: true,
        plistExists: true,
        loaded: true,
        running: false,
        logsDir: '/tmp/logs',
      }),
    });
    const payload = JSON.parse(logSpy.mock.calls[0][0]);
    expect(payload).toMatchObject({
      label: LAUNCH_AGENT_LABEL,
      installed: true,
      loaded: true,
      running: false,
    });
  });

  it('on passes exec into enableAutostart and prints resolved paths', async () => {
    const exec = vi.fn();
    const enableAutostart = vi.fn(async (opts) => {
      expect(opts.exec).toBe(exec);
      return {
        ok: true,
        plistPath: '/tmp/agent.plist',
        paths: { nodePath: '/usr/bin/node', cliPath: '/opt/cli.js' },
      };
    });
    const code = await autostart('on', { exec, enableAutostart });
    expect(code).toBe(0);
    expect(enableAutostart).toHaveBeenCalledTimes(1);
    expect(joined()).toMatch(/LaunchAgent installed/);
    expect(joined()).toContain('/usr/bin/node');
    expect(joined()).toContain('/opt/cli.js');
  });

  it('on returns 1 when enableAutostart fails', async () => {
    const code = await autostart('on', {
      enableAutostart: async () => ({ ok: false, error: 'Caddy not found' }),
    });
    expect(code).toBe(1);
    expect(joined()).toMatch(/Caddy not found/);
  });

  it('off passes exec into disableAutostart (permanent remove)', async () => {
    const exec = vi.fn();
    const disableAutostart = vi.fn(async (opts) => {
      expect(opts.exec).toBe(exec);
      return { ok: true, plistPath: '/tmp/agent.plist' };
    });
    const code = await autostart('off', { exec, disableAutostart });
    expect(code).toBe(0);
    expect(disableAutostart).toHaveBeenCalledTimes(1);
    expect(joined()).toMatch(/LaunchAgent removed/);
  });

  it('unknown action returns 1', async () => {
    const code = await autostart('maybe');
    expect(code).toBe(1);
    expect(joined()).toMatch(/Unknown autostart action/);
  });
});
