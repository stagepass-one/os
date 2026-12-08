#!/usr/bin/env node
/**
 * Fail when any module bundle in dist/ exceeds its gzip budget.
 * Individual files: 2.5 KB. `all.min.js` (inject + cookies + maintenance): 7.5 KB.
 *
 * Usage: node packages/modules/scripts/check-module-size.mjs
 *        node packages/modules/scripts/check-module-size.mjs /path/to/dist
 */

import { gzipSync } from 'node:zlib';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

/** 2.5 KB gzip (roadmap module rule). */
export const MAX_GZIP_BYTES = 2560;

/** Combined bundle of the original three modules (3 × 2.5 KB). */
export const ALL_MAX_GZIP_BYTES = MAX_GZIP_BYTES * 3;

export const BUNDLE_NAME = 'all.min.js';

/**
 * @param {string} file
 * @returns {number}
 */
export function budgetFor(file) {
  return file === BUNDLE_NAME ? ALL_MAX_GZIP_BYTES : MAX_GZIP_BYTES;
}

/**
 * @param {number} max
 * @returns {string}
 */
export function budgetLabel(max) {
  return max === ALL_MAX_GZIP_BYTES ? '3 × 2.5 KB' : '2.5 KB';
}

/**
 * @param {string} distDir
 * @returns {{ file: string, raw: number, gzip: number }[]}
 */
export function measureModuleFiles(distDir) {
  if (!existsSync(distDir)) {
    throw new Error(`modules dist not found: ${distDir}`);
  }
  const names = readdirSync(distDir)
    .filter((name) => name.endsWith('.min.js'))
    .sort();
  if (names.length === 0) {
    throw new Error(`no module bundles in ${distDir}`);
  }
  return names.map((name) => {
    const buf = readFileSync(join(distDir, name));
    return {
      file: name,
      raw: buf.length,
      gzip: gzipSync(buf).length,
    };
  });
}

/**
 * @param {{ file: string, raw: number, gzip: number }[]} rows
 * @param {number} [max] when set, applies to every row (tests)
 * @returns {{ ok: boolean, over: { file: string, gzip: number }[] }}
 */
export function evaluateBudget(rows, max) {
  const over = rows.filter((row) => row.gzip > (max ?? budgetFor(row.file)));
  return { ok: over.length === 0, over };
}

function defaultDist() {
  return join(dirname(fileURLToPath(import.meta.url)), '..', 'dist');
}

function main(argv = process.argv.slice(2)) {
  const distDir = argv[0] ? argv[0] : defaultDist();
  const rows = measureModuleFiles(distDir);
  for (const row of rows) {
    const max = budgetFor(row.file);
    console.log(`${row.file}  raw=${row.raw}  gzip=${row.gzip}  budget=${max}`);
  }
  const result = evaluateBudget(rows);
  if (!result.ok) {
    for (const row of result.over) {
      const max = budgetFor(row.file);
      console.error(
        `${row.file} gzip ${row.gzip} exceeds ${max} bytes (${budgetLabel(max)})`
      );
    }
    process.exitCode = 1;
    return;
  }
  console.log(`ok: ${rows.length} module bundle(s) within gzip budget`);
}

const isDirect =
  Boolean(process.argv[1]) && import.meta.url === pathToFileURL(process.argv[1]).href;

if (isDirect) {
  try {
    main();
  } catch (err) {
    console.error(err instanceof Error ? err.message : err);
    process.exitCode = 1;
  }
}
