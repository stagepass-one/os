# Releasing Stagepass

Stagepass publishes `@stagepass/cli`, `@stagepass/loader`, and `@stagepass/modules` to npm via a **two-step** flow: CI **stages** packages; a maintainer **approves** them with 2FA.

A prerelease is optional: use one when there are real test users. Stable releases are verified by the maintainer before tagging, then staged directly on dist-tag `latest`. Breaking changes only land in a new major (v3).

## Prerequisites

- Maintainer access to the npm packages
- npm CLI **≥ 11.15.0** and Node **≥ 22.14.0** on the machine that approves
- Repo secret `NPM_TOKEN` on GitHub (used only by the release workflow to stage)

## Dist-tag rules

Workflow: `.github/workflows/release.yml` (and `scripts/check-release-version.mjs`):

| Version shape | Example tag | npm dist-tag at staging |
| :--- | :--- | :--- |
| Prerelease (contains `-`) | `modules-v2.2.0-beta.1` | `next` |
| Stable | `loader-v2.2.0` | `latest` |

Only the `latest` dist-tag is used. There is no `next` or preview dist-tag until further notice. A stable release is staged on `latest`, so one `npm stage approve <id>` with 2FA publishes it as the default install. There is no promotion step and no post-publish step that points `next` at the new latest.

The selector (`scripts/check-release-version.mjs`) can still map a version that contains `-` to `next`. Do not cut a prerelease or add a `next` dist-tag until that policy is lifted. If a `next` tag is found, it is a leftover to remove, not a channel to keep in sync.

Always test betas with an **exact** version pin.

## 1. Prerelease (optional)

Use this path when there are real test users. It is not required before a stable release. Stable releases are verified by the maintainer before tagging.

### 1a. Bump versions

Bump **only the package you intend to stage** in that package's `packages/<name>/package.json` (and any internal peer range that must mention the new version). The three packages have independent versions and do not need to share a number. Example: you may set `@stagepass/modules` to `2.2.2-beta.1` while leaving CLI and loader unchanged.

Update `CHANGELOG.md` and docs as needed (maintainer duty, not a workflow gate). Commit on the release branch.

### 1b. Tag and push

Before pushing a release tag, run `npm run release:dry-run -- <ref>` from the repo root (for example `npm run release:dry-run -- loader-v2.5.1`). It applies the same single-package selection as the release workflow, prints the package directory and dist-tag that would be staged (`latest` for a stable version, `next` for a prerelease), and runs `npm pack --dry-run` in that directory. It does not publish or stage the package. For a CLI release, also run the upgrade fixture matrix before tagging (see section 2 and checklist item 12): `npm run upgrade-matrix` (Docker; self-hosted `[self-hosted, cerebro]` only).

```bash
git tag modules-v2.1.0-beta.1
git push origin modules-v2.1.0-beta.1
```

Each release selects **exactly one** package with a package-specific tag (`cli-vX`, `loader-vX`, `modules-vX`) or the same `ref` via `workflow_dispatch`. The version after `-v` must equal that package's `package.json` version (`scripts/check-release-version.mjs`). A shared `v*` tag does not start staging. After bumping `packages/loader` or `packages/modules`, run `node scripts/sync-cli-versions.mjs` so `packages/cli/src/lib/package-versions.js` matches (also runs on CLI `prepack` and in the release workflow before tests). A drift test fails CI if the generated file is stale. `LOADER_VERSION` and `MODULES_VERSION` are that monorepo snapshot only. They do not feed user-facing snippet pins. Snippet exact pins (`data-stagepass-version` and the optional exact-pin line) come from `SNIPPET_LOADER_VERSION` and `SNIPPET_MODULES_VERSION` in `packages/cli/src/lib/cdn-base.js`. Deprecated alias: `STAGEPASS_PACKAGES_VERSION` (= `LOADER_VERSION`).

Before staging, CI runs `scripts/test-cli-packed.mjs`: it packs the CLI, loader and modules, checks the tarball contents (templates, `global.d.ts`, per-module `*.d.ts`, dist files), installs the CLI tarball globally into a temp prefix, runs `stagepass new` (ts with modules `none` and `cookies`, js with `all`) with `--install` (an `npm` shim adds the local loader/modules tarballs, so unpublished versions resolve), runs `tsc --noEmit` to check that `sp` and only the declared modules are typed, runs `npm run build`, asserts CSS-only watch + live SSE emits `{type:'css'}` (then JS → `reload`) on the js project, and finally runs `stagepass upgrade` on an old-style project. Run it locally with `node scripts/test-cli-packed.mjs` after `npm run build`.

### 1c. CI stages with the dist-tag from the selector

Workflow: `.github/workflows/release.yml` (push of tags `cli-v*` / `loader-v*` / `modules-v*`, or `workflow_dispatch` with the same `ref`, which checks out that validated tag as `refs/tags/<ref>`; runner `[self-hosted, cerebro]`, repo `stagepass-one/os` only).

It builds, tests, verifies versions, then runs in the selected package directory:

```bash
npm stage publish --tag <dist_tag> --access public
```

`<dist_tag>` for a stable version is `latest`. Do not stage or approve onto `next` until further notice.

**Provenance:** `--provenance` is **not** used. npm provenance requires a supported cloud CI OIDC environment; the self-hosted runner is not supported.

### 1d. Maintainer approves the staged package (2FA)

On a trusted machine, list the package you just staged (the other two commands are independent examples, not a required trio):

```bash
npm stage list @stagepass/modules
npm stage list @stagepass/loader
npm stage list @stagepass/cli
```

Approve **the stage id of the package that this tag or workflow run staged**. `npm stage approve` always refers to that one stage ID. If you released more than one package, you did so with separate tags (or `workflow_dispatch` refs) and therefore have separate stage IDs: approve each independently. There is no required approval order and no implied same-version or single-run rule; a sequence such as modules → loader → cli is not a release policy:

```bash
npm stage approve <stage-id>
```

Or approve in the npm website **Staged Packages** tab. Reject with `npm stage reject <stage-id>` if needed.

### 1e. Verify on a Webflow staging site

Pin the **exact** published version (ranges like `@2` will not pick up a prerelease). The sample below uses versions that are on npm. Replace them with the version you just published, including a prerelease, only when `npm view <pkg> versions` lists it:

```html
<script
  src="https://cdn.stagepass.one/loader@2.5.2/loader.min.js"
></script>
<script src="https://cdn.stagepass.one/modules@2.2.3/inject.min.js"></script>
```

Test on a generic Webflow staging host such as `my-project.webflow.io` (never a real customer domain). Confirm loader/modules behaviour before promoting to stable.

## 2. Stable release

Verify the package yourself before tagging. A prior prerelease is optional.

1. Bump **only the package you are releasing** to its final version (e.g. modules `2.2.2`). Do not bump the other packages unless they are themselves part of this intended release, and even then each package still gets its own tag and its own workflow run.
2. Update `CHANGELOG.md`. Commit.
3. **Required before every CLI release:** run the upgrade fixture matrix against this checkout. It builds a clean `node:22` Docker image (no host `node_modules` bind mounts), scaffolds realistic projects with published CLI `2.2.7` / `2.3.0` / `2.4.0`, upgrades each with the packed CLI from the current tree, and asserts exit codes, idempotency, published `@stagepass/*` ranges, managed files (`AGENTS.stagepass.md`, snippets, CDN defaults), preservation of user edits, and a post-upgrade `npm run build`. Needs network access to the npm registry. Runs only on our self-hosted runner `[self-hosted, cerebro]` (workflow `.github/workflows/upgrade-matrix.yml`, or the same host locally with Docker). Not on GitHub-hosted runners.

```bash
npm run upgrade-matrix
# equivalent: scripts/upgrade-matrix.sh
# single fixture: scripts/upgrade-matrix.sh --only 2.3.0
```

Expected output ends with a table (`fixture`, `lang`, `result`) and `All fixtures passed.` Exit non-zero on any FAIL. After the CLI package is approved on npm, run the post-publish variant once:

```bash
scripts/upgrade-matrix.sh --target latest
```

That installs `@stagepass/cli@latest` from the registry instead of packing this checkout.

4. Tag and push:

```bash
git tag modules-v2.2.0
git push origin modules-v2.2.0
```

Repeat the tag (or `workflow_dispatch`) once per package you intend to stage. CI stages a stable version on `latest`. One approval with 2FA publishes that stable stage as `latest`. There is no promotion step and no `next` channel until further notice.

Note: generated projects depend on `^2` for loader/modules (`PACKAGES_MAJOR_RANGE` in `packages/cli/src/lib/registry.js`), the same major as the jsDelivr pin `@2`. The Stagepass CDN default in published CLI 2.7.0 uses the major alias `@2`. Documented exact pins are `SNIPPET_LOADER_VERSION` 2.5.2 and `SNIPPET_MODULES_VERSION` 2.2.3. That is a **dependency** constraint, not a same-version or single-workflow rule. If a newly scaffolded project needs a loader or modules version that is not yet approved, `npm install` can fail with `ETARGET`. Stage and approve those packages separately (own bump, own tag, own run, own stage ID) before relying on the scaffold; do not treat this as “always bump and approve all three together”.

## 3. Verify dist-tags / manual dist-tag fixes

After approval, confirm the dist-tags. A stable approval should already show that version as `latest`. Only `latest` is used; there must be no `next` or preview dist-tag until further notice.

```bash
npm view @stagepass/loader dist-tags
npm view @stagepass/modules dist-tags
npm view @stagepass/cli dist-tags
```

`npm dist-tag add` is a manual repair tool, not a required release step. Use it only if a tag points at the wrong version. The three commands below are independent examples, not a coupled bump of all packages to the same version:

```bash
npm dist-tag add @stagepass/modules@2.2.0 latest
npm dist-tag add @stagepass/loader@2.2.0 latest
npm dist-tag add @stagepass/cli@2.2.0 latest
```

### Promote workflows (historical)

One-shot GitHub Actions workflows that called `npm dist-tag add` for fixed loader/modules versions (`promote-loader-2.4.0-latest.yml`, `promote-modules-2.2.2-latest.yml`) were removed after they had already run successfully. History remains in git. Stable releases no longer need that promotion. If a dist-tag is wrong, repair it with `npm dist-tag add` and verify with `npm view <pkg> dist-tags`.

Sites that pin `@1` stay on 1.x. Sites that pin a major such as `@2` on jsDelivr resolve a 2.x range on that CDN; that alias is not the npm `latest` dist-tag and can lag after a publish. Existing unpkg pins still resolve the same way. On the Stagepass CDN, `@2` is a short-lived redirect. Only approve stable stages that are ready for live sites. Prefer an exact pin on `https://cdn.stagepass.one` when a specific build must load immediately.

## Required human checklist (not automated)

`.github/workflows/release.yml` covers ref validation, install, build, package tests, packed smoke, selector, the published-version gate, and one `npm stage publish --tag <dist_tag>`. It does **not** cover the items below. Complete them before treating a release as public-ready:

1. GitHub README and the npm package README (this repo’s `packages/<name>/README.md`) describe the same published version and do not advertise unpublished commands as available.
2. Website changelog / release notes on stagepass.one match the public notes (manual content export; the website does not auto-sync from this repo at build time).
3. Published date in CHANGELOG is the real publication/tag date, not a later CSS or metadata fix.
4. After registry publication: record npm `gitHead` / integrity and check the jsDelivr CDN hash for the exact file that was published.
5. Known limits and any documented reviewer exception (for example an individual size-ceiling exception) are written in the public notes. Human-verified facts stay human-verified; CI green is not a substitute.
6. Verify dist-tags with `npm view <pkg> dist-tags`. After a stable approval, `latest` should already point at that version (staged directly; no promotion step). Only `latest` is used; do not add or align a `next` or preview dist-tag. If a stale `next` tag exists, the maintainer removes it. Use `npm dist-tag add` only to repair a wrong `latest` tag. Confirm before updating website badges (`LOADER_V`, latest-on-npm) or docs that say what `latest` is.
7. jsDelivr `@2` is a major-range alias and is not the npm `latest` tag. Those aliases can keep serving an older 2.x build until they refresh. On the Stagepass CDN, `@2` is a short-lived redirect (`max-age=300`) and exact file URLs are immutable. Document an exact pin when a specific build is required, and do not write that `@2` is `latest`.
8. After the latest publish: Run scripts/mac-update-check.sh latest on a Mac with the previous version installed and attach the protocol.
9. For a CLI release, check `packages/cli/src/lib/ai-guide.js` (the generated `AGENTS.stagepass.md`) against the published loader, modules, and CLI: new or changed APIs, flags, and PHP helpers. Do this alongside the README and `docs/`.
10. After every published `@stagepass/loader` or `@stagepass/modules` release, update `SNIPPET_LOADER_VERSION` and/or `SNIPPET_MODULES_VERSION` in `packages/cli/src/lib/cdn-base.js`, and the tests that assert those literals, so CLI snippet exact pins match the newly published versions. Then run `npm run check:published-versions` (same command as `node scripts/check-published-versions.mjs`). The release workflow runs that gate before `npm stage publish` and fails if an exact pin is missing from `npm view <pkg> versions`. A published exact pin that is not the `latest` dist-tag prints a warning and does not fail the gate. Major pins `@2` and `@2.x` do not warn. Do not use `package-versions.js` / `LOADER_VERSION` for those pins. That file tracks the monorepo and can be ahead of npm.
11. After every published `@stagepass/loader` or `@stagepass/modules` release, bump the exact-pin examples in the docs so they match npm `latest` (`SNIPPET_LOADER_VERSION` / `SNIPPET_MODULES_VERSION`): `AGENTS.md`, `AGENTS.LOADER.md`, `MIGRATION.md`, `packages/cli/README.md`, `packages/loader/README.md`, and `packages/modules/README.md`.
12. For every CLI release: before tagging, run `npm run upgrade-matrix` (or `scripts/upgrade-matrix.sh`) on `[self-hosted, cerebro]` with Docker. Confirm the matrix table is all PASS for fixtures `2.2.7`, `2.3.0`, and `2.4.0`. After npm approval of the new CLI, run `scripts/upgrade-matrix.sh --target latest` once. See section 2 step 3.
13. GitHub Release per tag. After the tag is pushed and the package is approved on npm, create a GitHub Release for every released tag (`loader-vX.Y.Z`, `modules-vX.Y.Z`, `cli-vX.Y.Z`), using the matching CHANGELOG section as the body. Mark only the newest CLI release as Latest (`gh release create <tag> --verify-tag --notes-file ... --latest=false` for loader and modules). Do not leave a published npm version without a GitHub Release.
14. Production CDN. After every published loader or modules release, production `cdn.stagepass.one` is updated only when a scheduled reconcile in stagepass-one/cdn compares npm `latest` with production and, on drift, dispatches the guarded production deploy as `stagepass-build[bot]`. The cron requests every 30 minutes, but GitHub schedule events are best effort: observed delivery in Dec 2026 was every 5 to 16 hours, so production can lag npm `latest` by up to about 16 hours. Do not treat a 30-minute cadence as a guarantee. The deploy itself still has to run and can finish later. `reconcile.yml` has no `workflow_dispatch`, so there is no manual reconcile command. Do not announce the release as live on the CDN until `https://cdn.stagepass.one/manifest.json` (or the verify output of a reconcile run) shows live `distTags.latest` equal to npm `latest`, `/loader@latest` and `/modules@latest` redirect to those exact versions, `/loader@2` and `/modules@2` follow the highest stable version in that major, and `/loader@<v>/loader.min.js` and `/modules@<v>/all.min.js` return 200. Murphy's system sanity check also covers this drift. A faster rollout needs the guarded production dispatch, which only Robert or Murphy start: `gh workflow run deploy.yml -R stagepass-one/cdn --ref main -f target=production` as `stagepass-build[bot]`. A raw schedule event still does not deploy production; the scheduled reconcile may dispatch the guarded production workflow. See the README of that repo, section "After an npm release".

The gate treats these as exact pins: the `SNIPPET_*` literals, `data-stagepass-version` when the value is `x.y.z` or `x.y.z-prerelease`, `@stagepass/loader@x.y.z` and `@stagepass/modules@x.y.z` in docs and templates, and `loader @x.y.z` / `modules @x.y.z` on a line that says "exact pin". Major pins `@2` and `@2.x` are allowed. Prose that is not a pin (for example "ships since 2.4.0") is ignored. `CHANGELOG.md`, tests, `dist/`, and `node_modules/` are not scanned. Offline runs set `STAGEPASS_PUBLISHED_VERSIONS` to a JSON file `{ "loader": ["2.4.0", "2.5.0"], "modules": ["2.2.2"], "latest": { "loader": "2.5.0", "modules": "2.2.2" } }` and do not call the registry. PR Tests do not run the live registry check, so a registry blip does not fail a pull request. The CLI test suite covers the gate with that mock.
