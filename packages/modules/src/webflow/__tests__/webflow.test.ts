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

async function loadWebflow(sp: any = mockLoader()) {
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

function stubPathname(path: string): () => void {
  window.history.pushState({}, '', path);
  return () => {
    window.history.pushState({}, '', '/');
  };
}

function installMatchMedia(getWidth: () => number) {
  const listeners = new Set<() => void>();
  window.matchMedia = ((query: string) => {
    const max = /max-width:\s*(\d+)px/.exec(query);
    const min = /min-width:\s*(\d+)px/.exec(query);
    return {
      get matches() {
        const w = getWidth();
        if (max && w > Number(max[1])) return false;
        if (min && w < Number(min[1])) return false;
        return true;
      },
      media: query,
      addEventListener(_type: string, fn: () => void) {
        listeners.add(fn);
      },
      removeEventListener(_type: string, fn: () => void) {
        listeners.delete(fn);
      },
      addListener(fn: () => void) {
        listeners.add(fn);
      },
      removeListener(fn: () => void) {
        listeners.delete(fn);
      },
      dispatchEvent: () => true,
      onchange: null,
    };
  }) as typeof window.matchMedia;
  return {
    fire() {
      listeners.forEach((fn) => fn());
    },
    listenerCount() {
      return listeners.size;
    },
  };
}

describe('Webflow module', () => {
  let restoreReady: (() => void) | undefined;
  let restorePath: (() => void) | undefined;

  beforeEach(() => {
    document.documentElement.removeAttribute('data-wf-page');
    if (document.body) document.body.removeAttribute('data-wf-page');
    document.body.replaceChildren();
    delete (window as any).Webflow;
    delete (window as any).FinsweetAttributes;
    delete (window as any).fsAttributes;
    delete (window as any).stagepass;
    delete (globalThis as any).stagepass;
    delete (window as any).sp;
    delete (globalThis as any).sp;
  });

  afterEach(() => {
    restoreReady?.();
    restoreReady = undefined;
    restorePath?.();
    restorePath = undefined;
    vi.useRealTimers();
    vi.restoreAllMocks();
    vi.resetModules();
    delete (window as any).FinsweetAttributes;
    delete (window as any).fsAttributes;
    document.body.replaceChildren();
  });

  describe('ready()', () => {
    it('runs immediately when Webflow.push executes now (already ready)', async () => {
      const push = vi.fn((fn: () => void) => fn());
      (window as any).Webflow = { push };
      const sp = await loadWebflow();
      const fn = vi.fn();
      const add = vi.spyOn(document, 'addEventListener');
      sp.webflow.ready(fn);
      expect(push).toHaveBeenCalledTimes(1);
      expect(fn).toHaveBeenCalledTimes(1);
      expect(add).not.toHaveBeenCalledWith(
        'DOMContentLoaded',
        expect.anything(),
        expect.anything()
      );
    });

    it('uses Webflow.push immediately even while the document is still loading', async () => {
      restoreReady = stubReadyState('loading');
      const push = vi.fn((fn: () => void) => fn());
      (window as any).Webflow = { push };
      const sp = await loadWebflow();
      const fn = vi.fn();
      const add = vi.spyOn(document, 'addEventListener');
      sp.webflow.ready(fn);
      expect(push).toHaveBeenCalledTimes(1);
      expect(fn).toHaveBeenCalledTimes(1);
      expect(add).not.toHaveBeenCalledWith(
        'DOMContentLoaded',
        expect.anything(),
        expect.anything()
      );
    });

    it('queues on the pre-init Webflow array (not yet loaded)', async () => {
      const queue: Array<() => void> = [];
      (window as any).Webflow = queue;
      const sp = await loadWebflow();
      const fn = vi.fn();
      sp.webflow.ready(fn);
      expect(fn).not.toHaveBeenCalled();
      expect(queue).toHaveLength(1);
      queue[0]();
      expect(fn).toHaveBeenCalledTimes(1);
    });

    it('falls back on DOMContentLoaded when Webflow is absent and the document is loading', async () => {
      restoreReady = stubReadyState('loading');
      const sp = await loadWebflow();
      const fn = vi.fn();
      sp.webflow.ready(fn);
      expect(fn).not.toHaveBeenCalled();
      document.dispatchEvent(new Event('DOMContentLoaded'));
      expect(fn).toHaveBeenCalledTimes(1);
    });

    it('uses Webflow.push on DOMContentLoaded when Webflow appears late', async () => {
      restoreReady = stubReadyState('loading');
      const sp = await loadWebflow();
      const fn = vi.fn();
      sp.webflow.ready(fn);
      expect(fn).not.toHaveBeenCalled();
      const push = vi.fn((cb: () => void) => cb());
      (window as any).Webflow = { push };
      document.dispatchEvent(new Event('DOMContentLoaded'));
      expect(push).toHaveBeenCalledTimes(1);
      expect(fn).toHaveBeenCalledTimes(1);
    });

    it('falls back immediately when Webflow is absent and the document is already parsed', async () => {
      restoreReady = stubReadyState('complete');
      const add = vi.spyOn(document, 'addEventListener');
      const sp = await loadWebflow();
      const fn = vi.fn();
      sp.webflow.ready(fn);
      expect(fn).toHaveBeenCalledTimes(1);
      expect(add).not.toHaveBeenCalledWith(
        'DOMContentLoaded',
        expect.anything(),
        expect.anything()
      );
    });

    it('the same handler registered twice runs once', async () => {
      (window as any).Webflow = { push: (fn: () => void) => fn() };
      const sp = await loadWebflow();
      const fn = vi.fn();
      sp.webflow.ready(fn);
      sp.webflow.ready(fn);
      expect(fn).toHaveBeenCalledTimes(1);
    });

    it('different handlers without keys both run', async () => {
      (window as any).Webflow = { push: (fn: () => void) => fn() };
      const sp = await loadWebflow();
      const a = vi.fn();
      const b = vi.fn();
      sp.webflow.ready(a);
      sp.webflow.ready(b);
      expect(a).toHaveBeenCalledTimes(1);
      expect(b).toHaveBeenCalledTimes(1);
    });

    it('the same key registered twice runs once even with different handlers', async () => {
      (window as any).Webflow = { push: (fn: () => void) => fn() };
      const sp = await loadWebflow();
      const a = vi.fn();
      const b = vi.fn();
      sp.webflow.ready(a, 'widget');
      sp.webflow.ready(b, 'widget');
      expect(a).toHaveBeenCalledTimes(1);
      expect(b).not.toHaveBeenCalled();
    });

    it('routes handler errors through sp.error', async () => {
      (window as any).Webflow = { push: (fn: () => void) => fn() };
      const sp = await loadWebflow();
      const boom = new Error('ready boom');
      expect(() =>
        sp.webflow.ready(() => {
          throw boom;
        })
      ).not.toThrow();
      expect(sp.error).toHaveBeenCalledWith(boom);
    });

    it('ignores a non-function handler', async () => {
      (window as any).Webflow = { push: vi.fn() };
      const sp = await loadWebflow();
      expect(() => sp.webflow.ready(null)).not.toThrow();
      expect((window as any).Webflow.push).not.toHaveBeenCalled();
    });

    it('does not throw when Webflow.push throws; reports via sp.error', async () => {
      const boom = new Error('push failed');
      (window as any).Webflow = {
        push: () => {
          throw boom;
        },
      };
      const sp = await loadWebflow();
      const fn = vi.fn();
      expect(() => sp.webflow.ready(fn)).not.toThrow();
      expect(fn).not.toHaveBeenCalled();
      expect(sp.error).toHaveBeenCalledWith(boom);
    });

    it('does not claim the handler when Webflow.push throws; a second ready() registers and runs', async () => {
      const boom = new Error('push failed');
      let shouldThrow = true;
      (window as any).Webflow = {
        push: (fn: () => void) => {
          if (shouldThrow) throw boom;
          fn();
        },
      };
      const sp = await loadWebflow();
      const fn = vi.fn();
      expect(() => sp.webflow.ready(fn)).not.toThrow();
      expect(fn).not.toHaveBeenCalled();
      shouldThrow = false;
      sp.webflow.ready(fn);
      expect(fn).toHaveBeenCalledTimes(1);
    });

    it('does not throw when late Webflow.push throws on DOMContentLoaded; reports via sp.error', async () => {
      restoreReady = stubReadyState('loading');
      const sp = await loadWebflow();
      const fn = vi.fn();
      sp.webflow.ready(fn);
      const boom = new Error('late push failed');
      (window as any).Webflow = {
        push: () => {
          throw boom;
        },
      };
      expect(() => document.dispatchEvent(new Event('DOMContentLoaded'))).not.toThrow();
      expect(fn).not.toHaveBeenCalled();
      expect(sp.error).toHaveBeenCalledWith(boom);
    });
  });

  describe('reinit()', () => {
    it('calls destroy, ready, and ix2.init when all are present', async () => {
      const destroy = vi.fn();
      const ready = vi.fn();
      const init = vi.fn();
      const requireIx = vi.fn((name: string) => (name === 'ix2' ? { init } : null));
      (window as any).Webflow = { destroy, ready, require: requireIx };
      const sp = await loadWebflow();
      sp.webflow.reinit();
      expect(destroy).toHaveBeenCalledTimes(1);
      expect(ready).toHaveBeenCalledTimes(1);
      expect(requireIx).toHaveBeenCalledWith('ix2');
      expect(init).toHaveBeenCalledTimes(1);
      expect(destroy.mock.invocationCallOrder[0]).toBeLessThan(ready.mock.invocationCallOrder[0]);
      expect(ready.mock.invocationCallOrder[0]).toBeLessThan(init.mock.invocationCallOrder[0]);
    });

    it('skips ix2.init when require is missing', async () => {
      const destroy = vi.fn();
      const ready = vi.fn();
      (window as any).Webflow = { destroy, ready };
      const sp = await loadWebflow();
      expect(() => sp.webflow.reinit()).not.toThrow();
      expect(destroy).toHaveBeenCalledTimes(1);
      expect(ready).toHaveBeenCalledTimes(1);
    });

    it('skips ix2.init when require("ix2") has no init', async () => {
      const requireIx = vi.fn(() => ({}));
      (window as any).Webflow = {
        destroy: vi.fn(),
        ready: vi.fn(),
        require: requireIx,
      };
      const sp = await loadWebflow();
      sp.webflow.reinit();
      expect(requireIx).toHaveBeenCalledWith('ix2');
    });

    it('does not call sp.error when require("ix2") returns undefined', async () => {
      const destroy = vi.fn();
      const ready = vi.fn();
      (window as any).Webflow = {
        destroy,
        ready,
        require: () => undefined,
      };
      const sp = await loadWebflow();
      expect(() => sp.webflow.reinit()).not.toThrow();
      expect(destroy).toHaveBeenCalledTimes(1);
      expect(ready).toHaveBeenCalledTimes(1);
      expect(sp.error).not.toHaveBeenCalled();
    });

    it('does not call sp.error when require("ix2") returns null', async () => {
      const destroy = vi.fn();
      const ready = vi.fn();
      (window as any).Webflow = {
        destroy,
        ready,
        require: () => null,
      };
      const sp = await loadWebflow();
      expect(() => sp.webflow.reinit()).not.toThrow();
      expect(destroy).toHaveBeenCalledTimes(1);
      expect(ready).toHaveBeenCalledTimes(1);
      expect(sp.error).not.toHaveBeenCalled();
    });

    it('is a no-op when Webflow is absent', async () => {
      const sp = await loadWebflow();
      expect(() => sp.webflow.reinit()).not.toThrow();
      expect(sp.error).not.toHaveBeenCalled();
    });

    it('reports destroy/ready/require errors via sp.error and continues', async () => {
      const ready = vi.fn();
      const destroyErr = new Error('destroy failed');
      const requireErr = new Error('require failed');
      (window as any).Webflow = {
        destroy: () => {
          throw destroyErr;
        },
        ready,
        require: () => {
          throw requireErr;
        },
      };
      const sp = await loadWebflow();
      expect(() => sp.webflow.reinit()).not.toThrow();
      expect(ready).toHaveBeenCalledTimes(1);
      expect(sp.error).toHaveBeenCalledWith(destroyErr);
      expect(sp.error).toHaveBeenCalledWith(requireErr);
    });

    it('skips missing destroy/ready methods', async () => {
      const init = vi.fn();
      (window as any).Webflow = { require: () => ({ init }) };
      const sp = await loadWebflow();
      sp.webflow.reinit();
      expect(init).toHaveBeenCalledTimes(1);
    });

    it('is a no-op on a pre-init Webflow array (no destroy/ready/require)', async () => {
      (window as any).Webflow = [];
      const sp = await loadWebflow();
      expect(() => sp.webflow.reinit()).not.toThrow();
      expect(sp.error).not.toHaveBeenCalled();
    });
  });

  describe('on("breakpoint")', () => {
    it('emits on change only and supports unsubscribe', async () => {
      let width = 1200;
      const media = installMatchMedia(() => width);
      const sp = await loadWebflow();
      const fn = vi.fn();
      const off = sp.webflow.on('breakpoint', fn);
      expect(fn).not.toHaveBeenCalled();
      expect(media.listenerCount()).toBeGreaterThan(0);

      width = 800;
      media.fire();
      expect(fn).toHaveBeenCalledTimes(1);
      expect(fn.mock.calls[0][0]).toEqual({ name: 'tablet', maxWidth: 991 });

      width = 600;
      media.fire();
      expect(fn.mock.calls[1][0]).toEqual({ name: 'mobile-landscape', maxWidth: 767 });

      width = 320;
      media.fire();
      expect(fn.mock.calls[2][0]).toEqual({ name: 'mobile', maxWidth: 479 });

      width = 1400;
      media.fire();
      expect(fn.mock.calls[3][0]).toEqual({ name: 'desktop', maxWidth: null });

      off();
      width = 800;
      media.fire();
      expect(fn).toHaveBeenCalledTimes(4);
    });

    it('does not emit when the band does not change', async () => {
      let width = 1200;
      const media = installMatchMedia(() => width);
      const sp = await loadWebflow();
      const fn = vi.fn();
      sp.webflow.on('breakpoint', fn);
      media.fire();
      expect(fn).not.toHaveBeenCalled();
      width = 800;
      media.fire();
      expect(fn).toHaveBeenCalledTimes(1);
      media.fire();
      expect(fn).toHaveBeenCalledTimes(1);
    });

    it('uses the Designer band edges 479/480, 767/768 and 991/992', async () => {
      let width = 1200;
      const media = installMatchMedia(() => width);
      const sp = await loadWebflow();
      const fn = vi.fn();
      sp.webflow.on('breakpoint', fn);

      width = 992;
      media.fire();
      expect(fn).not.toHaveBeenCalled();

      width = 991;
      media.fire();
      expect(fn.mock.calls[0][0]).toEqual({ name: 'tablet', maxWidth: 991 });

      width = 768;
      media.fire();
      expect(fn).toHaveBeenCalledTimes(1);

      width = 767;
      media.fire();
      expect(fn.mock.calls[1][0]).toEqual({ name: 'mobile-landscape', maxWidth: 767 });

      width = 480;
      media.fire();
      expect(fn).toHaveBeenCalledTimes(2);

      width = 479;
      media.fire();
      expect(fn.mock.calls[2][0]).toEqual({ name: 'mobile', maxWidth: 479 });
    });

    it('the same breakpoint handler registered twice runs once', async () => {
      let width = 1200;
      const media = installMatchMedia(() => width);
      const sp = await loadWebflow();
      const fn = vi.fn();
      sp.webflow.on('breakpoint', fn);
      sp.webflow.on('breakpoint', fn);
      width = 800;
      media.fire();
      expect(fn).toHaveBeenCalledTimes(1);
    });

    it('unknown events return a no-op unsubscribe', async () => {
      let width = 1200;
      const media = installMatchMedia(() => width);
      const sp = await loadWebflow();
      const fn = vi.fn();
      const off = sp.webflow.on('nope', fn);
      expect(typeof off).toBe('function');
      width = 800;
      media.fire();
      expect(fn).not.toHaveBeenCalled();
      expect(() => off()).not.toThrow();
    });

    it('calling unsubscribe twice does not throw; other listeners stay active', async () => {
      let width = 1200;
      const media = installMatchMedia(() => width);
      const sp = await loadWebflow();
      const a = vi.fn();
      const b = vi.fn();
      const offA = sp.webflow.on('breakpoint', a);
      sp.webflow.on('breakpoint', b);
      width = 800;
      media.fire();
      expect(a).toHaveBeenCalledTimes(1);
      expect(b).toHaveBeenCalledTimes(1);
      offA();
      expect(() => offA()).not.toThrow();
      width = 500;
      media.fire();
      expect(a).toHaveBeenCalledTimes(1);
      expect(b).toHaveBeenCalledTimes(2);
    });

    it('treats a missing matchMedia as desktop; on and unsubscribe do not throw', async () => {
      const original = window.matchMedia;
      delete (window as any).matchMedia;
      try {
        const sp = await loadWebflow();
        const fn = vi.fn();
        let off: () => void = () => {};
        expect(() => {
          off = sp.webflow.on('breakpoint', fn);
        }).not.toThrow();
        expect(() => off()).not.toThrow();
        expect(fn).not.toHaveBeenCalled();
      } finally {
        window.matchMedia = original;
      }
    });

    it('treats a throwing matchMedia as desktop; on does not throw', async () => {
      const original = window.matchMedia;
      window.matchMedia = () => {
        throw new Error('matchMedia boom');
      };
      try {
        const sp = await loadWebflow();
        const fn = vi.fn();
        let off: () => void = () => {};
        expect(() => {
          off = sp.webflow.on('breakpoint', fn);
        }).not.toThrow();
        expect(() => off()).not.toThrow();
        expect(fn).not.toHaveBeenCalled();
      } finally {
        window.matchMedia = original;
      }
    });

    it('listener errors do not break other listeners', async () => {
      let width = 1200;
      const media = installMatchMedia(() => width);
      const sp = await loadWebflow();
      const boom = new Error('bp boom');
      const second = vi.fn();
      sp.webflow.on('breakpoint', () => {
        throw boom;
      });
      sp.webflow.on('breakpoint', second);
      width = 500;
      expect(() => media.fire()).not.toThrow();
      expect(sp.error).toHaveBeenCalledWith(boom);
      expect(second).toHaveBeenCalledTimes(1);
    });
  });

  describe('page()', () => {
    it('runs when data-wf-page matches', async () => {
      document.documentElement.setAttribute('data-wf-page', 'page-home');
      const sp = await loadWebflow();
      const fn = vi.fn();
      sp.webflow.page('page-home', fn);
      expect(fn).toHaveBeenCalledTimes(1);
    });

    it('does not run when data-wf-page does not match', async () => {
      document.documentElement.setAttribute('data-wf-page', 'page-home');
      const sp = await loadWebflow();
      const fn = vi.fn();
      sp.webflow.page('page-about', fn);
      expect(fn).not.toHaveBeenCalled();
    });

    it('falls back to body[data-wf-page] when html has none', async () => {
      document.body.setAttribute('data-wf-page', 'from-body');
      const sp = await loadWebflow();
      const fn = vi.fn();
      sp.webflow.page('from-body', fn);
      expect(fn).toHaveBeenCalledTimes(1);
    });

    it('treats a throwing data-wf-page read as an empty page id', async () => {
      const html = vi.spyOn(document.documentElement, 'getAttribute').mockImplementation(() => {
        throw new Error('html data-wf-page');
      });
      vi.spyOn(document.body, 'getAttribute').mockImplementation(() => {
        throw new Error('body data-wf-page');
      });
      const sp = await loadWebflow();
      const empty = vi.fn();
      const some = vi.fn();
      expect(() => sp.webflow.page('', empty)).not.toThrow();
      expect(empty).not.toHaveBeenCalled();
      expect(() => sp.webflow.page('SOME_ID', some)).not.toThrow();
      expect(some).not.toHaveBeenCalled();
      expect(html).toHaveBeenCalled();
    });

    it('ignores page("") without data-wf-page', async () => {
      const sp = await loadWebflow();
      const fn = vi.fn();
      expect(() => sp.webflow.page('', fn)).not.toThrow();
      expect(fn).not.toHaveBeenCalled();
    });

    it('ignores page("") with data-wf-page set', async () => {
      document.documentElement.setAttribute('data-wf-page', 'home');
      const sp = await loadWebflow();
      const fn = vi.fn();
      expect(() => sp.webflow.page('', fn)).not.toThrow();
      expect(fn).not.toHaveBeenCalled();
    });

    it('ignores page("   ") without data-wf-page', async () => {
      const sp = await loadWebflow();
      const fn = vi.fn();
      expect(() => sp.webflow.page('   ', fn)).not.toThrow();
      expect(fn).not.toHaveBeenCalled();
    });

    it('ignores page("   ") with data-wf-page set', async () => {
      document.documentElement.setAttribute('data-wf-page', 'home');
      const sp = await loadWebflow();
      const fn = vi.fn();
      expect(() => sp.webflow.page('   ', fn)).not.toThrow();
      expect(fn).not.toHaveBeenCalled();
    });

    it('does not claim a handler registered with an empty scope', async () => {
      document.documentElement.setAttribute('data-wf-page', 'home');
      const sp = await loadWebflow();
      const fn = vi.fn();
      sp.webflow.page('', fn);
      sp.webflow.page('   ', fn);
      expect(fn).not.toHaveBeenCalled();
      sp.webflow.page('home', fn);
      expect(fn).toHaveBeenCalledTimes(1);
    });

    it('rejects a non-string, non-RegExp scope including an object whose toString throws', async () => {
      document.documentElement.setAttribute('data-wf-page', 'home');
      const sp = await loadWebflow();
      const fn = vi.fn();
      const bad = {
        toString() {
          throw new Error('toString boom');
        },
      };
      expect(() => sp.webflow.page(bad as never, fn)).toThrow(
        /Invalid page scope: must be a string or RegExp/
      );
      expect(fn).not.toHaveBeenCalled();
      expect(sp.error).not.toHaveBeenCalled();
      sp.webflow.page('home', fn);
      expect(fn).toHaveBeenCalledTimes(1);
    });

    it('runs when the path matches exactly', async () => {
      restorePath = stubPathname('/about');
      const sp = await loadWebflow();
      const fn = vi.fn();
      sp.webflow.page('/about', fn);
      expect(fn).toHaveBeenCalledTimes(1);
    });

    it('does not run when the path does not match', async () => {
      restorePath = stubPathname('/about');
      const sp = await loadWebflow();
      const fn = vi.fn();
      sp.webflow.page('/blog', fn);
      expect(fn).not.toHaveBeenCalled();
    });

    it('treats a trailing * as a path prefix', async () => {
      restorePath = stubPathname('/blog/hello');
      const sp = await loadWebflow();
      const hit = vi.fn();
      const miss = vi.fn();
      sp.webflow.page('/blog/*', hit);
      sp.webflow.page('/shop/*', miss);
      expect(hit).toHaveBeenCalledTimes(1);
      expect(miss).not.toHaveBeenCalled();
    });

    it('matches a RegExp against the pathname', async () => {
      restorePath = stubPathname('/team/jane');
      const sp = await loadWebflow();
      const fn = vi.fn();
      sp.webflow.page(/^\/team\//, fn);
      expect(fn).toHaveBeenCalledTimes(1);
    });

    it('does not run when a RegExp does not match the pathname', async () => {
      restorePath = stubPathname('/team/jane');
      const sp = await loadWebflow();
      const fn = vi.fn();
      sp.webflow.page(/^\/shop\//, fn);
      expect(fn).not.toHaveBeenCalled();
    });

    it('a /g regex shared by two handlers both run once; lastIndex stays 0', async () => {
      restorePath = stubPathname('/blog/hello');
      const sp = await loadWebflow();
      const re = /\/blog\//g;
      const a = vi.fn();
      const b = vi.fn();
      sp.webflow.page(re, a);
      sp.webflow.page(re, b);
      expect(a).toHaveBeenCalledTimes(1);
      expect(b).toHaveBeenCalledTimes(1);
      expect(re.lastIndex).toBe(0);
    });

    it('a /g regex on a non-matching path runs neither; lastIndex stays 0', async () => {
      restorePath = stubPathname('/about');
      const sp = await loadWebflow();
      const re = /\/blog\//g;
      const a = vi.fn();
      const b = vi.fn();
      sp.webflow.page(re, a);
      sp.webflow.page(re, b);
      expect(a).not.toHaveBeenCalled();
      expect(b).not.toHaveBeenCalled();
      expect(re.lastIndex).toBe(0);
    });

    it('a /y regex shared by two handlers both run once; lastIndex stays 0', async () => {
      restorePath = stubPathname('/blog/hello');
      const sp = await loadWebflow();
      const re = /\/blog\//y;
      const a = vi.fn();
      const b = vi.fn();
      sp.webflow.page(re, a);
      sp.webflow.page(re, b);
      expect(a).toHaveBeenCalledTimes(1);
      expect(b).toHaveBeenCalledTimes(1);
      expect(re.lastIndex).toBe(0);
    });

    it('a /y regex on a non-matching path runs neither; lastIndex stays 0', async () => {
      restorePath = stubPathname('/about');
      const sp = await loadWebflow();
      const re = /\/blog\//y;
      const a = vi.fn();
      const b = vi.fn();
      sp.webflow.page(re, a);
      sp.webflow.page(re, b);
      expect(a).not.toHaveBeenCalled();
      expect(b).not.toHaveBeenCalled();
      expect(re.lastIndex).toBe(0);
    });

    it('does not treat a bare page id as a path', async () => {
      restorePath = stubPathname('/page-home');
      document.documentElement.setAttribute('data-wf-page', 'other');
      const sp = await loadWebflow();
      const fn = vi.fn();
      sp.webflow.page('page-home', fn);
      expect(fn).not.toHaveBeenCalled();
    });

    it('the same handler registered twice runs once', async () => {
      document.documentElement.setAttribute('data-wf-page', 'home');
      const sp = await loadWebflow();
      const fn = vi.fn();
      sp.webflow.page('home', fn);
      sp.webflow.page('home', fn);
      expect(fn).toHaveBeenCalledTimes(1);
    });

    it('the same key registered twice runs once', async () => {
      document.documentElement.setAttribute('data-wf-page', 'home');
      const sp = await loadWebflow();
      const a = vi.fn();
      const b = vi.fn();
      sp.webflow.page('home', a, 'once');
      sp.webflow.page('home', b, 'once');
      expect(a).toHaveBeenCalledTimes(1);
      expect(b).not.toHaveBeenCalled();
    });

    it('still claims a handler when the page does not match (never twice later)', async () => {
      document.documentElement.setAttribute('data-wf-page', 'home');
      const sp = await loadWebflow();
      const fn = vi.fn();
      sp.webflow.page('other', fn);
      document.documentElement.setAttribute('data-wf-page', 'other');
      sp.webflow.page('other', fn);
      expect(fn).not.toHaveBeenCalled();
    });
  });

  describe('waitFor()', () => {
    it('calls fn once when .late appears 50 ms later; a second .late is ignored', async () => {
      const sp = await loadWebflow();
      const fn = vi.fn();
      sp.webflow.waitFor('.late', fn);
      expect(fn).not.toHaveBeenCalled();
      const first = document.createElement('div');
      first.className = 'late';
      await new Promise((resolve) => {
        setTimeout(() => {
          document.body.appendChild(first);
          resolve(undefined);
        }, 50);
      });
      await vi.waitFor(() => {
        expect(fn).toHaveBeenCalledTimes(1);
      });
      expect(fn).toHaveBeenCalledWith(first);
      const second = document.createElement('div');
      second.className = 'late';
      document.body.appendChild(second);
      await new Promise((resolve) => setTimeout(resolve, 30));
      expect(fn).toHaveBeenCalledTimes(1);
      expect(fn).toHaveBeenCalledWith(first);
    });

    it('timeout elapses without match: fn not called, observer disconnected', async () => {
      const sp = await loadWebflow();
      vi.useFakeTimers();
      const disconnect = vi.spyOn(MutationObserver.prototype, 'disconnect');
      const fn = vi.fn();
      sp.webflow.waitFor('.never-here', fn, { timeout: 25 });
      expect(fn).not.toHaveBeenCalled();
      expect(disconnect).not.toHaveBeenCalled();
      vi.advanceTimersByTime(25);
      expect(fn).not.toHaveBeenCalled();
      expect(disconnect).toHaveBeenCalled();
    });

    it('invalid selector goes to sp.error and does not throw', async () => {
      const sp = await loadWebflow();
      const fn = vi.fn();
      expect(() => sp.webflow.waitFor('[', fn)).not.toThrow();
      expect(fn).not.toHaveBeenCalled();
      expect(sp.error).toHaveBeenCalled();
    });

    it('runs immediately when the element is already present', async () => {
      const el = document.createElement('div');
      el.className = 'ready-now';
      document.body.appendChild(el);
      const sp = await loadWebflow();
      const fn = vi.fn();
      sp.webflow.waitFor('.ready-now', fn);
      expect(fn).toHaveBeenCalledTimes(1);
      expect(fn).toHaveBeenCalledWith(el);
    });

    it('the same handler or key registered twice runs once', async () => {
      const el = document.createElement('div');
      el.className = 'once';
      document.body.appendChild(el);
      const sp = await loadWebflow();
      const a = vi.fn();
      const b = vi.fn();
      sp.webflow.waitFor('.once', a);
      sp.webflow.waitFor('.once', a);
      sp.webflow.waitFor('.once', b, 'hero');
      sp.webflow.waitFor('.missing', vi.fn(), 'hero');
      expect(a).toHaveBeenCalledTimes(1);
      expect(b).toHaveBeenCalledTimes(1);
    });
  });

  describe('Finsweet bridge', () => {
    function installWebflowIx() {
      const destroy = vi.fn();
      const ready = vi.fn();
      const init = vi.fn();
      (window as any).Webflow = {
        destroy,
        ready,
        require: (name: string) => (name === 'ix2' ? { init } : null),
      };
      return { destroy, ready, init };
    }

    it('v2 FinsweetAttributes list afterRender calls reinit once and emits render', async () => {
      const queue: any[] = [];
      (window as any).FinsweetAttributes = queue;
      const ix = installWebflowIx();
      const sp = await loadWebflow();
      expect(queue).toHaveLength(1);
      expect(queue[0][0]).toBe('list');
      const hooks: Record<string, Function> = {};
      const listInstance = {
        addHook: vi.fn((name: string, fn: Function) => {
          hooks[name] = fn;
        }),
      };
      queue[0][1]([listInstance]);
      expect(listInstance.addHook).toHaveBeenCalledWith('afterRender', expect.any(Function));
      const render = vi.fn();
      sp.webflow.on('render', render);
      hooks.afterRender();
      expect(ix.destroy).toHaveBeenCalledTimes(1);
      expect(ix.ready).toHaveBeenCalledTimes(1);
      expect(ix.init).toHaveBeenCalledTimes(1);
      expect(render).toHaveBeenCalledTimes(1);
      expect(render).toHaveBeenCalledWith({ source: 'finsweet' });
    });

    it('v1 fsAttributes cmsload renderitems calls reinit once and emits render', async () => {
      const queue: any[] = [];
      (window as any).fsAttributes = queue;
      const ix = installWebflowIx();
      const sp = await loadWebflow();
      expect(queue).toHaveLength(1);
      expect(queue[0][0]).toBe('cmsload');
      const events: Record<string, Function> = {};
      const listInstance = {
        on: vi.fn((name: string, fn: Function) => {
          events[name] = fn;
        }),
      };
      queue[0][1]([listInstance]);
      expect(listInstance.on).toHaveBeenCalledWith('renderitems', expect.any(Function));
      const render = vi.fn();
      sp.webflow.on('render', render);
      events.renderitems();
      expect(ix.destroy).toHaveBeenCalledTimes(1);
      expect(ix.ready).toHaveBeenCalledTimes(1);
      expect(ix.init).toHaveBeenCalledTimes(1);
      expect(render).toHaveBeenCalledTimes(1);
      expect(render).toHaveBeenCalledWith({ source: 'finsweet' });
    });

    it('does nothing when Finsweet globals are absent', async () => {
      const add = vi.spyOn(document, 'addEventListener');
      const winAdd = vi.spyOn(window, 'addEventListener');
      const observe = vi.spyOn(MutationObserver.prototype, 'observe');
      const sp = await loadWebflow();
      expect(sp.error).not.toHaveBeenCalled();
      expect((window as any).FinsweetAttributes).toBeUndefined();
      expect((window as any).fsAttributes).toBeUndefined();
      expect(observe).not.toHaveBeenCalled();
      expect(add).not.toHaveBeenCalled();
      expect(winAdd).not.toHaveBeenCalled();
    });
  });

  describe('never twice (script injected twice)', () => {
    it('keeps the first API object and does not re-run existing handlers', async () => {
      (window as any).Webflow = { push: (fn: () => void) => fn() };
      const sp = await loadWebflow();
      const fn = vi.fn();
      sp.webflow.ready(fn);
      expect(fn).toHaveBeenCalledTimes(1);
      const first = sp.webflow;
      vi.resetModules();
      (window as any).stagepass = sp;
      (globalThis as any).stagepass = sp;
      (window as any).sp = sp;
      (globalThis as any).sp = sp;
      await import('../index.ts');
      expect(sp.webflow).toBe(first);
      sp.webflow.ready(fn);
      expect(fn).toHaveBeenCalledTimes(1);
    });
  });

  describe('registration', () => {
    it('registers via public API without reading sp.vars', async () => {
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
      const sp = await loadWebflow();
      expect(typeof sp.webflow.ready).toBe('function');
      expect(typeof sp.webflow.reinit).toBe('function');
      expect(typeof sp.webflow.page).toBe('function');
      expect(typeof sp.webflow.waitFor).toBe('function');
      expect(typeof sp.webflow.on).toBe('function');
      expect(warn).not.toHaveBeenCalledWith(
        '[Stagepass] Core loader should be loaded before the webflow module.'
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
        '[Stagepass] Core loader should be loaded before the webflow module.'
      );
      expect(typeof (window as any).stagepass.webflow.ready).toBe('function');
      warn.mockRestore();
    });

    it('registers through sp.use when present', async () => {
      const use = vi.fn((_n: string, _v: string, factory: (api: any) => void) => {
        const api = (window as any).stagepass;
        factory(api);
        return true;
      });
      const sp = mockLoader({ use });
      await loadWebflow(sp);
      expect(use).toHaveBeenCalledWith('webflow', '2.0.0', expect.any(Function));
    });

    it('does not warn when only sp.env is present (no sp.use)', async () => {
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
      const sp: any = { env: () => 'production' };
      await loadWebflow(sp);
      expect(warn).not.toHaveBeenCalledWith(
        '[Stagepass] Core loader should be loaded before the webflow module.'
      );
      expect(typeof sp.webflow.ready).toBe('function');
      warn.mockRestore();
    });

    it('does not warn when only sp.use is present (no sp.env)', async () => {
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
      const sp: any = {
        use: (_name: string, _version: string, factory: (api: any) => void) => {
          factory(sp);
          return true;
        },
      };
      await loadWebflow(sp);
      expect(warn).not.toHaveBeenCalledWith(
        '[Stagepass] Core loader should be loaded before the webflow module.'
      );
      expect(typeof sp.webflow.ready).toBe('function');
      warn.mockRestore();
    });

    it('finds the loader when only window.sp is set', async () => {
      const sp = mockLoader();
      vi.resetModules();
      delete (window as any).stagepass;
      delete (globalThis as any).stagepass;
      delete (window as any).sp;
      delete (globalThis as any).sp;
      (window as any).sp = sp;
      await import('../index.ts');
      expect(typeof sp.webflow.ready).toBe('function');
      expect((window as any).stagepass).toBe(sp);
      expect((window as any).sp).toBe(sp);
    });

    it('finds the loader when only window.stagepass is set', async () => {
      const sp = mockLoader();
      vi.resetModules();
      delete (window as any).stagepass;
      delete (globalThis as any).stagepass;
      delete (window as any).sp;
      delete (globalThis as any).sp;
      (window as any).stagepass = sp;
      await import('../index.ts');
      expect(typeof sp.webflow.ready).toBe('function');
      expect((window as any).stagepass).toBe(sp);
      expect((window as any).sp).toBe(sp);
    });
  });
});
