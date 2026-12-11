# Modules

Package: `@stagepass/modules`. Load modules as **separate script tags** after `loader.min.js`. The loader does not auto-load modules via query parameters.

Modules depend on the **Loader** at runtime (they use `sp.vars` / `stagepass.vars`). Load the loader script before any module script. `inject` and `cookies` still attach their APIs without the loader (and warn); `maintenance` skips registration without the loader. After the next modules release, `webflow`, `params` and `format` attach the same way as `inject`/`cookies`. For npm users, `@stagepass/modules` lists `@stagepass/loader` as a peer dependency: install the loader when you install modules.

```html
<script src="https://cdn.stagepass.one/loader@2"></script>
<script src="https://cdn.stagepass.one/modules@2/inject.min.js"></script>
<script src="https://cdn.stagepass.one/modules@2/cookies.min.js"></script>
<script src="https://cdn.stagepass.one/modules@2/maintenance.min.js"></script>
```

Or the combined bundle: `https://cdn.stagepass.one/modules@2/all.min.js` (inject, cookies, and maintenance only). Unreleased `webflow.min.js`, `params.min.js` and `format.min.js` are not on today's `modules@2` CDN; they ship with the next `@stagepass/modules` release. Load them then as manual script tags (no CLI flag). Default embeds use the major alias; an exact pin stays optional (see [loader.md](./loader.md#version-pinning)). jsDelivr is the documented alternative, with full `/dist/` paths such as `https://cdn.jsdelivr.net/npm/@stagepass/modules@2/dist/inject.min.js`.

Published modules **2.2.3** declares peer `@stagepass/loader` `>=2.0.0 || >=2.3.0-beta.0` (so a 2.3 loader prerelease satisfies it; prereleases never match a plain `>=2.0.0`).

## Available Modules

**Injector Module** (`inject.min.js`) — [full page](./modules-inject.md)

* Programmatic asset injection API
* Smart source resolution (local vs production)
* Flexible positioning and deduplication
* Pass-through `integrity` / `crossorigin`, optional `nonce`, optional `allowedHosts`
* Include as a separate script tag after `loader.min.js`

**Cookies Module** (`cookies.min.js`) — [full page](./modules-cookies.md)

* Lightweight cookie utility helpers (`sp.cookies` / singular `sp.cookie`)
* Categories, `jar` / `crumbs` / `throwAll`, optional `sp.consent` hook (tool, not legal compliance)
* Event subscribe: `sp.cookies.on('bake' | 'throw', fn)`
* Include as a separate script tag after `loader.min.js`

**Maintenance Module** (`maintenance.min.js`) — [full page](./modules-maintenance.md)

* Opt-in client-side overlay for visitors (`data-stagepass-maintenance="true"`)
* Developers with an active session see the real page plus a badge
* Not access protection; does not inject `noindex`
* Include as a separate script tag after `loader.min.js`

**Webflow Module** (unreleased `webflow.min.js`) — [full page](./modules-webflow.md)

* CDN and npm file available from the next `@stagepass/modules` release; load as a manual script tag (no CLI flag)
* `sp.webflow.ready` (`Webflow.push`; DOMContentLoaded fallback when Webflow.js is absent)
* `sp.webflow.reinit` after dynamically inserted content (`destroy` / `ready` / `ix2.init`, guarded)
* Breakpoints as events (991 / 767 / 479, change only, unsubscribe)
* Page scope (`data-wf-page` or a path pattern)
* `sp.webflow.waitFor` for an element that appears later (one `MutationObserver`; timeout default 10 s)
* Passive Finsweet List Load bridge (`on('render')` with `{ source: 'finsweet' }`; third-party APIs, not bundled)
* Never twice (same handler or key; safe if the script is injected twice)
* Not included in `all.min.js`

**Params Module** (unreleased `params.min.js`) — [full page](./modules-params.md)

* CDN and npm file available from the next `@stagepass/modules` release; load as a manual script tag (no CLI flag)
* Carry UTM query values into form fields and (opt-in) same-origin links; click-ids only via `sp.params.track` or `data-stagepass-params-track`; no device storage
* `sp.params.get` / `all` / `fill` / `track` / `links`
* Not included in `all.min.js`

**Format Module** (unreleased `format.min.js`) — [full page](./modules-format.md)

* CDN and npm file available from the next `@stagepass/modules` release; load as a manual script tag (no CLI flag)
* CMS dates, numbers, currencies and the current year in the visitor locale (`Intl`); no device storage
* `sp.format.run`
* Not included in `all.min.js`

## Injector helpers

See **[modules-inject.md](./modules-inject.md)** for `sp.inject` (single, array, or `{ scripts, styles }`; local swap, SRI, host allowlist).

## Cookies helpers

See **[modules-cookies.md](./modules-cookies.md)** for `sp.cookies` / `sp.cookie` (`bake`, `eat`, `throw`, `on('bake' | 'throw')`) and the optional `sp.consent` hook. Cookie events fire after a successful write/delete (including queued bakes flushed by consent, and each cookie in `throwAll`).

## Maintenance overlay

See **[modules-maintenance.md](./modules-maintenance.md)** for `sp.maintenance`. Opt-in client-side overlay; not access protection; does not inject `noindex`.

## Webflow helpers

Unreleased. See **[modules-webflow.md](./modules-webflow.md)** for `sp.webflow` (`ready`, `reinit`, `on('breakpoint'|'render')`, `page`, `waitFor`). The CDN/npm file ships with the next `@stagepass/modules` release.

## Params helpers

Unreleased. See **[modules-params.md](./modules-params.md)** for `sp.params` (`get`, `all`, `fill`, `track`, `links`). The CDN/npm file ships with the next `@stagepass/modules` release. No cookies or Web Storage.

## Format helpers

Unreleased. See **[modules-format.md](./modules-format.md)** for `sp.format` (`run`). The CDN/npm file ships with the next `@stagepass/modules` release. No cookies or Web Storage.

## Declared modules in projects

`stagepass.json` lists which modules the live site loads (`[]`, named list, or `["all"]`). `stagepass new` / `upgrade` / `doctor` use that list for types and for `AGENTS.stagepass.md`. `AGENTS.md` only points at that file. See [cli.md](./cli.md#declared-modules-ai-guide-and-types).
