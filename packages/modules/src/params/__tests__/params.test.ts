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

async function loadParams(sp: any = mockLoader()) {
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

function stubQuery(search: string): () => void {
  const path = search.startsWith('?') ? `/${search}` : search || '/';
  window.history.pushState({}, '', path);
  return () => {
    window.history.pushState({}, '', '/');
  };
}

function input(attrs: Record<string, string>): HTMLInputElement {
  const el = document.createElement('input');
  for (const [k, v] of Object.entries(attrs)) {
    el.setAttribute(k, v);
  }
  return el;
}

describe('Params module', () => {
  let restoreReady: (() => void) | undefined;
  let restoreQuery: (() => void) | undefined;

  beforeEach(() => {
    document.body.replaceChildren();
    delete (window as any).stagepass;
    delete (globalThis as any).stagepass;
    delete (window as any).sp;
    delete (globalThis as any).sp;
    window.history.pushState({}, '', '/');
  });

  afterEach(() => {
    restoreReady?.();
    restoreReady = undefined;
    restoreQuery?.();
    restoreQuery = undefined;
    vi.restoreAllMocks();
    vi.resetModules();
    document.body.replaceChildren();
    window.history.pushState({}, '', '/');
  });

  describe('get() / all()', () => {
    it('returns a tracked query value and null when missing', async () => {
      restoreQuery = stubQuery('?utm_source=google&utm_medium=cpc&other=x');
      const sp = await loadParams();
      expect(sp.params.get('utm_source')).toBe('google');
      expect(sp.params.get('utm_medium')).toBe('cpc');
      expect(sp.params.get('utm_campaign')).toBeNull();
      expect(sp.params.get('other')).toBeNull();
      expect(sp.params.all()).toEqual({ utm_source: 'google', utm_medium: 'cpc' });
    });

    it('matches parameter names case-insensitively', async () => {
      restoreQuery = stubQuery('?UTM_SOURCE=Google&Gclid=abc');
      const sp = await loadParams();
      expect(sp.params.get('utm_source')).toBe('Google');
      expect(sp.params.get('UTM_SOURCE')).toBe('Google');
      expect(sp.params.get('gclid')).toBe('abc');
      expect(sp.params.all()).toEqual({ utm_source: 'Google', gclid: 'abc' });
    });

    it('trims, strips control characters, and caps values at 200 characters', async () => {
      const long = `  ${'a'.repeat(210)}\x00\x07  `;
      restoreQuery = stubQuery(`?utm_term=${encodeURIComponent(long)}`);
      const sp = await loadParams();
      const v = sp.params.get('utm_term');
      expect(v).toHaveLength(200);
      expect(v).toBe('a'.repeat(200));
      expect(v).not.toMatch(/[\x00-\x1F\x7F]/);
    });

    it('returns null for whitespace-only values', async () => {
      restoreQuery = stubQuery('?utm_source=%20%20');
      const sp = await loadParams();
      expect(sp.params.get('utm_source')).toBeNull();
      expect(sp.params.all()).toEqual({});
    });

    it('track() adds extra names to get/all/fill', async () => {
      restoreQuery = stubQuery('?ref=newsletter&utm_source=x');
      const sp = await loadParams();
      expect(sp.params.get('ref')).toBeNull();
      sp.params.track(' REF ', '');
      expect(sp.params.get('ref')).toBe('newsletter');
      expect(sp.params.all()).toEqual({ utm_source: 'x', ref: 'newsletter' });
      const el = input({ name: 'ref', type: 'hidden' });
      document.body.appendChild(el);
      expect(sp.params.fill()).toBe(1);
      expect(el.value).toBe('newsletter');
    });
  });

  describe('fill()', () => {
    it('fills hidden and text inputs whose name matches a tracked param', async () => {
      restoreQuery = stubQuery('?utm_source=google&utm_medium=cpc');
      restoreReady = stubReadyState('loading');
      const hidden = input({ name: 'utm_source', type: 'hidden' });
      const text = input({ name: 'utm_medium', type: 'text' });
      const email = input({ name: 'utm_source', type: 'email' });
      document.body.append(hidden, text, email);
      const sp = await loadParams();
      expect(sp.params.fill()).toBe(2);
      expect(hidden.value).toBe('google');
      expect(text.value).toBe('cpc');
      expect(email.value).toBe('');
    });

    it('fills any element with data-sp-param (not only inputs)', async () => {
      restoreQuery = stubQuery('?utm_campaign=spring');
      restoreReady = stubReadyState('loading');
      const box = document.createElement('div');
      box.setAttribute('data-sp-param', 'utm_campaign');
      document.body.appendChild(box);
      const sp = await loadParams();
      expect(sp.params.fill()).toBe(1);
      expect((box as any).value).toBe('spring');
      expect(box.innerHTML).toBe('');
    });

    it('does not overwrite a non-empty value', async () => {
      restoreQuery = stubQuery('?utm_source=google');
      restoreReady = stubReadyState('loading');
      const el = input({ name: 'utm_source', type: 'hidden' });
      el.value = 'keep-me';
      document.body.appendChild(el);
      const sp = await loadParams();
      expect(sp.params.fill()).toBe(0);
      expect(el.value).toBe('keep-me');
    });

    it('overwrites when data-sp-param-overwrite is set', async () => {
      restoreQuery = stubQuery('?utm_source=google');
      restoreReady = stubReadyState('loading');
      const el = input({
        name: 'utm_source',
        type: 'hidden',
        'data-sp-param-overwrite': '',
      });
      el.value = 'old';
      document.body.appendChild(el);
      const sp = await loadParams();
      expect(sp.params.fill()).toBe(1);
      expect(el.value).toBe('google');
    });

    it('never fills the same field twice', async () => {
      restoreQuery = stubQuery('?utm_source=google');
      restoreReady = stubReadyState('loading');
      const el = input({
        name: 'utm_source',
        type: 'hidden',
        'data-sp-param-overwrite': '',
      });
      document.body.appendChild(el);
      const sp = await loadParams();
      expect(sp.params.fill()).toBe(1);
      el.value = 'changed';
      expect(sp.params.fill()).toBe(0);
      expect(el.value).toBe('changed');
    });

    it('does not fill a name that is not the tracked param', async () => {
      restoreQuery = stubQuery('?utm_source=google');
      restoreReady = stubReadyState('loading');
      const miss = input({ name: 'email', type: 'text' });
      const hit = input({ name: 'utm_source', type: 'text' });
      document.body.append(miss, hit);
      const sp = await loadParams();
      expect(sp.params.fill()).toBe(1);
      expect(miss.value).toBe('');
      expect(hit.value).toBe('google');
    });

    it('scopes fill(root) to that subtree', async () => {
      restoreQuery = stubQuery('?utm_source=google');
      restoreReady = stubReadyState('loading');
      const sp = await loadParams();
      const a = document.createElement('div');
      const b = document.createElement('div');
      const inA = input({ name: 'utm_source', type: 'hidden' });
      const inB = input({ name: 'utm_source', type: 'hidden' });
      a.appendChild(inA);
      b.appendChild(inB);
      document.body.append(a, b);
      expect(sp.params.fill(a)).toBe(1);
      expect(inA.value).toBe('google');
      expect(inB.value).toBe('');
    });

    it('sets .value only, never innerHTML', async () => {
      restoreQuery = stubQuery('?utm_content=hero');
      restoreReady = stubReadyState('loading');
      const el = document.createElement('p');
      el.setAttribute('data-sp-param', 'utm_content');
      el.textContent = '';
      document.body.appendChild(el);
      const setter = vi.fn();
      Object.defineProperty(el, 'innerHTML', {
        configurable: true,
        set: setter,
        get: () => '',
      });
      const sp = await loadParams();
      sp.params.fill();
      expect((el as any).value).toBe('hero');
      expect(setter).not.toHaveBeenCalled();
    });

    it('reports fill errors via sp.error and does not throw', async () => {
      restoreQuery = stubQuery('?utm_source=google');
      restoreReady = stubReadyState('loading');
      const sp = await loadParams();
      const boom = new Error('qsa');
      vi.spyOn(document, 'querySelectorAll').mockImplementation(() => {
        throw boom;
      });
      expect(() => sp.params.fill()).not.toThrow();
      expect(sp.error).toHaveBeenCalledWith(boom);
    });
  });

  describe('auto fill', () => {
    it('fills on DOMContentLoaded when webflow.ready is absent', async () => {
      restoreReady = stubReadyState('loading');
      restoreQuery = stubQuery('?utm_source=google');
      const el = input({ name: 'utm_source', type: 'hidden' });
      document.body.appendChild(el);
      await loadParams();
      expect(el.value).toBe('');
      document.dispatchEvent(new Event('DOMContentLoaded'));
      expect(el.value).toBe('google');
    });

    it('uses sp.webflow.ready when present', async () => {
      restoreQuery = stubQuery('?utm_source=google');
      const el = input({ name: 'utm_source', type: 'hidden' });
      document.body.appendChild(el);
      let queued: (() => void) | undefined;
      const ready = vi.fn((fn: () => void) => {
        queued = fn;
      });
      await loadParams(mockLoader({ webflow: { ready } }));
      expect(ready).toHaveBeenCalledTimes(1);
      expect(el.value).toBe('');
      queued?.();
      expect(el.value).toBe('google');
    });

    it('fills a newly added form on sp.webflow render', async () => {
      restoreQuery = stubQuery('?utm_source=google');
      restoreReady = stubReadyState('loading');
      const renderFns: Array<() => void> = [];
      const ready = vi.fn((fn: () => void) => {
        fn();
      });
      await loadParams(
        mockLoader({
          webflow: {
            ready,
            on: (event: string, fn: () => void) => {
              if (event === 'render') renderFns.push(fn);
              return () => {};
            },
          },
        })
      );
      expect(renderFns).toHaveLength(1);
      const form = document.createElement('form');
      const el = input({ name: 'utm_source', type: 'hidden' });
      form.appendChild(el);
      document.body.appendChild(form);
      expect(el.value).toBe('');
      renderFns[0]();
      expect(el.value).toBe('google');
    });

    it('fills a form added later via MutationObserver', async () => {
      restoreQuery = stubQuery('?utm_source=google');
      restoreReady = stubReadyState('loading');
      await loadParams();
      const form = document.createElement('form');
      const el = input({ name: 'utm_source', type: 'hidden' });
      form.appendChild(el);
      document.body.appendChild(form);
      await vi.waitFor(() => {
        expect(el.value).toBe('google');
      });
    });

    it('fills forms nested in an added wrapper', async () => {
      restoreQuery = stubQuery('?fbclid=xyz');
      restoreReady = stubReadyState('loading');
      await loadParams();
      const wrap = document.createElement('div');
      const form = document.createElement('form');
      const el = input({ name: 'fbclid', type: 'text' });
      form.appendChild(el);
      wrap.appendChild(form);
      document.body.appendChild(wrap);
      await vi.waitFor(() => {
        expect(el.value).toBe('xyz');
      });
    });
  });

  describe('no storage', () => {
    it('does not write document.cookie or Storage.setItem', async () => {
      restoreQuery = stubQuery('?utm_source=google&utm_campaign=spring');
      restoreReady = stubReadyState('loading');
      const setItem = vi.spyOn(Storage.prototype, 'setItem');
      const cookieSet = vi.fn();
      Object.defineProperty(document, 'cookie', {
        configurable: true,
        enumerable: true,
        get: () => '',
        set: cookieSet,
      });
      const sp = await loadParams();
      const el = input({ name: 'utm_source', type: 'hidden' });
      document.body.appendChild(el);
      sp.params.get('utm_source');
      sp.params.all();
      sp.params.track('ref');
      sp.params.fill();
      expect(setItem).not.toHaveBeenCalled();
      expect(cookieSet).not.toHaveBeenCalled();
    });
  });

  describe('registration', () => {
    it('registers via public API without reading sp.vars', async () => {
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
      const sp = await loadParams();
      expect(typeof sp.params.get).toBe('function');
      expect(typeof sp.params.all).toBe('function');
      expect(typeof sp.params.fill).toBe('function');
      expect(typeof sp.params.track).toBe('function');
      expect(warn).not.toHaveBeenCalledWith(
        '[Stagepass] Core loader should be loaded before the params module.'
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
        '[Stagepass] Core loader should be loaded before the params module.'
      );
      expect(typeof (window as any).stagepass.params.get).toBe('function');
      warn.mockRestore();
    });

    it('registers through sp.use when present', async () => {
      const use = vi.fn((_n: string, _v: string, factory: (api: any) => void) => {
        const api = (window as any).stagepass;
        factory(api);
        return true;
      });
      const sp = mockLoader({ use });
      await loadParams(sp);
      expect(use).toHaveBeenCalledWith('params', '2.0.0', expect.any(Function));
    });

    it('keeps the first API object when the script is injected twice', async () => {
      restoreReady = stubReadyState('loading');
      const sp = await loadParams();
      const first = sp.params;
      vi.resetModules();
      (window as any).stagepass = sp;
      (globalThis as any).stagepass = sp;
      (window as any).sp = sp;
      (globalThis as any).sp = sp;
      await import('../index.ts');
      expect(sp.params).toBe(first);
    });
  });
});
