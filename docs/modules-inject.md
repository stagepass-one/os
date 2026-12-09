# Injector module

Package: `@stagepass/modules`. Script: `inject.min.js`. Also in `all.min.js`.

Load it as a **separate** script tag after `loader.min.js`. Without the loader, the module still attaches `sp.inject` and warns. Guard calls: `if (sp.inject) { … }`.

```html
<script src="https://cdn.stagepass.one/loader@2"></script>
<script src="https://cdn.stagepass.one/modules@2/inject.min.js"></script>
```

jsDelivr: `https://cdn.jsdelivr.net/npm/@stagepass/modules@2/dist/inject.min.js`. Default embeds use the major alias; an exact pin stays optional (see [loader.md](./loader.md#version-pinning)).

## `sp.inject`

When the Injector module is loaded, use `sp.inject()` (preferred). `stagepass.inject()` and `window.stagepass.inject()` remain available as aliases.

```javascript
// Single injection
await sp.inject({
  src: 'https://cdn.example.com/lib.js',
  stagepass: true,        // Enable local swapping when active
  localPath: 'lib.js',     // Optional: local file path (defaults to filename from src)
  id: 'my-library',        // Optional: for deduplication
  position: 'head',        // 'head' | 'body-start' | 'body-end' | { target: '#id', action: 'before' | 'after' }
  type: 'script',          // Optional: 'script' | 'style' (auto-detected from extension)
  version: '2.1.0',        // Optional: in production, append ?v=<version> for cache busting
  async: false,            // Optional: default false (keeps script order)
  defer: true,             // Optional: default true (unless async is true)
  integrity: 'sha384-abc', // Optional: SRI
  crossorigin: 'anonymous', // Optional: CORS
  nonce: 'csp-nonce',       // Optional: CSP nonce
  allowedHosts: ['cdn.example.com'], // Optional: host allowlist
  attributes: {             // Optional: additional HTML attributes
    'data-foo': 'bar'
  }
});

// Batch injection (array)
await sp.inject([
  { src: 'https://cdn.example.com/lib1.js', stagepass: true, localPath: 'lib1.js', version: '2.1.0' },
  { src: 'https://cdn.example.com/lib2.css', stagepass: true, localPath: 'lib2.css', type: 'style', version: '2.1.0' }
]);

// Batch injection ({ scripts, styles })
await sp.inject({
  scripts: [{ src: 'https://cdn.example.com/lib1.js', stagepass: true, path: 'lib1.js', version: '2.1.0' }],
  styles: [{ src: 'https://cdn.example.com/lib2.css', stagepass: true, localPath: 'lib2.css', version: '2.1.0' }]
});
```

`path` is an alias for `localPath`. Deprecated `cacheBust` no longer appends production timestamps; use `version` instead. Dynamically created scripts default to `async=true` in browsers; Stagepass forces `script.async = false` (unless the original had `async`) and adds `defer` when neither async nor defer was set, matching the core loader.

| Field | Description |
| --- | --- |
| `src` | Required production URL. |
| `type` | `'script'` \| `'style'` (default: `.css` → style, else script). |
| `stagepass` | When not `false`, use `sp.resolveLocalUrl` only if it returns a non-empty URL (active swap session); otherwise keep the production `src` (plus optional `version` / `?v=`). |
| `localPath` / `path` | Local path under the linked root (default: filename from `src`). |
| `id` | Element id; skips inject if already present. |
| `async` | If `true`, set `script.async = true`; otherwise `async = false` and keep order. |
| `defer` | Default `true` when not async; set `false` to omit defer. |
| `version` | Production cache bust: append `?v=<version>` (URL-encoded). |
| `cacheBust` | Deprecated; does **not** append per-view timestamps in v2 production. Prefer `version`. |
| `attributes` | Extra HTML attributes on the created element. Reserved names (`src`, `href`, `rel`, `integrity`, `crossorigin`, `nonce`) cannot be overridden this way. |
| `integrity` | Pass-through SRI hash. |
| `crossorigin` | Pass-through CORS mode. |
| `nonce` | Optional CSP nonce. |
| `allowedHosts` | Optional host allowlist; other hosts are skipped with a warning. |
| `position` | `'head'` \| `'body-start'` \| `'body-end'` (default) \| `{ target: cssSelector, action: 'before' \| 'after' }`. |

Deduplication: skips when `id` already exists or a matching `script[src]` / `link[href]` is present. Failed items (missing `src`, script or stylesheet load failure, batch errors) go through `sp.error` when a swap session is active (`sp.env() === 'local'`). Without a session or without `sp.error`, they fall back to `console.error` with a `[Stagepass]` prefix when `sp.env()` is not `production`. Production stays silent. Failures do not abort the rest of a batch.

## Types

```json
{ "compilerOptions": { "types": ["@stagepass/loader", "@stagepass/modules/inject"] } }
```

See [modules.md](./modules.md) for the other modules.
