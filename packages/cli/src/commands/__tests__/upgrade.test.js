import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import os from 'node:os';
import path from 'node:path';
import fsx from 'fs-extra';
import {
  applyStagepassVersions,
  findStagepassDeps,
  resolvePackageTarget,
  resolveUpgradeTargets,
  runUpgradeInstall,
  upgrade,
} from '../upgrade.js';
import { resolveSpawnTarget } from '../../lib/lockfile.js';

/**
 * Expected spawn(file, args, options) for a package-manager install.
 * @param {string} manager
 * @param {object} [opts]
 * @param {string} [opts.cwd]
 * @param {NodeJS.Platform} [opts.platform]
 */
function expectedInstallSpawn(manager, { cwd, platform } = {}) {
  const target = resolveSpawnTarget(manager, ['install'], platform);
  return [
    target.file,
    target.args,
    expect.objectContaining({
      ...(cwd ? { cwd } : {}),
      shell: false,
      ...target.options,
    }),
  ];
}

describe('upgrade helpers', () => {
  it('finds @stagepass/* in dependencies and devDependencies', () => {
    const found = findStagepassDeps({
      dependencies: { '@stagepass/loader': '1.0.0', lodash: '4' },
      devDependencies: { '@stagepass/modules': '1.2.0' },
    });
    expect(found).toEqual([
      { section: 'dependencies', name: '@stagepass/loader', from: '1.0.0' },
      { section: 'devDependencies', name: '@stagepass/modules', from: '1.2.0' },
    ]);
  });

  it('rewrites versions to the target', () => {
    const { next, changes } = applyStagepassVersions(
      {
        dependencies: { '@stagepass/loader': '1.0.0' },
        devDependencies: { '@stagepass/cli': '^1.0.0', other: '1' },
      },
      '2.0.0'
    );
    expect(next.dependencies['@stagepass/loader']).toBe('2.0.0');
    expect(next.devDependencies['@stagepass/cli']).toBe('2.0.0');
    expect(next.devDependencies.other).toBe('1');
    expect(changes).toHaveLength(2);
  });

  const pub = (latest, versions) => ({ distTags: { latest }, versions });

  it('defaults to ^<latest published>, never a staged version', () => {
    expect(resolvePackageTarget('@stagepass/loader', undefined, pub('2.0.0', ['1.2.0', '2.0.0'])).spec).toBe('^2.0.0');
    expect(resolvePackageTarget('@stagepass/loader', undefined, pub('2.2.0', ['2.0.0', '2.2.0'])).spec).toBe('^2.2.0');
    // latest moved to a new major: stay in 2.x (no breaking upgrade)
    expect(resolvePackageTarget('@stagepass/loader', undefined, pub('3.0.0', ['2.0.0', '2.3.1', '3.0.0'])).spec).toBe('^2.3.1');
  });

  it('marks an online resolved latest as offline: false', () => {
    expect(resolvePackageTarget('@stagepass/loader', undefined, pub('2.0.0', ['1.2.0', '2.0.0']))).toEqual({
      spec: '^2.0.0',
      resolved: '2.0.0',
      offline: false,
    });
  });

  it('falls back to ^2 offline', () => {
    expect(resolvePackageTarget('@stagepass/loader', undefined, null)).toEqual({ spec: '^2', resolved: null, offline: true });
  });

  it('rejects an explicit version that is not published (staged only)', () => {
    expect(() => resolvePackageTarget('@stagepass/loader', '2.2.0', pub('2.0.0', ['2.0.0']))).toThrow(/No published/);
    expect(() => resolvePackageTarget('@stagepass/loader', '^2.2.0', pub('2.0.0', ['2.0.0']))).toThrow(/No published/);
    expect(resolvePackageTarget('@stagepass/loader', '^2.0.0', pub('2.0.0', ['2.0.0'])).spec).toBe('^2.0.0');
    expect(resolvePackageTarget('@stagepass/loader', 'v2.0.0', pub('2.0.0', ['2.0.0'])).spec).toBe('2.0.0');
    expect(() => resolvePackageTarget('@stagepass/loader', '2.0.0', null)).toThrow(/offline/);
  });

  it('resolves dist-tags to their published version', () => {
    expect(resolvePackageTarget('@stagepass/loader', 'latest', pub('2.0.0', ['2.0.0'])).spec).toBe('2.0.0');
    expect(() => resolvePackageTarget('@stagepass/loader', 'next', pub('2.0.0', ['2.0.0']))).toThrow(/no dist-tag "next"/);
  });

  it('rejects unsafe literal --version values', () => {
    expect(() => resolvePackageTarget('@stagepass/loader', '2"><script>', pub('2.0.0', ['2.0.0']))).toThrow(/Invalid --version/);
  });

  it('resolveUpgradeTargets looks up each package once', async () => {
    const fetchPublished = vi.fn(async (name) => (name === '@stagepass/modules' ? pub('2.0.0', ['2.0.0']) : pub('2.2.0', ['2.0.0', '2.2.0'])));
    const { targets } = await resolveUpgradeTargets(undefined, ['@stagepass/loader', '@stagepass/modules', '@stagepass/loader'], { fetchPublished });
    expect(targets['@stagepass/loader'].spec).toBe('^2.2.0');
    expect(targets['@stagepass/modules'].spec).toBe('^2.0.0');
    expect(fetchPublished).toHaveBeenCalledTimes(2);
  });
});

describe('upgrade command', () => {
  /** @type {string} */
  let dir;
  beforeEach(async () => {
    dir = await fsx.mkdtemp(path.join(os.tmpdir(), 'sp-upgrade-'));
  });
  afterEach(async () => {
    await fsx.remove(dir);
  });

  const noProjects = async () => ({ projects: {} });
  const baseDeps = (logs, extra = {}) => ({
    cwd: dir,
    fetchPublished: async () => ({ distTags: { latest: '2.2.0' }, versions: ['2.0.0', '2.2.0'] }),
    log: (m) => logs.push(String(m ?? '')),
    isTTY: false,
    loadProjects: noProjects,
    detectSite: vi.fn(async () => {
      throw new Error('detectSite must not be called');
    }),
    spawn: vi.fn(async () => ({ code: 0 })),
    ...extra,
  });

  async function oldStyleProject({ tsconfigTypes = ['@stagepass/loader'], agents = '# app\n\nNotes by me.\n', modulesDep = false } = {}) {
    const pkg = {
      name: 'app',
      devDependencies: { '@stagepass/loader': '^2.0.0', ...(modulesDep ? { '@stagepass/modules': '^2.0.0' } : {}) },
    };
    await fsx.writeFile(path.join(dir, 'package.json'), JSON.stringify(pkg, null, 2) + '\n');
    await fsx.writeFile(path.join(dir, 'stagepass.json'), JSON.stringify({ name: 'app', modules: modulesDep, version: 1 }, null, 2) + '\n');
    await fsx.writeFile(
      path.join(dir, 'tsconfig.json'),
      JSON.stringify({ compilerOptions: { strict: true, types: tsconfigTypes }, include: ['src'] }, null, 2) + '\n'
    );
    if (agents != null) await fsx.writeFile(path.join(dir, 'AGENTS.md'), agents);
  }

  it('writes package.json, stagepass.json, AGENTS.md and types, then runs npm install', async () => {
    await oldStyleProject({ modulesDep: true });
    const logs = [];
    const exec = vi.fn();
    const spawn = vi.fn(async () => ({ code: 0 }));
    const code = await upgrade({ siteModules: 'cookies' }, baseDeps(logs, { exec, spawn }));
    expect(code).toBe(0);
    expect(exec).not.toHaveBeenCalled();
    expect(spawn).toHaveBeenCalledTimes(1);
    expect(spawn).toHaveBeenCalledWith(...expectedInstallSpawn('npm', { cwd: dir }));
    const pkg = await fsx.readJson(path.join(dir, 'package.json'));
    expect(pkg.devDependencies['@stagepass/loader']).toBe('^2.2.0');
    expect(pkg.devDependencies['@stagepass/modules']).toBe('^2.2.0');
    const sp = await fsx.readJson(path.join(dir, 'stagepass.json'));
    expect(sp.modules).toEqual(['cookies']);
    const agents = await fsx.readFile(path.join(dir, 'AGENTS.md'), 'utf8');
    expect(agents.startsWith('# app\n\nNotes by me.\n')).toBe(true);
    expect(agents).toContain('<!-- stagepass:begin -->');
    expect(agents).toContain('AGENTS.stagepass.md');
    expect(agents).not.toContain('sp.cookies.bake');
    const guide = await fsx.readFile(path.join(dir, 'AGENTS.stagepass.md'), 'utf8');
    expect(guide).toContain('sp.cookies');
    expect(guide).toContain('stagepass:managed');
    expect(await fsx.pathExists(path.join(dir, '.cursor'))).toBe(false);
    expect(await fsx.pathExists(path.join(dir, '.cursor/rules/stagepass.mdc'))).toBe(false);
    const ts = await fsx.readJson(path.join(dir, 'tsconfig.json'));
    expect(ts.compilerOptions.types).toEqual(['@stagepass/loader', '@stagepass/modules/cookies']);
    expect(ts.compilerOptions.strict).toBe(true);
    expect(ts.include).toEqual(['src']);
    const out = logs.join('\n');
    expect(out).toContain('npm install');
    expect(out).not.toContain('not run automatically');
    expect(out).toContain('cdn.stagepass.one/modules@2/cookies.min.js');
    expect(out).not.toContain('inject.min.js');
    expect(out).toContain('https://YOUR-PRODUCTION-URL/js/main.js');
    expect(out).not.toContain('jsDelivr alternative (major pin @2)');
  });

  it('prints a jsDelivr footer when origin is a GitHub remote', async () => {
    await oldStyleProject({ modulesDep: true });
    const logs = [];
    const code = await upgrade(
      { siteModules: 'cookies' },
      baseDeps(logs, {
        exec: vi.fn(),
        readGitRef: async () => ({
          gitRemote: 'https://github.com/acme/widgets.git',
          gitBranch: 'develop',
        }),
      })
    );
    expect(code).toBe(0);
    const out = logs.join('\n');
    expect(out).toContain('https://cdn.jsdelivr.net/gh/acme/widgets@develop/dist/main.js');
    expect(out).toContain('https://cdn.jsdelivr.net/gh/acme/widgets@develop/dist/styles.css');
    expect(out).toContain('public repos');
  });

  it('does not print a malicious repo name in the footer', async () => {
    await oldStyleProject({ modulesDep: true });
    const before = await snapshot(dir);
    const logs = [];
    const code = await upgrade(
      { siteModules: 'cookies' },
      baseDeps(logs, {
        readGitRef: async () => ({
          gitRemote: 'git@github.com:acme/foo"><img src=x>.git',
          gitBranch: 'main',
        }),
      })
    );
    expect(code).toBe(1);
    expect(await snapshot(dir)).toEqual(before);
    const out = logs.join('\n');
    expect(out).toMatch(/Invalid name/);
    expect(out).not.toContain('<img');
    expect(out).not.toContain('cdn.jsdelivr.net/gh/');
    expect(out).not.toContain('Updated package.json');
    expect(out).not.toContain('YOUR-PRODUCTION-URL');
  });

  it('--dry-run prints the plan and writes nothing', async () => {
    await oldStyleProject();
    const before = await snapshot(dir);
    const logs = [];
    const code = await upgrade({ dryRun: true, siteModules: 'none' }, baseDeps(logs));
    expect(code).toBe(0);
    expect(await snapshot(dir)).toEqual(before);
    const out = logs.join('\n');
    expect(out).toContain('AGENTS.md: managed block added');
    expect(out).not.toContain('.cursor/rules/stagepass.mdc');
    expect(out).toContain('Dry run');
  });

  it('writes the Cursor rule with --cursor-rule and refreshes an existing one', async () => {
    await oldStyleProject({ modulesDep: true });
    const createdLogs = [];
    const created = await upgrade(
      { siteModules: 'cookies', cursorRule: true },
      baseDeps(createdLogs, { exec: vi.fn() })
    );
    expect(created).toBe(0);
    const rulePath = path.join(dir, '.cursor/rules/stagepass.mdc');
    const createdRule = await fsx.readFile(rulePath, 'utf8');
    expect(createdRule).toContain('@AGENTS.stagepass.md');
    expect(createdLogs.join('\n')).toContain('.cursor/rules/stagepass.mdc: created');

    const withTail = createdRule.replace(
      '<!-- stagepass:end -->',
      '<!-- stagepass:end -->\nKeep this tail.\n'
    );
    await fsx.writeFile(rulePath, withTail);
    const refreshedLogs = [];
    const refreshed = await upgrade(
      { siteModules: 'cookies' },
      baseDeps(refreshedLogs, { exec: vi.fn() })
    );
    expect(refreshed).toBe(0);
    const after = await fsx.readFile(rulePath, 'utf8');
    expect(after).toContain('Keep this tail.');
    expect(after).toContain('@AGENTS.stagepass.md');
    expect(await fsx.pathExists(rulePath)).toBe(true);
  });

  it('refreshes only the managed block on a second run', async () => {
    await oldStyleProject();
    await upgrade({ siteModules: 'all' }, baseDeps([]));
    const p = path.join(dir, 'AGENTS.md');
    const edited = (await fsx.readFile(p, 'utf8')) + '\nMy footer.\n';
    await fsx.writeFile(p, edited);
    await upgrade({ siteModules: 'none' }, baseDeps([]));
    const after = await fsx.readFile(p, 'utf8');
    expect(after).toContain('Notes by me.');
    expect(after).toContain('My footer.');
    expect(after.match(/<!-- stagepass:begin -->/g)).toHaveLength(1);
    expect(after).not.toContain('sp.cookies.bake');
    const guide = await fsx.readFile(path.join(dir, 'AGENTS.stagepass.md'), 'utf8');
    expect(guide).toContain('`sp.cookies`: not available');
    const ts = await fsx.readJson(path.join(dir, 'tsconfig.json'));
    expect(ts.compilerOptions.types).toEqual(['@stagepass/loader']);
  });

  it('creates AGENTS.md when missing', async () => {
    await oldStyleProject({ agents: null });
    await upgrade({ siteModules: 'none' }, baseDeps([]));
    const agents = await fsx.readFile(path.join(dir, 'AGENTS.md'), 'utf8');
    expect(agents).toContain('<!-- stagepass:end -->');
    expect(agents.startsWith('# app (Stagepass project)\n')).toBe(true);
    expect(await fsx.pathExists(path.join(dir, 'AGENTS.stagepass.md'))).toBe(true);
  });

  it('skips a tsconfig with comments and prints a hint', async () => {
    await oldStyleProject();
    const raw = '{\n  // my comment\n  "compilerOptions": { "types": ["@stagepass/loader"] }\n}\n';
    await fsx.writeFile(path.join(dir, 'tsconfig.json'), raw);
    const logs = [];
    await upgrade({ siteModules: 'cookies' }, baseDeps(logs));
    expect(await fsx.readFile(path.join(dir, 'tsconfig.json'), 'utf8')).toBe(raw);
    expect(logs.join('\n')).toMatch(/tsconfig\.json.*comments/);
  });

  it('non-TTY without site or list keeps the existing list', async () => {
    await oldStyleProject();
    await fsx.writeJson(path.join(dir, 'stagepass.json'), { name: 'app', modules: ['maintenance'], version: 1 });
    const logs = [];
    await upgrade({}, baseDeps(logs));
    expect((await fsx.readJson(path.join(dir, 'stagepass.json'))).modules).toEqual(['maintenance']);
    expect(logs.join('\n')).toContain('inferred from stagepass.json');
  });

  it('non-TTY keeps legacy "modules": true as ["all"] with a hint', async () => {
    await oldStyleProject({ modulesDep: true, tsconfigTypes: ['@stagepass/loader', '@stagepass/modules'] });
    const logs = [];
    await upgrade({}, baseDeps(logs));
    expect((await fsx.readJson(path.join(dir, 'stagepass.json'))).modules).toEqual(['all']);
    const ts = await fsx.readJson(path.join(dir, 'tsconfig.json'));
    expect(ts.compilerOptions.types).toEqual(['@stagepass/loader', '@stagepass/modules']);
    const out = logs.join('\n');
    expect(out).toContain('legacy "modules": true');
    expect(out).toContain('--site-modules cookies');
  });

  it('non-TTY without anything falls back to [] with a hint', async () => {
    await oldStyleProject({ modulesDep: true });
    await fsx.writeJson(path.join(dir, 'stagepass.json'), { name: 'app', version: 1 });
    const logs = [];
    await upgrade({}, baseDeps(logs));
    expect((await fsx.readJson(path.join(dir, 'stagepass.json'))).modules).toEqual([]);
    const out = logs.join('\n');
    expect(out).toContain('Pass --site-modules');
    expect(out).toContain('does not show which module tags run');
  });

  it('uses live detection from the stagepass.json origin', async () => {
    await oldStyleProject();
    await fsx.writeJson(path.join(dir, 'stagepass.json'), { name: 'app', modules: [], origin: 'app.webflow.io', version: 1 });
    const detectSite = vi.fn(async () => ({
      ok: true,
      url: 'https://app.webflow.io/',
      loader: { version: '2', cdn: 'jsdelivr' },
      modules: [{ id: 'inject', version: '2', cdn: 'jsdelivr' }],
      list: ['inject'],
    }));
    const logs = [];
    await upgrade({}, baseDeps(logs, { detectSite }));
    expect(detectSite).toHaveBeenCalledWith('app.webflow.io');
    const sp = await fsx.readJson(path.join(dir, 'stagepass.json'));
    expect(sp.modules).toEqual(['inject']);
    expect(sp.origin).toBe('app.webflow.io');
  });

  it('asks interactively when the site is unreachable', async () => {
    await oldStyleProject();
    const detectSite = vi.fn(async () => ({ ok: false, error: 'Site did not answer within 5 s.' }));
    const answers = ['cookies, maintenance'];
    const rl = { question: vi.fn(async () => answers.shift() ?? ''), close: vi.fn() };
    const logs = [];
    const code = await upgrade(
      { site: 'app.webflow.io' },
      baseDeps(logs, { detectSite, isTTY: true, createReadline: () => rl })
    );
    expect(code).toBe(0);
    expect(rl.question).toHaveBeenCalledTimes(1);
    expect(rl.close).toHaveBeenCalled();
    const sp = await fsx.readJson(path.join(dir, 'stagepass.json'));
    expect(sp.modules).toEqual(['cookies', 'maintenance']);
    expect(sp.origin).toBe('app.webflow.io');
    expect(logs.join('\n')).toContain('did not answer');
  });

  it('rejects an unknown module name', async () => {
    await oldStyleProject();
    const logs = [];
    const code = await upgrade({ siteModules: 'cookies,evil' }, baseDeps(logs));
    expect(code).toBe(1);
  });

  it('rejects an http or credential site', async () => {
    await oldStyleProject();
    expect(await upgrade({ site: 'http://app.webflow.io' }, baseDeps([]))).toBe(1);
    expect(await upgrade({ site: 'https://u:p@app.webflow.io' }, baseDeps([]))).toBe(1);
  });

  it('[P-2][INV-3] leaves symlinked AGENTS.md byte-identical and exits 0 with note', async () => {
    const outside = await fsx.mkdtemp(path.join(os.tmpdir(), 'sp-upgrade-agents-out-'));
    try {
      const agentsOutside = path.join(outside, 'AGENTS.md');
      await fsx.writeFile(agentsOutside, '# outside agents\n');
      await oldStyleProject({ agents: null, modulesDep: true });
      await fsx.symlink(agentsOutside, path.join(dir, 'AGENTS.md'));
      const before = await fsx.readFile(agentsOutside, 'utf8');
      const logs = [];
      const code = await upgrade(
        { skipSite: true, yes: true, siteModules: 'cookies' },
        baseDeps(logs)
      );
      expect(code).toBe(0);
      expect(logs.join('\n')).toMatch(/AGENTS\.md is a symlink; left unchanged/);
      expect(await fsx.readFile(agentsOutside, 'utf8')).toBe(before);
    } finally {
      await fsx.remove(outside);
    }
  });

  it('leaves a hand-edited AGENTS.stagepass.md unless --yes or the TTY confirms', async () => {
    await oldStyleProject();
    expect(await upgrade({ siteModules: 'none' }, baseDeps([]))).toBe(0);
    const file = path.join(dir, 'AGENTS.stagepass.md');
    const hand = `${await fsx.readFile(file, 'utf8')}hand edited\n`;
    await fsx.writeFile(file, hand);

    const logs = [];
    expect(await upgrade({ siteModules: 'none' }, baseDeps(logs))).toBe(0);
    expect(await fsx.readFile(file, 'utf8')).toBe(hand);
    expect(logs.join('\n')).toContain('stagepass upgrade --yes');

    const rl = { question: vi.fn(async () => 'n'), close: vi.fn() };
    const asked = [];
    expect(
      await upgrade({ siteModules: 'none' }, baseDeps(asked, { isTTY: true, createReadline: () => rl }))
    ).toBe(0);
    expect(rl.question).toHaveBeenCalled();
    expect(await fsx.readFile(file, 'utf8')).toBe(hand);
    expect(asked.join('\n')).toContain('left unchanged');

    expect(await upgrade({ siteModules: 'none', yes: true }, baseDeps([]))).toBe(0);
    const replaced = await fsx.readFile(file, 'utf8');
    expect(replaced).not.toContain('hand edited');
    expect(await upgrade({ siteModules: 'none' }, baseDeps([]))).toBe(0);
    expect(await fsx.readFile(file, 'utf8')).toBe(replaced);
  });

  it('warns when php is on and api/lib is missing, and does not copy the boilerplate', async () => {
    await oldStyleProject();
    await fsx.writeJson(path.join(dir, 'stagepass.json'), { name: 'app', modules: [], php: true, version: 1 });
    const logs = [];
    expect(await upgrade({ siteModules: 'none' }, baseDeps(logs))).toBe(0);
    expect(logs.join('\n')).toContain('api/lib/');
    expect(await fsx.pathExists(path.join(dir, 'api', 'lib'))).toBe(false);
    const guide = await fsx.readFile(path.join(dir, 'AGENTS.stagepass.md'), 'utf8');
    expect(guide).toContain('Do not rebuild');
    expect(guide).not.toContain('load_dotenv(');
  });

  it('[P-2][INV-3] refuses symlinked package.json with exit 1 and leaves target unchanged', async () => {
    const outside = await fsx.mkdtemp(path.join(os.tmpdir(), 'sp-upgrade-pkg-out-'));
    try {
      const pkgOutside = path.join(outside, 'package.json');
      const pkg = {
        name: 'app',
        devDependencies: { '@stagepass/loader': '^2.0.0' },
      };
      await fsx.writeFile(pkgOutside, JSON.stringify(pkg, null, 2) + '\n');
      await fsx.writeFile(
        path.join(dir, 'stagepass.json'),
        JSON.stringify({ name: 'app', modules: [], version: 1 }, null, 2) + '\n'
      );
      await fsx.symlink(pkgOutside, path.join(dir, 'package.json'));
      const before = await fsx.readFile(pkgOutside, 'utf8');
      const logs = [];
      const code = await upgrade({ skipSite: true, yes: true }, baseDeps(logs));
      expect(code).toBe(1);
      expect(logs.join('\n')).toMatch(/package\.json is a symlink/);
      expect(await fsx.readFile(pkgOutside, 'utf8')).toBe(before);
    } finally {
      await fsx.remove(outside);
    }
  });
});

describe('upgrade: editor types retrofit', () => {
  /** @type {string} */
  let dir;
  beforeEach(async () => {
    dir = await fsx.mkdtemp(path.join(os.tmpdir(), 'sp-upgrade-types-'));
  });
  afterEach(async () => {
    await fsx.remove(dir);
  });

  const deps = (logs) => ({
    cwd: dir,
    fetchPublished: async () => ({ distTags: { latest: '2.2.0' }, versions: ['2.0.0', '2.2.0'] }),
    log: (m) => logs.push(String(m ?? '')),
    isTTY: false,
    loadProjects: async () => ({ projects: {} }),
    detectSite: vi.fn(async () => {
      throw new Error('detectSite must not be called');
    }),
    spawn: vi.fn(async () => ({ code: 0 })),
  });

  async function writePkg(extra = {}) {
    await fsx.writeJson(path.join(dir, 'package.json'), { name: 'app', ...extra }, { spaces: 2 });
  }

  it('(a) no config writes stagepass.d.ts and the loader devDependency', async () => {
    await writePkg();
    await fsx.writeJson(path.join(dir, 'stagepass.json'), { name: 'app', modules: [], version: 1 });
    const logs = [];
    expect(await upgrade({ skipSite: true, yes: true }, deps(logs))).toBe(0);
    expect(await fsx.pathExists(path.join(dir, 'tsconfig.json'))).toBe(false);
    const dts = await fsx.readFile(path.join(dir, 'stagepass.d.ts'), 'utf8');
    expect(dts).toContain('@stagepass-types');
    expect(dts).toContain('/// <reference types="@stagepass/loader" />');
    expect(dts).not.toContain('@stagepass/modules');
    const pkg = await fsx.readJson(path.join(dir, 'package.json'));
    expect(pkg.devDependencies).toEqual({ '@stagepass/loader': '^2.2.0' });
    const out = logs.join('\n');
    expect(out).toContain('npm install');
    expect(out).toContain('TypeScript: Restart TS Server');
    expect(out).toContain(
      'No tsconfig.json or jsconfig.json: editors only load stagepass.d.ts as part of a project. Add a jsconfig.json (or tsconfig.json) that includes your sources, for example {"include": ["src", "stagepass.d.ts"]}, then run stagepass upgrade again.'
    );
    expect(await fsx.pathExists(path.join(dir, 'jsconfig.json'))).toBe(false);
  });

  it('(b) jsconfig without a types array is left unchanged and a covered stagepass.d.ts is written', async () => {
    await writePkg({ devDependencies: { typescript: '^5.6.0' } });
    await fsx.writeJson(path.join(dir, 'stagepass.json'), { name: 'app', modules: ['cookies'], version: 1 });
    await fsx.writeJson(
      path.join(dir, 'jsconfig.json'),
      { compilerOptions: { checkJs: true, strict: true }, include: ['src'] },
      { spaces: 2 }
    );
    const before = await fsx.readFile(path.join(dir, 'jsconfig.json'), 'utf8');
    const logs = [];
    expect(await upgrade({ skipSite: true, yes: true }, deps(logs))).toBe(0);
    expect(await fsx.readFile(path.join(dir, 'jsconfig.json'), 'utf8')).toBe(before);
    expect(JSON.parse(before).compilerOptions.types).toBeUndefined();
    const dts = await fsx.readFile(path.join(dir, 'src/stagepass.d.ts'), 'utf8');
    expect(dts).toContain('/// <reference types="@stagepass/loader" />');
    expect(dts).toContain('/// <reference types="@stagepass/modules/cookies" />');
    const pkg = await fsx.readJson(path.join(dir, 'package.json'));
    expect(pkg.devDependencies['@stagepass/loader']).toBe('^2.2.0');
    expect(pkg.devDependencies['@stagepass/modules']).toBe('^2.2.0');
    expect(pkg.devDependencies.typescript).toBe('^5.6.0');
    expect(logs.join('\n')).toMatch(/no compilerOptions\.types/);
  });

  it('(c) tsconfig with comments is not edited', async () => {
    await writePkg();
    await fsx.writeJson(path.join(dir, 'stagepass.json'), { name: 'app', modules: [], version: 1 });
    const raw = '{\n  // keep\n  "compilerOptions": { "strict": true },\n  "include": ["src/**/*.ts"]\n}\n';
    await fsx.writeFile(path.join(dir, 'tsconfig.json'), raw);
    const logs = [];
    expect(await upgrade({ skipSite: true, yes: true }, deps(logs))).toBe(0);
    expect(await fsx.readFile(path.join(dir, 'tsconfig.json'), 'utf8')).toBe(raw);
    const dts = await fsx.readFile(path.join(dir, 'src/stagepass.d.ts'), 'utf8');
    expect(dts).toContain('/// <reference types="@stagepass/loader" />');
    expect(logs.join('\n')).toMatch(/tsconfig\.json.*comments/);
  });

  it('(d) plain tsconfig with a types array keeps the types-array update', async () => {
    await writePkg({
      devDependencies: { '@stagepass/loader': '^2.0.0', '@stagepass/modules': '^2.0.0' },
    });
    await fsx.writeJson(path.join(dir, 'stagepass.json'), { name: 'app', modules: ['cookies'], version: 1 });
    await fsx.writeJson(
      path.join(dir, 'tsconfig.json'),
      { compilerOptions: { strict: true, types: ['@stagepass/loader', 'vite/client'] }, include: ['src'] },
      { spaces: 2 }
    );
    expect(await upgrade({ skipSite: true, yes: true }, deps([]))).toBe(0);
    const ts = await fsx.readJson(path.join(dir, 'tsconfig.json'));
    expect(ts.compilerOptions.types).toEqual(['@stagepass/loader', '@stagepass/modules/cookies', 'vite/client']);
    expect(ts.compilerOptions.strict).toBe(true);
    expect(ts.include).toEqual(['src']);
    expect(await fsx.pathExists(path.join(dir, 'stagepass.d.ts'))).toBe(false);
    expect(await fsx.pathExists(path.join(dir, 'src/stagepass.d.ts'))).toBe(false);
  });

  it('(e) does not overwrite a user-owned stagepass.d.ts', async () => {
    await writePkg();
    await fsx.writeJson(path.join(dir, 'stagepass.json'), { name: 'app', modules: [], version: 1 });
    const owned = '// my types\nexport {};\n';
    await fsx.writeFile(path.join(dir, 'stagepass.d.ts'), owned);
    const logs = [];
    expect(await upgrade({ skipSite: true, yes: true }, deps(logs))).toBe(0);
    expect(await fsx.readFile(path.join(dir, 'stagepass.d.ts'), 'utf8')).toBe(owned);
    expect(logs.join('\n')).toMatch(/no @stagepass-types marker/);
  });

  it('(f) --dry-run writes nothing', async () => {
    await writePkg();
    await fsx.writeJson(path.join(dir, 'stagepass.json'), { name: 'app', modules: [], version: 1 });
    const before = await snapshot(dir);
    const logs = [];
    expect(await upgrade({ dryRun: true, skipSite: true, yes: true }, deps(logs))).toBe(0);
    expect(await snapshot(dir)).toEqual(before);
    const out = logs.join('\n');
    expect(out).toContain('stagepass.d.ts:');
    expect(out).toContain('@stagepass/loader: add ^2.2.0');
    expect(out).toContain('Dry run');
    expect(out).not.toContain('not run automatically');
    expect(out).toContain('No tsconfig.json or jsconfig.json: editors only load stagepass.d.ts as part of a project.');
  });

  it('(g) retrofits types when stagepass.json is missing', async () => {
    await writePkg();
    const js = '{\n  "compilerOptions": { "checkJs": true }\n}\n';
    await fsx.writeFile(path.join(dir, 'jsconfig.json'), js);
    const logs = [];
    expect(await upgrade({ skipSite: true, yes: true }, deps(logs))).toBe(0);
    expect(await fsx.readFile(path.join(dir, 'jsconfig.json'), 'utf8')).toBe(js);
    expect((await fsx.readJson(path.join(dir, 'stagepass.json'))).modules).toEqual([]);
    const dts = await fsx.readFile(path.join(dir, 'stagepass.d.ts'), 'utf8');
    expect(dts).toContain('/// <reference types="@stagepass/loader" />');
    expect(dts).not.toContain('@stagepass/modules');
    expect((await fsx.readJson(path.join(dir, 'package.json'))).devDependencies['@stagepass/modules']).toBeUndefined();
    expect(logs.join('\n')).not.toMatch(/No package\.json/);
  });

  it('does not edit a config whose include/files would miss stagepass.d.ts', async () => {
    await writePkg({ devDependencies: { '@stagepass/loader': '^2.2.0' } });
    await fsx.writeJson(path.join(dir, 'stagepass.json'), { name: 'app', modules: [], version: 1 });
    const raw = `${JSON.stringify({ compilerOptions: { strict: true }, files: ['src/main.ts'] }, null, 2)}\n`;
    await fsx.writeFile(path.join(dir, 'tsconfig.json'), raw);
    const logs = [];
    expect(await upgrade({ skipSite: true, yes: true }, deps(logs))).toBe(0);
    expect(await fsx.readFile(path.join(dir, 'tsconfig.json'), 'utf8')).toBe(raw);
    expect(await fsx.pathExists(path.join(dir, 'stagepass.d.ts'))).toBe(false);
    expect(logs.join('\n')).toMatch(/does not cover stagepass\.d\.ts/);
  });

  it('regenerates a marked stagepass.d.ts', async () => {
    await writePkg({ devDependencies: { '@stagepass/loader': '^2.2.0' } });
    await fsx.writeJson(path.join(dir, 'stagepass.json'), { name: 'app', modules: [], version: 1 });
    await fsx.writeJson(path.join(dir, 'tsconfig.json'), {
      compilerOptions: { types: ['@stagepass/loader'] },
    });
    await fsx.writeFile(
      path.join(dir, 'stagepass.d.ts'),
      '// @stagepass-types\n/// <reference types="@stagepass/modules" />\n'
    );
    expect(await upgrade({ skipSite: true, yes: true }, deps([]))).toBe(0);
    expect(await fsx.readFile(path.join(dir, 'stagepass.d.ts'), 'utf8')).toBe(
      '// @stagepass-types\n/// <reference types="@stagepass/loader" />\n'
    );
  });
});

async function snapshot(root) {
  const out = {};
  const walk = async (d) => {
    for (const name of await fsx.readdir(d)) {
      const abs = path.join(d, name);
      const st = await fsx.stat(abs);
      if (st.isDirectory()) await walk(abs);
      else out[path.relative(root, abs)] = await fsx.readFile(abs, 'utf8');
    }
  };
  await walk(root);
  return out;
}

describe('upgrade: published versions only', () => {
  /** @type {string} */
  let dir;
  beforeEach(async () => {
    dir = await fsx.mkdtemp(path.join(os.tmpdir(), 'sp-upgrade-pub-'));
    await fsx.writeJson(path.join(dir, 'package.json'), {
      name: 'app',
      devDependencies: { '@stagepass/loader': '2.2.0', '@stagepass/modules': '2.2.0' },
    }, { spaces: 2 });
    await fsx.writeJson(path.join(dir, 'stagepass.json'), { name: 'app', modules: ['cookies'], version: 1 }, { spaces: 2 });
    await fsx.writeJson(path.join(dir, 'tsconfig.json'), {
      compilerOptions: { strict: true, types: ['@stagepass/loader', '@stagepass/modules/cookies'] },
    }, { spaces: 2 });
  });
  afterEach(async () => {
    await fsx.remove(dir);
  });
  const deps = (logs, fetchPublished) => ({
    cwd: dir,
    fetchPublished,
    log: (m) => logs.push(String(m ?? '')),
    isTTY: false,
    loadProjects: async () => ({ projects: {} }),
    detectSite: vi.fn(),
    spawn: vi.fn(async () => ({ code: 0 })),
  });

  it('repairs an unpublished exact pin to the published range and umbrella types', async () => {
    const logs = [];
    const code = await upgrade({}, deps(logs, async () => ({ distTags: { latest: '2.0.0' }, versions: ['2.0.0'] })));
    expect(code).toBe(0);
    const pkg = await fsx.readJson(path.join(dir, 'package.json'));
    expect(pkg.devDependencies).toEqual({ '@stagepass/loader': '^2.0.0', '@stagepass/modules': '^2.0.0' });
    const ts = await fsx.readJson(path.join(dir, 'tsconfig.json'));
    expect(ts.compilerOptions.types).toEqual(['@stagepass/loader', '@stagepass/modules']);
    expect(logs.join('\n')).toMatch(/no per-module types yet/);
  });

  it('writes ^2 offline and keeps per-module types only if installed ones have them', async () => {
    const logs = [];
    const code = await upgrade({}, deps(logs, async () => null));
    expect(code).toBe(0);
    const pkg = await fsx.readJson(path.join(dir, 'package.json'));
    expect(pkg.devDependencies['@stagepass/loader']).toBe('^2');
    expect(logs.join('\n')).toMatch(/not reachable/);
    const ts = await fsx.readJson(path.join(dir, 'tsconfig.json'));
    expect(ts.compilerOptions.types).toEqual(['@stagepass/loader', '@stagepass/modules']);
  });

  it('refuses --version for an unpublished release and writes nothing', async () => {
    const before = await fsx.readFile(path.join(dir, 'package.json'), 'utf8');
    const logs = [];
    const code = await upgrade({ version: '2.2.0' }, deps(logs, async () => ({ distTags: { latest: '2.0.0' }, versions: ['2.0.0'] })));
    expect(code).toBe(1);
    expect(logs.join('\n')).toMatch(/No published @stagepass\/loader matches 2.2.0/);
    expect(await fsx.readFile(path.join(dir, 'package.json'), 'utf8')).toBe(before);
  });
});

describe('upgrade: --site before registry', () => {
  /** @type {string} */
  let dir;
  beforeEach(async () => {
    dir = await fsx.mkdtemp(path.join(os.tmpdir(), 'sp-upgrade-site-'));
    await fsx.writeJson(
      path.join(dir, 'package.json'),
      { name: 'app', devDependencies: { '@stagepass/loader': '^2.0.0' } },
      { spaces: 2 }
    );
  });
  afterEach(async () => {
    await fsx.remove(dir);
  });

  it('rejects an invalid --site before any registry lookup and writes nothing', async () => {
    const before = await fsx.readFile(path.join(dir, 'package.json'), 'utf8');
    const logs = [];
    const fetchPublished = vi.fn(async () => ({ distTags: { latest: '2.2.0' }, versions: ['2.2.0'] }));
    const code = await upgrade(
      { site: 'demo.webflow.io:443' },
      {
        cwd: dir,
        fetchPublished,
        log: (m) => logs.push(String(m ?? '')),
        isTTY: false,
        loadProjects: async () => ({ projects: {} }),
        detectSite: vi.fn(),
      }
    );
    expect(code).toBe(1);
    expect(fetchPublished).not.toHaveBeenCalled();
    expect(logs.join('\n')).toMatch(/must not contain a port/i);
    expect(await fsx.readFile(path.join(dir, 'package.json'), 'utf8')).toBe(before);
  });

  it.each([
    [' example.com'],
    ['example.com '],
    ['example.com\n'],
    ['example.com\t'],
    ['exa\tmple.com'],
    ['exa\nmple.com'],
    ['\u0000example.com'],
  ])('rejects whitespace/controls in --site %j before registry (AC-10)', async (site) => {
    const before = await fsx.readFile(path.join(dir, 'package.json'), 'utf8');
    const logs = [];
    const fetchPublished = vi.fn(async () => ({ distTags: { latest: '2.2.0' }, versions: ['2.2.0'] }));
    const detectSite = vi.fn();
    const code = await upgrade(
      { site },
      {
        cwd: dir,
        fetchPublished,
        log: (m) => logs.push(String(m ?? '')),
        isTTY: false,
        loadProjects: async () => ({ projects: {} }),
        detectSite,
      }
    );
    expect(code).toBe(1);
    expect(fetchPublished).not.toHaveBeenCalled();
    expect(detectSite).not.toHaveBeenCalled();
    expect(logs.join('\n')).toMatch(/whitespace|control/i);
    expect(await fsx.readFile(path.join(dir, 'package.json'), 'utf8')).toBe(before);
  });
});

describe('upgrade: snippet version pin (AC-7 / AC-14)', () => {
  /** @type {string} */
  let dir;
  beforeEach(async () => {
    dir = await fsx.mkdtemp(path.join(os.tmpdir(), 'sp-upgrade-ac7-'));
    await fsx.writeJson(
      path.join(dir, 'stagepass.json'),
      { name: 'app', modules: ['cookies'], version: 1 },
      { spaces: 2 }
    );
    await fsx.writeJson(
      path.join(dir, 'tsconfig.json'),
      { compilerOptions: { strict: true, types: ['@stagepass/loader', '@stagepass/modules/cookies'] } },
      { spaces: 2 }
    );
  });
  afterEach(async () => {
    await fsx.remove(dir);
  });

  const published = (latest, versions) => async () => ({ distTags: { latest }, versions });
  const snippetVersions = (text) => [...text.matchAll(/data-stagepass-version="([^"]*)"/g)].map((m) => m[1]);
  const guideLoaderPin = (guide) => guide.match(/cdn\.stagepass\.one\/loader@([^/`\s]+)\//)?.[1];
  const writePkg = async (deps) => {
    await fsx.writeJson(path.join(dir, 'package.json'), { name: 'app', devDependencies: deps }, { spaces: 2 });
  };
  const run = async (options, fetchPublished) => {
    const logs = [];
    const code = await upgrade(options, {
      cwd: dir,
      fetchPublished,
      log: (m) => logs.push(String(m ?? '')),
      isTTY: false,
      loadProjects: async () => ({ projects: {} }),
      detectSite: vi.fn(),
      spawn: vi.fn(async () => ({ code: 0 })),
    });
    return { code, out: logs.join('\n') };
  };

  it('[AC-7] --version pin wins when package.json lists only @stagepass/modules', async () => {
    await writePkg({ '@stagepass/modules': '^2.0.0' });
    const { code, out } = await run(
      { siteModules: 'cookies', version: '2.1.0' },
      published('2.3.4', ['2.1.0', '2.3.4'])
    );
    expect(code).toBe(0);
    // Default Stagepass CDN snippets use @2 without data-stagepass-version.
    expect(snippetVersions(out)).toEqual([]);
    expect(out).toContain('cdn.stagepass.one/loader@2');
    expect(guideLoaderPin(await fsx.readFile(path.join(dir, 'AGENTS.stagepass.md'), 'utf8'))).toBe(
      '2.1.0'
    );
  });

  it.each([
    [
      'unpublished loader version',
      async (n) => ({
        distTags: { latest: '2.3.4' },
        versions: n === '@stagepass/loader' ? ['2.3.4'] : ['2.1.0', '2.3.4'],
      }),
    ],
    [
      'loader registry offline',
      async (n) =>
        n === '@stagepass/loader'
          ? null
          : { distTags: { latest: '2.3.4' }, versions: ['2.1.0', '2.3.4'] },
    ],
  ])('[INV-1][AC-7] modules-only --version with %s exits 1 and writes nothing', async (_label, fetch) => {
    await writePkg({ '@stagepass/modules': '^2.0.0' });
    const before = await fsx.readFile(path.join(dir, 'package.json'), 'utf8');
    const { code, out } = await run({ siteModules: 'cookies', version: '2.1.0' }, vi.fn(fetch));
    expect(code).toBe(1);
    expect(snippetVersions(out)).toEqual([]);
    expect(await fsx.readFile(path.join(dir, 'package.json'), 'utf8')).toBe(before);
  });

  it('uses newest published loader for snippets when both packages are listed', async () => {
    await writePkg({ '@stagepass/loader': '^2.0.0', '@stagepass/modules': '^2.0.0' });
    const { code, out } = await run({ siteModules: 'cookies' }, published('2.3.4', ['2.0.0', '2.3.4']));
    expect(code).toBe(0);
    expect(snippetVersions(out)).toEqual([]);
    expect(out).toContain('cdn.stagepass.one/loader@2');
    expect(out).not.toContain('jsDelivr alternative (major pin @2)');
    const guide = await fsx.readFile(path.join(dir, 'AGENTS.stagepass.md'), 'utf8');
    expect(guideLoaderPin(guide)).toBe('2.3.4');
    expect(guide).toContain('cdn.stagepass.one/loader@2');
    expect(guide).not.toContain('cdn.stagepass.one/loader@2.5.1/');
  });

  it('pins AGENTS.stagepass.md exact-pin example to the resolved loader version', async () => {
    await writePkg({ '@stagepass/loader': '^2.0.0', '@stagepass/modules': '^2.0.0' });
    await fsx.writeJson(
      path.join(dir, 'stagepass.json'),
      { name: 'app', modules: ['cookies'], cdn: 'stagepass', version: 1 },
      { spaces: 2 }
    );
    const version = '2.1.0';
    const { code, out } = await run(
      { siteModules: 'cookies', version },
      published('2.3.4', ['2.1.0', '2.3.4'])
    );
    expect(code).toBe(0);
    const guide = await fsx.readFile(path.join(dir, 'AGENTS.stagepass.md'), 'utf8');
    expect(snippetVersions(out)).toEqual([]);
    expect(out).toContain('cdn.stagepass.one/loader@2');
    expect(out).not.toContain('jsDelivr alternative (major pin @2)');
    expect(guideLoaderPin(guide)).toBe(version);
    expect(guide).toContain(`cdn.stagepass.one/loader@${version}/loader.min.js`);
    expect(guide).toContain('cdn.stagepass.one/loader@2');
    expect(guide).not.toContain('This project uses jsDelivr');
    expect((await fsx.readJson(path.join(dir, 'stagepass.json'))).cdn).toBe('stagepass');
  });

  it('pins AGENTS.stagepass.md to the same jsDelivr exact pin as the printed snippets', async () => {
    await writePkg({ '@stagepass/loader': '^2.0.0', '@stagepass/modules': '^2.0.0' });
    await fsx.writeJson(
      path.join(dir, 'stagepass.json'),
      { name: 'app', modules: ['cookies'], cdn: 'jsdelivr', version: 1 },
      { spaces: 2 }
    );
    const version = '2.4.0';
    const { code, out } = await run(
      { siteModules: 'cookies', version },
      published('2.4.0', ['2.1.0', '2.4.0'])
    );
    expect(code).toBe(0);
    const guide = await fsx.readFile(path.join(dir, 'AGENTS.stagepass.md'), 'utf8');
    const printed = snippetVersions(out);
    expect(printed).toEqual([version]);
    expect(guideLoaderPin(guide)).toBe(printed[0]);
    expect(guide).toContain('This project uses jsDelivr');
    expect(guide).toContain('cdn.jsdelivr.net/npm/@stagepass/loader@2/dist/loader.min.js');
    expect(guide).toContain(`cdn.stagepass.one/loader@${version}/loader.min.js`);
    expect(guide).not.toContain('cdn.stagepass.one/loader@2.5.1/');
    expect(out).toContain('cdn.jsdelivr.net/npm/@stagepass/loader@2/dist/loader.min.js');
    expect(out).toContain(`data-stagepass-version="${version}"`);
    expect(out).not.toContain('cdn.stagepass.one/loader@');
    expect(out).not.toContain('jsDelivr alternative (major pin @2)');
    expect(out).toContain(`Optional exact pin example (instead of @2): loader @${version}`);
    expect((await fsx.readJson(path.join(dir, 'stagepass.json'))).cdn).toBe('jsdelivr');
  });
});

describe('upgrade: change log and TypeScript hint', () => {
  /** @type {string} */
  let dir;
  beforeEach(async () => {
    dir = await fsx.mkdtemp(path.join(os.tmpdir(), 'sp-upgrade-hints-'));
  });
  afterEach(async () => {
    await fsx.remove(dir);
  });

  const deps = (logs) => ({
    cwd: dir,
    fetchPublished: async () => ({ distTags: { latest: '2.2.0' }, versions: ['2.0.0', '2.2.0'] }),
    log: (m) => logs.push(String(m ?? '')),
    isTTY: false,
    loadProjects: async () => ({ projects: {} }),
    detectSite: vi.fn(async () => {
      throw new Error('detectSite must not be called');
    }),
    spawn: vi.fn(async () => ({ code: 0 })),
  });

  it('logs each @stagepass/* bump when the range changes, and the already-current message when it does not', async () => {
    await fsx.writeJson(
      path.join(dir, 'package.json'),
      { name: 'app', devDependencies: { '@stagepass/loader': '^2.0.0' } },
      { spaces: 2 }
    );
    await fsx.writeJson(path.join(dir, 'stagepass.json'), { name: 'app', modules: [], version: 1 });
    const logs = [];
    expect(await upgrade({ skipSite: true, yes: true }, deps(logs))).toBe(0);
    const out = logs.join('\n');
    expect(out).toContain('Upgrade @stagepass/* (published versions only)');
    expect(out).toContain('@stagepass/loader: ^2.0.0 → ^2.2.0 (devDependencies)');
    expect(out).not.toContain('@stagepass/* already at the newest published ranges.');

    const logs2 = [];
    expect(await upgrade({ skipSite: true, yes: true }, deps(logs2))).toBe(0);
    const out2 = logs2.join('\n');
    expect(out2).toContain('@stagepass/* already at the newest published ranges.');
    expect(out2).not.toContain('Upgrade @stagepass/* (published versions only)');
  });

});

describe('upgrade: lockfile auto-install', () => {
  /** @type {string} */
  let dir;
  beforeEach(async () => {
    dir = await fsx.mkdtemp(path.join(os.tmpdir(), 'sp-upgrade-lock-'));
  });
  afterEach(async () => {
    await fsx.remove(dir);
  });

  const fetchPublished = async () => ({ distTags: { latest: '2.2.0' }, versions: ['2.0.0', '2.2.0'] });

  /**
   * @param {string[]} logs
   * @param {object} [extra]
   */
  const deps = (logs, extra = {}) => ({
    cwd: dir,
    fetchPublished,
    log: (m) => logs.push(String(m ?? '')),
    isTTY: false,
    loadProjects: async () => ({ projects: {} }),
    detectSite: vi.fn(async () => {
      throw new Error('detectSite must not be called');
    }),
    spawn: vi.fn(async () => ({ code: 0 })),
    ...extra,
  });

  async function writeProject(pkgExtra = {}) {
    await fsx.writeJson(
      path.join(dir, 'package.json'),
      { name: 'app', devDependencies: { '@stagepass/loader': '^2.0.0' }, ...pkgExtra },
      { spaces: 2 }
    );
    await fsx.writeJson(path.join(dir, 'stagepass.json'), { name: 'app', modules: [], version: 1 });
  }

  it('runs npm install in cwd when package.json changes and package-lock.json exists', async () => {
    await writeProject();
    await fsx.writeFile(path.join(dir, 'package-lock.json'), '{}\n');
    const logs = [];
    const spawn = vi.fn(async () => ({ code: 0 }));
    expect(await upgrade({ skipSite: true, yes: true }, deps(logs, { spawn }))).toBe(0);
    expect(spawn).toHaveBeenCalledTimes(1);
    expect(spawn).toHaveBeenCalledWith(...expectedInstallSpawn('npm', { cwd: dir }));
    const out = logs.join('\n');
    expect(out).toContain('npm install');
    expect(out).toContain('Using package-lock.json');
    expect(out).toContain('Synced lockfile with npm install');
    expect(out.indexOf('cdn.stagepass.one')).toBeLessThan(out.indexOf('Synced lockfile'));
    expect(out).not.toContain('not run automatically');
    expect((await fsx.readJson(path.join(dir, 'package.json'))).devDependencies['@stagepass/loader']).toBe(
      '^2.2.0'
    );
  });

  it('runs pnpm install when pnpm-lock.yaml is present', async () => {
    await writeProject();
    await fsx.writeFile(path.join(dir, 'pnpm-lock.yaml'), 'lockfileVersion: 9\n');
    const spawn = vi.fn(async () => ({ code: 0 }));
    const logs = [];
    expect(await upgrade({ skipSite: true, yes: true }, deps(logs, { spawn }))).toBe(0);
    expect(spawn).toHaveBeenCalledWith(...expectedInstallSpawn('pnpm', { cwd: dir }));
    expect(logs.join('\n')).toContain('pnpm install');
  });

  it('uses package-lock.json when several lockfiles exist and names the chosen file', async () => {
    await writeProject();
    await fsx.writeFile(path.join(dir, 'package-lock.json'), '{}\n');
    await fsx.writeFile(path.join(dir, 'yarn.lock'), '# yarn\n');
    const spawn = vi.fn(async () => ({ code: 0 }));
    const logs = [];
    expect(await upgrade({ skipSite: true, yes: true }, deps(logs, { spawn }))).toBe(0);
    expect(spawn).toHaveBeenCalledWith(...expectedInstallSpawn('npm', { cwd: dir }));
    expect(logs.join('\n')).toContain('Using package-lock.json (also found yarn.lock).');
  });

  it('--no-install does not spawn and warns with the exact command when a lockfile exists', async () => {
    await writeProject();
    await fsx.writeFile(path.join(dir, 'pnpm-lock.yaml'), 'lockfileVersion: 9\n');
    const spawn = vi.fn(async () => ({ code: 0 }));
    const logs = [];
    expect(await upgrade({ skipSite: true, yes: true, install: false }, deps(logs, { spawn }))).toBe(0);
    expect(spawn).not.toHaveBeenCalled();
    const out = logs.join('\n');
    expect(out).toContain('lockfile is out of sync');
    expect(out).toContain('`npm ci`');
    expect(out).toContain('frozen-lockfile');
    expect(out).toContain('Run: pnpm install');
    expect((await fsx.readJson(path.join(dir, 'package.json'))).devDependencies['@stagepass/loader']).toBe(
      '^2.2.0'
    );
  });

  it('--dry-run never spawns the package manager', async () => {
    await writeProject();
    await fsx.writeFile(path.join(dir, 'package-lock.json'), '{}\n');
    const spawn = vi.fn(async () => ({ code: 0 }));
    const logs = [];
    const before = await fsx.readFile(path.join(dir, 'package.json'), 'utf8');
    expect(await upgrade({ dryRun: true, skipSite: true, yes: true }, deps(logs, { spawn }))).toBe(0);
    expect(spawn).not.toHaveBeenCalled();
    expect(await fsx.readFile(path.join(dir, 'package.json'), 'utf8')).toBe(before);
    expect(logs.join('\n')).not.toContain('Synced lockfile');
    expect(logs.join('\n')).not.toContain('lockfile is out of sync');
  });

  it('does not spawn when package.json is already current', async () => {
    await writeProject({ devDependencies: { '@stagepass/loader': '^2.2.0' } });
    await fsx.writeFile(path.join(dir, 'package-lock.json'), '{}\n');
    const spawn = vi.fn(async () => ({ code: 0 }));
    const logs = [];
    expect(await upgrade({ skipSite: true, yes: true }, deps(logs, { spawn }))).toBe(0);
    expect(spawn).not.toHaveBeenCalled();
    expect(logs.join('\n')).toContain('@stagepass/* already at the newest published ranges.');
    expect(logs.join('\n')).not.toContain('Synced lockfile');
  });

  it('install non-zero exit leaves package.json written, prints the command, and exits 1', async () => {
    await writeProject();
    await fsx.writeFile(path.join(dir, 'yarn.lock'), '# yarn\n');
    const spawn = vi.fn(async () => ({ code: 17 }));
    const logs = [];
    expect(await upgrade({ skipSite: true, yes: true }, deps(logs, { spawn }))).toBe(1);
    expect(spawn).toHaveBeenCalledWith(...expectedInstallSpawn('yarn', { cwd: dir }));
    const out = logs.join('\n');
    expect(out).toContain('lockfile is out of sync');
    expect(out).toContain('Run: yarn install');
    expect((await fsx.readJson(path.join(dir, 'package.json'))).devDependencies['@stagepass/loader']).toBe(
      '^2.2.0'
    );
  });

  it('ENOENT from spawn leaves package.json written, prints the command, and exits 1', async () => {
    await writeProject();
    await fsx.writeFile(path.join(dir, 'bun.lock'), '{}\n');
    const err = Object.assign(new Error('spawn bun ENOENT'), { code: 'ENOENT' });
    const spawn = vi.fn(async () => {
      throw err;
    });
    const logs = [];
    expect(await upgrade({ skipSite: true, yes: true }, deps(logs, { spawn }))).toBe(1);
    expect(spawn).toHaveBeenCalledWith(...expectedInstallSpawn('bun', { cwd: dir }));
    const out = logs.join('\n');
    expect(out).toContain('lockfile is out of sync');
    expect(out).toContain('Run: bun install');
    expect((await fsx.readJson(path.join(dir, 'package.json'))).devDependencies['@stagepass/loader']).toBe(
      '^2.2.0'
    );
  });

  it('uses packageManager when no lockfile exists', async () => {
    await writeProject({ packageManager: 'pnpm@9.15.0' });
    const spawn = vi.fn(async () => ({ code: 0 }));
    const logs = [];
    expect(await upgrade({ skipSite: true, yes: true }, deps(logs, { spawn }))).toBe(0);
    expect(spawn).toHaveBeenCalledWith(...expectedInstallSpawn('pnpm', { cwd: dir }));
    expect(logs.join('\n')).toContain('pnpm install');
  });

  it('spawns npm via cmd.exe on win32 with /d /s /c and windowsVerbatimArguments', async () => {
    await writeProject();
    await fsx.writeFile(path.join(dir, 'package-lock.json'), '{}\n');
    const spawn = vi.fn(async () => ({ code: 0 }));
    const logs = [];
    expect(await upgrade({ skipSite: true, yes: true }, deps(logs, { spawn, platform: 'win32' }))).toBe(0);
    expect(spawn).toHaveBeenCalledWith(...expectedInstallSpawn('npm', { cwd: dir, platform: 'win32' }));
    expect(spawn.mock.calls[0][1]).toEqual(['/d', '/s', '/c', '"npm install"']);
    expect(spawn.mock.calls[0][2]).toEqual(
      expect.objectContaining({ shell: false, windowsVerbatimArguments: true })
    );
    expect(logs.join('\n')).toContain('Syncing lockfile with npm install');
  });

  it('spawns pnpm and yarn via cmd.exe on win32', async () => {
    await writeProject();
    await fsx.writeFile(path.join(dir, 'pnpm-lock.yaml'), 'lockfileVersion: 9\n');
    const spawn = vi.fn(async () => ({ code: 0 }));
    expect(await upgrade({ skipSite: true, yes: true }, deps([], { spawn, platform: 'win32' }))).toBe(0);
    expect(spawn).toHaveBeenCalledWith(...expectedInstallSpawn('pnpm', { cwd: dir, platform: 'win32' }));

    await fsx.remove(path.join(dir, 'pnpm-lock.yaml'));
    await fsx.writeFile(path.join(dir, 'yarn.lock'), '# yarn\n');
    await fsx.writeJson(
      path.join(dir, 'package.json'),
      { name: 'app', devDependencies: { '@stagepass/loader': '^2.0.0' } },
      { spaces: 2 }
    );
    spawn.mockClear();
    expect(await upgrade({ skipSite: true, yes: true }, deps([], { spawn, platform: 'win32' }))).toBe(0);
    expect(spawn).toHaveBeenCalledWith(...expectedInstallSpawn('yarn', { cwd: dir, platform: 'win32' }));
  });

  it('spawns bun.exe directly on win32', async () => {
    await writeProject();
    await fsx.writeFile(path.join(dir, 'bun.lock'), '{}\n');
    const spawn = vi.fn(async () => ({ code: 0 }));
    expect(await upgrade({ skipSite: true, yes: true }, deps([], { spawn, platform: 'win32' }))).toBe(0);
    expect(spawn).toHaveBeenCalledWith('bun.exe', ['install'], expect.objectContaining({ cwd: dir, shell: false }));
    expect(spawn.mock.calls[0][2].windowsVerbatimArguments).toBeUndefined();
  });

  it('keeps linux and darwin spawn targets as the manager name', async () => {
    await writeProject();
    await fsx.writeFile(path.join(dir, 'package-lock.json'), '{}\n');
    const spawn = vi.fn(async () => ({ code: 0 }));
    expect(await upgrade({ skipSite: true, yes: true }, deps([], { spawn, platform: 'linux' }))).toBe(0);
    expect(spawn).toHaveBeenCalledWith('npm', ['install'], expect.objectContaining({ cwd: dir, shell: false }));
    spawn.mockClear();
    await fsx.writeJson(
      path.join(dir, 'package.json'),
      { name: 'app', devDependencies: { '@stagepass/loader': '^2.0.0' } },
      { spaces: 2 }
    );
    expect(await upgrade({ skipSite: true, yes: true }, deps([], { spawn, platform: 'darwin' }))).toBe(0);
    expect(spawn).toHaveBeenCalledWith('npm', ['install'], expect.objectContaining({ cwd: dir, shell: false }));
  });

  it('runUpgradeInstall uses the spawn helper and keeps the human-facing command', async () => {
    const spawn = vi.fn(async () => ({ code: 0 }));
    const logs = [];
    const fse = {
      pathExists: async (filePath) => path.basename(filePath) === 'package-lock.json',
    };
    const code = await runUpgradeInstall({
      cwd: dir,
      pkg: {},
      skipInstall: false,
      spawn,
      fse,
      log: (m) => logs.push(String(m ?? '')),
      verbose: false,
      platform: 'win32',
    });
    expect(code).toBe(0);
    expect(spawn).toHaveBeenCalledWith(...expectedInstallSpawn('npm', { cwd: dir, platform: 'win32' }));
    expect(logs.join('\n')).toContain('npm install');
    expect(logs.join('\n')).not.toContain('npm.cmd');
    expect(logs.join('\n')).not.toContain('cmd.exe');
  });

  it('runUpgradeInstall does not log the error stack when verbose is false', async () => {
    const err = new Error('spawn bun ENOENT');
    err.stack = 'Error: spawn bun ENOENT\n    at fake (runUpgradeInstall.test.js:1:1)';
    const spawn = vi.fn(async () => {
      throw err;
    });
    const logs = [];
    const fse = {
      pathExists: async (filePath) => path.basename(filePath) === 'package-lock.json',
    };
    const code = await runUpgradeInstall({
      cwd: dir,
      pkg: {},
      skipInstall: false,
      spawn,
      fse,
      log: (m) => logs.push(String(m ?? '')),
      verbose: false,
    });
    expect(code).toBe(1);
    const out = logs.join('\n');
    expect(out).toContain('lockfile is out of sync');
    expect(out).not.toContain('at fake (runUpgradeInstall.test.js:1:1)');
  });

  it('runUpgradeInstall logs the error stack when verbose is true', async () => {
    const err = new Error('spawn bun ENOENT');
    err.stack = 'Error: spawn bun ENOENT\n    at fake (runUpgradeInstall.test.js:1:1)';
    const spawn = vi.fn(async () => {
      throw err;
    });
    const logs = [];
    const fse = {
      pathExists: async (filePath) => path.basename(filePath) === 'package-lock.json',
    };
    const code = await runUpgradeInstall({
      cwd: dir,
      pkg: {},
      skipInstall: false,
      spawn,
      fse,
      log: (m) => logs.push(String(m ?? '')),
      verbose: true,
    });
    expect(code).toBe(1);
    expect(logs.join('\n')).toContain('at fake (runUpgradeInstall.test.js:1:1)');
  });
});

describe('upgrade: getLoaderPub lookup', () => {
  /** @type {string} */
  let dir;
  beforeEach(async () => {
    dir = await fsx.mkdtemp(path.join(os.tmpdir(), 'sp-upgrade-loaderpub-'));
    await fsx.writeJson(
      path.join(dir, 'package.json'),
      { name: 'app', devDependencies: { '@stagepass/loader': '^2.0.0' } },
      { spaces: 2 }
    );
    await fsx.writeJson(path.join(dir, 'stagepass.json'), { name: 'app', modules: [], version: 1 });
  });
  afterEach(async () => {
    await fsx.remove(dir);
  });

  const run = (fetchPublished, extra = {}) => {
    const logs = [];
    return upgrade(
      { skipSite: true, yes: true, siteModules: 'none' },
      {
        cwd: dir,
        fetchPublished,
        log: (m) => logs.push(String(m ?? '')),
        isTTY: false,
        loadProjects: async () => ({ projects: {} }),
        detectSite: vi.fn(),
        spawn: vi.fn(async () => ({ code: 0 })),
        ...extra,
      }
    ).then((code) => ({ code, logs }));
  };

  it('returns a defined loader registry result without looking it up again', async () => {
    const fetchPublished = vi.fn(async (name) => {
      if (name !== '@stagepass/loader') return { distTags: { latest: '2.2.0' }, versions: ['2.2.0'] };
      const n = fetchPublished.mock.calls.filter((c) => c[0] === '@stagepass/loader').length;
      if (n === 1) return { distTags: { latest: '2.91.0' }, versions: ['2.91.0'] };
      return { distTags: { latest: '2.92.0' }, versions: ['2.92.0'] };
    });
    const { code } = await run(fetchPublished);
    expect(code).toBe(0);
    expect(fetchPublished.mock.calls.filter((c) => c[0] === '@stagepass/loader')).toHaveLength(1);
    const guide = await fsx.readFile(path.join(dir, 'AGENTS.stagepass.md'), 'utf8');
    expect(guide).toContain('loader@2.91.0');
    expect(guide).not.toContain('loader@2.92.0');
  });

  it('falls through to injected fetchPublished when the first loader lookup is undefined', async () => {
    const fetchPublished = vi.fn(async (name) => {
      if (name !== '@stagepass/loader') return { distTags: { latest: '2.2.0' }, versions: ['2.2.0'] };
      const n = fetchPublished.mock.calls.filter((c) => c[0] === '@stagepass/loader').length;
      if (n === 1) return undefined;
      return { distTags: { latest: '2.93.0' }, versions: ['2.93.0'] };
    });
    const exec = vi.fn(async () => {
      throw new Error('default fetchPublished must not run');
    });
    const { code } = await run(fetchPublished, { exec });
    expect(code).toBe(0);
    expect(exec).not.toHaveBeenCalled();
    expect(fetchPublished.mock.calls.filter((c) => c[0] === '@stagepass/loader')).toHaveLength(2);
    const guide = await fsx.readFile(path.join(dir, 'AGENTS.stagepass.md'), 'utf8');
    expect(guide).toContain('loader@2.93.0');
  });

  it('uses exec via the default fetchPublished when deps.fetchPublished is omitted', async () => {
    const exec = vi.fn(async () => ({
      code: 0,
      stdout: JSON.stringify({ 'dist-tags': { latest: '2.77.0' }, versions: ['2.77.0'] }),
    }));
    const { code } = await run(undefined, { exec });
    expect(code).toBe(0);
    expect(exec).toHaveBeenCalledWith(
      'npm',
      ['view', '@stagepass/loader', 'dist-tags', 'versions', '--json'],
      expect.objectContaining({ timeout: expect.any(Number) })
    );
    const guide = await fsx.readFile(path.join(dir, 'AGENTS.stagepass.md'), 'utf8');
    expect(guide).toContain('loader@2.77.0');
  });
});

describe('upgrade: package.json restore and verbose stack', () => {
  /** @type {string} */
  let dir;
  beforeEach(async () => {
    dir = await fsx.mkdtemp(path.join(os.tmpdir(), 'sp-upgrade-restore-'));
    await fsx.writeJson(
      path.join(dir, 'package.json'),
      { name: 'app', devDependencies: { '@stagepass/loader': '^2.0.0' } },
      { spaces: 2 }
    );
    await fsx.writeJson(path.join(dir, 'stagepass.json'), { name: 'app', modules: [], version: 1 });
  });
  afterEach(async () => {
    await fsx.remove(dir);
  });

  const failingFs = () => ({
    ...fsx,
    writeFile: async (p, data, enc) => {
      if (path.basename(p) === 'package.json') return fsx.writeFile(p, data, enc);
      const err = new Error('ENOSPC');
      err.stack = 'Error: ENOSPC\n    at fake (upgrade-restore.test.js:1:1)';
      throw err;
    },
  });

  it('restores package.json after a project-sync failure when there is exactly one change', async () => {
    const before = await fsx.readFile(path.join(dir, 'package.json'), 'utf8');
    const logs = [];
    const code = await upgrade(
      { skipSite: true, yes: true, siteModules: 'none' },
      {
        cwd: dir,
        fs: failingFs(),
        fetchPublished: async () => ({ distTags: { latest: '2.2.0' }, versions: ['2.0.0', '2.2.0'] }),
        log: (m) => logs.push(String(m ?? '')),
        isTTY: false,
        loadProjects: async () => ({ projects: {} }),
        detectSite: vi.fn(),
        spawn: vi.fn(async () => ({ code: 0 })),
      }
    );
    expect(code).toBe(1);
    expect(logs.join('\n')).toMatch(/ENOSPC/);
    expect(await fsx.readFile(path.join(dir, 'package.json'), 'utf8')).toBe(before);
    expect((await fsx.readJson(path.join(dir, 'package.json'))).devDependencies['@stagepass/loader']).toBe(
      '^2.0.0'
    );
  });

  it('does not log the project-sync error stack when verbose is not set', async () => {
    const logs = [];
    const code = await upgrade(
      { skipSite: true, yes: true, siteModules: 'none' },
      {
        cwd: dir,
        fs: failingFs(),
        fetchPublished: async () => ({ distTags: { latest: '2.2.0' }, versions: ['2.0.0', '2.2.0'] }),
        log: (m) => logs.push(String(m ?? '')),
        isTTY: false,
        loadProjects: async () => ({ projects: {} }),
        detectSite: vi.fn(),
        spawn: vi.fn(async () => ({ code: 0 })),
      }
    );
    expect(code).toBe(1);
    expect(logs.join('\n')).toMatch(/ENOSPC/);
    expect(logs.join('\n')).not.toContain('at fake (upgrade-restore.test.js:1:1)');
  });

  it('logs the project-sync error stack when verbose is true', async () => {
    const logs = [];
    const code = await upgrade(
      { skipSite: true, yes: true, siteModules: 'none', verbose: true },
      {
        cwd: dir,
        fs: failingFs(),
        fetchPublished: async () => ({ distTags: { latest: '2.2.0' }, versions: ['2.0.0', '2.2.0'] }),
        log: (m) => logs.push(String(m ?? '')),
        isTTY: false,
        loadProjects: async () => ({ projects: {} }),
        detectSite: vi.fn(),
        spawn: vi.fn(async () => ({ code: 0 })),
      }
    );
    expect(code).toBe(1);
    expect(logs.join('\n')).toContain('at fake (upgrade-restore.test.js:1:1)');
  });
});

describe('upgrade: interactive prompting only on TTY without --yes', () => {
  /** @type {string} */
  let dir;
  beforeEach(async () => {
    dir = await fsx.mkdtemp(path.join(os.tmpdir(), 'sp-upgrade-tty-'));
    await fsx.writeJson(
      path.join(dir, 'package.json'),
      { name: 'app', devDependencies: { '@stagepass/loader': '^2.0.0' } },
      { spaces: 2 }
    );
    await fsx.writeJson(path.join(dir, 'stagepass.json'), { name: 'app', modules: [], version: 1 });
  });
  afterEach(async () => {
    await fsx.remove(dir);
  });

  const throwingRl = () => ({
    question: async () => {
      throw new Error('readline must not open');
    },
    close() {},
  });

  const run = (options, extra) => {
    const logs = [];
    const createReadline = vi.fn(throwingRl);
    return upgrade(options, {
      cwd: dir,
      fetchPublished: async () => ({ distTags: { latest: '2.2.0' }, versions: ['2.0.0', '2.2.0'] }),
      log: (m) => logs.push(String(m ?? '')),
      loadProjects: async () => ({ projects: {} }),
      detectSite: vi.fn(),
      spawn: vi.fn(async () => ({ code: 0 })),
      createReadline,
      ...extra,
    }).then((code) => ({ code, createReadline, logs }));
  };

  it('does not prompt when stdin is not a TTY and --yes is omitted', async () => {
    const { code, createReadline } = await run({ skipSite: true }, { isTTY: false });
    expect(code).toBe(0);
    expect(createReadline).not.toHaveBeenCalled();
  });

  it('does not prompt on a TTY when --yes is set', async () => {
    const { code, createReadline } = await run({ skipSite: true, yes: true }, { isTTY: true });
    expect(code).toBe(0);
    expect(createReadline).not.toHaveBeenCalled();
  });

  it('does not prompt when stdin is not a TTY even with --yes', async () => {
    const { code, createReadline } = await run({ skipSite: true, yes: true }, { isTTY: false });
    expect(code).toBe(0);
    expect(createReadline).not.toHaveBeenCalled();
  });
});
