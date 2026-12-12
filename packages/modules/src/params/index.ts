/**
 * Carry UTM query parameters into form fields and (opt-in) internal
 * links. Click-ids (`gclid`, `fbclid`, `msclkid`) are opt-in via
 * `track()` or `data-stagepass-params-track` on this script tag.
 * Internal link decoration: `links()` or
 * `data-stagepass-params-links="true"`. No cookies, Web Storage,
 * IndexedDB, or network. Idempotent if the script is loaded twice.
 */
(function () {
  const DEFAULT = [
    'utm_source',
    'utm_medium',
    'utm_campaign',
    'utm_term',
    'utm_content',
  ];
  const MAX = 200;
  const CTRL = /[\x00-\x1F\x7F]/g;

  function getStagepassObject(): any | null {
    const sp =
      (window as any).stagepass ||
      (globalThis as any).stagepass ||
      (window as any).sp ||
      (globalThis as any).sp;
    if (!sp) return null;
    return sp;
  }

  /** Params script: currentScript, else last tag with a params opt-in. */
  function getModuleScript(): HTMLScriptElement | null {
    try {
      if (document.currentScript instanceof HTMLScriptElement) {
        return document.currentScript;
      }
    } catch (_) {}
    try {
      const list = document.querySelectorAll(
        'script[data-stagepass-params-track],script[data-stagepass-params-links]'
      );
      return (list[list.length - 1] as HTMLScriptElement) || null;
    } catch (_) {}
    return null;
  }

  const moduleScript = getModuleScript();

  /** Loader present via public API (never read sp.vars). */
  function hasLoaderApi(sp: any): boolean {
    return !!(sp && (typeof sp.env === 'function' || typeof sp.use === 'function'));
  }

  function warnMissingLoader(): void {
    try {
      console.warn(
        '[Stagepass] Core loader should be loaded before the params module.'
      );
    } catch (_) {}
  }

  function report(sp: any, err: unknown): void {
    try {
      if (sp && typeof sp.error === 'function') sp.error(err);
    } catch (_) {}
  }

  function canon(name: unknown): string {
    return String(name ?? '')
      .trim()
      .toLowerCase();
  }

  function clean(raw: string): string {
    const v = String(raw)
      .trim()
      .replace(CTRL, '')
      .trim();
    return v.length > MAX ? v.slice(0, MAX) : v;
  }

  function search(): URLSearchParams {
    try {
      return new URLSearchParams(location.search);
    } catch (_) {
      return new URLSearchParams();
    }
  }

  function register(sp: any) {
    if (sp.params) return;

    const tracked = new Set(DEFAULT);
    const filled = new WeakSet<Element>();

    function lookup(name: string): string | null {
      const want = canon(name);
      if (!want || !tracked.has(want)) return null;
      try {
        for (const [k, v] of search()) {
          if (k.toLowerCase() === want) {
            const out = clean(v);
            return out ? out : null;
          }
        }
      } catch (err) {
        report(sp, err);
      }
      return null;
    }

    function all(): Record<string, string> {
      const out: Record<string, string> = {};
      try {
        for (const [k, v] of search()) {
          const key = k.toLowerCase();
          if (!tracked.has(key) || key in out) continue;
          const val = clean(v);
          if (val) out[key] = val;
        }
      } catch (err) {
        report(sp, err);
      }
      return out;
    }

    function paramOf(el: Element): string {
      const attr = el.getAttribute('data-sp-param');
      if (attr != null && attr !== '') return canon(attr);
      if (el.tagName === 'INPUT') return canon(el.getAttribute('name'));
      return '';
    }

    function isCandidate(el: Element): boolean {
      if (el.hasAttribute('data-sp-param')) return true;
      if (el.tagName !== 'INPUT') return false;
      const t = (el.getAttribute('type') || 'text').toLowerCase();
      return t === 'text' || t === 'hidden';
    }

    function canWrite(el: any): boolean {
      if (!el || filled.has(el)) return false;
      if (el.hasAttribute && el.hasAttribute('data-sp-param-overwrite')) return true;
      const cur = el.value;
      return cur == null || String(cur).trim() === '';
    }

    function fill(root?: ParentNode | null): number {
      let n = 0;
      try {
        const scope: ParentNode =
          root && typeof (root as any).querySelectorAll === 'function' ? root : document;
        const nodes = scope.querySelectorAll('input[name], [data-sp-param]');
        const values = all();
        for (let i = 0; i < nodes.length; i++) {
          const el = nodes[i] as Element;
          if (!isCandidate(el)) continue;
          const key = paramOf(el);
          if (!key || !(key in values)) continue;
          if (!canWrite(el)) continue;
          (el as any).value = values[key];
          filled.add(el);
          n++;
        }
      } catch (err) {
        report(sp, err);
      }
      return n;
    }

    function track(...names: string[]): void {
      for (let i = 0; i < names.length; i++) {
        const k = canon(names[i]);
        if (k) tracked.add(k);
      }
    }

    let autoLinks = false;
    try {
      autoLinks =
        !!moduleScript &&
        moduleScript.getAttribute('data-stagepass-params-links') === 'true';
    } catch (_) {}

    function decorate(el: Element, values: Record<string, string>): boolean {
      if (el.hasAttribute('download') || el.hasAttribute('data-sp-params-skip')) {
        return false;
      }
      const raw = el.getAttribute('href');
      if (raw == null) return false;
      const href = String(raw).trim();
      if (!href) return false;
      const lower = href.toLowerCase();
      if (
        lower.charCodeAt(0) === 35 ||
        lower.indexOf('mailto:') === 0 ||
        lower.indexOf('tel:') === 0 ||
        lower.indexOf('javascript:') === 0 ||
        lower.indexOf('data:') === 0 ||
        lower.indexOf('vbscript:') === 0
      ) {
        return false;
      }
      let url: URL;
      try {
        url = new URL(href, location.href);
      } catch (_) {
        return false;
      }
      if (url.origin !== location.origin) return false;

      const have: Record<string, 1> = Object.create(null);
      for (const k of url.searchParams.keys()) have[k.toLowerCase()] = 1;

      const parts: string[] = [];
      for (const key in values) {
        if (have[key]) continue;
        parts.push(encodeURIComponent(key) + '=' + encodeURIComponent(values[key]));
      }
      if (!parts.length) return false;

      const hashAt = href.indexOf('#');
      const pre = hashAt >= 0 ? href.slice(0, hashAt) : href;
      const hash = hashAt >= 0 ? href.slice(hashAt) : '';
      el.setAttribute(
        'href',
        pre + (pre.indexOf('?') >= 0 ? '&' : '?') + parts.join('&') + hash
      );
      return true;
    }

    function links(root?: ParentNode | null): number {
      let n = 0;
      try {
        const values = all();
        if (!Object.keys(values).length) return 0;
        const scope: ParentNode =
          root && typeof (root as any).querySelectorAll === 'function'
            ? root
            : document;
        if ((scope as Element).tagName === 'A') {
          if (decorate(scope as Element, values)) n++;
        }
        const nodes = scope.querySelectorAll('a[href]');
        for (let i = 0; i < nodes.length; i++) {
          if (decorate(nodes[i], values)) n++;
        }
      } catch (err) {
        report(sp, err);
      }
      return n;
    }

    function runFill(): void {
      try {
        fill();
      } catch (err) {
        report(sp, err);
      }
    }

    function runLinks(): void {
      try {
        links();
      } catch (err) {
        report(sp, err);
      }
    }

    function runAuto(): void {
      runFill();
      if (autoLinks) runLinks();
    }

    function onReady(): void {
      const wf = sp.webflow;
      if (wf && typeof wf.ready === 'function') {
        wf.ready(runAuto);
      } else if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', runAuto, { once: true });
      } else {
        runAuto();
      }
      if (wf && typeof wf.on === 'function') {
        try {
          wf.on('render', autoLinks ? runAuto : runFill);
        } catch (err) {
          report(sp, err);
        }
      }
    }

    function watch(): void {
      try {
        new MutationObserver((recs) => {
          try {
            for (let i = 0; i < recs.length; i++) {
              const added = recs[i].addedNodes;
              for (let j = 0; j < added.length; j++) {
                const node = added[j];
                if (node.nodeType !== 1) continue;
                const el = node as Element;
                if (el.tagName === 'FORM') fill(el);
                else {
                  const forms = el.querySelectorAll('form');
                  for (let k = 0; k < forms.length; k++) fill(forms[k]);
                }
                if (autoLinks) links(el);
              }
            }
          } catch (err) {
            report(sp, err);
          }
        }).observe(document.documentElement, { childList: true, subtree: true });
      } catch (_) {}
    }

    sp.params = { get: lookup, all, fill, track, links };
    try {
      const raw =
        moduleScript && moduleScript.getAttribute('data-stagepass-params-track');
      if (raw) {
        const parts = raw.split(/[,\s]+/);
        for (let i = 0; i < parts.length; i++) track(parts[i]);
      }
    } catch (_) {}
    onReady();
    watch();
  }

  const sp = getStagepassObject() || {};
  if (!hasLoaderApi(sp)) {
    warnMissingLoader();
  }

  const MODULE_VERSION = '2.0.0';
  if (typeof sp.use === 'function') {
    sp.use('params', MODULE_VERSION, register);
  } else {
    register(sp);
  }

  (window as any).stagepass = sp;
  (globalThis as any).stagepass = sp;
  (window as any).sp = sp;
  (globalThis as any).sp = sp;
})();
