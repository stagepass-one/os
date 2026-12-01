#!/usr/bin/env node
/**
 * Fail when any individual module file in dist/ exceeds the gzip budget.
 * `all.min.js` is a bundle of the original three modules and is not checked.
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

const BUNDLE_NAME = 'all.min.js';

/**
 * @param {string} distDir
 * @returns {{ file: string, raw: number, gzip: number }[]}
 */
export function measureModuleFiles(distDir) {
  if (!existsSync(distDir)) {
    throw new Error(`modules dist not found: ${distDir}`);
  }
  const names = readdirSync(distDir)
    .filter((name) => name.endsWith('.min.js') && name !== BUNDLE_NAME)
    .sort();
  if (names.length === 0) {
    throw new Error(`no individual module files in ${distDir}`);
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
 * @param {number} [max]
 * @returns {{ ok: boolean, over: { file: string, gzip: number }[] }}
 */
export function evaluateBudget(rows, max = MAX_GZIP_BYTES) {
  const over = rows.filter((row) => row.gzip > max);
  return { ok: over.length === 0, over };
}

function defaultDist() {
  return join(dirname(fileURLToPath(import.meta.url)), '..', 'dist');
}

function main(argv = process.argv.slice(2)) {
  const distDir = argv[0] ? argv[0] : defaultDist();
  const rows = measureModuleFiles(distDir);
  for (const row of rows) {
    console.log(
      `${row.file}  raw=${row.raw}  gzip=${row.gzip}  budget=${MAX_GZIP_BYTES}`
    );
  }
  const result = evaluateBudget(rows);
  if (!result.ok) {
    for (const row of result.over) {
      console.error(
        `${row.file} gzip ${row.gzip} exceeds ${MAX_GZIP_BYTES} bytes (2.5 KB)`
      );
    }
    process.exitCode = 1;
    return;
  }
  console.log(`ok: ${rows.length} module file(s) within ${MAX_GZIP_BYTES} bytes gzip`);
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
