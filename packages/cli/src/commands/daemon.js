import fs from 'fs-extra';
import { spawn as nodeSpawn } from 'node:child_process';
import { createRequire } from 'node:module';
import chalk from 'chalk';
import { defaultExec } from '../lib/exec.js';
import { getCaddyfilePath, getDaemonStatePath, getLogsDir, getProjectsPath } from '../lib/paths.js';
import { runCertsCheck } from '../lib/certs.js';
import { loadProjects } from '../lib/projects.js';
import { ensurePhpFpm } from '../lib/php-fpm.js';
import { notifyMac } from '../lib/notify.js';

const CLI_VERSION = createRequire(import.meta.url)('../../package.json').version;

/** Bytes of Caddy stdio kept for permanent-failure classification (#241). */
const CADDY_OUTPUT_TAIL_BYTES = 16 * 1024;

/**
 * @param {Buffer|string} chunk
 * @returns {string}
 */
function chunkToString(chunk) {
  return Buffer.isBuffer(chunk) ? chunk.toString('utf8') : String(chunk);
}

/**
 * @param {string} tail
 * @param {Buffer|string} chunk
 * @param {number} maxBytes
 * @returns {string}
 */
function appendTail(tail, chunk, maxBytes) {
  const next = tail + chunkToString(chunk);
  return next.length > maxBytes ? next.slice(-maxBytes) : next;
}

/**
 * Run Caddy in the foreground with piped stdio.
 * Tees output to this process so LaunchAgent log redirects still capture it,
 * and keeps a bounded tail so bind/permission errors can be classified.
 * `stdio: 'inherit'` leaves `err.stderr` empty (#241).
 *
 * @param {string} file
 * @param {string[]} fileArgs
 * @param {object} [options]
 * @param {typeof nodeSpawn} [options.spawn]
 * @param {{ write: (chunk: Buffer|string) => unknown }} [options.stdout]
 * @param {{ write: (chunk: Buffer|string) => unknown }} [options.stderr]
 * @param {number} [options.maxTailBytes]
 * @returns {Promise<{ stdout: string, stderr: string, code: number }>}
 */
export function runCaddyForeground(file, fileArgs, options = {}) {
  const spawnFn = options.spawn || nodeSpawn;
  const out = options.stdout || process.stdout;
  const errOut = options.stderr || process.stderr;
  const maxTailBytes = options.maxTailBytes || CADDY_OUTPUT_TAIL_BYTES;

  return new Promise((resolve, reject) => {
    const child = spawnFn(file, fileArgs, {
      stdio: ['ignore', 'pipe', 'pipe'],
      shell: false,
    });

    let tail = '';
    let settled = false;
    const onData = (stream) => (chunk) => {
      tail = appendTail(tail, chunk, maxTailBytes);
      if (stream && typeof stream.write === 'function') {
        stream.write(chunk);
      }
    };

    child.stdout?.on('data', onData(out));
    child.stderr?.on('data', onData(errOut));

    child.on('error', (error) => {
      if (settled) return;
      settled = true;
      const wrapped = /** @type {Error & { code?: string|number, stderr?: string }} */ (
        new Error(error.message || String(error))
      );
      wrapped.code = /** @type {NodeJS.ErrnoException} */ (error).code;
      wrapped.stderr = tail;
      reject(wrapped);
    });

    child.on('close', (code, signal) => {
      if (settled) return;
      settled = true;
      if (code === 0) {
        resolve({ stdout: '', stderr: tail, code: 0 });
        return;
      }
      const err = /** @type {Error & { code?: string|number, signal?: string, stderr?: string }} */ (
        new Error(`Command failed: ${file} ${fileArgs.join(' ')}`)
      );
      err.code = code == null ? signal || 1 : code;
      err.signal = signal || undefined;
      err.stderr = tail;
      reject(err);
    });
  });
}

/**
 * Detect bind / permission failures that will not self-heal on immediate restart.
 * LaunchAgent KeepAlive (SuccessfulExit=false) must not restart-loop on these.
 * @param {string} detail
 * @returns {boolean}
 */
export function isPermanentDaemonFailure(detail) {
  return /permission denied|bind|address already in use|EADDRINUSE|EACCES/i.test(
    String(detail || '')
  );
}

/**
 * Best-effort notification; never throws.
 * @param {object} opts
 */
async function safeNotify(opts) {
  try {
    await (opts.notify || notifyMac)({
      title: opts.title || 'Stagepass',
      body: opts.body,
      exec: opts.exec,
    });
  } catch {
    // ignore
  }
}

/**
 * Non-interactive certs check for the daemon (log + notify only).
 *
 * Calls existing `runCertsCheck` before `caddy run`. Never prompts, repairs,
 * sudoes, or attempts TLS handshakes (Caddy is not up yet). Failures must
 * not abort the daemon.
 *
 * @param {object} ctx
 * @param {import('../lib/exec.js').ExecFn} ctx.exec
 * @param {(msg: string) => void} ctx.log
 * @returns {Promise<void>}
 */
export async function runNonInteractiveCertsCheck(ctx) {
  const log = ctx.log || (() => {});
  const exec = ctx.exec;
  const load = ctx.loadProjects || loadProjects;
  const check = ctx.runCertsCheck || runCertsCheck;
  const notifyProblem =
    ctx.notifyProblem ||
    ((body) =>
      safeNotify({
        exec,
        notify: ctx.notify,
        body,
      }));

  const projectsPath = ctx.projectsPath || getProjectsPath();
  const doc = await load(projectsPath);
  const domains = Object.keys(doc.projects || {});
  const report = await check({
    exec,
    domains,
    skipHandshake: true,
    handshakeTimeoutMs: 2000,
    pathExists: ctx.pathExists,
  });

  log(`certs root: ${report.root?.status} ${report.root?.reason || ''}`.trim());
  log(
    `certs trust: ${report.trust?.trusted ? 'trusted' : 'NOT trusted'}${
      report.trust?.error ? ` (${report.trust.error})` : ''
    }`
  );
  if (report.orphans?.length) {
    log(
      `certs orphans: ${report.orphans.length} (report only; SHA-1 ${report.orphans
        .map((o) => o.sha1 || '?')
        .join(', ')})`
    );
  }
  if (report.trust && !report.trust.trusted) {
    await notifyProblem(
      'Caddy local CA is not trusted. Run: stagepass certs trust'
    );
  }
  if (report.root?.status === 'fail') {
    await notifyProblem(`Certificate root problem: ${report.root.reason}`);
  }
}

/**
 * Non-interactive foreground daemon for LaunchAgent use.
 * Never uses sudo. Ensures PHP-FPM, runs certs check (log only, no TLS handshake),
 * then `caddy run`. Problems are reported via macOS notifications (best effort).
 * Never kills processes on port 443.
 *
 * @param {object} [options]
 * @param {import('../lib/exec.js').ExecFn} [options.exec]
 * @param {(file: string, args: string[], opts?: object) => Promise<unknown>} [options.runForeground]
 * @param {typeof nodeSpawn} [options.spawn]
 * @param {(msg: string) => void} [options.log]
 * @param {(ctx: object) => Promise<void>} [options.runNonInteractiveCertsCheck]
 * @param {typeof runCertsCheck} [options.runCertsCheck]
 * @returns {Promise<number>}
 */
export async function daemon(options = {}) {
  const log =
    options.log ||
    ((msg) => {
      const line = `[stagepass daemon] ${msg}`;
      console.error(line);
    });

  const exec = options.exec || defaultExec;
  const caddyfilePath = options.caddyfilePath || getCaddyfilePath();
  const pathExists = options.pathExists || ((p) => fs.pathExists(p));

  await fs.ensureDir(options.logsDir || getLogsDir());

  // Doctor reads this to see the version that is actually running (#74).
  if (options.recordState !== false) {
    try {
      const writeFile = options.writeFile || ((p, c) => fs.writeFile(p, c, 'utf8'));
      const version = options.version || CLI_VERSION;
      await writeFile(
        options.statePath || getDaemonStatePath(),
        JSON.stringify({ version, pid: process.pid })
      );
    } catch {
      // diagnostic only
    }
  }

  if (!(await pathExists(caddyfilePath))) {
    log(`Caddyfile missing: ${caddyfilePath}`);
    log('Refusing to start. Run: stagepass setup && stagepass link');
    await safeNotify({
      exec,
      notify: options.notify,
      body: 'Caddyfile missing. Run stagepass setup && stagepass link.',
    });
    // Exit 0: permanent until the user fixes config; avoid KeepAlive restart loop.
    return 0;
  }

  // PHP-FPM (non-interactive, never sudo)
  try {
    const php = await (options.ensurePhpFpm || ensurePhpFpm)({
      exec,
      stdio: 'ignore',
    });
    if (php.ok) {
      log(`php-fpm: ${php.action}`);
    } else {
      log(`php-fpm failed: ${php.detail || 'unknown error'}`);
      await safeNotify({
        exec,
        notify: options.notify,
        body: `PHP-FPM failed: ${php.detail || 'unknown error'}`,
      });
    }
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    log(`php-fpm error: ${detail}`);
    await safeNotify({
      exec,
      notify: options.notify,
      body: `PHP-FPM error: ${detail}`,
    });
  }

  // Non-interactive cert check (log only; never prompts; never repairs; never sudo).
  // Skip TLS handshakes: Caddy is not running yet during cold start.
  try {
    const hook =
      options.runNonInteractiveCertsCheck || runNonInteractiveCertsCheck;
    await hook({
      exec,
      log,
      notify: options.notify,
      notifyProblem: (body) =>
        safeNotify({ exec, notify: options.notify, body }),
      projectsPath: options.projectsPath || getProjectsPath(),
      pathExists,
      runCertsCheck: options.runCertsCheck,
      loadProjects: options.loadProjects,
    });
  } catch (error) {
    log(
      `certs check failed (continuing): ${
        error instanceof Error ? error.message : String(error)
      }`
    );
  }

  const args = ['run', '--config', caddyfilePath, '--adapter', 'caddyfile'];
  log(`starting: caddy ${args.join(' ')}`);

  const runForeground =
    options.runForeground ||
    ((file, fileArgs) =>
      runCaddyForeground(file, fileArgs, {
        spawn: options.spawn,
      }));

  try {
    await runForeground('caddy', args);
    log('caddy exited cleanly');
    return 0;
  } catch (error) {
    const err = /** @type {{ message?: string, stderr?: string, code?: string|number }} */ (
      error
    );
    const detail = [err.message, err.stderr].filter(Boolean).join(' | ');
    log(`caddy failed: ${detail}`);
    if (isPermanentDaemonFailure(detail)) {
      log(
        'Port 443 bind/listen failed for the user LaunchAgent. Exiting without KeepAlive retry. Use interactive `stagepass start` (which can resolve conflicts with confirmation), or free port 443, then retry.'
      );
      await safeNotify({
        exec,
        notify: options.notify,
        body: `Caddy could not bind port 443: ${detail}`,
      });
      if (process.stderr.isTTY) {
        console.error(chalk.red(detail));
      }
      // Exit 0 so SuccessfulExit=false KeepAlive does not restart-loop.
      return 0;
    }
    await safeNotify({
      exec,
      notify: options.notify,
      body: `Caddy failed: ${detail}`,
    });
    if (process.stderr.isTTY) {
      console.error(chalk.red(detail));
    }
    return 1;
  }
}
