import { describe, expect, it } from 'vitest';
import { readFileSync } from 'fs';
import { fileURLToPath } from 'url';
import path from 'path';

/**
 * tsup `globalName: 'Stagepass'` must stay on the loader IIFE, as in 2.5.2.
 * index.ts has no exports, so the assigned value is undefined; the public
 * wrapping `var Stagepass` is still part of the shipped bundle form.
 */
const dist = path.join(path.dirname(fileURLToPath(import.meta.url)), '../../dist');

describe('IIFE public global Stagepass', () => {
  it('loader.js assigns var Stagepass as in 2.5.2', () => {
    const src = readFileSync(path.join(dist, 'loader.js'), 'utf-8');
    expect(src.startsWith('var Stagepass = (() => {')).toBe(true);
  });

  it('loader.min.js assigns var Stagepass as in 2.5.2', () => {
    const src = readFileSync(path.join(dist, 'loader.min.js'), 'utf-8');
    expect(src.startsWith('var Stagepass=(()=>{')).toBe(true);
  });
});
