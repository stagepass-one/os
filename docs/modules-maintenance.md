# Maintenance module

Package: `@stagepass/modules`. Script: `maintenance.min.js`. Also in `all.min.js`.

Load it as a **separate** script tag after `loader.min.js`. **Without the loader, registration is skipped** (the module warns and does not attach `sp.maintenance`). Guard calls: `if (sp.maintenance) { … }`.

This is an opt-in **client-side overlay** for visitors. It is **not** access protection: page HTML remains in the document. The module does **not** inject `noindex`; SEO handling belongs to the site.

```html
<script src="https://cdn.stagepass.one/loader@2"></script>
<script
  src="https://cdn.stagepass.one/modules@2/maintenance.min.js"
  data-stagepass-maintenance="true"
  data-stagepass-maintenance-title="We will be back soon"
  data-stagepass-maintenance-text="Please check again shortly."
></script>
```

jsDelivr: `https://cdn.jsdelivr.net/npm/@stagepass/modules@2/dist/maintenance.min.js`. Default embeds use the major alias; an exact pin stays optional (see [loader.md](./loader.md#version-pinning)). The same `data-stagepass-maintenance*` attributes work on an `all.min.js` tag.

## Behaviour

Off unless `data-stagepass-maintenance="true"` on the module script tag (or enabled programmatically).

* Visitors without a Stagepass session see the overlay (text via `textContent` only; accessible `role` / focus / `aria`).
* Developers with an active session (or `?stagepass=debug`) see the real page plus a small badge.
* Respects `prefers-color-scheme`; no external resources.

Default title: `We will be back soon`. Default text: `This site is temporarily unavailable while we perform maintenance.`

## `sp.maintenance`

```javascript
sp.maintenance.enable({ title: 'We will be back soon', text: 'Please check again shortly.' });
sp.maintenance.isActive(); // true
sp.maintenance.disable();
```

| Method | Description |
| --- | --- |
| `enable(opts?)` | Show the overlay (or the developer badge). Optional `title` and `text`. |
| `disable()` | Remove overlay and badge. |
| `isActive()` | Whether maintenance is currently enabled. |

## Types

```json
{ "compilerOptions": { "types": ["@stagepass/loader", "@stagepass/modules/maintenance"] } }
```

See [modules.md](./modules.md) for the other modules.
