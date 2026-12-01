import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import {
  MAX_GZIP_BYTES,
  evaluateBudget,
  measureModuleFiles,
} from './check-module-size.mjs';

describe('check-module-size', () => {
  it('budget is 2.5 KB gzip', () => {
    expect(MAX_GZIP_BYTES).toBe(2560);
  });

  it('measures individual min.js files and skips all.min.js', () => {
    const dir = mkdtempSync(join(tmpdir(), 'sp-mod-size-'));
    try {
      writeFileSync(join(dir, 'tiny.min.js'), 'ok');
      writeFileSync(join(dir, 'all.min.js'), 'x'.repeat(8000));
      const rows = measureModuleFiles(dir);
      expect(rows.map((r) => r.file)).toEqual(['tiny.min.js']);
      expect(rows[0].gzip).toBe(gzipSync(Buffer.from('ok')).length);
      expect(evaluateBudget(rows).ok).toBe(true);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('fails when a module file exceeds the gzip budget', () => {
    const over = [{ file: 'webflow.min.js', raw: 9000, gzip: MAX_GZIP_BYTES + 1 }];
    const result = evaluateBudget(over);
    expect(result.ok).toBe(false);
    expect(result.over).toEqual(over);
  });

  it('throws when dist is missing', () => {
    expect(() => measureModuleFiles(join(tmpdir(), 'sp-missing-dist'))).toThrow(
      /modules dist not found/
    );
  });
});
