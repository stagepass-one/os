/**
 * Types for all Stagepass modules (`@stagepass/modules`, `dist/all.min.js`).
 *
 * Backward compatible entry: re-exports every module type and augments
 * `StagepassAPI` with `inject`, `cookies`, `cookie`, `consent`, `maintenance`, `webflow`.
 * For projects that load only some modules, use the per-module entries
 * instead: `@stagepass/modules/inject`, `@stagepass/modules/cookies`,
 * `@stagepass/modules/maintenance`, `@stagepass/modules/webflow`.
 */
export * from './inject.js';
export * from './cookies.js';
export * from './maintenance.js';
export * from './webflow.js';
