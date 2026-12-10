/// <reference path="../format.d.ts" />
/// <reference path="../../loader/global.d.ts" />

/**
 * Per-module entry: only the format module is declared (`date` / `number` /
 * `currency` / `year` via `sp.format.run`).
 * Run: tsc --noEmit -p fixtures/tsconfig.format.json
 */
if (sp.format) {
  void sp.format.run();
  void sp.format.run(document.body);
}
// @ts-expect-error inject module is not declared in this project
void sp.inject;
// @ts-expect-error cookies module is not declared in this project
void sp.cookies;
// @ts-expect-error maintenance module is not declared in this project
void sp.maintenance;
// @ts-expect-error webflow module is not declared in this project
void sp.webflow;
// @ts-expect-error params module is not declared in this project
void sp.params;
