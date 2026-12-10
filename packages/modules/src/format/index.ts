/**
 * Rewrite opt-in CMS dates, numbers, currencies and the current year with Intl.
 * No cookies, Web Storage, IndexedDB, or network. Idempotent if the script
 * is loaded twice. No-op without a DOM.
 */
(function () {
  if (typeof window === 'undefined' || typeof document === 'undefined') return;

  const ATTR = 'data-sp-format';
  const VALUE = 'data-sp-format-value';
  const LOCALE = 'data-sp-format-locale';
  const STYLE = 'data-sp-format-style';
  const CURRENCY = 'data-sp-format-currency';
  const YEAR_FROM = 'data-sp-format-year-from';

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
        '[Stagepass] Core loader should be loaded before the format module.'
      );
    } catch (_) {}
  }

  function report(sp: any, err: unknown): void {
    try {
      if (sp && typeof sp.error === 'function') sp.error(err);
    } catch (_) {}
  }

  function parseDate(raw: string): Date | null {
    const s = String(raw).trim();
    if (!s || !/\d{4}/.test(s)) return null;
    const iso = /^(\d{4})-(\d{2})-(\d{2})(?:[T\s].*)?$/.exec(s);
    if (iso) {
      const y = +iso[1],
        m = +iso[2] - 1,
        d = +iso[3];
      const dt = new Date(y, m, d);
      return dt.getFullYear() === y && dt.getMonth() === m && dt.getDate() === d
        ? dt
        : null;
    }
    const t = Date.parse(s);
    if (isNaN(t)) return null;
    const dt = new Date(t);
    return isNaN(dt.getTime()) ? null : dt;
  }

  function parseNumber(raw: string): number | null {
    let s = String(raw).trim().replace(/[^\d,.\-]/g, '');
    if (!s || !/\d/.test(s)) return null;
    const c = s.lastIndexOf(',');
    const d = s.lastIndexOf('.');
    if (c >= 0 && d >= 0) {
      s = c > d ? s.replace(/\./g, '').replace(',', '.') : s.replace(/,/g, '');
    } else if (c >= 0) {
      s = s.length - c - 1 === 3 ? s.replace(/,/g, '') : s.replace(',', '.');
    } else if (d >= 0 && s.indexOf('.') !== d) {
      s = s.replace(/\./g, '');
    }
    if (s.indexOf('-') > 0) return null;
    const n = Number(s);
    return isFinite(n) ? n : null;
  }

  function pageLocale(): string | undefined {
    try {
      const page =
        document.documentElement.getAttribute(LOCALE) ||
        document.body?.getAttribute(LOCALE);
      if (page && page.trim()) return page.trim();
    } catch (_) {}
    try {
      const lang = document.documentElement.lang;
      if (lang && lang.trim()) return lang.trim();
    } catch (_) {}
    try {
      if (navigator.language) return navigator.language;
    } catch (_) {}
    return undefined;
  }

  function localeOf(el: Element): string | undefined {
    const own = el.getAttribute(LOCALE);
    if (own && own.trim()) return own.trim();
    return pageLocale();
  }

  function intl(
    kind: 'date' | 'number',
    locale: string | undefined,
    opts: Intl.DateTimeFormatOptions | Intl.NumberFormatOptions
  ): Intl.DateTimeFormat | Intl.NumberFormat | null {
    try {
      return kind === 'date'
        ? new Intl.DateTimeFormat(locale, opts as Intl.DateTimeFormatOptions)
        : new Intl.NumberFormat(locale, opts as Intl.NumberFormatOptions);
    } catch (_) {
      if (locale) return intl(kind, undefined, opts);
      return null;
    }
  }

  function dateStyle(raw: string | null): 'short' | 'medium' | 'long' | 'full' {
    const s = (raw || '').trim().toLowerCase();
    if (s === 'short' || s === 'long' || s === 'full') return s;
    return 'medium';
  }

  function apply(el: Element): boolean {
    if (el.hasAttribute(VALUE)) return false;
    const kind = (el.getAttribute(ATTR) || '').trim().toLowerCase();
    if (kind !== 'date' && kind !== 'number' && kind !== 'currency' && kind !== 'year')
      return false;
    const orig = (el.getAttribute('datetime') || el.textContent || '').trim();
    if (kind !== 'year' && !orig) return false;
    const loc = localeOf(el);
    let out = '';
    if (kind === 'year') {
      const y = new Date().getFullYear();
      const fmt = intl('number', loc, { useGrouping: false });
      if (!fmt) return false;
      const nf = fmt as Intl.NumberFormat;
      out = nf.format(y);
      const fromRaw = (el.getAttribute(YEAR_FROM) || '').trim();
      if (/^\d{4}$/.test(fromRaw)) {
        const from = +fromRaw;
        if (from < y) out = nf.format(from) + '\u2013' + out;
      }
    } else if (kind === 'date') {
      const dt = parseDate(orig);
      if (!dt) return false;
      const fmt = intl('date', loc, { dateStyle: dateStyle(el.getAttribute(STYLE)) });
      if (!fmt) return false;
      out = (fmt as Intl.DateTimeFormat).format(dt);
    } else {
      const n = parseNumber(orig);
      if (n == null) return false;
      const opts: Intl.NumberFormatOptions = {};
      if (kind === 'currency') {
        const cur = (el.getAttribute(CURRENCY) || '').trim().toUpperCase();
        if (!/^[A-Z]{3}$/.test(cur)) return false;
        opts.style = 'currency';
        opts.currency = cur;
      }
      const fmt = intl('number', loc, opts);
      if (!fmt) return false;
      out = (fmt as Intl.NumberFormat).format(n);
    }
    if (!out || out === 'Invalid Date' || out === 'NaN') return false;
    el.setAttribute(VALUE, orig);
    el.textContent = out;
    return true;
  }

  function register(sp: any) {
    if (sp.format) return;

    function run(root?: ParentNode | null): number {
      let n = 0;
      try {
        const scope: any =
          root && typeof (root as any).querySelectorAll === 'function' ? root : document;
        if (scope.getAttribute && scope.getAttribute(ATTR)) {
          if (apply(scope)) n++;
        }
        const nodes = scope.querySelectorAll('[' + ATTR + ']');
        for (let i = 0; i < nodes.length; i++) {
          if (apply(nodes[i])) n++;
        }
      } catch (err) {
        report(sp, err);
      }
      return n;
    }

    function runAll(): void {
      try {
        run();
      } catch (err) {
        report(sp, err);
      }
    }

    function onReady(): void {
      const wf = sp.webflow;
      if (wf && typeof wf.ready === 'function') {
        wf.ready(runAll);
      } else if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', runAll, { once: true });
      } else {
        runAll();
      }
      if (wf && typeof wf.reinit === 'function') {
        const orig = wf.reinit;
        wf.reinit = function () {
          try {
            orig.apply(wf, arguments as any);
          } catch (err) {
            report(sp, err);
          }
          runAll();
        };
      }
      if (wf && typeof wf.on === 'function') {
        try {
          wf.on('render', runAll);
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
                run(node as Element);
              }
            }
          } catch (err) {
            report(sp, err);
          }
        }).observe(document.documentElement, { childList: true, subtree: true });
      } catch (_) {}
    }

    sp.format = { run };
    onReady();
    watch();
  }

  const sp = getStagepassObject() || {};
  if (!hasLoaderApi(sp)) {
    warnMissingLoader();
  }

  const MODULE_VERSION = '2.0.0';
  if (typeof sp.use === 'function') {
    sp.use('format', MODULE_VERSION, register);
  } else {
    register(sp);
  }

  (window as any).stagepass = sp;
  (globalThis as any).stagepass = sp;
  (window as any).sp = sp;
  (globalThis as any).sp = sp;
})();
