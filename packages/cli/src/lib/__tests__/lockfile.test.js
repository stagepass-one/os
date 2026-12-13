import { describe, it, expect } from 'vitest';
import path from 'node:path';
import {
  LOCKFILE_PRIORITY,
  listPresentLockfiles,
  lockfileChoiceNote,
  lockfileOutOfSyncLines,
  parsePackageManagerField,
  resolveInstallPlan,
  resolveSpawnTarget,
} from '../lockfile.js';

describe('parsePackageManagerField', () => {
  it('reads Corepack name@version values', () => {
    expect(parsePackageManagerField('pnpm@9.15.0')).toBe('pnpm');
    expect(parsePackageManagerField('yarn@4.0.0')).toBe('yarn');
    expect(parsePackageManagerField('npm@10.8.2')).toBe('npm');
    expect(parsePackageManagerField('bun@1.1.0')).toBe('bun');
  });

  it('accepts a bare supported name', () => {
    expect(parsePackageManagerField('  PNPM  ')).toBe('pnpm');
  });

  it('returns null for missing or unsupported values', () => {
    expect(parsePackageManagerField(undefined)).toBeNull();
    expect(parsePackageManagerField(null)).toBeNull();
    expect(parsePackageManagerField(1)).toBeNull();
    expect(parsePackageManagerField('deno@1.0.0')).toBeNull();
    expect(parsePackageManagerField('')).toBeNull();
  });
});

describe('resolveInstallPlan', () => {
  it('maps each lockfile name to its install command', () => {
    expect(resolveInstallPlan({ presentLockfiles: ['package-lock.json'] })).toMatchObject({
      manager: 'npm',
      args: ['install'],
      command: 'npm install',
      lockfile: 'package-lock.json',
      otherLockfiles: [],
    });
    expect(resolveInstallPlan({ presentLockfiles: ['pnpm-lock.yaml'] }).command).toBe('pnpm install');
    expect(resolveInstallPlan({ presentLockfiles: ['yarn.lock'] }).command).toBe('yarn install');
    expect(resolveInstallPlan({ presentLockfiles: ['bun.lock'] }).command).toBe('bun install');
    expect(resolveInstallPlan({ presentLockfiles: ['bun.lockb'] }).command).toBe('bun install');
  });

  it('picks lockfiles in deterministic order when several exist', () => {
    const plan = resolveInstallPlan({
      presentLockfiles: ['bun.lockb', 'yarn.lock', 'package-lock.json', 'pnpm-lock.yaml'],
    });
    expect(plan.lockfile).toBe('package-lock.json');
    expect(plan.command).toBe('npm install');
    expect(plan.otherLockfiles).toEqual(['pnpm-lock.yaml', 'yarn.lock', 'bun.lockb']);
  });

  it('prefers bun.lock over bun.lockb', () => {
    const plan = resolveInstallPlan({ presentLockfiles: ['bun.lockb', 'bun.lock'] });
    expect(plan.lockfile).toBe('bun.lock');
    expect(plan.otherLockfiles).toEqual(['bun.lockb']);
  });

  it('falls back to packageManager when no lockfile exists', () => {
    expect(
      resolveInstallPlan({ presentLockfiles: [], packageManagerField: 'pnpm@9.1.0' })
    ).toMatchObject({
      manager: 'pnpm',
      command: 'pnpm install',
      lockfile: null,
      otherLockfiles: [],
    });
  });

  it('defaults to npm when there is no lockfile and no packageManager', () => {
    expect(resolveInstallPlan({})).toMatchObject({
      manager: 'npm',
      command: 'npm install',
      lockfile: null,
    });
    expect(
      resolveInstallPlan({ presentLockfiles: [], packageManagerField: 'deno@2' })
    ).toMatchObject({ manager: 'npm', command: 'npm install' });
  });

  it('prefers a lockfile over packageManager', () => {
    const plan = resolveInstallPlan({
      presentLockfiles: ['yarn.lock'],
      packageManagerField: 'pnpm@9.0.0',
    });
    expect(plan.command).toBe('yarn install');
    expect(plan.lockfile).toBe('yarn.lock');
  });
});

describe('listPresentLockfiles', () => {
  it('returns existing names in LOCKFILE_PRIORITY order', async () => {
    const names = new Set(['yarn.lock', 'bun.lock', 'package-lock.json']);
    const present = await listPresentLockfiles('/proj', async (filePath) =>
      names.has(path.basename(filePath))
    );
    expect(present).toEqual(['package-lock.json', 'yarn.lock', 'bun.lock']);
    expect(LOCKFILE_PRIORITY.map((entry) => entry.file)).toEqual([
      'package-lock.json',
      'pnpm-lock.yaml',
      'yarn.lock',
      'bun.lock',
      'bun.lockb',
    ]);
  });
});

describe('resolveSpawnTarget', () => {
  it('keeps the manager name and args on linux and darwin', () => {
    expect(resolveSpawnTarget('npm', ['install'], 'darwin')).toEqual({
      file: 'npm',
      args: ['install'],
      options: {},
    });
    expect(resolveSpawnTarget('pnpm', ['install'], 'linux')).toEqual({
      file: 'pnpm',
      args: ['install'],
      options: {},
    });
    expect(resolveSpawnTarget('yarn', ['install'], 'linux')).toEqual({
      file: 'yarn',
      args: ['install'],
      options: {},
    });
    expect(resolveSpawnTarget('bun', ['install'], 'darwin')).toEqual({
      file: 'bun',
      args: ['install'],
      options: {},
    });
  });

  it('wraps npm, pnpm, and yarn in cmd.exe on win32', () => {
    const env = { ComSpec: 'C:\\Windows\\System32\\cmd.exe' };
    for (const manager of ['npm', 'pnpm', 'yarn']) {
      expect(resolveSpawnTarget(manager, ['install'], 'win32', env)).toEqual({
        file: 'C:\\Windows\\System32\\cmd.exe',
        args: ['/d', '/s', '/c', `"${manager} install"`],
        options: { windowsVerbatimArguments: true },
      });
    }
  });

  it('falls back to cmd.exe when ComSpec is unset', () => {
    expect(resolveSpawnTarget('npm', ['install'], 'win32', {})).toMatchObject({
      file: 'cmd.exe',
      args: ['/d', '/s', '/c', '"npm install"'],
      options: { windowsVerbatimArguments: true },
    });
  });

  it('spawns bun.exe directly on win32', () => {
    expect(resolveSpawnTarget('bun', ['install'], 'win32')).toEqual({
      file: 'bun.exe',
      args: ['install'],
      options: {},
    });
  });

  it('rejects manager or args that are not /^[a-z]+$/', () => {
    expect(() => resolveSpawnTarget('npm.cmd', ['install'], 'win32')).toThrow(/Unsafe package manager name/);
    expect(() => resolveSpawnTarget('npm && calc', ['install'], 'linux')).toThrow(/Unsafe package manager name/);
    expect(() => resolveSpawnTarget('NPM', ['install'], 'linux')).toThrow(/Unsafe package manager name/);
    expect(() => resolveSpawnTarget('cmd', ['install'], 'win32')).toThrow(/Unsafe package manager name/);
    expect(() => resolveSpawnTarget('npm', ['install;rm'], 'linux')).toThrow(/Unsafe package manager argument/);
    expect(() => resolveSpawnTarget('npm', ['-h'], 'darwin')).toThrow(/Unsafe package manager argument/);
    expect(() => resolveSpawnTarget('npm', ['install extra'], 'win32')).toThrow(/Unsafe package manager argument/);
  });
});

describe('lockfile messages', () => {
  it('includes the exact install command and ci warning', () => {
    const lines = lockfileOutOfSyncLines('pnpm install');
    expect(lines.join('\n')).toContain('lockfile is out of sync');
    expect(lines.join('\n')).toContain('`npm ci`');
    expect(lines.join('\n')).toContain('frozen-lockfile');
    expect(lines.join('\n')).toContain('Run: pnpm install');
  });

  it('mentions which lockfile was chosen when several exist', () => {
    const plan = resolveInstallPlan({
      presentLockfiles: ['package-lock.json', 'yarn.lock'],
    });
    expect(lockfileChoiceNote(plan)).toBe('Using package-lock.json (also found yarn.lock).');
    expect(lockfileChoiceNote(resolveInstallPlan({ presentLockfiles: ['yarn.lock'] }))).toBe(
      'Using yarn.lock.'
    );
    expect(lockfileChoiceNote(resolveInstallPlan({}))).toBeNull();
  });
});
