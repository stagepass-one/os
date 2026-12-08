import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import {
  ALL_MAX_GZIP_BYTES,
  BUNDLE_NAME,
  MAX_GZIP_BYTES,
  budgetFor,
  budgetLabel,
  evaluateBudget,
  measureModuleFiles,
} from './check-module-size.mjs';

describe('check-module-size', () => {
  it('per-module budget is 2.5 KB gzip; all.min.js is 3 × 2.5 KB', () => {
    expect(MAX_GZIP_BYTES).toBe(2560);
    expect(ALL_MAX_GZIP_BYTES).toBe(7680);
    expect(budgetFor('format.min.js')).toBe(MAX_GZIP_BYTES);
    expect(budgetFor(BUNDLE_NAME)).toBe(ALL_MAX_GZIP_BYTES);
    expect(budgetLabel(MAX_GZIP_BYTES)).toBe('2.5 KB');
    expect(budgetLabel(ALL_MAX_GZIP_BYTES)).toBe('3 × 2.5 KB');
  });

  it('measures every min.js file including all.min.js', () => {
    const dir = mkdtempSync(join(tmpdir(), 'sp-mod-size-'));
    try {
      writeFileSync(join(dir, 'tiny.min.js'), 'ok');
      writeFileSync(join(dir, 'all.min.js'), 'bundle');
      const rows = measureModuleFiles(dir);
      expect(rows.map((r) => r.file)).toEqual(['all.min.js', 'tiny.min.js']);
      expect(rows[0].gzip).toBe(gzipSync(Buffer.from('bundle')).length);
      expect(rows[1].gzip).toBe(gzipSync(Buffer.from('ok')).length);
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

  it('fails when all.min.js exceeds 3 × 2.5 KB gzip', () => {
    const over = [{ file: BUNDLE_NAME, raw: 20000, gzip: ALL_MAX_GZIP_BYTES + 1 }];
    const result = evaluateBudget(over);
    expect(result.ok).toBe(false);
    expect(result.over).toEqual(over);
  });

  it('allows all.min.js at the combined budget', () => {
    const rows = [{ file: BUNDLE_NAME, raw: 13000, gzip: ALL_MAX_GZIP_BYTES }];
    expect(evaluateBudget(rows).ok).toBe(true);
  });

  it('throws when dist is missing', () => {
    expect(() => measureModuleFiles(join(tmpdir(), 'sp-missing-dist'))).toThrow(
      /modules dist not found/
    );
  });
});
