import { describe, it, expect } from 'vitest';
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parsePackStdout } from '../../../../../scripts/release-dry-run.mjs';

const CLI_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), '../../..');

function findNpm() {
  const besideNode = path.join(path.dirname(process.execPath), 'npm');
  if (existsSync(besideNode)) return besideNode;
  const found = spawnSync('bash', ['-lc', 'command -v npm'], { encoding: 'utf8' });
  return (found.stdout || '').trim();
}

describe('npm pack files', { timeout: 30_000 }, () => {
  it('ships runtime JS and templates only (no tests, maps, or extra docs)', () => {
    const npm = findNpm();
    expect(npm, 'npm on PATH').toBeTruthy();
    const stdout = execFileSync(npm, ['pack', '--dry-run', '--json'], {
      cwd: CLI_DIR,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
      maxBuffer: 10 * 1024 * 1024,
    });
    const list = parsePackStdout(stdout);
    const info = Array.isArray(list) ? list[0] : list;
    const files = Array.isArray(info?.files) ? info.files.map((f) => f.path) : [];
    expect(files.length).toBeGreaterThan(20);
    expect(files).toEqual(expect.arrayContaining([
      'bin/index.js',
      'src/cli.js',
      'src/commands/new.js',
      'src/lib/scaffold.js',
      'templates/project/htaccess',
      'templates/project/gitignore',
      'README.md',
      'LICENSE',
      'package.json',
    ]));
    for (const rel of files) {
      expect(rel, rel).not.toMatch(/(^|\/)__tests__(\/|$)/);
      expect(rel, rel).not.toMatch(/(^|\/)fixtures(\/|$)/);
      expect(rel, rel).not.toMatch(/\.map$/);
      expect(rel, rel).not.toMatch(/\.test\.js$/);
    }
    expect(files).not.toContain('TESTING-macos.md');
    expect(files).not.toContain('vitest.config.js');
  });
});
