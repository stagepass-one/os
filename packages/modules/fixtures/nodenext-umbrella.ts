/**
 * F-4 / AC-4: NodeNext umbrella (Schirm) consumer typecheck (ESM).
 * Resolves `@stagepass/modules` via package `types` without skipLibCheck.
 * Catches missing `.js` extensions on global.d.ts re-exports (F-1).
 * Negative `@ts-expect-error` lines fail the typecheck if the API falls back to any.
 */
import '@stagepass/modules';

if (sp.inject) {
  void sp.inject({
    src: 'https://cdn.example.com/app.js',
    version: '2.2.1',
  });
  // Empty object is a valid batch (`scripts`/`styles` optional) and a runtime no-op.
  void sp.inject({});
  // @ts-expect-error src must be a string (no any-fallback)
  void sp.inject({ src: 123 });
}
if (sp.cookies) {
  sp.cookies.bake('visited', '1', { days: 30 });
  sp.cookies.eat('visited');
  const off = sp.cookies.on('bake', (payload) => {
    void payload.name;
    void payload.category;
  });
  off();
  // @ts-expect-error crumbs expects a string prefix
  sp.cookies.crumbs(5);
  // @ts-expect-error unknown cookie event
  sp.cookies.on('nope', () => undefined);
}
if (sp.cookie) {
  sp.cookie.bake('x', 'y');
  const offThrow = sp.cookie.on('throw', (payload) => {
    void payload.name;
  });
  offThrow();
  // @ts-expect-error eat expects a string name
  sp.cookie.eat(5);
}
if (sp.consent) {
  sp.consent.set((category) => category === 'necessary');
  void sp.consent.allows('necessary');
  sp.consent.update();
  // @ts-expect-error set expects a predicate, not a number
  sp.consent.set(5);
}
if (sp.maintenance) {
  sp.maintenance.enable({ title: 'Soon', text: 'Back shortly' });
  void sp.maintenance.isActive();
  sp.maintenance.disable();
  // @ts-expect-error title must be a string
  sp.maintenance.enable({ title: 5 });
}
if (sp.webflow) {
  sp.webflow.ready(() => undefined);
  sp.webflow.reinit();
  sp.webflow.page('/about', () => undefined);
  sp.webflow.waitFor('.hero', (el) => {
    void el;
  }, { timeout: 1000, key: 'hero' });
  const off = sp.webflow.on('breakpoint', (payload) => {
    void payload.name;
  });
  off();
  const offRender = sp.webflow.on('render', (payload) => {
    void payload.source;
  });
  offRender();
  // @ts-expect-error ready expects a function
  sp.webflow.ready(5);
}
if (sp.params) {
  void sp.params.get('utm_source');
  void sp.params.all();
  sp.params.track('ref');
  void sp.params.fill();
  void sp.params.links();
  void sp.params.links(document.body);
  // @ts-expect-error get expects a string
  void sp.params.get(5);
}
if (sp.format) {
  void sp.format.run();
  void sp.format.run(document.body);
  // @ts-expect-error run expects a ParentNode, not a number
  void sp.format.run(5);
}
