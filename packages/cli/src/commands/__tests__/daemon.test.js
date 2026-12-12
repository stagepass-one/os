import { describe, it, expect, vi } from 'vitest';
import { createRequire } from 'node:module';
import {
  daemon,
  isPermanentDaemonFailure,
  runNonInteractiveCertsCheck,
  runCaddyForeground,
} from '../daemon.js';

const CLI_VERSION = createRequire(import.meta.url)('../../../package.json').version;

/** Collect writes without sending Caddy stand-in output to the vitest worker stdio. */
function sink() {
  const chunks = [];
  return {
    write(chunk) {
      chunks.push(Buffer.isBuffer(chunk) ? chunk.toString('utf8') : String(chunk));
      return true;
    },
    text() {
      return chunks.join('');
    },
  };
}

/** @param {string} message */
function failScript(message) {
  return `process.stderr.write(${JSON.stringify(`${message}\n`)}); process.exit(1);`;
}

describe('daemon', () => {
  it('classifies bind failures as permanent', () => {
    expect(isPermanentDaemonFailure('listen tcp :443: bind: address already in use')).toBe(
      true
    );
    expect(isPermanentDaemonFailure('EADDRINUSE')).toBe(true);
    expect(isPermanentDaemonFailure('permission denied')).toBe(true);
    expect(isPermanentDaemonFailure('unexpected crash')).toBe(false);
  });

  it('exits 0 when Caddyfile is missing (no KeepAlive loop)', async () => {
    const logs = [];
    const code = await daemon({
      caddyfilePath: '/tmp/missing-Caddyfile',
      logsDir: '/tmp/stagepass-logs-test',
      pathExists: async () => false,
      log: (msg) => logs.push(msg),
      notify: async () => {},
      ensurePhpFpm: async () => ({ ok: true, action: 'start' }),
      runForeground: async () => {
        throw new Error('should not start caddy');
      },
    });
    expect(code).toBe(0);
    expect(logs.some((l) => /Caddyfile missing/.test(l))).toBe(true);
  });

  it('exits 0 on bind failure without KeepAlive loop', async () => {
    const logs = [];
    const certCalls = [];
    const code = await daemon({
      caddyfilePath: '/tmp/Caddyfile',
      projectsPath: '/tmp/projects.json',
      logsDir: '/tmp/stagepass-logs-test',
      pathExists: async (p) => p === '/tmp/Caddyfile',
      log: (msg) => logs.push(msg),
      notify: async () => {},
      ensurePhpFpm: async () => ({ ok: true, action: 'start' }),
      loadProjects: async () => ({ projects: { 'demo.sp': {} } }),
      runCertsCheck: async (opts) => {
        certCalls.push(opts);
        return {
          root: { status: 'ok', reason: 'ok' },
          trust: { trusted: true },
          orphans: [],
          handshakes: [],
        };
      },
      exec: async () => ({ stdout: '', stderr: '', code: 0 }),
      runForeground: async () => {
        throw Object.assign(new Error('listen tcp :443: bind: address already in use'), {
          stderr: 'EADDRINUSE',
        });
      },
    });

    expect(code).toBe(0);
    expect(certCalls).toHaveLength(1);
    expect(certCalls[0].skipHandshake).toBe(true);
    expect(logs.some((l) => /bind|EADDRINUSE|Port 443/i.test(l))).toBe(true);
    expect(logs.some((l) => /certs tls /i.test(l))).toBe(false);
  });

  it('runCaddyForeground attaches piped stderr to Command failed (inherit leaves stderr empty) (#241)', async () => {
    const stderr = sink();
    await expect(
      runCaddyForeground(
        process.execPath,
        ['-e', failScript('listen tcp :443: bind: address already in use')],
        { stdout: sink(), stderr }
      )
    ).rejects.toMatchObject({
      message: expect.stringMatching(/^Command failed:/),
      stderr: expect.stringMatching(/address already in use/),
    });
    expect(stderr.text()).toMatch(/address already in use/);
  });

  it('exits 0 on bind failure when exec rejection has empty stderr (stdio inherit) (#241)', async () => {
    const logs = [];
    const stderr = sink();
    const code = await daemon({
      caddyfilePath: '/tmp/Caddyfile',
      projectsPath: '/tmp/projects.json',
      logsDir: '/tmp/stagepass-logs-test',
      pathExists: async (p) => p === '/tmp/Caddyfile',
      log: (msg) => logs.push(msg),
      notify: async () => {},
      ensurePhpFpm: async () => ({ ok: true, action: 'start' }),
      exec: async () => ({ stdout: '', stderr: '', code: 0 }),
      runForeground: () =>
        runCaddyForeground(
          process.execPath,
          ['-e', failScript('listen tcp :443: bind: address already in use')],
          { stdout: sink(), stderr }
        ),
    });
    expect(code).toBe(0);
    expect(logs.some((l) => /Port 443 bind\/listen failed/i.test(l))).toBe(true);
    expect(stderr.text()).toMatch(/address already in use/);
  });

  it('exits 0 on other permanent Caddy startup failures from piped stderr', async () => {
    const logs = [];
    const stderr = sink();
    const code = await daemon({
      caddyfilePath: '/tmp/Caddyfile',
      projectsPath: '/tmp/projects.json',
      logsDir: '/tmp/stagepass-logs-test',
      pathExists: async (p) => p === '/tmp/Caddyfile',
      log: (msg) => logs.push(msg),
      notify: async () => {},
      ensurePhpFpm: async () => ({ ok: true, action: 'start' }),
      exec: async () => ({ stdout: '', stderr: '', code: 0 }),
      runForeground: () =>
        runCaddyForeground(process.execPath, ['-e', failScript('listen tcp :443: bind: permission denied')], {
          stdout: sink(),
          stderr,
        }),
    });
    expect(code).toBe(0);
    expect(logs.some((l) => /Port 443 bind\/listen failed/i.test(l))).toBe(true);
    expect(stderr.text()).toMatch(/permission denied/);
  });

  it('exits 1 when piped Caddy fails without bind/permission text so KeepAlive can retry', async () => {
    const code = await daemon({
      caddyfilePath: '/tmp/Caddyfile',
      projectsPath: '/tmp/projects.json',
      logsDir: '/tmp/stagepass-logs-test',
      pathExists: async (p) => p === '/tmp/Caddyfile',
      log: () => {},
      notify: async () => {},
      ensurePhpFpm: async () => ({ ok: true, action: 'start' }),
      exec: async () => ({ stdout: '', stderr: '', code: 0 }),
      runForeground: () =>
        runCaddyForeground(process.execPath, ['-e', failScript('caddy panicked unexpectedly')], {
          stdout: sink(),
          stderr: sink(),
        }),
    });
    expect(code).toBe(1);
  });

  it('runCaddyForeground tees Caddy stdout to the daemon log stream (#241)', async () => {
    const stdout = sink();
    await expect(
      runCaddyForeground(process.execPath, ['-e', 'process.stdout.write("caddy console log\\n"); process.exit(1);'], {
        stdout,
        stderr: sink(),
      })
    ).rejects.toMatchObject({
      message: expect.stringMatching(/^Command failed:/),
    });
    expect(stdout.text()).toMatch(/caddy console log/);
  });

  it('runs non-interactive certs check on start (no TLS, no sudo, no prompt)', async () => {
    const logs = [];
    const notifications = [];
    const certCalls = [];
    const execCalls = [];
    const code = await daemon({
      caddyfilePath: '/tmp/Caddyfile',
      projectsPath: '/tmp/projects.json',
      logsDir: '/tmp/stagepass-logs-test',
      pathExists: async (p) => p === '/tmp/Caddyfile',
      log: (msg) => logs.push(msg),
      recordState: false,
      ensurePhpFpm: async () => ({ ok: true, action: 'start' }),
      loadProjects: async () => ({ projects: { 'demo.sp': {} } }),
      exec: async (file, args) => {
        execCalls.push({ file, args: args || [] });
        return { stdout: '', stderr: '', code: 0 };
      },
      runCertsCheck: async (opts) => {
        certCalls.push(opts);
        return {
          root: { status: 'fail', reason: 'missing root' },
          trust: { trusted: false, error: 'no fingerprint' },
          orphans: [{ sha1: 'AA' }],
          handshakes: [],
        };
      },
      notify: async ({ body }) => {
        notifications.push(body);
      },
      runForeground: async () => ({ stdout: '', stderr: '', code: 0 }),
    });
    expect(code).toBe(0);
    expect(certCalls).toHaveLength(1);
    expect(certCalls[0].skipHandshake).toBe(true);
    expect(certCalls[0].domains).toEqual(['demo.sp']);
    expect(certCalls[0].confirm).toBeUndefined();
    expect(logs.some((l) => /certs root: fail missing root/.test(l))).toBe(true);
    expect(logs.some((l) => /certs trust: NOT trusted/.test(l))).toBe(true);
    expect(logs.some((l) => /certs orphans: 1/.test(l))).toBe(true);
    expect(notifications.some((n) => /not trusted/i.test(n))).toBe(true);
    expect(notifications.some((n) => /root problem/i.test(n))).toBe(true);
    expect(execCalls.every((c) => c.file !== 'sudo')).toBe(true);
  });

  it('runNonInteractiveCertsCheck calls existing certs check without prompts or sudo', async () => {
    const execCalls = [];
    const exec = async (file, args) => {
      execCalls.push({ file, args: args || [] });
      return { stdout: '', stderr: '', code: 0 };
    };
    const checkOpts = [];
    const logs = [];
    const notifications = [];
    await runNonInteractiveCertsCheck({
      exec,
      log: (msg) => logs.push(msg),
      notifyProblem: async (body) => {
        notifications.push(body);
      },
      loadProjects: async () => ({ projects: {} }),
      runCertsCheck: async (opts) => {
        checkOpts.push(opts);
        return {
          root: { status: 'ok', reason: 'ok' },
          trust: { trusted: true },
          orphans: [],
        };
      },
    });
    expect(checkOpts).toHaveLength(1);
    expect(checkOpts[0].exec).toBe(exec);
    expect(checkOpts[0].skipHandshake).toBe(true);
    expect(checkOpts[0].confirm).toBeUndefined();
    expect(checkOpts[0].yes).toBeUndefined();
    expect(logs.some((l) => /certs root: ok/.test(l))).toBe(true);
    expect(logs.some((l) => /certs trust: trusted/.test(l))).toBe(true);
    expect(notifications).toEqual([]);
    expect(execCalls.every((c) => c.file !== 'sudo')).toBe(true);
  });

  it('continues to caddy run if certs check throws', async () => {
    const order = [];
    const code = await daemon({
      caddyfilePath: '/tmp/Caddyfile',
      projectsPath: '/tmp/projects.json',
      logsDir: '/tmp/stagepass-logs-test',
      pathExists: async (p) => p === '/tmp/Caddyfile',
      log: () => {},
      notify: async () => {},
      recordState: false,
      ensurePhpFpm: async () => {
        order.push('php');
        return { ok: true, action: 'start' };
      },
      exec: async () => ({ stdout: '', stderr: '', code: 0 }),
      runNonInteractiveCertsCheck: async () => {
        order.push('certs');
        throw new Error('certs exploded');
      },
      runForeground: async () => {
        order.push('caddy');
        return { stdout: '', stderr: '', code: 0 };
      },
    });
    expect(code).toBe(0);
    expect(order).toEqual(['php', 'certs', 'caddy']);
  });

  it('never sudo, kill, or signals port-443 processes', async () => {
    const calls = [];
    const code = await daemon({
      caddyfilePath: '/tmp/Caddyfile',
      projectsPath: '/tmp/projects.json',
      logsDir: '/tmp/stagepass-logs-test',
      pathExists: async (p) => p === '/tmp/Caddyfile',
      log: () => {},
      notify: async () => {},
      recordState: false,
      loadProjects: async () => ({ projects: {} }),
      exec: async (file, args) => {
        calls.push({ file, args: args || [] });
        return { stdout: '', stderr: '', code: 0 };
      },
      runForeground: async (file, args) => {
        calls.push({ file, args: args || [] });
        return { stdout: '', stderr: '', code: 0 };
      },
    });
    expect(code).toBe(0);
    expect(calls.some((c) => c.file === 'sudo' || c.file === 'kill')).toBe(false);
    expect(
      calls.some((c) => (c.args || []).some((a) => /^-?KILL$|^-9$|^kill$/i.test(String(a))))
    ).toBe(false);
    expect(calls.some((c) => c.file === 'lsof')).toBe(false);
    expect(
      calls.some((c) => c.file === 'caddy' && c.args[0] === 'run')
    ).toBe(true);
  });

  it('exits 1 on unexpected caddy failure so KeepAlive can retry', async () => {
    const code = await daemon({
      caddyfilePath: '/tmp/Caddyfile',
      projectsPath: '/tmp/projects.json',
      logsDir: '/tmp/stagepass-logs-test',
      pathExists: async (p) => p === '/tmp/Caddyfile',
      log: () => {},
      notify: async () => {},
      ensurePhpFpm: async () => ({ ok: true, action: 'start' }),
      exec: async () => ({ stdout: '', stderr: '', code: 0 }),
      runForeground: async () => {
        throw new Error('caddy panicked unexpectedly');
      },
    });
    expect(code).toBe(1);
  });

  it('[#74] writes the running daemon version and pid before caddy starts', async () => {
    const writes = [];
    const code = await daemon({
      caddyfilePath: '/tmp/Caddyfile',
      projectsPath: '/tmp/projects.json',
      logsDir: '/tmp/stagepass-logs-test',
      statePath: '/tmp/sp74-daemon.json',
      pathExists: async (p) => p === '/tmp/Caddyfile',
      log: () => {},
      notify: async () => {},
      ensurePhpFpm: async () => ({ ok: true, action: 'start' }),
      exec: async () => ({ stdout: '', stderr: '', code: 0 }),
      writeFile: async (p, c) => {
        writes.push({ p, c });
      },
      runForeground: async () => ({ stdout: '', stderr: '', code: 0 }),
    });
    expect(code).toBe(0);
    expect(writes).toHaveLength(1);
    expect(writes[0].p).toBe('/tmp/sp74-daemon.json');
    expect(JSON.parse(writes[0].c)).toEqual({ version: CLI_VERSION, pid: process.pid });
  });

  it('exits 0 when caddy exits cleanly', async () => {
    const runForeground = vi.fn(async () => ({ stdout: '', stderr: '', code: 0 }));
    const code = await daemon({
      caddyfilePath: '/tmp/Caddyfile',
      projectsPath: '/tmp/projects.json',
      logsDir: '/tmp/stagepass-logs-test',
      pathExists: async (p) => p === '/tmp/Caddyfile',
      log: () => {},
      exec: async () => ({ stdout: '', stderr: '', code: 0 }),
      ensurePhpFpm: async () => ({ ok: true, action: 'start' }),
      runForeground,
    });
    expect(code).toBe(0);
    expect(runForeground).toHaveBeenCalledWith('caddy', [
      'run',
      '--config',
      '/tmp/Caddyfile',
      '--adapter',
      'caddyfile',
    ]);
  });

  it('ensures PHP-FPM and notifies on failure without crashing', async () => {
    const notifications = [];
    const logs = [];
    const runForeground = vi.fn(async () => ({ stdout: '', stderr: '', code: 0 }));
    const code = await daemon({
      caddyfilePath: '/tmp/Caddyfile',
      projectsPath: '/tmp/projects.json',
      logsDir: '/tmp/stagepass-logs-test',
      pathExists: async (p) => p === '/tmp/Caddyfile',
      log: (msg) => logs.push(msg),
      exec: async () => ({ stdout: '', stderr: '', code: 0 }),
      ensurePhpFpm: async () => ({ ok: false, action: 'failed', detail: 'brew missing' }),
      notify: async ({ body }) => {
        notifications.push(body);
      },
      runForeground,
    });
    expect(code).toBe(0);
    expect(logs.some((l) => /php-fpm failed/i.test(l))).toBe(true);
    expect(notifications.some((n) => /PHP-FPM failed/i.test(n))).toBe(true);
  });

  it('notification failures never crash the daemon', async () => {
    const code = await daemon({
      caddyfilePath: '/tmp/Caddyfile',
      projectsPath: '/tmp/projects.json',
      logsDir: '/tmp/stagepass-logs-test',
      pathExists: async (p) => p === '/tmp/Caddyfile',
      log: () => {},
      exec: async () => ({ stdout: '', stderr: '', code: 0 }),
      ensurePhpFpm: async () => ({ ok: false, action: 'failed', detail: 'nope' }),
      notify: async () => {
        throw new Error('osascript exploded');
      },
      runForeground: async () => ({ stdout: '', stderr: '', code: 0 }),
    });
    expect(code).toBe(0);
  });
});
