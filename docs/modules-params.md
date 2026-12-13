# Params module

Package: `@stagepass/modules`. Script: `params.min.js`.

**Unreleased.** `params.min.js` is in this repo and is **not** on today's `modules@2` CDN or the current npm package. The file ships with the next `@stagepass/modules` release. After that release, load it as a **manual** script tag after `loader.min.js` (no CLI flag). It is **not** part of `all.min.js` (that bundle stays inject, cookies, and maintenance).

```html
<script src="https://cdn.stagepass.one/loader@2"></script>
<!-- After the next @stagepass/modules release (404 on today's modules@2): -->
<script src="https://cdn.stagepass.one/modules@2/params.min.js"></script>
```

Click-ids on the script tag (comma or space separated; empty tokens are ignored, any other name is tracked like `track()`):

```html
<script
  src="https://cdn.stagepass.one/modules@2/params.min.js"
  data-stagepass-params-track="gclid,fbclid,msclkid"
  data-stagepass-params-links="true"
></script>
```

jsDelivr after that same release: `https://cdn.jsdelivr.net/npm/@stagepass/modules@2/dist/params.min.js`.

Without the loader, the module still attaches `sp.params` and warns. Guard calls: `if (sp.params) { … }`.

The module **does not store anything on the device**: no cookies, `localStorage`, `sessionStorage`, IndexedDB, or network. It only reads the current URL query, writes matching form field `.value`s, and (when you ask) copies those values onto same-origin links. The URL stays the carrier.

## Tracked names

Default: `utm_source`, `utm_medium`, `utm_campaign`, `utm_term`, `utm_content`.

Click-ids (`gclid`, `fbclid`, `msclkid`) are **not** in the default list. Add them (or any other name) with `sp.params.track(...names)` (case-insensitive), or with `data-stagepass-params-track` on the params script tag (comma or space separated; same hygiene as `track()`). Names in the URL are matched against this list case-insensitively.

The track attribute is applied before the ready auto-fill. Call `track` from a script in `<head>` so auto-fill and (if enabled) auto-links see the extra names, or call `fill()` / `links()` after `track()` if auto already ran.

```js
if (sp.params) {
  sp.params.track('gclid', 'fbclid', 'msclkid');
}
```

## Read

`sp.params.get(name)` returns a string or `null`. `sp.params.all()` returns a plain object of the tracked parameters that are present (keys are lowercase).

Values come from `URLSearchParams` (decoded), then trimmed, control characters stripped, and capped at 200 characters. Empty results are treated as missing.

```js
if (sp.params) {
  sp.params.get('utm_source'); // 'google' or null
  sp.params.all(); // { utm_source: 'google' }
}
```

## Fill

`sp.params.fill(root?)` writes tracked values into matching fields under `root` (default `document`) and returns the number of fields written.

Matching fields:

* `input[name=<param>]` of type `hidden` or `text` (missing `type` counts as text)
* any element with `data-sp-param="<param>"`

Rules:

* Sets `.value` only (never `innerHTML`)
* Does not overwrite a field that already has a non-empty `.value`, unless it has `data-sp-param-overwrite`
* Never fills the same field twice
* Errors go to `sp.error`; `fill` does not throw

```html
<input type="hidden" name="utm_source" />
<input type="text" data-sp-param="utm_campaign" />
```

```js
if (sp.params) {
  sp.params.track('ref');
  sp.params.fill(); // whole document
  sp.params.fill(document.getElementById('popup-form'));
}
```

## Links

`sp.params.links(root?)` copies tracked values from the current URL onto same-origin `a[href]` under `root` (default `document`) and returns the number of links whose `href` was updated.

Same origin is decided with `new URL(href, location.href)` against `location.origin`. Missing tracked params are appended; a param already on the link is left as-is (matched case-insensitively). Values use the same hygiene as `fill()` (trim, control characters stripped, 200 character cap). Click-ids follow the same opt-in list as `get` / `fill`.

Skipped:

* `mailto:`, `tel:`, `javascript:`, `data:`, `vbscript:`
* hash-only hrefs (`#top`)
* links with the `download` attribute
* links with `data-sp-params-skip`
* other origins (no cross-domain linking)

A hash on the path stays after the query: `/a#b` becomes `/a?utm_source=a#b`.

```html
<a href="/pricing">Pricing</a>
<a href="/x?utm_source=keep">Keep source</a>
```

```js
if (sp.params) {
  sp.params.links(); // whole document
  sp.params.links(document.getElementById('nav'));
}
```

Auto-decoration is **off** unless the params script tag has `data-stagepass-params-links="true"`. With that attribute the module runs `links()` on ready (same `sp.webflow.ready` / `DOMContentLoaded` path as auto-fill), on **added `a` elements** (the existing `MutationObserver`), and on `sp.webflow.on('render')` when the webflow module is present (Finsweet List Load). Calling `links()` yourself always works, with or without the attribute. Without the webflow module there is no error; auto-links still run on ready and added nodes.

## Auto fill

The module fills once when the DOM is ready: it uses `sp.webflow.ready` when that API is already present, otherwise `DOMContentLoaded` (or immediately if the document is already parsed). If `sp.webflow.on` is present, it also subscribes to `render` (Finsweet List Load) so newly rendered forms are filled. A `MutationObserver` then fills **added `form` elements** (Webflow CMS lists, popups). With `data-stagepass-params-links="true"` the same ready path, observer, and `render` event also decorate `a` elements. Auto-fill and auto-link errors go to `sp.error` and never escape.

## Types

```json
{ "compilerOptions": { "types": ["@stagepass/loader", "@stagepass/modules/params"] } }
```

See [modules.md](./modules.md) for the other modules.
