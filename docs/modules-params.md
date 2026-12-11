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
></script>
```

jsDelivr after that same release: `https://cdn.jsdelivr.net/npm/@stagepass/modules@2/dist/params.min.js`.

Without the loader, the module still attaches `sp.params` and warns. Guard calls: `if (sp.params) { … }`.

The module **does not store anything on the device**: no cookies, `localStorage`, `sessionStorage`, IndexedDB, or network. It only reads the current URL query and writes matching form field `.value`s.

## Tracked names

Default: `utm_source`, `utm_medium`, `utm_campaign`, `utm_term`, `utm_content`.

Click-ids (`gclid`, `fbclid`, `msclkid`) are **not** in the default list. Add them (or any other name) with `sp.params.track(...names)` (case-insensitive), or with `data-stagepass-params-track` on the params script tag (comma or space separated; same hygiene as `track()`). Names in the URL are matched against this list case-insensitively.

The script attribute is applied before the ready auto-fill. Call `track` from a script in `<head>` so auto-fill sees the extra names, or call `fill()` after `track()` if auto-fill already ran.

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

## Auto fill

The module fills once when the DOM is ready: it uses `sp.webflow.ready` when that API is already present, otherwise `DOMContentLoaded` (or immediately if the document is already parsed). If `sp.webflow.on` is present, it also subscribes to `render` (Finsweet List Load) so newly rendered forms are filled. A `MutationObserver` then fills **added `form` elements** (Webflow CMS lists, popups). Auto-fill errors go to `sp.error` and never escape.

## Types

```json
{ "compilerOptions": { "types": ["@stagepass/loader", "@stagepass/modules/params"] } }
```

See [modules.md](./modules.md) for the other modules.
