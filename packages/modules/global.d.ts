/**
 * Types for all Stagepass modules (`@stagepass/modules`).
 *
 * `global.d.ts` covers all module types including `webflow` and `params`.
 * `dist/all.min.js` bundles inject, cookies and maintenance only; `webflow.min.js`
 * and `params.min.js` are separate scripts. Backward compatible entry: re-exports
 * every module type and augments `StagepassAPI` with `inject`, `cookies`, `cookie`,
 * `consent`, `maintenance`, `webflow`, `params`.
 * For projects that load only some modules, use the per-module entries
 * instead: `@stagepass/modules/inject`, `@stagepass/modules/cookies`,
 * `@stagepass/modules/maintenance`, `@stagepass/modules/webflow`,
 * `@stagepass/modules/params`.
 */
export * from './inject.js';
export * from './cookies.js';
export * from './maintenance.js';
export * from './webflow.js';
export * from './params.js';
