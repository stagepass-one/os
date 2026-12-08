# Cookies module

Package: `@stagepass/modules`. Script: `cookies.min.js`. Also in `all.min.js`.

Load it as a **separate** script tag after `loader.min.js`. Without the loader, the module still attaches `sp.cookies` / `sp.cookie` and warns. Guard calls: `if (sp.cookies) { … }`.

Cookie helpers plus the optional consent hook are tools only; they are **not** a legal compliance solution.

```html
<script src="https://cdn.stagepass.one/loader@2"></script>
<script src="https://cdn.stagepass.one/modules@2/cookies.min.js"></script>
```

jsDelivr: `https://cdn.jsdelivr.net/npm/@stagepass/modules@2/dist/cookies.min.js`. Default embeds use the major alias; an exact pin stays optional (see [loader.md](./loader.md#version-pinning)).

## `sp.cookies` / `sp.cookie`

When the Cookies module is loaded, use `sp.cookies` (singular alias `sp.cookie`):

```javascript
sp.cookies.bake('token', 'abc123', { days: 7, path: '/' });
sp.cookie.eat('token'); // 'abc123'
sp.cookies.has('token'); // true
sp.cookies.list(); // { token: 'abc123', ... }
sp.cookies.throw('token', { path: '/' });
sp.cookies.jar(); // copy of known cookies
sp.cookies.crumbs('tok'); // known names with prefix
sp.cookies.throwAll({ category: 'analytics' });
const off = sp.cookies.on('bake', ({ name, category }) => { /* … */ });
off();
```

| Method | Description |
| --- | --- |
| `bake(name, value, options?)` | Creates/updates a cookie. Optional `category` is remembered; rejected consent queues the write. |
| `eat(name, options?)` | Reads a cookie value. Returns `null` when not found. |
| `throw(name, options?)` | Deletes a cookie (writes `Max-Age=0` + expired date). |
| `has(name)` | Boolean existence check. |
| `list(options?)` | Returns all visible cookies as an object map. |
| `throwAll({ category? })` | Delete known cookies, optionally by category. |
| `jar()` | Shallow copy of cookies known to this helper (includes queued). |
| `crumbs(prefix)` | Known cookie names that start with `prefix`. |
| `on('bake' \| 'throw', fn)` | Subscribe after a successful write/delete. Returns unsubscribe. Also on `sp.cookie`. |

`bake` options:

* `days?: number` — Expiration in days.
* `maxAge?: number` — Expiration in seconds (`Max-Age`).
* `path?: string` — Cookie path (default: `/`).
* `domain?: string` — Cookie domain.
* `secure?: boolean` — Defaults to `true` on HTTPS pages.
* `sameSite?: 'Lax' | 'Strict' | 'None'` — Default: `Lax`.
* `encode?: boolean` — URL-encode key/value (default: `true`).
* `json?: boolean` — Store value as JSON string.
* `category?: string` — Optional category for consent gating / `throwAll`.

`eat` / `list` options:

* `decode?: boolean` — URL-decode values (default: `true`).
* `json?: boolean` — Attempt `JSON.parse` for values.

`throw` options:

* `path?: string` (default: `/`)
* `domain?: string`
* `secure?: boolean`
* `sameSite?: 'Lax' | 'Strict' | 'None'`

JSON example:

```javascript
sp.cookies.bake('profile', { id: 7, role: 'editor' }, { json: true, days: 30 });
sp.cookies.eat('profile', { json: true }); // { id: 7, role: 'editor' }
```

## Cookie events

`sp.cookies.on('bake' | 'throw', fn)` (also on `sp.cookie`) returns an unsubscribe function.

* **`bake`** — after a successful write, including queued bakes flushed by `sp.consent.update()`. A rejected categorized bake does **not** fire until it is actually written.
* **`throw`** — after a successful delete, including each cookie in `throwAll`.
* Payload: `{ name, category? }`. `category` is present only when the cookie was baked with one.
* Listener errors do not break the cookie operation or other listeners.
* Unknown event names are ignored (no-op unsubscribe). The same handler registered twice runs once.
* A `bake` that throws (invalid name or field) does not emit.

```javascript
const off = sp.cookies.on('bake', ({ name, category }) => {
  if (category === 'analytics') { /* … */ }
});
off();
```

## Consent hook

Tooling only, **not** legal compliance. Default allows every category.

```javascript
sp.consent.set((category) => category !== 'marketing');
sp.consent.allows('analytics'); // true/false
sp.consent.update(); // flush queued categorized bakes
```

## Notes and limitations

* JavaScript cannot read or delete `HttpOnly` cookies.
* To reliably delete a cookie, use the same `path`/`domain` you used when writing it.
* If `sameSite: 'None'` is used, the module enforces `Secure=true` (browser requirement).
* Path, domain, and unencoded values that contain `;` or newlines are rejected.

## Types

```json
{ "compilerOptions": { "types": ["@stagepass/loader", "@stagepass/modules/cookies"] } }
```

See [modules.md](./modules.md) for the other modules.
