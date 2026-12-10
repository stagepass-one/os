# Webflow module

Package: `@stagepass/modules`. Script: `webflow.min.js`.

**Unreleased.** `webflow.min.js` is in this repo and is **not** on today's `modules@2` CDN or the current npm package. The file ships with the next `@stagepass/modules` release. After that release, load it as a **manual** script tag after `loader.min.js` (no CLI flag). It is **not** part of `all.min.js` (that bundle stays inject, cookies, and maintenance).

```html
<script src="https://cdn.stagepass.one/loader@2"></script>
<!-- After the next @stagepass/modules release (404 on today's modules@2): -->
<script src="https://cdn.stagepass.one/modules@2/webflow.min.js"></script>
```

jsDelivr after that same release: `https://cdn.jsdelivr.net/npm/@stagepass/modules@2/dist/webflow.min.js`.

Without the loader, the module still attaches `sp.webflow` and warns. Guard calls: `if (sp.webflow) { … }`.

## Ready (`Webflow.push`)

`sp.webflow.ready(fn, key?)` runs `fn` when Webflow.js is ready:

| Webflow.js | Behaviour |
| --- | --- |
| Already initialized (`Webflow.push` runs now) | `fn` runs immediately via `Webflow.push` |
| Not yet loaded (`window.Webflow` is the pre-init queue array) | `fn` is pushed onto the queue |
| Absent | `fn` runs on `DOMContentLoaded`, or immediately if the document is already parsed |

The last row is a documented fallback: the callback still runs on sites that do not load Webflow.js. If Webflow appears before `DOMContentLoaded`, that path uses `Webflow.push` instead.

The same function reference or the same `key` registered twice runs once. Safe when the script tag is injected twice.

```js
if (sp.webflow) {
  sp.webflow.ready(() => {
    // Webflow.js is ready, or the DOM is ready if Webflow.js is absent
  });
  sp.webflow.ready(onHero, 'hero'); // named; a second 'hero' is ignored
}
```

Handler errors go through `sp.error` and do not break other callbacks. A throwing `Webflow.push` is reported the same way and does not escape `ready()` or the `DOMContentLoaded` listener. The handler is not claimed in that case, so a later `ready()` can register it.

## Re-init interactions

After you inject CMS items, lists, or other Webflow-bound markup, call `sp.webflow.reinit()`. It runs, each step only when present:

1. `Webflow.destroy()`
2. `Webflow.ready()`
3. `Webflow.require('ix2').init()`

Missing `Webflow`, missing methods, or a missing `ix2` module are skipped. Errors from a step are reported via `sp.error`; later steps still run.

```js
container.innerHTML = htmlFromCms;
if (sp.webflow) sp.webflow.reinit();
```

## Breakpoints

Webflow Designer defaults: **991**, **767**, **479** px (`matchMedia`). `sp.webflow.on('breakpoint', fn)` emits **on change only** (not on subscribe) and returns unsubscribe.

| `name` | Band |
| --- | --- |
| `desktop` | wider than 991 px (`maxWidth: null`) |
| `tablet` | 768–991 px (`maxWidth: 991`) |
| `mobile-landscape` | 480–767 px (`maxWidth: 767`) |
| `mobile` | up to 479 px (`maxWidth: 479`) |

```js
const off = sp.webflow.on('breakpoint', ({ name, maxWidth }) => {
  document.documentElement.dataset.bp = name;
});
off();
```

Unknown event names are ignored. The same handler registered twice runs once. Listener errors do not break other listeners. Known limitation: watching uses `addEventListener` only (no `addListener` fallback for Safari &lt; 14) and matchMedia listeners are not removed.

`sp.webflow.on('render', fn)` runs after a Finsweet List Load (v2) or CMS Load (v1) render. The payload is `{ source: 'finsweet' }`. `reinit()` has already run. Format and params subscribe to this event when the webflow module is present, so newly rendered items are formatted and forms are filled. Without Finsweet the event is never emitted.

```js
const offRender = sp.webflow.on('render', ({ source }) => {
  // source === 'finsweet'
});
offRender();
```

## Wait for an element

`sp.webflow.waitFor(selector, fn, opts?)` runs `fn(element)` once with the first match:

* Immediately when the node is already in the document
* Otherwise via one `MutationObserver` on `document.documentElement` (`childList`, `subtree`)

The observer disconnects on match or timeout (`opts.timeout` in ms, default **10000**). The same function or `key` registered twice runs once. An invalid selector is reported via `sp.error` and does not throw.

```js
if (sp.webflow) {
  sp.webflow.waitFor('.cms-item', (el) => {
    el.classList.add('is-ready');
  });
  sp.webflow.waitFor('#modal', onModal, { timeout: 5000, key: 'modal' });
}
```

## Page scope

`sp.webflow.page(scope, fn, key?)` runs `fn` only when the current page matches `scope`. It does not wait for Webflow.js.

| `scope` | Match |
| --- | --- |
| String without `/` or `*` | `html[data-wf-page]` (body as fallback) |
| Path (`/about`) | exact `location.pathname` |
| Path with trailing `*` (`/blog/*`) | pathname prefix |
| `RegExp` | tested against `location.pathname` (`g` / `y` have no effect; caller `lastIndex` is unchanged) |
| Empty or whitespace-only string | ignored (does not run, claim, or throw) |
| Neither a string nor a `RegExp` | throws `Invalid page scope: must be a string or RegExp` (does not claim) |

The same function or `key` registered twice runs once, including when the page did not match. An ignored empty scope does not claim the handler, so the same `fn` can still be registered later with a valid scope.

```js
sp.webflow.page('64f1…pageId', () => {
  // this Webflow page only
});
sp.webflow.page('/blog/*', () => {
  // any path under /blog/
});
```

## Finsweet List Load

If `window.FinsweetAttributes` (Attributes v2) or `window.fsAttributes` (v1) exists or is assigned later, the module pushes a callback for `list` (v2) or `cmsload` (v1). After each list render it calls `reinit()` and emits `on('render')` with `{ source: 'finsweet' }`.

No Finsweet code is bundled. Sites without Finsweet are unchanged (no queue is created, no listeners are added). Finsweet’s `push` / `addHook` / `on` APIs are **third party**; this bridge only calls them when those globals are already on the page.

```js
// v2 (Finsweet Attributes): window.FinsweetAttributes.push(['list', …])
// v1 (CMS Load): window.fsAttributes.push(['cmsload', …])
// After render: sp.webflow.reinit() + sp.webflow.on('render')
```

Rebuilding Finsweet features (filter, load more, modals) is out of scope.

## Types

```json
{ "compilerOptions": { "types": ["@stagepass/loader", "@stagepass/modules/webflow"] } }
```

See [modules.md](./modules.md) for the other modules.
