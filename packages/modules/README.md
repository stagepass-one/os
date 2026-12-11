# `@stagepass/modules`

Modular runtime extensions for Stagepass.

This package provides optional browser modules that extend `@stagepass/loader`.

## Install

```bash
npm install @stagepass/loader@2 @stagepass/modules@2
```

`@stagepass/loader` should be loaded first.  
Without the loader, `inject` and `cookies` still attach their APIs and warn; `maintenance` skips registration. After the next modules release, `webflow`, `params` and `format` attach the same way as `inject`/`cookies`.  
`@stagepass/modules` declares `@stagepass/loader` as a peer dependency (`>=2.0.0`).

## CDN Usage

Default embed is the Stagepass CDN major alias. Stagepass follows strict semver: no breaking changes within v2; breaking changes only in a new major (v3). Exact pin when a specific build must load. See [Version pinning](https://github.com/stagepass-one/os/blob/master/docs/loader.md#version-pinning) in the docs.

```html
<script src="https://cdn.stagepass.one/loader@2"></script>
<script src="https://cdn.stagepass.one/modules@2/inject.min.js"></script>
<script src="https://cdn.stagepass.one/modules@2/cookies.min.js"></script>
<script
  src="https://cdn.stagepass.one/modules@2/maintenance.min.js"
  data-stagepass-maintenance="true"
  data-stagepass-maintenance-title="We will be back soon"
  data-stagepass-maintenance-text="Please check again shortly."
></script>
```

Or load the bundled three (inject, cookies, maintenance):

```html
<script src="https://cdn.stagepass.one/loader@2"></script>
<script src="https://cdn.stagepass.one/modules@2/all.min.js"></script>
```

Unreleased `webflow.min.js`, `params.min.js` and `format.min.js` are not in `all.min.js` and are not on today's `modules@2` CDN. They ship with the next `@stagepass/modules` release; include them then as manual script tags (no CLI flag).

jsDelivr is the documented alternative, with full `/dist/` paths such as `https://cdn.jsdelivr.net/npm/@stagepass/loader@2/dist/loader.min.js` and `https://cdn.jsdelivr.net/npm/@stagepass/modules@2/dist/inject.min.js`.

Published files today: `dist/inject.min.js`, `dist/cookies.min.js`, `dist/maintenance.min.js`, `dist/all.min.js`. The next modules release also publishes `dist/webflow.min.js`, `dist/params.min.js` and `dist/format.min.js` (`all.min.js` stays inject + cookies + maintenance).

## Available Modules

### Injector (`inject.min.js`)

Registers `sp.inject` (also `stagepass.inject`). Accepts a single options object, an array, or `{ scripts, styles }`. Full docs: [modules-inject.md](../../docs/modules-inject.md).

```js
await sp.inject({
  src: 'https://cdn.example.com/lib.js',
  stagepass: true,
  localPath: 'lib.js',   // alias: path
  id: 'my-library',
  type: 'script',        // or 'style'; auto-detected from .css
  version: '2.1.0',      // production ?v=<version>
  async: false,          // default false (keeps order)
  defer: true,           // default true unless async is true
  position: 'head',      // 'head' | 'body-start' | 'body-end' | { target, action }
  integrity: 'sha384-abc',
  crossorigin: 'anonymous',
  nonce: 'csp-nonce',
  allowedHosts: ['cdn.example.com'],
  attributes: { 'data-foo': 'bar' },
});
```

**Options**

| Field | Description |
| :--- | :--- |
| `src` | Required production URL. |
| `type` | `'script'` \| `'style'` (default: `.css` → style, else script). |
| `stagepass` | When not `false`, use `sp.resolveLocalUrl` only if it returns a non-empty URL (active swap session); otherwise keep the production `src` (plus optional `version` / `?v=`). |
| `localPath` / `path` | Local path under the linked root (default: filename from `src`). |
| `id` | Element id; skips inject if already present. |
| `async` | If `true`, set `script.async = true`; otherwise `async = false` and keep order. |
| `defer` | Default `true` when not async; set `false` to omit defer. |
| `version` | Production cache bust: append `?v=<version>` (URL-encoded). |
| `cacheBust` | Deprecated; does **not** append per-view timestamps in v2 production. Prefer `version`. |
| `attributes` | Extra HTML attributes on the created element. |
| `integrity` | Pass-through SRI hash. |
| `crossorigin` | Pass-through CORS mode. |
| `nonce` | Optional CSP nonce. |
| `allowedHosts` | Optional host allowlist; other hosts are skipped with a warning. |
| `position` | `'head'` \| `'body-start'` \| `'body-end'` (default) \| `{ target: cssSelector, action: 'before' \| 'after' }`. |

Deduplication: skips when `id` already exists or a matching `script[src]` / `link[href]` is present. Failed items log in non-production and do not abort the rest of a batch.

### Cookies (`cookies.min.js`)

Registers `sp.cookies` and singular alias `sp.cookie`. Cookie helpers only, **not** a consent manager or legal compliance solution. A tiny optional consent hook (`sp.consent`) can gate categorized writes. Full docs: [modules-cookies.md](../../docs/modules-cookies.md).

```js
sp.cookies.bake('token', 'abc123', { days: 7, path: '/' });
sp.cookie.eat('token');              // singular alias
sp.cookies.has('token');             // true
sp.cookies.list();                   // { token: 'abc123', ... }
sp.cookies.throw('token', { path: '/' });

sp.cookies.bake('analytics_id', 'x', { category: 'analytics', days: 30 });
sp.cookies.throwAll({ category: 'analytics' });
sp.cookies.jar();                    // copy of known cookies
sp.cookies.crumbs('analytics_');     // matching known names

// Consent hook (tooling only; default allows all)
sp.consent.set((category) => category !== 'marketing');
sp.cookies.bake('ad', '1', { category: 'marketing' }); // queued
sp.consent.set(() => true);
sp.consent.update(); // flushes queue
```

| Method | Description |
| :--- | :--- |
| `bake(name, value, options?)` | Write/update a cookie. Optional `category` remembers the category and may queue when consent rejects. |
| `on('bake' \| 'throw', fn)` | Subscribe after a successful write/delete (including queued bakes flushed by consent, and each cookie in `throwAll`). Returns unsubscribe. Listener errors do not break the operation. |
| `eat(name, options?)` | Read a cookie; `null` if missing. |
| `throw(name, options?)` | Delete via `Max-Age=0` + expired date. |
| `has(name)` | Existence check. |
| `list(options?)` | All visible cookies as a name → value map. |
| `throwAll({ category? })` | Delete known cookies, optionally by category. |
| `jar()` | Shallow copy of cookies known to this helper. |
| `crumbs(prefix)` | Known cookie names starting with `prefix`. |

**`bake` options:** `days?`, `maxAge?` (seconds), `path?` (default `/`), `domain?`, `secure?` (default `true` on HTTPS), `sameSite?` (`'Lax'` \| `'Strict'` \| `'None'`, default `'Lax'`), `encode?` (default `true`), `json?`, `category?`.

**`eat` / `list` options:** `decode?` (default `true`), `json?`.

**`throw` options:** `path?` (default `/`), `domain?`, `secure?`, `sameSite?`.

Notes: `HttpOnly` cookies are invisible to JS; use the same `path`/`domain` to delete; `sameSite: 'None'` forces `Secure=true`.

### Maintenance (`maintenance.min.js`)

Client-side full-page overlay for visitors when enabled. **Not access protection**: page HTML remains in the document. This module does **not** inject `noindex`; SEO handling belongs to the site. Full docs: [modules-maintenance.md](../../docs/modules-maintenance.md).

Off unless `data-stagepass-maintenance="true"` on the module script tag (or enabled programmatically).

```html
<script
  src="https://cdn.stagepass.one/modules@2.2.3/maintenance.min.js"
  data-stagepass-maintenance="true"
  data-stagepass-maintenance-title="We will be back soon"
  data-stagepass-maintenance-text="Please check again shortly."
></script>
```

Behaviour:
- Visitors without an active Stagepass session see the overlay (text via `textContent` only; accessible `role` / focus / `aria`).
- Developers with an active session (or `?stagepass=debug`) see the real page plus a small badge.
- Respects `prefers-color-scheme`; no external resources.

```js
sp.maintenance.enable({ title: 'We will be back soon', text: 'Please check again shortly.' });
sp.maintenance.isActive(); // true
sp.maintenance.disable();
```

### Webflow (`webflow.min.js`, unreleased)

Registers `sp.webflow`. Not included in `all.min.js`. The CDN and npm file ship with the next `@stagepass/modules` release; load it as a manual script tag (no CLI flag). Full docs: [modules-webflow.md](../../docs/modules-webflow.md).

```js
if (sp.webflow) {
  sp.webflow.ready(() => {
    // Webflow.js is ready, or DOMContentLoaded if it is absent
  });
  sp.webflow.page('PAGE_ID', () => { /* this Webflow page only */ });
  sp.webflow.reinit(); // after injecting CMS/list content
  sp.webflow.waitFor('.cms-item', (el) => { /* first match, now or later */ });
  const off = sp.webflow.on('breakpoint', ({ name, maxWidth }) => { /* 991 / 767 / 479 */ });
  off();
}
```

| Method | Description |
| :--- | :--- |
| `ready(fn, key?)` | `Webflow.push` semantics. Absent Webflow.js: `DOMContentLoaded` (or now if the document is already parsed). |
| `reinit()` | `Webflow.destroy()` / `ready()` / `require('ix2').init()`, each guarded. |
| `page(scope, fn, key?)` | Run only when `data-wf-page` or a path pattern matches. Empty scope is ignored. Non-string/non-RegExp scope throws. RegExp `g`/`y` have no effect. |
| `waitFor(selector, fn, opts?)` | Run `fn(element)` once on the first match (now or via one `MutationObserver`). `opts.timeout` default 10000 ms. Invalid selector via `sp.error`. |
| `on('breakpoint', fn)` | matchMedia bands; emits on change only; returns unsubscribe. |
| `on('render', fn)` | After a Finsweet list render (`{ source: 'finsweet' }`); `reinit()` has already run. |

The same handler or key registered twice runs once. Safe if the script is injected twice.

### Params (`params.min.js`, unreleased)

Registers `sp.params`. Not included in `all.min.js`. The CDN and npm file ship with the next `@stagepass/modules` release; load it as a manual script tag (no CLI flag). Full docs: [modules-params.md](../../docs/modules-params.md).

Does not store anything on the device.

```js
if (sp.params) {
  sp.params.get('utm_source');
  sp.params.track('ref');
  sp.params.fill();
  sp.params.links();
}
```

| Method | Description |
| :--- | :--- |
| `get(name)` | Tracked query value or `null` (case-insensitive name). |
| `all()` | Plain object of tracked parameters present. |
| `fill(root?)` | Write into matching fields; returns count. `.value` only. |
| `track(...names)` | Add extra query names to the tracked list. |
| `links(root?)` | Append tracked params onto same-origin `a[href]`; returns count. |

Never overwrites a non-empty field unless `data-sp-param-overwrite`. Never fills the same field twice. `links()` never overwrites a param already on the link. Auto-link decoration needs `data-stagepass-params-links="true"`.

### Format (`format.min.js`, unreleased)

Registers `sp.format`. Not included in `all.min.js`. The CDN and npm file ship with the next `@stagepass/modules` release; load it as a manual script tag (no CLI flag). Full docs: [modules-format.md](../../docs/modules-format.md).

Does not store anything on the device.

```js
if (sp.format) {
  sp.format.run();
}
```

| Method | Description |
| :--- | :--- |
| `run(root?)` | Rewrite `[data-sp-format]` dates, numbers, currencies and year; returns count. `textContent` only. |

Opt-in with `data-sp-format="date|number|currency|year"`. Currency needs `data-sp-format-currency`. `year` writes the current four-digit year (`useGrouping: false`); optional `data-sp-format-year-from`. Locale: `data-sp-format-locale`, else `lang`, else `navigator.language`. Stores the raw value in `data-sp-format-value` and never formats twice. Parse failures leave the node untouched.

## Types

The modules extend `@stagepass/loader` via declaration merging. Use one entry per module your site actually loads, so an AI assistant or teammate cannot call a module that is not there:

```json
{ "compilerOptions": { "types": ["@stagepass/loader", "@stagepass/modules/cookies"] } }
```

| Entry | Adds |
| :--- | :--- |
| `@stagepass/modules/inject` | `sp.inject` |
| `@stagepass/modules/cookies` | `sp.cookies` / `sp.cookie`, `sp.consent` |
| `@stagepass/modules/maintenance` | `sp.maintenance` |
| `@stagepass/modules/webflow` | `sp.webflow` |
| `@stagepass/modules/params` | `sp.params` |
| `@stagepass/modules/format` | `sp.format` |
| `@stagepass/modules` | all of the above (`global.d.ts`) |

`global.d.ts` covers all module types including webflow, params and format. `all.min.js` bundles inject, cookies and maintenance only; `webflow.min.js`, `params.min.js` and `format.min.js` are separate scripts.

Module members are optional (`sp.cookies?`), because a page may not load the file; guard calls (`if (sp.cookies) …`). `stagepass new` / `stagepass upgrade` set these entries from `stagepass.json` `modules`.

## Repository

- Full docs and examples: [stagepass repository](https://github.com/stagepass-one/os)
- Migration: [MIGRATION.md](../../MIGRATION.md)
