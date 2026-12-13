import path from 'node:path';

/**
 * Lockfiles checked in this order when more than one is present.
 * @type {ReadonlyArray<{ file: string, manager: 'npm'|'pnpm'|'yarn'|'bun' }>}
 */
export const LOCKFILE_PRIORITY = Object.freeze([
  { file: 'package-lock.json', manager: 'npm' },
  { file: 'pnpm-lock.yaml', manager: 'pnpm' },
  { file: 'yarn.lock', manager: 'yarn' },
  { file: 'bun.lock', manager: 'bun' },
  { file: 'bun.lockb', manager: 'bun' },
]);

const SUPPORTED_MANAGERS = new Set(['npm', 'pnpm', 'yarn', 'bun']);
const SAFE_SPAWN_TOKEN = /^[a-z]+$/;

/**
 * @typedef {'npm'|'pnpm'|'yarn'|'bun'} PackageManager
 */

/**
 * @typedef {object} InstallPlan
 * @property {PackageManager} manager
 * @property {string[]} args
 * @property {string} command human-facing command, e.g. "pnpm install"
 * @property {string|null} lockfile chosen lockfile name, or null when none
 * @property {string[]} otherLockfiles additional lockfiles that were ignored
 */

/**
 * Parse Corepack `packageManager` (`pnpm@9.1.0`) to a supported name.
 * @param {unknown} value
 * @returns {PackageManager|null}
 */
export function parsePackageManagerField(value) {
  if (typeof value !== 'string') return null;
  const name = value.trim().split('@')[0].toLowerCase();
  return SUPPORTED_MANAGERS.has(name) ? /** @type {PackageManager} */ (name) : null;
}

/**
 * Resolve which package manager to run from lockfiles, then `packageManager`, else npm.
 * @param {object} [input]
 * @param {string[]} [input.presentLockfiles] lockfile names that exist in cwd
 * @param {unknown} [input.packageManagerField] `package.json` `packageManager`
 * @returns {InstallPlan}
 */
export function resolveInstallPlan({ presentLockfiles = [], packageManagerField } = {}) {
  const present = new Set(presentLockfiles);
  const ranked = LOCKFILE_PRIORITY.filter((entry) => present.has(entry.file));
  if (ranked.length > 0) {
    const chosen = ranked[0];
    return {
      manager: chosen.manager,
      args: ['install'],
      command: `${chosen.manager} install`,
      lockfile: chosen.file,
      otherLockfiles: ranked.slice(1).map((entry) => entry.file),
    };
  }
  const manager = parsePackageManagerField(packageManagerField) || 'npm';
  return {
    manager,
    args: ['install'],
    command: `${manager} install`,
    lockfile: null,
    otherLockfiles: [],
  };
}

/**
 * @typedef {object} SpawnTarget
 * @property {string} file
 * @property {string[]} args
 * @property {{ windowsVerbatimArguments?: boolean }} options
 */

/**
 * Reject tokens that must not reach a cmd.exe command line.
 * Manager names are the whitelist npm|pnpm|yarn|bun; args are fixed constants
 * such as `install`. Neither comes from user input.
 * @param {string} manager
 * @param {string[]} args
 */
function assertSafeSpawnTokens(manager, args) {
  if (typeof manager !== 'string' || !SAFE_SPAWN_TOKEN.test(manager) || !SUPPORTED_MANAGERS.has(manager)) {
    throw new Error(`Unsafe package manager name: ${String(manager)}`);
  }
  if (!Array.isArray(args) || args.some((arg) => typeof arg !== 'string' || !SAFE_SPAWN_TOKEN.test(arg))) {
    throw new Error('Unsafe package manager argument');
  }
}

/**
 * Spawn target for the project package manager without a shell.
 *
 * On win32, npm/pnpm/yarn must run via cmd.exe (CVE-2024-27980: spawning a
 * .cmd/.bat without a shell throws EINVAL). bun is bun.exe. Manager and args
 * must match /^[a-z]+$/ so the cmd.exe line is never built from user input.
 *
 * @param {string} manager
 * @param {string[]} args
 * @param {NodeJS.Platform} [platform]
 * @param {NodeJS.ProcessEnv} [env]
 * @returns {SpawnTarget}
 */
export function resolveSpawnTarget(manager, args, platform = process.platform, env = process.env) {
  assertSafeSpawnTokens(manager, args);
  if (platform !== 'win32') {
    return { file: manager, args, options: {} };
  }
  if (manager === 'bun') {
    return { file: 'bun.exe', args, options: {} };
  }
  return {
    file: env.ComSpec || 'cmd.exe',
    args: ['/d', '/s', '/c', `"${manager} ${args.join(' ')}"`],
    options: { windowsVerbatimArguments: true },
  };
}

/**
 * Lockfiles present in `cwd`, in `LOCKFILE_PRIORITY` order.
 * @param {string} cwd
 * @param {(filePath: string) => boolean | Promise<boolean>} exists
 * @returns {Promise<string[]>}
 */
export async function listPresentLockfiles(cwd, exists) {
  const present = [];
  for (const { file } of LOCKFILE_PRIORITY) {
    if (await exists(path.join(cwd, file))) present.push(file);
  }
  return present;
}

/**
 * Warning lines when package.json was written but the lockfile was not synced.
 * @param {string} command e.g. "pnpm install"
 * @returns {string[]}
 */
export function lockfileOutOfSyncLines(command) {
  return [
    'Warning: package.json was updated but the lockfile is out of sync.',
    '`npm ci` and frozen-lockfile installs will fail until it is synced.',
    `Run: ${command}`,
  ];
}

/**
 * One-line note when several lockfiles exist.
 * @param {InstallPlan} plan
 * @returns {string|null}
 */
export function lockfileChoiceNote(plan) {
  if (!plan.lockfile) return null;
  if (plan.otherLockfiles.length === 0) return `Using ${plan.lockfile}.`;
  return `Using ${plan.lockfile} (also found ${plan.otherLockfiles.join(', ')}).`;
}
