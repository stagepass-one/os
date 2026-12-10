import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

function mockLoader(overrides: Record<string, unknown> = {}) {
  const stagepassObj: any = {
    env: () => 'production',
    is: (name: string) => name === 'production',
    log: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
    use: (_name: string, _version: string, factory: (api: any) => void) => {
      factory(stagepassObj);
      return true;
    },
    ...overrides,
  };
  Object.defineProperty(stagepassObj, 'vars', {
    configurable: true,
    get() {
      throw new Error('sp.vars must not be read by modules');
    },
  });
  (window as any).stagepass = stagepassObj;
  (globalThis as any).stagepass = stagepassObj;
  (window as any).sp = stagepassObj;
  (globalThis as any).sp = stagepassObj;
  return stagepassObj;
}

async function loadFormat(sp: any = mockLoader()) {
  vi.resetModules();
  (window as any).stagepass = sp;
  (globalThis as any).stagepass = sp;
  (window as any).sp = sp;
  (globalThis as any).sp = sp;
  await import('../index.ts');
  return sp;
}

function stubReadyState(state: DocumentReadyState): () => void {
  const original = Object.getOwnPropertyDescriptor(Document.prototype, 'readyState');
  Object.defineProperty(document, 'readyState', {
    configurable: true,
    get: () => state,
  });
  return () => {
    if (original) Object.defineProperty(document, 'readyState', original);
    else delete (document as any).readyState;
  };
}

function marked(
  type: string,
  text: string,
  extra: Record<string, string> = {}
): HTMLElement {
  const el = document.createElement('span');
  el.setAttribute('data-sp-format', type);
  for (const [k, v] of Object.entries(extra)) {
    el.setAttribute(k, v);
  }
  el.textContent = text;
  return el;
}

const DEC7 = new Date(2026, 11, 7);

describe('Format module', () => {
  let restoreReady: (() => void) | undefined;
  let restoreLang: string;

  beforeEach(() => {
    document.body.replaceChildren();
    restoreLang = document.documentElement.lang;
    document.documentElement.lang = '';
    document.documentElement.removeAttribute('data-sp-format-locale');
    delete (window as any).stagepass;
    delete (globalThis as any).stagepass;
    delete (window as any).sp;
    delete (globalThis as any).sp;
  });

  afterEach(() => {
    restoreReady?.();
    restoreReady = undefined;
    document.documentElement.lang = restoreLang;
    document.documentElement.removeAttribute('data-sp-format-locale');
    vi.useRealTimers();
    vi.restoreAllMocks();
    vi.resetModules();
    document.body.replaceChildren();
  });

  describe('parsing', () => {
    it('formats English CMS dates and ISO dates', async () => {
      restoreReady = stubReadyState('loading');
      const sp = await loadFormat();
      const english = marked('date', 'December 7, 2026', {
        'data-sp-format-locale': 'en-US',
        'data-sp-format-style': 'long',
      });
      const iso = marked('date', '2026-12-07', {
        'data-sp-format-locale': 'en-US',
        'data-sp-format-style': 'long',
      });
      document.body.append(english, iso);
      expect(sp.format.run()).toBe(2);
      const expected = new Intl.DateTimeFormat('en-US', { dateStyle: 'long' }).format(DEC7);
      expect(english.textContent).toBe(expected);
      expect(iso.textContent).toBe(expected);
    });

    it('parses numbers with thousand separators', async () => {
      restoreReady = stubReadyState('loading');
      const sp = await loadFormat();
      const us = marked('number', '1,234.5', { 'data-sp-format-locale': 'en-US' });
      const eu = marked('number', '1.234,5', { 'data-sp-format-locale': 'en-US' });
      document.body.append(us, eu);
      expect(sp.format.run()).toBe(2);
      expect(us.textContent).toBe(new Intl.NumberFormat('en-US').format(1234.5));
      expect(eu.textContent).toBe(new Intl.NumberFormat('en-US').format(1234.5));
    });

    it('leaves bad date and number inputs untouched', async () => {
      restoreReady = stubReadyState('loading');
      const sp = await loadFormat();
      const badDate = marked('date', 'not a date', { 'data-sp-format-locale': 'en-US' });
      const badNum = marked('number', 'n/a', { 'data-sp-format-locale': 'en-US' });
      document.body.append(badDate, badNum);
      expect(sp.format.run()).toBe(0);
      expect(badDate.textContent).toBe('not a date');
      expect(badNum.textContent).toBe('n/a');
      expect(badDate.hasAttribute('data-sp-format-value')).toBe(false);
      expect(badNum.hasAttribute('data-sp-format-value')).toBe(false);
    });
  });

  describe('format types', () => {
    it('formats a date with short, medium and long styles', async () => {
      restoreReady = stubReadyState('loading');
      const sp = await loadFormat();
      const short = marked('date', '2026-12-07', {
        'data-sp-format-locale': 'en-US',
        'data-sp-format-style': 'short',
      });
      const medium = marked('date', '2026-12-07', {
        'data-sp-format-locale': 'en-US',
      });
      const long = marked('date', 'December 7, 2026', {
        'data-sp-format-locale': 'en-US',
        'data-sp-format-style': 'long',
      });
      document.body.append(short, medium, long);
      expect(sp.format.run()).toBe(3);
      expect(short.textContent).toBe(
        new Intl.DateTimeFormat('en-US', { dateStyle: 'short' }).format(DEC7)
      );
      expect(medium.textContent).toBe(
        new Intl.DateTimeFormat('en-US', { dateStyle: 'medium' }).format(DEC7)
      );
      expect(long.textContent).toBe(
        new Intl.DateTimeFormat('en-US', { dateStyle: 'long' }).format(DEC7)
      );
    });

    it('formats a number', async () => {
      restoreReady = stubReadyState('loading');
      const sp = await loadFormat();
      const el = marked('number', '1234.5', { 'data-sp-format-locale': 'de-DE' });
      document.body.appendChild(el);
      expect(sp.format.run()).toBe(1);
      expect(el.textContent).toBe(new Intl.NumberFormat('de-DE').format(1234.5));
    });

    it('formats currency from an ISO code attribute', async () => {
      restoreReady = stubReadyState('loading');
      const sp = await loadFormat();
      const el = marked('currency', '1234.5', {
        'data-sp-format-locale': 'de-DE',
        'data-sp-format-currency': 'EUR',
      });
      document.body.appendChild(el);
      expect(sp.format.run()).toBe(1);
      expect(el.textContent).toBe(
        new Intl.NumberFormat('de-DE', { style: 'currency', currency: 'EUR' }).format(1234.5)
      );
    });

    it('leaves currency without a valid ISO code untouched', async () => {
      restoreReady = stubReadyState('loading');
      const sp = await loadFormat();
      const el = marked('currency', '1234', { 'data-sp-format-locale': 'en-US' });
      document.body.appendChild(el);
      expect(sp.format.run()).toBe(0);
      expect(el.textContent).toBe('1234');
    });
  });

  describe('year', () => {
    it('replaces the placeholder with the current year and is idempotent', async () => {
      restoreReady = stubReadyState('loading');
      const sp = await loadFormat();
      vi.useFakeTimers();
      vi.setSystemTime(new Date(2027, 0, 1));
      document.documentElement.lang = 'en-US';
      const el = marked('year', '2024');
      document.body.appendChild(el);
      expect(sp.format.run()).toBe(1);
      expect(el.textContent).toBe('2027');
      expect(el.getAttribute('data-sp-format-value')).toBe('2024');
      expect(sp.format.run()).toBe(0);
      expect(el.textContent).toBe('2027');
    });

    it('does not group and keeps locale digits for ar-EG and fa', async () => {
      restoreReady = stubReadyState('loading');
      const sp = await loadFormat();
      vi.useFakeTimers();
      vi.setSystemTime(new Date(2027, 0, 1));
      const ar = marked('year', '2024', { 'data-sp-format-locale': 'ar-EG' });
      const fa = marked('year', '2024', { 'data-sp-format-locale': 'fa' });
      document.body.append(ar, fa);
      expect(sp.format.run()).toBe(2);
      const arOut = new Intl.NumberFormat('ar-EG', { useGrouping: false }).format(2027);
      const faOut = new Intl.NumberFormat('fa', { useGrouping: false }).format(2027);
      expect(ar.textContent).toBe(arOut);
      expect(fa.textContent).toBe(faOut);
      expect(ar.textContent).not.toMatch(/[,\u00a0\u202f\u066c]/);
      expect(fa.textContent).not.toMatch(/[,\u00a0\u202f\u066c]/);
      // Documented: digits follow Intl (Eastern Arabic / Persian when the runtime emits them).
      expect(arOut === '2027' || /[^\x00-\x7F]/.test(arOut)).toBe(true);
      expect(faOut === '2027' || /[^\x00-\x7F]/.test(faOut)).toBe(true);
    });

    it('renders from–current with an en dash; future or invalid from is ignored', async () => {
      restoreReady = stubReadyState('loading');
      const sp = await loadFormat();
      vi.useFakeTimers();
      vi.setSystemTime(new Date(2027, 0, 1));
      const range = marked('year', '2019', {
        'data-sp-format-locale': 'en-US',
        'data-sp-format-year-from': '2019',
      });
      const future = marked('year', '2024', {
        'data-sp-format-locale': 'en-US',
        'data-sp-format-year-from': '2030',
      });
      const invalid = marked('year', '2024', {
        'data-sp-format-locale': 'en-US',
        'data-sp-format-year-from': 'nope',
      });
      document.body.append(range, future, invalid);
      expect(sp.format.run()).toBe(3);
      expect(range.textContent).toBe('2019\u20132027');
      expect(future.textContent).toBe('2027');
      expect(invalid.textContent).toBe('2027');
    });
  });

  describe('locale override', () => {
    it('uses data-sp-format-locale on the element over document lang', async () => {
      restoreReady = stubReadyState('loading');
      document.documentElement.lang = 'en-US';
      const sp = await loadFormat();
      const el = marked('number', '1234.5', { 'data-sp-format-locale': 'de-DE' });
      document.body.appendChild(el);
      sp.format.run();
      expect(el.textContent).toBe(new Intl.NumberFormat('de-DE').format(1234.5));
    });

    it('uses a page-level data-sp-format-locale, then document lang', async () => {
      restoreReady = stubReadyState('loading');
      document.documentElement.setAttribute('data-sp-format-locale', 'fr-FR');
      document.documentElement.lang = 'en-US';
      const sp = await loadFormat();
      const page = marked('number', '1234.5');
      document.body.appendChild(page);
      sp.format.run();
      expect(page.textContent).toBe(new Intl.NumberFormat('fr-FR').format(1234.5));

      page.remove();
      document.documentElement.removeAttribute('data-sp-format-locale');
      const fromLang = marked('number', '1234.5');
      document.body.appendChild(fromLang);
      expect(sp.format.run()).toBe(1);
      expect(fromLang.textContent).toBe(new Intl.NumberFormat('en-US').format(1234.5));
    });
  });

  describe('idempotency', () => {
    it('never formats the same element twice', async () => {
      restoreReady = stubReadyState('loading');
      const sp = await loadFormat();
      const el = marked('number', '1,234', { 'data-sp-format-locale': 'en-US' });
      document.body.appendChild(el);
      expect(sp.format.run()).toBe(1);
      const first = el.textContent;
      expect(el.getAttribute('data-sp-format-value')).toBe('1,234');
      el.textContent = '9,999';
      expect(sp.format.run()).toBe(0);
      expect(el.textContent).toBe('9,999');
      expect(el.getAttribute('data-sp-format-value')).toBe('1,234');
      expect(first).toBe(new Intl.NumberFormat('en-US').format(1234));
    });
  });

  describe('late loaded content', () => {
    it('formats a node added later via MutationObserver', async () => {
      restoreReady = stubReadyState('loading');
      await loadFormat();
      const el = marked('number', '1,234', { 'data-sp-format-locale': 'en-US' });
      document.body.appendChild(el);
      await vi.waitFor(() => {
        expect(el.textContent).toBe(new Intl.NumberFormat('en-US').format(1234));
      });
    });

    it('formats nested marks inside an added wrapper', async () => {
      restoreReady = stubReadyState('loading');
      await loadFormat();
      const wrap = document.createElement('div');
      const el = marked('date', '2026-12-07', {
        'data-sp-format-locale': 'en-US',
        'data-sp-format-style': 'short',
      });
      wrap.appendChild(el);
      document.body.appendChild(wrap);
      await vi.waitFor(() => {
        expect(el.textContent).toBe(
          new Intl.DateTimeFormat('en-US', { dateStyle: 'short' }).format(DEC7)
        );
      });
    });

    it('re-runs through a wrapped sp.webflow.reinit', async () => {
      restoreReady = stubReadyState('loading');
      const origReinit = vi.fn();
      const ready = vi.fn((fn: () => void) => {
        fn();
      });
      const sp = await loadFormat(mockLoader({ webflow: { ready, reinit: origReinit } }));
      expect(ready).toHaveBeenCalledTimes(1);
      const el = marked('number', '42', { 'data-sp-format-locale': 'en-US' });
      el.removeAttribute('data-sp-format-value');
      document.body.appendChild(el);
      await vi.waitFor(() => {
        expect(el.getAttribute('data-sp-format-value')).toBe('42');
      });
      el.removeAttribute('data-sp-format-value');
      el.textContent = '99';
      sp.webflow.reinit();
      expect(origReinit).toHaveBeenCalledTimes(1);
      expect(el.textContent).toBe(new Intl.NumberFormat('en-US').format(99));
    });

    it('re-runs on sp.webflow render for a newly added [data-sp-format]', async () => {
      restoreReady = stubReadyState('loading');
      const renderFns: Array<() => void> = [];
      const ready = vi.fn((fn: () => void) => {
        fn();
      });
      await loadFormat(
        mockLoader({
          webflow: {
            ready,
            reinit: vi.fn(),
            on: (event: string, fn: () => void) => {
              if (event === 'render') renderFns.push(fn);
              return () => {};
            },
          },
        })
      );
      expect(renderFns).toHaveLength(1);
      const el = marked('number', '42', { 'data-sp-format-locale': 'en-US' });
      document.body.appendChild(el);
      expect(el.textContent).toBe('42');
      renderFns[0]();
      expect(el.textContent).toBe(new Intl.NumberFormat('en-US').format(42));
      expect(el.getAttribute('data-sp-format-value')).toBe('42');
    });

    it('uses sp.webflow.ready when present', async () => {
      restoreReady = stubReadyState('loading');
      const el = marked('number', '7', { 'data-sp-format-locale': 'en-US' });
      document.body.appendChild(el);
      let queued: (() => void) | undefined;
      const ready = vi.fn((fn: () => void) => {
        queued = fn;
      });
      await loadFormat(mockLoader({ webflow: { ready } }));
      expect(ready).toHaveBeenCalledTimes(1);
      expect(el.textContent).toBe('7');
      queued?.();
      expect(el.textContent).toBe(new Intl.NumberFormat('en-US').format(7));
    });
  });

  describe('parse failure', () => {
    it('does not write Invalid Date or NaN', async () => {
      restoreReady = stubReadyState('loading');
      const sp = await loadFormat();
      const el = marked('date', 'tomorrow', { 'data-sp-format-locale': 'en-US' });
      document.body.appendChild(el);
      expect(sp.format.run()).toBe(0);
      expect(el.textContent).toBe('tomorrow');
      expect(el.textContent).not.toBe('Invalid Date');
      expect(el.textContent).not.toMatch(/NaN/);
    });
  });

  describe('no storage', () => {
    it('does not write document.cookie or Storage.setItem', async () => {
      restoreReady = stubReadyState('loading');
      const setItem = vi.spyOn(Storage.prototype, 'setItem');
      const cookieSet = vi.fn();
      Object.defineProperty(document, 'cookie', {
        configurable: true,
        enumerable: true,
        get: () => '',
        set: cookieSet,
      });
      const sp = await loadFormat();
      const el = marked('number', '1,234', { 'data-sp-format-locale': 'en-US' });
      const year = marked('year', '2024', { 'data-sp-format-locale': 'en-US' });
      document.body.append(el, year);
      sp.format.run();
      expect(setItem).not.toHaveBeenCalled();
      expect(cookieSet).not.toHaveBeenCalled();
    });
  });

  describe('registration', () => {
    it('registers via public API without reading sp.vars', async () => {
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
      const sp = await loadFormat();
      expect(typeof sp.format.run).toBe('function');
      expect(warn).not.toHaveBeenCalledWith(
        '[Stagepass] Core loader should be loaded before the format module.'
      );
      warn.mockRestore();
    });

    it('warns and still attaches the API without the loader', async () => {
      vi.resetModules();
      delete (window as any).stagepass;
      delete (globalThis as any).stagepass;
      delete (window as any).sp;
      delete (globalThis as any).sp;
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
      await import('../index.ts');
      expect(warn).toHaveBeenCalledWith(
        '[Stagepass] Core loader should be loaded before the format module.'
      );
      expect(typeof (window as any).stagepass.format.run).toBe('function');
      warn.mockRestore();
    });

    it('registers through sp.use when present', async () => {
      const use = vi.fn((_n: string, _v: string, factory: (api: any) => void) => {
        const api = (window as any).stagepass;
        factory(api);
        return true;
      });
      const sp = mockLoader({ use });
      await loadFormat(sp);
      expect(use).toHaveBeenCalledWith('format', '2.0.0', expect.any(Function));
    });

    it('keeps the first API object when the script is injected twice', async () => {
      restoreReady = stubReadyState('loading');
      const sp = await loadFormat();
      const first = sp.format;
      vi.resetModules();
      (window as any).stagepass = sp;
      (globalThis as any).stagepass = sp;
      (window as any).sp = sp;
      (globalThis as any).sp = sp;
      await import('../index.ts');
      expect(sp.format).toBe(first);
    });

    it('reports run errors via sp.error and does not throw', async () => {
      restoreReady = stubReadyState('loading');
      const sp = await loadFormat();
      const boom = new Error('qsa');
      vi.spyOn(document, 'querySelectorAll').mockImplementation(() => {
        throw boom;
      });
      expect(() => sp.format.run()).not.toThrow();
      expect(sp.error).toHaveBeenCalledWith(boom);
    });

    it('scopes run(root) to that subtree', async () => {
      restoreReady = stubReadyState('loading');
      const sp = await loadFormat();
      const a = document.createElement('div');
      const b = document.createElement('div');
      const inA = marked('number', '1', { 'data-sp-format-locale': 'en-US' });
      const inB = marked('number', '2', { 'data-sp-format-locale': 'en-US' });
      a.appendChild(inA);
      b.appendChild(inB);
      document.body.append(a, b);
      expect(sp.format.run(a)).toBe(1);
      expect(inA.getAttribute('data-sp-format-value')).toBe('1');
      expect(inB.hasAttribute('data-sp-format-value')).toBe(false);
    });
  });
});
