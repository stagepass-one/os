/**
 * Types for the Stagepass `webflow` module (`@stagepass/modules/dist/webflow.min.js`).
 *
 * Enable per project in tsconfig/jsconfig: `"types": ["@stagepass/loader", "@stagepass/modules/webflow"]`.
 * Only list modules whose script tag is actually on the Webflow site.
 *
 * Not included in `all.min.js`. Load `webflow.min.js` as its own script after the loader.
 */
import '@stagepass/loader';

/** Webflow Designer default bands (991 / 767 / 479 px). */
export type StagepassWebflowBreakpoint = 'desktop' | 'tablet' | 'mobile-landscape' | 'mobile';

/** Payload for `sp.webflow.on('breakpoint', fn)`. Emitted on change only. */
export interface StagepassWebflowBreakpointPayload {
  name: StagepassWebflowBreakpoint;
  /** `null` on desktop; otherwise 991, 767, or 479. */
  maxWidth: number | null;
}

/** Payload for `sp.webflow.on('render', fn)`. Emitted after a Finsweet list render. */
export interface StagepassWebflowRenderPayload {
  source: 'finsweet';
}

/** Options for `sp.webflow.waitFor(selector, fn, opts?)`. */
export interface StagepassWebflowWaitForOptions {
  /** Milliseconds to wait before giving up. Default 10000. */
  timeout?: number;
  /** Claim key; the same key registered twice runs once. */
  key?: string;
}

export interface StagepassWebflowAPI {
  /**
   * Run `fn` when Webflow.js is ready (`Webflow.push` semantics).
   * If Webflow is already initialized, `fn` runs now. If `window.Webflow` is a
   * pre-init queue, `fn` is pushed onto it. If Webflow is absent, `fn` runs on
   * `DOMContentLoaded` (or immediately when the document is already parsed).
   * The same function or `key` registered twice runs once. A throwing
   * `Webflow.push` is reported via `sp.error` and does not claim `fn`.
   */
  ready: (fn: () => void, key?: string) => void;
  /**
   * Re-init interactions after dynamically inserted content.
   * Calls `Webflow.destroy()`, `Webflow.ready()`, then `Webflow.require('ix2').init()`
   * when each step exists. No-op when `window.Webflow` is missing.
   */
  reinit: () => void;
  /**
   * Run `fn` only when the current page matches `scope`.
   * A string without `/` or `*` matches `html[data-wf-page]` (body as fallback).
   * A path (`/about`) is an exact `location.pathname` match; a trailing `*` is a prefix.
   * A `RegExp` is tested against `location.pathname` (`g` / `y` flags have no effect;
   * the caller's `lastIndex` is not changed).
   * An empty or whitespace-only string scope is ignored (does not run or claim `fn`).
   * A scope that is neither a string nor a `RegExp` throws
   * `Invalid page scope: must be a string or RegExp`.
   * The same function or `key` registered twice runs once.
   */
  page: (scope: string | RegExp, fn: () => void, key?: string) => void;
  /**
   * Run `fn(element)` once with the first match for `selector`.
   * Runs immediately when the node is already in the document; otherwise one
   * `MutationObserver` on `document.documentElement` (`childList`, `subtree`)
   * waits until it appears. Disconnects on match or timeout (default 10000 ms).
   * The same function or `key` registered twice runs once. An invalid selector
   * is reported via `sp.error` and does not throw.
   */
  waitFor: (
    selector: string,
    fn: (element: Element) => void,
    opts?: StagepassWebflowWaitForOptions
  ) => void;
  /**
   * Subscribe to Webflow breakpoint changes (matchMedia; 991 / 767 / 479) or to
   * a Finsweet list render (`{ source: 'finsweet' }`).
   * `breakpoint` emits on change only (not on subscribe). `render` emits after
   * each Finsweet List Load / CMS Load render (and `reinit()` has already run).
   * Unknown events are ignored. Returns unsubscribe. Listener errors do not
   * break other listeners.
   */
  on: {
    (
      event: 'breakpoint',
      fn: (payload: StagepassWebflowBreakpointPayload) => void
    ): () => void;
    (event: 'render', fn: (payload: StagepassWebflowRenderPayload) => void): () => void;
  };
}

declare module '@stagepass/loader' {
  interface StagepassAPI {
    /**
     * Webflow helpers (`webflow` module). Not part of `all.min.js`.
     * @example
     * if (sp.webflow) {
     *   sp.webflow.ready(() => { ... });
     *   sp.webflow.page('PAGE_ID', () => { ... });
     *   sp.webflow.waitFor('.hero', (el) => { ... });
     * }
     */
    webflow?: StagepassWebflowAPI;
  }
}
