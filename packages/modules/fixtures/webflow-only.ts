/// <reference path="../webflow.d.ts" />
/// <reference path="../../loader/global.d.ts" />

/**
 * Per-module entry: only the webflow module is declared.
 * Run: tsc --noEmit -p fixtures/tsconfig.webflow.json
 */
if (sp.webflow) {
  sp.webflow.ready(() => {
    sp.webflow?.reinit();
  }, 'boot');
  sp.webflow.page('/about', () => undefined);
  sp.webflow.page(/^\/blog\//, () => undefined);
  sp.webflow.waitFor('.hero', (el) => {
    void el;
  }, { timeout: 5000, key: 'hero' });
  const off = sp.webflow.on('breakpoint', (payload) => {
    void payload.name;
    void payload.maxWidth;
  });
  off();
  const offRender = sp.webflow.on('render', (payload) => {
    void payload.source;
  });
  offRender();
}
// @ts-expect-error inject module is not declared in this project
void sp.inject;
// @ts-expect-error cookies module is not declared in this project
void sp.cookies;
// @ts-expect-error maintenance module is not declared in this project
void sp.maintenance;
// @ts-expect-error params module is not declared in this project
void sp.params;
// @ts-expect-error format module is not declared in this project
void sp.format;
