/**
 * Webflow helpers: ready (Webflow.push), reinit, breakpoints, page scope.
 * Idempotent: the same handler or key registered twice runs once; a second
 * script tag reuses the existing API.
 */
(function () {
  type BreakpointName = 'desktop' | 'tablet' | 'mobile-landscape' | 'mobile';

  type BreakpointPayload = {
    name: BreakpointName;
    maxWidth: number | null;
  };

  const BP_WATCH = ['(max-width: 479px)', '(max-width: 767px)', '(max-width: 991px)'];

  function getStagepassObject(): any | null {
    const sp =
      (window as any).stagepass ||
      (globalThis as any).stagepass ||
      (window as any).sp ||
      (globalThis as any).sp;
    if (!sp) return null;
    return sp;
  }

  /** Loader present via public API (never read sp.vars). */
  function hasLoaderApi(sp: any): boolean {
    return !!(sp && (typeof sp.env === 'function' || typeof sp.use === 'function'));
  }

  function warnMissingLoader(): void {
    try {
      console.warn(
        '[Stagepass] Core loader should be loaded before the webflow module.'
      );
    } catch (_) {}
  }

  function getWebflow(): any {
    try {
      return (window as any).Webflow;
    } catch (_) {
      return undefined;
    }
  }

  function report(sp: any, err: unknown): void {
    try {
      if (sp && typeof sp.error === 'function') sp.error(err);
    } catch (_) {}
  }

  function runSafe(sp: any, fn: Function, payload?: unknown): void {
    try {
      if (payload !== undefined) fn(payload);
      else fn();
    } catch (err) {
      report(sp, err);
    }
  }

  /**
   * Webflow.push when the object or pre-init queue exists.
   * If Webflow is absent, run on DOMContentLoaded (or immediately when the
   * document is already parsed). Documented fallback: the callback still runs
   * without Webflow.js.
   * @returns false when an immediate `Webflow.push` throws (caller must not
   * claim the handler, so a later `ready()` can retry).
   */
  function pushWhenReady(sp: any, fn: () => void): boolean {
    const w = getWebflow();
    if (w && typeof w.push === 'function') {
      try {
        w.push(fn);
        return true;
      } catch (err) {
        report(sp, err);
        return false;
      }
    }
    const fallback = () => {
      const later = getWebflow();
      if (later && typeof later.push === 'function') {
        try {
          later.push(fn);
        } catch (err) {
          report(sp, err);
        }
        return;
      }
      fn();
    };
    if (document.readyState === 'loading') {
      document.addEventListener('DOMContentLoaded', fallback, { once: true });
    } else {
      fallback();
    }
    return true;
  }

  function pageId(): string {
    try {
      return (
        document.documentElement?.getAttribute('data-wf-page') ||
        document.body?.getAttribute('data-wf-page') ||
        ''
      );
    } catch (_) {
      return '';
    }
  }

  function pathname(): string {
    try {
      return location.pathname || '/';
    } catch (_) {
      return '/';
    }
  }

  /** `data-wf-page` id, path (exact or trailing `*`), or a RegExp on the path. */
  function matchesPage(scope: string | RegExp): boolean {
    const path = pathname();
    if (scope instanceof RegExp) {
      return new RegExp(scope.source, scope.flags.replace(/[gy]/g, '')).test(path);
    }
    if (scope.includes('/') || scope.includes('*')) {
      if (scope.endsWith('*')) return path.startsWith(scope.slice(0, -1));
      return path === scope;
    }
    return pageId() === scope;
  }

  function currentBreakpoint(): BreakpointPayload {
    try {
      if (window.matchMedia('(max-width: 479px)').matches) {
        return { name: 'mobile', maxWidth: 479 };
      }
      if (window.matchMedia('(max-width: 767px)').matches) {
        return { name: 'mobile-landscape', maxWidth: 767 };
      }
      if (window.matchMedia('(max-width: 991px)').matches) {
        return { name: 'tablet', maxWidth: 991 };
      }
    } catch (_) {}
    return { name: 'desktop', maxWidth: null };
  }

  function register(sp: any) {
    if (sp.webflow) return;

    const readyFns = new Set<Function>();
    const readyKeys = new Set<string>();
    const pageFns = new Set<Function>();
    const pageKeys = new Set<string>();
    const bpListeners = new Set<(payload: BreakpointPayload) => void>();
    let lastBp: BreakpointName | null = null;
    let watching = false;

    function claim(
      fn: unknown,
      key: string | undefined,
      fns: Set<Function>,
      keys: Set<string>
    ): fn is Function {
      if (typeof fn !== 'function') return false;
      if (fns.has(fn)) return false;
      if (key != null && key !== '' && keys.has(key)) return false;
      fns.add(fn);
      if (key != null && key !== '') keys.add(key);
      return true;
    }

    function ready(fn: () => void, key?: string): void {
      if (typeof fn !== 'function') return;
      if (readyFns.has(fn)) return;
      if (key != null && key !== '' && readyKeys.has(key)) return;
      if (!pushWhenReady(sp, () => runSafe(sp, fn))) return;
      claim(fn, key, readyFns, readyKeys);
    }

    function page(scope: string | RegExp, fn: () => void, key?: string): void {
      if (typeof scope === 'string' && !scope.trim()) return;
      if (typeof scope !== 'string' && !(scope instanceof RegExp)) {
        throw new Error('Invalid page scope: must be a string or RegExp');
      }
      if (!claim(fn, key, pageFns, pageKeys)) return;
      if (!matchesPage(scope)) return;
      runSafe(sp, fn);
    }

    function reinit(): void {
      const w = getWebflow();
      if (!w) return;
      try {
        if (typeof w.destroy === 'function') w.destroy();
      } catch (err) {
        report(sp, err);
      }
      try {
        if (typeof w.ready === 'function') w.ready();
      } catch (err) {
        report(sp, err);
      }
      try {
        if (typeof w.require === 'function') {
          const ix2 = w.require('ix2');
          if (ix2 && typeof ix2.init === 'function') ix2.init();
        }
      } catch (err) {
        report(sp, err);
      }
    }

    function emitBreakpoint(): void {
      const payload = currentBreakpoint();
      if (payload.name === lastBp) return;
      lastBp = payload.name;
      bpListeners.forEach((fn) => runSafe(sp, fn, payload));
    }

    function ensureWatch(): void {
      if (watching) return;
      watching = true;
      lastBp = currentBreakpoint().name;
      const onChange = () => emitBreakpoint();
      for (const query of BP_WATCH) {
        try {
          const mql = window.matchMedia(query);
          if (typeof mql.addEventListener === 'function') {
            mql.addEventListener('change', onChange);
          }
        } catch (_) {}
      }
    }

    function on(
      event: string,
      fn: (payload: BreakpointPayload) => void
    ): () => void {
      if (event !== 'breakpoint' || typeof fn !== 'function') return () => {};
      if (bpListeners.has(fn)) {
        return () => {
          bpListeners.delete(fn);
        };
      }
      bpListeners.add(fn);
      ensureWatch();
      return () => {
        bpListeners.delete(fn);
      };
    }

    sp.webflow = { ready, reinit, page, on };
  }

  const sp = getStagepassObject() || {};
  if (!hasLoaderApi(sp)) {
    warnMissingLoader();
  }

  const MODULE_VERSION = '2.0.0';
  if (typeof sp.use === 'function') {
    sp.use('webflow', MODULE_VERSION, register);
  } else {
    register(sp);
  }

  (window as any).stagepass = sp;
  (globalThis as any).stagepass = sp;
  (window as any).sp = sp;
  (globalThis as any).sp = sp;
})();
