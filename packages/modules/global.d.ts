/**
 * Types for all Stagepass modules (`@stagepass/modules`).
 *
 * `global.d.ts` covers all module types including `webflow`. `dist/all.min.js`
 * bundles inject, cookies and maintenance only; `webflow.min.js` is a separate
 * script. Backward compatible entry: re-exports every module type and augments
 * `StagepassAPI` with `inject`, `cookies`, `cookie`, `consent`, `maintenance`, `webflow`.
 * For projects that load only some modules, use the per-module entries
 * instead: `@stagepass/modules/inject`, `@stagepass/modules/cookies`,
 * `@stagepass/modules/maintenance`, `@stagepass/modules/webflow`.
 */
export * from './inject.js';
export * from './cookies.js';
export * from './maintenance.js';
export * from './webflow.js';
