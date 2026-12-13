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

function anchor(href: string, attrs: Record<string, string> = {}): HTMLAnchorElement {
  const el = document.createElement('a');
  el.setAttribute('href', href);
  for (const [k, v] of Object.entries(attrs)) {
    el.setAttribute(k, v);
  }
  return el;
}

function optInLinksScript(): () => void {
  const script = document.createElement('script');
  script.setAttribute('data-stagepass-params-links', 'true');
  document.head.appendChild(script);
  return stubCurrentScript(script);
}

function stubCurrentScript(el: HTMLScriptElement | null): () => void {
  Object.defineProperty(document, 'currentScript', {
    configurable: true,
    get: () => el,
  });
  return () => {
    delete (document as any).currentScript;
  };
}

/**
 * Make every URL report the page origin so protocol prefix guards
 * (mailto:/tel:/data:) are the only skip, not the later origin check.
 */
function stubUrlOriginAlwaysLocation(): () => void {
  const Native = globalThis.URL;
  globalThis.URL = class extends Native {
    get origin() {
      return location.origin;
    }
  } as typeof URL;
  return () => {
    globalThis.URL = Native;
  };
}

/** Force `new URLSearchParams(location.search)` to throw so search() uses its catch. */
function stubSearchThrow(): { restore: () => void; emptyConstructs: () => number } {
  const Native = globalThis.URLSearchParams;
  let emptyConstructs = 0;
  globalThis.URLSearchParams = class extends Native {
    constructor(...args: ConstructorParameters<typeof Native>) {
      if (args.length > 0) {
        throw new Error('URLSearchParams failed');
      }
      emptyConstructs++;
      super();
    }
  } as typeof URLSearchParams;
  return {
    restore: () => {
      globalThis.URLSearchParams = Native;
    },
    emptyConstructs: () => emptyConstructs,
  };
}

describe('Params module', () => {
  let restoreReady: (() => void) | undefined;
  let restoreQuery: (() => void) | undefined;
  let restoreScript: (() => void) | undefined;
  let restoreSearch: (() => void) | undefined;
  let restoreUrlOrigin: (() => void) | undefined;
  const NativeMO = window.MutationObserver;
  let observers: MutationObserver[] = [];

  beforeEach(() => {
    observers = [];
    window.MutationObserver = class extends NativeMO {
      constructor(callback: MutationCallback) {
        super(callback);
        observers.push(this);
      }
    };
    document.body.replaceChildren();
    document.head
      .querySelectorAll(
        'script[data-stagepass-params-track],script[data-stagepass-params-links]'
      )
      .forEach((el) => el.remove());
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
    restoreScript?.();
    restoreScript = undefined;
    restoreSearch?.();
    restoreSearch = undefined;
    restoreUrlOrigin?.();
    restoreUrlOrigin = undefined;
    for (const obs of observers) {
      try {
        obs.disconnect();
      } catch (_) {}
    }
    observers = [];
    window.MutationObserver = NativeMO;
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    vi.resetModules();
    document.body.replaceChildren();
    document.head
      .querySelectorAll(
        'script[data-stagepass-params-track],script[data-stagepass-params-links]'
      )
      .forEach((el) => el.remove());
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
      restoreQuery = stubQuery('?UTM_SOURCE=Google&UTM_MEDIUM=Cpc');
      const sp = await loadParams();
      expect(sp.params.get('utm_source')).toBe('Google');
      expect(sp.params.get('UTM_SOURCE')).toBe('Google');
      expect(sp.params.get('utm_medium')).toBe('Cpc');
      expect(sp.params.all()).toEqual({ utm_source: 'Google', utm_medium: 'Cpc' });
    });

    it('does not track gclid, fbclid or msclkid by default', async () => {
      restoreQuery = stubQuery('?utm_source=a&gclid=x&fbclid=y&msclkid=z');
      restoreReady = stubReadyState('loading');
      const sp = await loadParams();
      expect(sp.params.get('gclid')).toBeNull();
      expect(sp.params.get('fbclid')).toBeNull();
      expect(sp.params.get('msclkid')).toBeNull();
      expect(sp.params.all()).toEqual({ utm_source: 'a' });
      expect(sp.params.all()).not.toHaveProperty('gclid');
      expect(sp.params.all()).not.toHaveProperty('fbclid');
      expect(sp.params.all()).not.toHaveProperty('msclkid');
      const gclid = input({ name: 'gclid', type: 'hidden' });
      const fbclid = input({ name: 'fbclid', type: 'hidden' });
      const msclkid = input({ name: 'msclkid', type: 'hidden' });
      const utm = input({ name: 'utm_source', type: 'hidden' });
      const marked = document.createElement('div');
      marked.setAttribute('data-sp-param', 'gclid');
      document.body.append(gclid, fbclid, msclkid, utm, marked);
      expect(sp.params.fill()).toBe(1);
      expect(utm.value).toBe('a');
      expect(gclid.value).toBe('');
      expect(fbclid.value).toBe('');
      expect(msclkid.value).toBe('');
      expect((marked as any).value).toBeUndefined();
    });

    it('track() opts in click-ids for get, all and fill', async () => {
      restoreQuery = stubQuery('?gclid=g1&fbclid=f1&msclkid=m1&utm_source=x');
      restoreReady = stubReadyState('loading');
      const sp = await loadParams();
      sp.params.track('gclid', 'FBCLID', 'msclkid');
      expect(sp.params.get('gclid')).toBe('g1');
      expect(sp.params.get('fbclid')).toBe('f1');
      expect(sp.params.get('msclkid')).toBe('m1');
      expect(sp.params.all()).toEqual({
        utm_source: 'x',
        gclid: 'g1',
        fbclid: 'f1',
        msclkid: 'm1',
      });
      const gclid = input({ name: 'gclid', type: 'hidden' });
      document.body.appendChild(gclid);
      expect(sp.params.fill()).toBe(1);
      expect(gclid.value).toBe('g1');
    });

    it("track('gclid') fills gclid and leaves fbclid empty", async () => {
      restoreQuery = stubQuery('?utm_source=a&gclid=x&fbclid=y&msclkid=z');
      restoreReady = stubReadyState('loading');
      const sp = await loadParams();
      sp.params.track('gclid');
      expect(sp.params.get('gclid')).toBe('x');
      expect(sp.params.get('fbclid')).toBeNull();
      expect(sp.params.get('msclkid')).toBeNull();
      expect(sp.params.all()).toEqual({ utm_source: 'a', gclid: 'x' });
      const gclid = input({ name: 'gclid', type: 'hidden' });
      const fbclid = input({ name: 'fbclid', type: 'hidden' });
      document.body.append(gclid, fbclid);
      expect(sp.params.fill()).toBe(1);
      expect(gclid.value).toBe('x');
      expect(fbclid.value).toBe('');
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

    it('search() failure returns an empty usable URLSearchParams', async () => {
      restoreQuery = stubQuery('?utm_source=google');
      restoreReady = stubReadyState('loading');
      const searchStub = stubSearchThrow();
      restoreSearch = searchStub.restore;
      const sp = await loadParams();
      const empty = sp.params.all();
      expect(searchStub.emptyConstructs()).toBeGreaterThan(0);
      expect(empty).toEqual({});
      expect(empty).not.toBeUndefined();
      expect(Object.keys(empty)).toEqual([]);
      expect(sp.params.get('utm_source')).toBeNull();
      expect(sp.params.fill()).toBe(0);
      expect(sp.error).not.toHaveBeenCalled();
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

    it('does not fill a non-input whose data-sp-param is empty', async () => {
      restoreQuery = stubQuery('?utm_source=google');
      restoreReady = stubReadyState('loading');
      const empty = document.createElement('div');
      empty.setAttribute('data-sp-param', '');
      const hit = input({ name: 'utm_source', type: 'hidden' });
      document.body.append(empty, hit);
      const sp = await loadParams();
      expect(sp.params.fill()).toBe(1);
      expect((empty as any).value).toBeUndefined();
      expect(hit.value).toBe('google');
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
      restoreQuery = stubQuery('?utm_content=hero');
      restoreReady = stubReadyState('loading');
      await loadParams();
      const wrap = document.createElement('div');
      const form = document.createElement('form');
      const el = input({ name: 'utm_content', type: 'text' });
      form.appendChild(el);
      wrap.appendChild(form);
      document.body.appendChild(wrap);
      await vi.waitFor(() => {
        expect(el.value).toBe('hero');
      });
    });

    it('does not auto-fill click-id fields unless track() ran first', async () => {
      restoreQuery = stubQuery('?gclid=abc&utm_source=google');
      restoreReady = stubReadyState('loading');
      await loadParams();
      const form = document.createElement('form');
      const gclid = input({ name: 'gclid', type: 'hidden' });
      const utm = input({ name: 'utm_source', type: 'hidden' });
      form.append(gclid, utm);
      document.body.appendChild(form);
      await vi.waitFor(() => {
        expect(utm.value).toBe('google');
      });
      expect(gclid.value).toBe('');
    });

    it('auto-fills click-ids when track() runs before DOMContentLoaded', async () => {
      restoreQuery = stubQuery('?gclid=abc');
      restoreReady = stubReadyState('loading');
      const el = input({ name: 'gclid', type: 'hidden' });
      document.body.appendChild(el);
      const sp = await loadParams();
      sp.params.track('gclid');
      expect(el.value).toBe('');
      document.dispatchEvent(new Event('DOMContentLoaded'));
      expect(el.value).toBe('abc');
    });

    it('auto-fills gclid and msclkid from data-stagepass-params-track on ready', async () => {
      restoreQuery = stubQuery('?utm_source=a&gclid=x&fbclid=y&msclkid=z');
      restoreReady = stubReadyState('loading');
      const gclid = input({ name: 'gclid', type: 'hidden' });
      const fbclid = input({ name: 'fbclid', type: 'hidden' });
      const msclkid = input({ name: 'msclkid', type: 'hidden' });
      const utm = input({ name: 'utm_source', type: 'hidden' });
      document.body.append(gclid, fbclid, msclkid, utm);
      const script = document.createElement('script');
      script.setAttribute('data-stagepass-params-track', 'gclid msclkid');
      document.head.appendChild(script);
      restoreScript = stubCurrentScript(script);
      await loadParams();
      expect(gclid.value).toBe('');
      document.dispatchEvent(new Event('DOMContentLoaded'));
      expect(utm.value).toBe('a');
      expect(gclid.value).toBe('x');
      expect(msclkid.value).toBe('z');
      expect(fbclid.value).toBe('');
    });

    it('ignores empty and unknown data-stagepass-params-track tokens without throwing', async () => {
      restoreQuery = stubQuery('?gclid=x&msclkid=z&fbclid=y');
      restoreReady = stubReadyState('loading');
      const script = document.createElement('script');
      script.setAttribute(
        'data-stagepass-params-track',
        'gclid, , totally-unknown, msclkid,'
      );
      document.head.appendChild(script);
      restoreScript = stubCurrentScript(script);
      const sp = await loadParams();
      expect(() => {
        sp.params.get('gclid');
        sp.params.all();
        sp.params.fill();
      }).not.toThrow();
      expect(sp.params.get('gclid')).toBe('x');
      expect(sp.params.get('msclkid')).toBe('z');
      expect(sp.params.get('fbclid')).toBeNull();
    });

    it('reads data-stagepass-params-track from the last matching script when currentScript is absent', async () => {
      restoreQuery = stubQuery('?gclid=x&msclkid=z');
      restoreReady = stubReadyState('loading');
      restoreScript = stubCurrentScript(null);
      const first = document.createElement('script');
      first.setAttribute('data-stagepass-params-track', 'gclid');
      const last = document.createElement('script');
      last.setAttribute('data-stagepass-params-track', 'msclkid');
      document.head.append(first, last);
      const sp = await loadParams();
      expect(sp.params.get('msclkid')).toBe('z');
      expect(sp.params.get('gclid')).toBeNull();
    });
  });

  describe('links()', () => {
    it('appends missing tracked params and never overwrites an existing one', async () => {
      restoreQuery = stubQuery('?utm_source=a&utm_medium=b');
      restoreReady = stubReadyState('loading');
      const pricing = anchor('/pricing');
      const keep = anchor('/x?utm_source=keep');
      document.body.append(pricing, keep);
      const sp = await loadParams();
      expect(sp.params.links()).toBe(2);
      expect(pricing.getAttribute('href')).toBe(
        '/pricing?utm_source=a&utm_medium=b'
      );
      expect(keep.getAttribute('href')).toBe(
        '/x?utm_source=keep&utm_medium=b'
      );
    });

    it('does not decorate a mailto: href in isolation', async () => {
      restoreQuery = stubQuery('?utm_source=a&utm_medium=b');
      restoreReady = stubReadyState('loading');
      restoreUrlOrigin = stubUrlOriginAlwaysLocation();
      const el = anchor('mailto:hi@example.com');
      document.body.appendChild(el);
      const sp = await loadParams();
      expect(sp.params.links()).toBe(0);
      expect(el.getAttribute('href')).toBe('mailto:hi@example.com');
    });

    it('does not decorate a tel: href in isolation', async () => {
      restoreQuery = stubQuery('?utm_source=a&utm_medium=b');
      restoreReady = stubReadyState('loading');
      restoreUrlOrigin = stubUrlOriginAlwaysLocation();
      const el = anchor('tel:+15551212');
      document.body.appendChild(el);
      const sp = await loadParams();
      expect(sp.params.links()).toBe(0);
      expect(el.getAttribute('href')).toBe('tel:+15551212');
    });

    it('does not decorate a data: href in isolation', async () => {
      restoreQuery = stubQuery('?utm_source=a&utm_medium=b');
      restoreReady = stubReadyState('loading');
      restoreUrlOrigin = stubUrlOriginAlwaysLocation();
      const el = anchor('data:text/plain,hello');
      document.body.appendChild(el);
      const sp = await loadParams();
      expect(sp.params.links()).toBe(0);
      expect(el.getAttribute('href')).toBe('data:text/plain,hello');
    });

    it('does not decorate a hash-only href in isolation', async () => {
      restoreQuery = stubQuery('?utm_source=a&utm_medium=b');
      restoreReady = stubReadyState('loading');
      // Fragment-only URLs inherit location.search via `new URL(href, location.href)`,
      // so the later "nothing to append" path would also skip. Resolve `#section`
      // against origin without search so the `#` prefix is the only skip.
      const NativeURL = globalThis.URL;
      globalThis.URL = class extends NativeURL {
        constructor(url: string | URL, base?: string | URL) {
          if (typeof url === 'string' && url.charCodeAt(0) === 35) {
            const origin =
              typeof base === 'string'
                ? new NativeURL(base).origin
                : location.origin;
            super(origin + '/' + url);
            return;
          }
          super(url as string, base as string);
        }
      } as typeof URL;
      restoreUrlOrigin = () => {
        globalThis.URL = NativeURL;
      };
      const el = anchor('#section');
      document.body.appendChild(el);
      const sp = await loadParams();
      expect(sp.params.links()).toBe(0);
      expect(el.getAttribute('href')).toBe('#section');
    });

    it('does not treat an empty or whitespace-only href as decorable and still decorates others', async () => {
      restoreQuery = stubQuery('?utm_source=a');
      restoreReady = stubReadyState('loading');
      const empty = anchor('');
      const ws = anchor('   ');
      const real = anchor('/pricing');
      document.body.append(empty, ws, real);
      const sp = await loadParams();
      expect(sp.params.links()).toBe(1);
      expect(empty.getAttribute('href')).toBe('');
      expect(ws.getAttribute('href')).toBe('   ');
      expect(real.getAttribute('href')).toBe('/pricing?utm_source=a');
    });

    it('skips a cross-origin href (return is strictly not counted) and still decorates a same-origin href', async () => {
      restoreQuery = stubQuery('?utm_source=a');
      restoreReady = stubReadyState('loading');
      const external = anchor('https://other.example/path');
      const internal = anchor('/pricing');
      document.body.append(external, internal);
      const sp = await loadParams();
      const n = sp.params.links();
      expect(n).toBe(1);
      expect(n).not.toBeUndefined();
      expect(external.getAttribute('href')).toBe('https://other.example/path');
      expect(internal.getAttribute('href')).toBe('/pricing?utm_source=a');
    });

    it('returns 0 for a href that already has every tracked param and still decorates others', async () => {
      restoreQuery = stubQuery('?utm_source=a');
      restoreReady = stubReadyState('loading');
      const already = anchor('/x?utm_source=keep');
      const fresh = anchor('/pricing');
      document.body.append(already, fresh);
      const sp = await loadParams();
      const n = sp.params.links();
      expect(n).toBe(1);
      expect(n).not.toBeUndefined();
      expect(already.getAttribute('href')).toBe('/x?utm_source=keep');
      expect(fresh.getAttribute('href')).toBe('/pricing?utm_source=a');
    });

    it('leaves data: and vbscript: hrefs unchanged', async () => {
      restoreQuery = stubQuery('?utm_source=a&utm_medium=b');
      restoreReady = stubReadyState('loading');
      const data = anchor('data:text/plain,hello');
      const vb = anchor('vbscript:msgbox');
      const dataUpper = anchor('DATA:text/plain,hello');
      const vbUpper = anchor('VBScript:msgbox');
      document.body.append(data, vb, dataUpper, vbUpper);
      const sp = await loadParams();
      expect(sp.params.links()).toBe(0);
      expect(data.getAttribute('href')).toBe('data:text/plain,hello');
      expect(vb.getAttribute('href')).toBe('vbscript:msgbox');
      expect(dataUpper.getAttribute('href')).toBe('DATA:text/plain,hello');
      expect(vbUpper.getAttribute('href')).toBe('VBScript:msgbox');
    });

    it('leaves external, mailto, tel, hash-only, download, javascript and skip links unchanged', async () => {
      restoreQuery = stubQuery('?utm_source=a&utm_medium=b');
      restoreReady = stubReadyState('loading');
      const external = anchor('https://other.example/');
      const mail = anchor('mailto:hi@example.com');
      const tel = anchor('tel:+15551212');
      const hash = anchor('#top');
      const dl = anchor('/file.pdf', { download: '' });
      const js = anchor('javascript:void(0)');
      const skip = anchor('/pricing', { 'data-sp-params-skip': '' });
      document.body.append(external, mail, tel, hash, dl, js, skip);
      const sp = await loadParams();
      expect(sp.params.links()).toBe(0);
      expect(external.getAttribute('href')).toBe('https://other.example/');
      expect(mail.getAttribute('href')).toBe('mailto:hi@example.com');
      expect(tel.getAttribute('href')).toBe('tel:+15551212');
      expect(hash.getAttribute('href')).toBe('#top');
      expect(dl.getAttribute('href')).toBe('/file.pdf');
      expect(js.getAttribute('href')).toBe('javascript:void(0)');
      expect(skip.getAttribute('href')).toBe('/pricing');
    });

    it('keeps the hash after the query', async () => {
      restoreQuery = stubQuery('?utm_source=a');
      restoreReady = stubReadyState('loading');
      const el = anchor('/a#b');
      document.body.appendChild(el);
      const sp = await loadParams();
      expect(sp.params.links()).toBe(1);
      expect(el.getAttribute('href')).toBe('/a?utm_source=a#b');
    });

    it('does not auto-decorate without the opt-in attribute; links() still works when called', async () => {
      restoreQuery = stubQuery('?utm_source=a&utm_medium=b');
      restoreReady = stubReadyState('loading');
      const existing = anchor('/pricing');
      document.body.appendChild(existing);
      const sp = await loadParams();
      document.dispatchEvent(new Event('DOMContentLoaded'));
      expect(existing.getAttribute('href')).toBe('/pricing');
      const later = anchor('/about');
      document.body.appendChild(later);
      await new Promise((r) => setTimeout(r, 30));
      expect(later.getAttribute('href')).toBe('/about');
      expect(sp.params.links()).toBe(2);
      expect(existing.getAttribute('href')).toBe(
        '/pricing?utm_source=a&utm_medium=b'
      );
      expect(later.getAttribute('href')).toBe(
        '/about?utm_source=a&utm_medium=b'
      );
    });

    it('with opt-in, an added a is decorated once (no duplicate params after two observer passes)', async () => {
      restoreQuery = stubQuery('?utm_source=a&utm_medium=b');
      restoreReady = stubReadyState('loading');
      restoreScript = optInLinksScript();
      await loadParams();
      const el = anchor('/pricing');
      document.body.appendChild(el);
      await vi.waitFor(() => {
        expect(el.getAttribute('href')).toBe(
          '/pricing?utm_source=a&utm_medium=b'
        );
      });
      const first = el.getAttribute('href');
      const wrap = document.createElement('div');
      wrap.appendChild(el);
      document.body.appendChild(wrap);
      await new Promise((r) => setTimeout(r, 30));
      expect(el.getAttribute('href')).toBe(first);
      expect(first?.split('utm_source=').length).toBe(2);
      expect(first?.split('utm_medium=').length).toBe(2);
    });

    it('never adds untracked click IDs', async () => {
      restoreQuery = stubQuery(
        '?utm_source=a&gclid=secret&fbclid=x&msclkid=y'
      );
      restoreReady = stubReadyState('loading');
      const el = anchor('/pricing');
      document.body.appendChild(el);
      const sp = await loadParams();
      expect(sp.params.links()).toBe(1);
      expect(el.getAttribute('href')).toBe('/pricing?utm_source=a');
      expect(el.getAttribute('href')).not.toContain('gclid');
      expect(el.getAttribute('href')).not.toContain('fbclid');
      expect(el.getAttribute('href')).not.toContain('msclkid');
      sp.params.track('gclid');
      expect(sp.params.links()).toBe(1);
      expect(el.getAttribute('href')).toBe('/pricing?utm_source=a&gclid=secret');
      expect(el.getAttribute('href')).not.toContain('fbclid');
      expect(el.getAttribute('href')).not.toContain('msclkid');
    });

    it('scopes links(root) to that subtree', async () => {
      restoreQuery = stubQuery('?utm_source=a');
      restoreReady = stubReadyState('loading');
      const sp = await loadParams();
      const a = document.createElement('div');
      const b = document.createElement('div');
      const inA = anchor('/a');
      const inB = anchor('/b');
      a.appendChild(inA);
      b.appendChild(inB);
      document.body.append(a, b);
      expect(sp.params.links(a)).toBe(1);
      expect(inA.getAttribute('href')).toBe('/a?utm_source=a');
      expect(inB.getAttribute('href')).toBe('/b');
    });

    it('applies the same value hygiene as fill()', async () => {
      const long = `  ${'a'.repeat(210)}\x00\x07  `;
      restoreQuery = stubQuery(`?utm_source=${encodeURIComponent(long)}`);
      restoreReady = stubReadyState('loading');
      const el = anchor('/p');
      document.body.appendChild(el);
      const sp = await loadParams();
      sp.params.links();
      const href = el.getAttribute('href') || '';
      const q = new URL(href, location.href).searchParams.get('utm_source') || '';
      expect(q).toHaveLength(200);
      expect(q).toBe('a'.repeat(200));
      expect(q).not.toMatch(/[\x00-\x1F\x7F]/);
    });

    it('reports links errors via sp.error and does not throw', async () => {
      restoreQuery = stubQuery('?utm_source=a');
      restoreReady = stubReadyState('loading');
      const sp = await loadParams();
      const boom = new Error('qsa');
      vi.spyOn(document, 'querySelectorAll').mockImplementation(() => {
        throw boom;
      });
      expect(() => sp.params.links()).not.toThrow();
      expect(sp.error).toHaveBeenCalledWith(boom);
    });

    it('with opt-in, decorates existing links on DOMContentLoaded', async () => {
      restoreQuery = stubQuery('?utm_source=a');
      restoreReady = stubReadyState('loading');
      restoreScript = optInLinksScript();
      const el = anchor('/pricing');
      document.body.appendChild(el);
      await loadParams();
      expect(el.getAttribute('href')).toBe('/pricing');
      document.dispatchEvent(new Event('DOMContentLoaded'));
      expect(el.getAttribute('href')).toBe('/pricing?utm_source=a');
    });

    it('with opt-in, the webflow render event decorates links', async () => {
      restoreQuery = stubQuery('?utm_source=a&utm_medium=b');
      restoreReady = stubReadyState('loading');
      restoreScript = optInLinksScript();
      const renderFns: Array<() => void> = [];
      await loadParams(
        mockLoader({
          webflow: {
            ready: (fn: () => void) => fn(),
            on: (event: string, fn: () => void) => {
              if (event === 'render') renderFns.push(fn);
              return () => {};
            },
          },
        })
      );
      expect(renderFns).toHaveLength(1);
      for (const obs of observers) obs.disconnect();
      const el = anchor('/pricing');
      document.body.appendChild(el);
      expect(el.getAttribute('href')).toBe('/pricing');
      renderFns[0]();
      expect(el.getAttribute('href')).toBe(
        '/pricing?utm_source=a&utm_medium=b'
      );
    });

    it('without opt-in, the webflow render event does not decorate links', async () => {
      restoreQuery = stubQuery('?utm_source=a');
      restoreReady = stubReadyState('loading');
      const renderFns: Array<() => void> = [];
      await loadParams(
        mockLoader({
          webflow: {
            ready: (fn: () => void) => fn(),
            on: (event: string, fn: () => void) => {
              if (event === 'render') renderFns.push(fn);
              return () => {};
            },
          },
        })
      );
      expect(renderFns).toHaveLength(1);
      for (const obs of observers) obs.disconnect();
      const el = anchor('/pricing');
      document.body.appendChild(el);
      renderFns[0]();
      expect(el.getAttribute('href')).toBe('/pricing');
    });

    it('with opt-in, repeated render events do not duplicate params', async () => {
      restoreQuery = stubQuery('?utm_source=a&utm_medium=b');
      restoreReady = stubReadyState('loading');
      restoreScript = optInLinksScript();
      const renderFns: Array<() => void> = [];
      await loadParams(
        mockLoader({
          webflow: {
            ready: (fn: () => void) => fn(),
            on: (event: string, fn: () => void) => {
              if (event === 'render') renderFns.push(fn);
              return () => {};
            },
          },
        })
      );
      for (const obs of observers) obs.disconnect();
      const el = anchor('/pricing');
      document.body.appendChild(el);
      renderFns[0]();
      const first = el.getAttribute('href');
      expect(first).toBe('/pricing?utm_source=a&utm_medium=b');
      renderFns[0]();
      renderFns[0]();
      expect(el.getAttribute('href')).toBe(first);
      expect(first?.split('utm_source=').length).toBe(2);
      expect(first?.split('utm_medium=').length).toBe(2);
    });

    it('with opt-in, absence of the webflow module is harmless', async () => {
      restoreQuery = stubQuery('?utm_source=a');
      restoreReady = stubReadyState('loading');
      restoreScript = optInLinksScript();
      const sp = await loadParams();
      expect(sp.webflow).toBeUndefined();
      expect(sp.error).not.toHaveBeenCalled();
      const el = anchor('/pricing');
      document.body.appendChild(el);
      await vi.waitFor(() => {
        expect(el.getAttribute('href')).toBe('/pricing?utm_source=a');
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
      const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(() =>
        Promise.resolve(new Response())
      );
      const beacon = vi.fn(() => true);
      Object.defineProperty(navigator, 'sendBeacon', {
        configurable: true,
        value: beacon,
      });
      const sp = await loadParams();
      const el = input({ name: 'utm_source', type: 'hidden' });
      const link = anchor('/pricing');
      document.body.append(el, link);
      sp.params.get('utm_source');
      sp.params.all();
      sp.params.track('ref');
      sp.params.fill();
      sp.params.links();
      expect(setItem).not.toHaveBeenCalled();
      expect(cookieSet).not.toHaveBeenCalled();
      expect(fetchSpy).not.toHaveBeenCalled();
      expect(beacon).not.toHaveBeenCalled();
    });
  });

  describe('registration', () => {
    it('uses the pre-existing window.stagepass object when present', async () => {
      const sp = mockLoader();
      vi.resetModules();
      delete (window as any).stagepass;
      delete (globalThis as any).stagepass;
      delete (window as any).sp;
      delete (globalThis as any).sp;

      // Vitest jsdom has window === globalThis, so `window.stagepass ||` vs `&&`
      // is otherwise equivalent. Point the `window` binding at a distinct object
      // that holds the loader, and leave globalThis.stagepass unset.
      const isolatedWindow: any = {
        stagepass: sp,
        document,
        location,
        history: window.history,
        MutationObserver: window.MutationObserver,
        HTMLScriptElement,
        addEventListener: window.addEventListener.bind(window),
      };
      vi.stubGlobal('window', isolatedWindow);
      delete (globalThis as any).stagepass;
      delete (globalThis as any).sp;
      try {
        await import('../index.ts');
        expect(typeof sp.params.get).toBe('function');
        expect(isolatedWindow.stagepass).toBe(sp);
        expect(sp.params).toBeDefined();
      } finally {
        vi.unstubAllGlobals();
      }
    });

    it('falls back to window.sp when stagepass is absent', async () => {
      const sp = mockLoader();
      vi.resetModules();
      delete (window as any).stagepass;
      delete (globalThis as any).stagepass;
      delete (window as any).sp;
      delete (globalThis as any).sp;
      (window as any).sp = sp;
      await import('../index.ts');
      expect(typeof sp.params.get).toBe('function');
      expect((window as any).stagepass).toBe(sp);
      expect((window as any).sp).toBe(sp);
    });

    it('registers via public API without reading sp.vars', async () => {
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
      const sp = await loadParams();
      expect(typeof sp.params.get).toBe('function');
      expect(typeof sp.params.all).toBe('function');
      expect(typeof sp.params.fill).toBe('function');
      expect(typeof sp.params.track).toBe('function');
      expect(typeof sp.params.links).toBe('function');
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

    it('still registers when script getAttribute throws', async () => {
      restoreReady = stubReadyState('loading');
      const script = document.createElement('script');
      script.getAttribute = () => {
        throw new Error('getAttribute failed');
      };
      document.head.appendChild(script);
      restoreScript = stubCurrentScript(script);
      const sp = await loadParams();
      expect(sp.params).toBeDefined();
      expect(typeof sp.params.get).toBe('function');
      expect(typeof sp.params.all).toBe('function');
      expect(typeof sp.params.fill).toBe('function');
      expect(typeof sp.params.track).toBe('function');
      expect(sp.params.get('utm_source')).toBeNull();
    });

    it('leaves auto-links off when script getAttribute throws and still exposes links()', async () => {
      restoreQuery = stubQuery('?utm_source=a');
      restoreReady = stubReadyState('loading');
      const script = document.createElement('script');
      script.getAttribute = () => {
        throw new Error('getAttribute failed');
      };
      document.head.appendChild(script);
      restoreScript = stubCurrentScript(script);
      const sp = await loadParams();
      expect(typeof sp.params.links).toBe('function');
      const el = anchor('/pricing');
      document.body.appendChild(el);
      await new Promise((r) => setTimeout(r, 30));
      expect(el.getAttribute('href')).toBe('/pricing');
    });
  });
});
