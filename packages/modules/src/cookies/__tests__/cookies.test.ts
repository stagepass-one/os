import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

describe('Cookies Module', () => {
  beforeAll(async () => {
    const stagepassObj: any = {
      env: () => 'local',
      is: (n: string) => n === 'local',
      log: vi.fn(),
      warn: vi.fn(),
      error: vi.fn(),
      use: (_name: string, _version: string, factory: (api: any) => void) => {
        factory(stagepassObj);
        return true;
      },
    };
    Object.defineProperty(stagepassObj, 'vars', {
      configurable: true,
      get() {
        throw new Error('sp.vars must not be read by modules');
      },
    });
    (window as any).stagepass = stagepassObj;
    (globalThis as any).stagepass = stagepassObj;
    await import('../index.ts');
  });

  beforeEach(() => {
    const all = document.cookie ? document.cookie.split('; ') : [];
    for (const row of all) {
      const idx = row.indexOf('=');
      const name = idx >= 0 ? row.substring(0, idx) : row;
      document.cookie = `${name}=; Max-Age=0; Path=/`;
    }
    const sp = (window as any).stagepass;
    if (sp.consent) sp.consent.set(() => true);
  });

  it('bakes and eats a simple cookie', () => {
    const cookies = (window as any).stagepass.cookies;
    cookies.bake('session', 'abc123', { path: '/' });
    expect(cookies.eat('session')).toBe('abc123');
  });

  it('exposes singular cookie alias', () => {
    const sp = (window as any).stagepass;
    expect(sp.cookie).toBe(sp.cookies);
  });

  it('supports JSON cookies', () => {
    const cookies = (window as any).stagepass.cookies;
    cookies.bake('profile', { role: 'editor', id: 7 }, { json: true, path: '/' });
    expect(cookies.eat('profile', { json: true })).toEqual({ role: 'editor', id: 7 });
  });

  it('has() reports cookie existence', () => {
    const cookies = (window as any).stagepass.cookies;
    expect(cookies.has('missing')).toBe(false);
    cookies.bake('flag', 'on', { path: '/' });
    expect(cookies.has('flag')).toBe(true);
  });

  it('throw() removes a cookie', () => {
    const cookies = (window as any).stagepass.cookies;
    cookies.bake('token', 'value', { path: '/' });
    expect(cookies.eat('token')).toBe('value');
    cookies.throw('token', { path: '/' });
    expect(cookies.eat('token')).toBeNull();
  });

  it('list() returns all cookies as key/value map', () => {
    const cookies = (window as any).stagepass.cookies;
    cookies.bake('a', '1', { path: '/' });
    cookies.bake('b', '2', { path: '/' });
    const all = cookies.list();
    expect(all.a).toBe('1');
    expect(all.b).toBe('2');
  });

  it('jar() and crumbs() track known cookies', () => {
    const cookies = (window as any).stagepass.cookies;
    cookies.bake('pref_theme', 'dark', { path: '/' });
    cookies.bake('pref_lang', 'en', { path: '/' });
    cookies.bake('other', 'x', { path: '/' });
    expect(cookies.jar()).toMatchObject({
      pref_theme: 'dark',
      pref_lang: 'en',
      other: 'x',
    });
    expect(cookies.crumbs('pref_').sort()).toEqual(['pref_lang', 'pref_theme']);
  });

  it('throwAll({ category }) deletes by category', () => {
    const cookies = (window as any).stagepass.cookies;
    cookies.bake('a', '1', { path: '/', category: 'analytics' });
    cookies.bake('b', '2', { path: '/', category: 'necessary' });
    cookies.throwAll({ category: 'analytics' });
    expect(cookies.eat('a')).toBeNull();
    expect(cookies.eat('b')).toBe('2');
  });

  it('queues categorized bake when consent rejects, then flushes on update', () => {
    const sp = (window as any).stagepass;
    const cookies = sp.cookies;
    sp.consent.set((category: string) => category !== 'marketing');
    cookies.bake('m', 'queued', { path: '/', category: 'marketing' });
    expect(cookies.eat('m')).toBeNull();
    expect(cookies.jar().m).toBe('queued');
    expect(sp.consent.allows('marketing')).toBe(false);

    sp.consent.set(() => true);
    sp.consent.update();
    expect(cookies.eat('m')).toBe('queued');
  });

  it('rejects path/domain values that contain semicolons', () => {
    const cookies = (window as any).stagepass.cookies;
    expect(() => cookies.bake('x', '1', { path: '/; Domain=evil.com' })).toThrow(
      /Invalid cookie path/
    );
    expect(() => cookies.bake('x', '1', { domain: 'evil.com; Secure' })).toThrow(
      /Invalid cookie domain/
    );
  });

  it('SameSite=None without Secure warns via console.warn when sp.warn is missing and still sets Secure', () => {
    const sp = (window as any).stagepass;
    const cookies = sp.cookies;
    const prevWarn = sp.warn;
    delete sp.warn;
    const consoleWarn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const cookieWrites: string[] = [];
    const desc = Object.getOwnPropertyDescriptor(Document.prototype, 'cookie');
    const origSet = desc?.set;
    Object.defineProperty(document, 'cookie', {
      configurable: true,
      get: () => (desc?.get ? desc.get.call(document) : ''),
      set: (value: string) => {
        cookieWrites.push(String(value));
        if (origSet) origSet.call(document, value);
      },
    });

    try {
      cookies.bake('ssn', '1', { path: '/', sameSite: 'None' });
      expect(consoleWarn).toHaveBeenCalledWith(
        'SameSite=None requires Secure=true. Enforcing Secure for cookie write.'
      );
      expect(cookieWrites.some((w) => /(?:^|;\s*)Secure(?:;|$)/.test(w))).toBe(true);
    } finally {
      consoleWarn.mockRestore();
      sp.warn = prevWarn;
      if (desc) Object.defineProperty(document, 'cookie', desc);
    }
  });

  it('rejects unencoded values that contain semicolons', () => {
    const cookies = (window as any).stagepass.cookies;
    expect(() => cookies.bake('x', 'a;b', { encode: false, path: '/' })).toThrow(
      /Invalid cookie value/
    );
  });

  it('on(bake|throw) fires after successful write/delete and supports unsubscribe', () => {
    const cookies = (window as any).stagepass.cookies;
    const baked: unknown[] = [];
    const thrown: unknown[] = [];
    const offBake = cookies.on('bake', (p: unknown) => baked.push(p));
    const offThrow = cookies.on('throw', (p: unknown) => thrown.push(p));

    cookies.bake('ev', '1', { path: '/', category: 'analytics' });
    expect(baked).toEqual([{ name: 'ev', category: 'analytics' }]);
    cookies.throw('ev', { path: '/' });
    expect(thrown).toEqual([{ name: 'ev', category: 'analytics' }]);

    offBake();
    offThrow();
    cookies.bake('ev2', '2', { path: '/' });
    cookies.throw('ev2', { path: '/' });
    expect(baked).toHaveLength(1);
    expect(thrown).toHaveLength(1);
  });

  it('on(bake) fires for queued bake only after consent.update flushes', () => {
    const sp = (window as any).stagepass;
    const cookies = sp.cookies;
    const baked: unknown[] = [];
    cookies.on('bake', (p: unknown) => baked.push(p));
    sp.consent.set((category: string) => category !== 'marketing');
    cookies.bake('m', 'queued', { path: '/', category: 'marketing' });
    expect(baked).toEqual([]);
    sp.consent.set(() => true);
    sp.consent.update();
    expect(baked).toEqual([{ name: 'm', category: 'marketing' }]);
  });

  it('on(throw) fires per cookie for throwAll', () => {
    const cookies = (window as any).stagepass.cookies;
    const thrown: string[] = [];
    cookies.on('throw', (p: { name: string }) => thrown.push(p.name));
    cookies.bake('a', '1', { path: '/', category: 'analytics' });
    cookies.bake('b', '2', { path: '/', category: 'analytics' });
    cookies.throwAll({ category: 'analytics' });
    expect(thrown.sort()).toEqual(['a', 'b']);
  });

  it('listener errors do not break bake/throw', () => {
    const cookies = (window as any).stagepass.cookies;
    cookies.on('bake', () => {
      throw new Error('listener boom');
    });
    cookies.on('throw', () => {
      throw new Error('listener boom');
    });
    expect(() => cookies.bake('ok', '1', { path: '/' })).not.toThrow();
    expect(cookies.eat('ok')).toBe('1');
    expect(() => cookies.throw('ok', { path: '/' })).not.toThrow();
    expect(cookies.eat('ok')).toBeNull();
  });

  it('unknown events return a no-op unsubscribe', () => {
    const cookies = (window as any).stagepass.cookies;
    const fn = vi.fn();
    const off = cookies.on('nope', fn);
    expect(typeof off).toBe('function');
    cookies.bake('ev3', '1', { path: '/' });
    cookies.throw('ev3', { path: '/' });
    expect(fn).not.toHaveBeenCalled();
    expect(() => off()).not.toThrow();
  });

  it('the same bake handler registered twice runs once', () => {
    const cookies = (window as any).stagepass.cookies;
    const fn = vi.fn();
    cookies.on('bake', fn);
    cookies.on('bake', fn);
    cookies.bake('once', '1', { path: '/' });
    expect(fn).toHaveBeenCalledTimes(1);
  });

  it('on(bake) does not fire when bake throws', () => {
    const cookies = (window as any).stagepass.cookies;
    const baked: unknown[] = [];
    cookies.on('bake', (p: unknown) => baked.push(p));
    expect(() => cookies.bake('', '1', { path: '/' })).toThrow(/Invalid cookie name/);
    expect(baked).toEqual([]);
  });

  it('sp.cookie.on is the same subscribe API', () => {
    const sp = (window as any).stagepass;
    expect(sp.cookie.on).toBe(sp.cookies.on);
    const baked: unknown[] = [];
    const off = sp.cookie.on('bake', (p: unknown) => baked.push(p));
    sp.cookies.bake('alias', '1', { path: '/' });
    expect(baked).toEqual([{ name: 'alias' }]);
    off();
  });
});

describe('Cookies Module without loader', () => {
  it('warns and still attaches cookies API (2.0.0 compatible)', async () => {
    vi.resetModules();
    delete (window as any).stagepass;
    delete (globalThis as any).stagepass;
    delete (window as any).sp;
    delete (globalThis as any).sp;
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    await import('../index.ts');
    expect(warn).toHaveBeenCalled();
    expect(typeof (window as any).stagepass.cookies.bake).toBe('function');
    expect((window as any).stagepass.cookie).toBe((window as any).stagepass.cookies);
    warn.mockRestore();
  });
});

describe('Cookies mutation survivors (secure ternary / hasLoaderApi)', () => {
  const missingLoaderWarn =
    '[Stagepass] Core loader should be loaded before the cookies module.';

  function captureCookieWrites(run: () => void): string[] {
    const cookieWrites: string[] = [];
    const desc = Object.getOwnPropertyDescriptor(Document.prototype, 'cookie');
    const origSet = desc?.set;
    Object.defineProperty(document, 'cookie', {
      configurable: true,
      get: () => (desc?.get ? desc.get.call(document) : ''),
      set: (value: string) => {
        cookieWrites.push(String(value));
        if (origSet) origSet.call(document, value);
      },
    });
    try {
      run();
    } finally {
      if (desc) Object.defineProperty(document, 'cookie', desc);
    }
    return cookieWrites;
  }

  function withProtocol(protocol: 'http:' | 'https:', run: () => void): void {
    const original = window.location;
    Object.defineProperty(window, 'location', {
      configurable: true,
      value: {
        protocol,
        href: `${protocol}//example.com/`,
        hostname: 'example.com',
        host: 'example.com',
        pathname: '/',
        search: '',
        hash: '',
      },
    });
    try {
      run();
    } finally {
      Object.defineProperty(window, 'location', {
        configurable: true,
        value: original,
      });
    }
  }

  it('honours secure:false on https (no Secure) and secure:true on http (Secure)', async () => {
    vi.resetModules();
    const stagepassObj: any = {
      env: () => 'local',
      is: (n: string) => n === 'local',
      log: vi.fn(),
      warn: vi.fn(),
      error: vi.fn(),
      use: (_name: string, _version: string, factory: (api: any) => void) => {
        factory(stagepassObj);
        return true;
      },
    };
    Object.defineProperty(stagepassObj, 'vars', {
      configurable: true,
      get() {
        throw new Error('sp.vars must not be read by modules');
      },
    });
    (window as any).stagepass = stagepassObj;
    (globalThis as any).stagepass = stagepassObj;
    await import('../index.ts');
    const cookies = stagepassObj.cookies;

    withProtocol('https:', () => {
      const writes = captureCookieWrites(() => {
        cookies.bake('plain', '1', { path: '/', secure: false, sameSite: 'Lax' });
      });
      expect(writes.length).toBeGreaterThan(0);
      expect(writes.some((w) => /(?:^|;\s*)Secure(?:;|$)/.test(w))).toBe(false);
    });

    withProtocol('http:', () => {
      const writes = captureCookieWrites(() => {
        cookies.bake('forced', '1', { path: '/', secure: true, sameSite: 'Lax' });
      });
      expect(writes.length).toBeGreaterThan(0);
      expect(writes.some((w) => /(?:^|;\s*)Secure(?:;|$)/.test(w))).toBe(true);
    });
  });

  it('treats env-only loader as present: no missing-loader warn, bake registered', async () => {
    vi.resetModules();
    delete (window as any).stagepass;
    delete (globalThis as any).stagepass;
    delete (window as any).sp;
    delete (globalThis as any).sp;

    const stagepassObj: any = {
      env: () => 'production',
      log: vi.fn(),
      warn: vi.fn(),
      error: vi.fn(),
    };
    Object.defineProperty(stagepassObj, 'vars', {
      configurable: true,
      get() {
        throw new Error('sp.vars must not be read by modules');
      },
    });
    (window as any).stagepass = stagepassObj;
    (globalThis as any).stagepass = stagepassObj;

    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    await import('../index.ts');
    expect(warn).not.toHaveBeenCalledWith(missingLoaderWarn);
    expect(typeof stagepassObj.cookies?.bake).toBe('function');
    warn.mockRestore();
  });

  /**
   * Lookup chain: `(window as any).stagepass || (globalThis as any).stagepass ||
   * (window as any).sp || (globalThis as any).sp`.
   * Mutating the first `||` to `&&` is equivalent in Vitest/jsdom because
   * `window === globalThis`, so window.stagepass and globalThis.stagepass are
   * the same binding and cannot be separated without replacing `window`.
   */
  it('cannot separate window.stagepass from globalThis.stagepass (jsdom window === globalThis)', () => {
    expect(window).toBe(globalThis);
  });

  it('attaches cookies when the loader is only on window.sp (stagepass unset)', async () => {
    vi.resetModules();
    delete (window as any).stagepass;
    delete (globalThis as any).stagepass;
    delete (window as any).sp;
    delete (globalThis as any).sp;

    const stagepassObj: any = {
      env: () => 'production',
      log: vi.fn(),
      warn: vi.fn(),
      error: vi.fn(),
      use: (_name: string, _version: string, factory: (api: any) => void) => {
        factory(stagepassObj);
        return true;
      },
    };
    Object.defineProperty(stagepassObj, 'vars', {
      configurable: true,
      get() {
        throw new Error('sp.vars must not be read by modules');
      },
    });
    (window as any).sp = stagepassObj;

    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    await import('../index.ts');
    expect(warn).not.toHaveBeenCalledWith(missingLoaderWarn);
    expect(typeof stagepassObj.cookies?.bake).toBe('function');
    warn.mockRestore();
  });

  it('treats use-only loader as present: no missing-loader warn, bake registered', async () => {
    vi.resetModules();
    delete (window as any).stagepass;
    delete (globalThis as any).stagepass;
    delete (window as any).sp;
    delete (globalThis as any).sp;

    const stagepassObj: any = {
      log: vi.fn(),
      warn: vi.fn(),
      error: vi.fn(),
      use: (_name: string, _version: string, factory: (api: any) => void) => {
        factory(stagepassObj);
        return true;
      },
    };
    Object.defineProperty(stagepassObj, 'vars', {
      configurable: true,
      get() {
        throw new Error('sp.vars must not be read by modules');
      },
    });
    (window as any).stagepass = stagepassObj;
    (globalThis as any).stagepass = stagepassObj;

    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    await import('../index.ts');
    expect(warn).not.toHaveBeenCalledWith(missingLoaderWarn);
    expect(typeof stagepassObj.cookies?.bake).toBe('function');
    warn.mockRestore();
  });
});
