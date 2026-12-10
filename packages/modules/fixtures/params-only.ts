/// <reference path="../params.d.ts" />
/// <reference path="../../loader/global.d.ts" />

/**
 * Per-module entry: only the params module is declared.
 * Run: tsc --noEmit -p fixtures/tsconfig.params.json
 */
if (sp.params) {
  void sp.params.get('utm_source');
  const all = sp.params.all();
  void all.utm_source;
  sp.params.track('ref');
  sp.params.track('gclid', 'fbclid', 'msclkid');
  void sp.params.get('gclid');
  void sp.params.fill();
  void sp.params.fill(document.body);
  void sp.params.links();
  void sp.params.links(document.body);
}
// @ts-expect-error inject module is not declared in this project
void sp.inject;
// @ts-expect-error cookies module is not declared in this project
void sp.cookies;
// @ts-expect-error maintenance module is not declared in this project
void sp.maintenance;
// @ts-expect-error webflow module is not declared in this project
void sp.webflow;
// @ts-expect-error format module is not declared in this project
void sp.format;
