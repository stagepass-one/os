# Format module

Package: `@stagepass/modules`. Script: `format.min.js`.

**Unreleased.** `format.min.js` is in this repo and is **not** on today's `modules@2` CDN or the current npm package. The file ships with the next `@stagepass/modules` release. After that release, load it as a **manual** script tag after `loader.min.js` (no CLI flag). It is **not** part of `all.min.js` (that bundle stays inject, cookies, and maintenance).

```html
<script src="https://cdn.stagepass.one/loader@2"></script>
<!-- After the next @stagepass/modules release (404 on today's modules@2): -->
<script src="https://cdn.stagepass.one/modules@2/format.min.js"></script>
```

jsDelivr after that same release: `https://cdn.jsdelivr.net/npm/@stagepass/modules@2/dist/format.min.js`.

Without the loader, the module still attaches `sp.format` and warns. Guard calls: `if (sp.format) { … }`.

The module **does not store anything on the device**: no cookies, `localStorage`, `sessionStorage`, IndexedDB, or network. It only reads marked elements and rewrites their `textContent` with `Intl.DateTimeFormat` / `Intl.NumberFormat`. No-op on the server or without a DOM.

## Opt-in attributes

Mark a CMS-rendered node. Unmarked elements are left alone.

| Attribute | Role |
| --- | --- |
| `data-sp-format` | Type: `date`, `number`, `currency`, or `year` |
| `data-sp-format-style` | Date style: `short`, `medium` (default), `long`, or `full` |
| `data-sp-format-currency` | ISO 4217 code when the type is `currency` (for example `EUR`) |
| `data-sp-format-year-from` | Optional start year when the type is `year` (four digits). Renders `from–current` with an en dash |
| `data-sp-format-locale` | Locale override on the element, or on `html` / `body` for the page |
| `data-sp-format-value` | Set after a successful rewrite; the original raw value. Skip this node next time |

Default locale: `data-sp-format-locale` on the element, else the page attribute, else `document.documentElement.lang`, else `navigator.language`. An invalid locale falls back to the runtime default.

A `<time datetime="…">` uses the `datetime` value as the raw input (ISO dates stay calendar-correct in local time).

```html
<span data-sp-format="date" data-sp-format-style="long">December 7, 2026</span>
<span data-sp-format="number">1,234.5</span>
<span data-sp-format="currency" data-sp-format-currency="EUR">1234.5</span>
<span data-sp-format="year">2024</span>
<span data-sp-format="year" data-sp-format-year-from="2019">2019</span>
<html lang="de-DE">
  <!-- or: <html data-sp-format-locale="de-DE"> -->
```

## Parsing

Dates: Webflow English CMS text such as `December 7, 2026`, and ISO dates (`2026-12-07`, optional time). A four-digit year is required. Numbers: optional thousand separators (`1,234.5` or `1.234,5`) and currency symbols in the text. Currency still needs `data-sp-format-currency`.

`year` does not parse the existing text. It writes `new Date().getFullYear()` with `Intl.NumberFormat` and `useGrouping: false` (so `2027` never becomes `2,027`). Locales such as `ar-EG` and `fa` keep that locale’s digits (Eastern Arabic or Persian when `Intl` emits them) and never grouping separators. Optional `data-sp-format-year-from="2019"` renders `2019–2026` (en dash). A from-year greater than the current year, or an invalid from (not four digits), leaves only the current year.

If parsing or `Intl` fails, the element is **untouched** (no `Invalid Date`, no `NaN`, no `data-sp-format-value`).

## Run

`sp.format.run(root?)` rewrites matching elements under `root` (default `document`) and returns the number rewritten.

* Sets `textContent` only (never `innerHTML`)
* Never formats the same element twice
* Errors go to `sp.error`; `run` does not throw

```js
if (sp.format) {
  sp.format.run(); // whole document
  sp.format.run(document.getElementById('cms-list'));
}
```

## Auto run

The module runs once when the DOM is ready: it uses `sp.webflow.ready` when that API is already present, otherwise `DOMContentLoaded` (or immediately if the document is already parsed). If `sp.webflow.reinit` is present, it is wrapped so a call after injected CMS markup also re-runs format. If `sp.webflow.on` is present, it also subscribes to `render` (Finsweet List Load). A `MutationObserver` then formats **added nodes** that carry `data-sp-format` (Webflow CMS lists, load-more). Auto-run errors go to `sp.error` and never escape.

## Types

```json
{ "compilerOptions": { "types": ["@stagepass/loader", "@stagepass/modules/format"] } }
```

See [modules.md](./modules.md) for the other modules.
