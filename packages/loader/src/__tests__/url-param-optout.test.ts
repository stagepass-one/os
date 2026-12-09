import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createSession, parseSession, serializeSession, SESSION_KEY } from '../session.js';

/**
 * #33: data-stagepass-disable-url-param / window.stagepassDisableUrlParam
 * and sp.connect / sp.disconnect. Dynamic import so each case controls
 * location, storage and the pre-loader JS option before the IIFE runs.
 */

const logs: unknown[][] = [];
const warns: unknown[][] = [];

function startSession(domain: string) {
  localStorage.setItem(SESSION_KEY, serializeSession(createSession(domain)));
}

function setLocation(overrides: Record<string, unknown> = {}) {
  const reload = vi.fn();
  vi.stubGlobal('location', {
    hostname: 'www.example.com',
    href: 'https://www.example.com/',
    origin: 'https://www.example.com',
    search: '',
    pathname: '/',
    hash: '',
    reload,
    ...overrides,
  });
  return { reload };
}

async function boot() {
  vi.resetModules();
  await import('../index.js');
}

function loaderTag(attrs: Record<string, string> = {}) {
  const s = document.createElement('script');
  s.src = 'https://cdn.jsdelivr.net/npm/@stagepass/loader@2/dist/loader.min.js';
  for (const [k, v] of Object.entries(attrs)) s.setAttribute(k, v);
  return s;
}

async function bootAs(el: HTMLScriptElement) {
  document.head.appendChild(el);
  Object.defineProperty(document, 'currentScript', { configurable: true, get: () => el });
  try {
    await boot();
  } finally {
    delete (document as unknown as { currentScript?: unknown }).currentScript;
  }
}

function sp() {
  return (window as unknown as { sp: any }).sp;
}

function joined(calls: unknown[][]) {
  return calls.map((args) => args.map(String).join(' ')).join('\n');
}

function output() {
  return joined(logs) + '\n' + joined(warns);
}

describe('URL param opt-out and console sessions (#33)', () => {
  beforeEach(() => {
    logs.length = 0;
    warns.length = 0;
    localStorage.clear();
    sessionStorage.clear();
    document.head.innerHTML = '';
    document.body.innerHTML = '';
    delete (window as unknown as { stagepass?: unknown }).stagepass;
    delete (window as unknown as { sp?: unknown }).sp;
    delete (window as unknown as { stagepassDisableUrlParam?: unknown }).stagepassDisableUrlParam;
    delete (window as unknown as { stagepassFlagBase?: unknown }).stagepassFlagBase;
    setLocation();
    vi.spyOn(history, 'replaceState').mockImplementation(() => {});
    vi.spyOn(console, 'log').mockImplementation((...args) => {
      logs.push(args);
    });
    vi.spyOn(console, 'warn').mockImplementation((...args) => {
      warns.push(args);
    });
    vi.spyOn(console, 'error').mockImplementation(() => {});
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    delete (window as unknown as { stagepassDisableUrlParam?: unknown }).stagepassDisableUrlParam;
  });

  it('starts a session from ?stagepass= by default', async () => {
    const { reload } = setLocation({
      search: '?stagepass=foo.sp',
      href: 'https://www.example.com/?stagepass=foo.sp',
    });
    await boot();
    expect(parseSession(localStorage.getItem(SESSION_KEY))?.domain).toBe('foo.sp');
    expect(sp().vars.domain).toBe('foo.sp');
    expect(sp().env()).toBe('local');
    expect(joined(logs)).toMatch(/connected to: foo\.sp/);
    expect(reload).not.toHaveBeenCalled();
  });

  it('data-stagepass-disable-url-param="true" ignores ?stagepass=<domain> and debug', async () => {
    for (const value of ['leak-me.sp', 'debug']) {
      logs.length = 0;
      warns.length = 0;
      localStorage.clear();
      delete (window as unknown as { stagepass?: unknown }).stagepass;
      delete (window as unknown as { sp?: unknown }).sp;
      document.head.innerHTML = '';
      setLocation({
        search: `?stagepass=${value}`,
        href: `https://www.example.com/?stagepass=${value}`,
        pathname: '/',
        hash: '',
      });
      await bootAs(loaderTag({ 'data-stagepass-disable-url-param': 'true' }));
      expect(localStorage.getItem(SESSION_KEY), value).toBeNull();
      expect(sp().vars.domain).toBe('www.example.com');
      expect(sp().env()).toBe('production');
      expect(output()).not.toContain(value);
      expect(joined(logs)).not.toMatch(/connected to|debug mode/);
    }
  });

  it('window.stagepassDisableUrlParam === true ignores ?stagepass=<domain>', async () => {
    setLocation({
      search: '?stagepass=leak-me.sp',
      href: 'https://www.example.com/?stagepass=leak-me.sp',
    });
    (window as unknown as { stagepassDisableUrlParam: boolean }).stagepassDisableUrlParam = true;
    await boot();
    expect(localStorage.getItem(SESSION_KEY)).toBeNull();
    expect(sp().vars.domain).toBe('www.example.com');
    expect(output()).not.toContain('leak-me.sp');
  });

  it.each(['false', 'TRUE', '1', '', 'yes'])(
    'data-stagepass-disable-url-param=%j does not disable',
    async (value) => {
      setLocation({
        search: '?stagepass=foo.sp',
        href: 'https://www.example.com/?stagepass=foo.sp',
      });
      await bootAs(loaderTag({ 'data-stagepass-disable-url-param': value }));
      expect(parseSession(localStorage.getItem(SESSION_KEY))?.domain).toBe('foo.sp');
      expect(sp().vars.domain).toBe('foo.sp');
    }
  );

  it.each([false, 'true', 1, '1', undefined])(
    'window.stagepassDisableUrlParam = %j does not disable',
    async (value) => {
      setLocation({
        search: '?stagepass=foo.sp',
        href: 'https://www.example.com/?stagepass=foo.sp',
      });
      (window as unknown as { stagepassDisableUrlParam: unknown }).stagepassDisableUrlParam = value;
      await boot();
      expect(parseSession(localStorage.getItem(SESSION_KEY))?.domain).toBe('foo.sp');
    }
  );

  it('strictest wins: attribute disables even when the JS option is false', async () => {
    setLocation({
      search: '?stagepass=foo.sp',
      href: 'https://www.example.com/?stagepass=foo.sp',
    });
    (window as unknown as { stagepassDisableUrlParam: boolean }).stagepassDisableUrlParam = false;
    await bootAs(loaderTag({ 'data-stagepass-disable-url-param': 'true' }));
    expect(localStorage.getItem(SESSION_KEY)).toBeNull();
    expect(sp().vars.domain).toBe('www.example.com');
  });

  it('strictest wins: JS option disables even when the attribute is false', async () => {
    setLocation({
      search: '?stagepass=foo.sp',
      href: 'https://www.example.com/?stagepass=foo.sp',
    });
    (window as unknown as { stagepassDisableUrlParam: boolean }).stagepassDisableUrlParam = true;
    await bootAs(loaderTag({ 'data-stagepass-disable-url-param': 'false' }));
    expect(localStorage.getItem(SESSION_KEY)).toBeNull();
    expect(sp().vars.domain).toBe('www.example.com');
  });

  it('still strips ?stagepass= from the URL when disabled', async () => {
    setLocation({
      search: '?stagepass=leak-me.sp&keep=1',
      href: 'https://www.example.com/docs?stagepass=leak-me.sp&keep=1',
      pathname: '/docs',
      hash: '#top',
    });
    const replace = vi.spyOn(history, 'replaceState').mockImplementation(() => {});
    (window as unknown as { stagepassDisableUrlParam: boolean }).stagepassDisableUrlParam = true;
    await boot();
    expect(String(replace.mock.calls[0][2])).toBe('/docs?keep=1#top');
    expect(localStorage.getItem(SESSION_KEY)).toBeNull();
  });

  it('does not throw when history.replaceState fails while stripping the URL param', async () => {
    setLocation({
      search: '?stagepass=leak-me.sp&keep=1',
      href: 'https://www.example.com/docs?stagepass=leak-me.sp&keep=1',
      pathname: '/docs',
      hash: '#top',
    });
    vi.spyOn(history, 'replaceState').mockImplementation(() => {
      throw new Error('History cannot be mutated');
    });
    (window as unknown as { stagepassDisableUrlParam: boolean }).stagepassDisableUrlParam = true;
    await expect(boot()).resolves.toBeUndefined();
    expect(localStorage.getItem(SESSION_KEY)).toBeNull();
    expect(sp().vars.domain).toBe('www.example.com');
  });

  it.each(['off', '0', 'false'])(
    '?stagepass=%s still ends a session when the URL parameter is disabled',
    async (flag) => {
      startSession('foo.sp');
      setLocation({
        search: `?stagepass=${flag}`,
        href: `https://www.example.com/?stagepass=${flag}`,
      });
      await bootAs(loaderTag({ 'data-stagepass-disable-url-param': 'true' }));
      expect(localStorage.getItem(SESSION_KEY)).toBeNull();
      expect(sp().vars.domain).toBe('www.example.com');
      expect(sp().env()).toBe('production');
      expect(joined(logs)).toMatch(/disconnected/);
    }
  );

  it('does not change an existing session when a start value is ignored', async () => {
    startSession('keep.sp');
    setLocation({
      search: '?stagepass=other.sp',
      href: 'https://www.example.com/?stagepass=other.sp',
    });
    await bootAs(loaderTag({ 'data-stagepass-disable-url-param': 'true' }));
    expect(parseSession(localStorage.getItem(SESSION_KEY))?.domain).toBe('keep.sp');
    expect(sp().vars.domain).toBe('keep.sp');
    expect(output()).not.toContain('other.sp');
  });

  it('connect starts a valid session and reloads', async () => {
    const { reload } = setLocation();
    await boot();
    expect(sp().connect('foo.sp')).toBe(true);
    expect(parseSession(localStorage.getItem(SESSION_KEY))?.domain).toBe('foo.sp');
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it('connect accepts debug and cleaned .sp URLs', async () => {
    const { reload } = setLocation();
    await boot();
    expect(sp().connect('debug')).toBe(true);
    expect(parseSession(localStorage.getItem(SESSION_KEY))?.domain).toBe('debug');
    expect(reload).toHaveBeenCalledTimes(1);

    reload.mockClear();
    expect(sp().connect('https://app.sp/')).toBe(true);
    expect(parseSession(localStorage.getItem(SESSION_KEY))?.domain).toBe('app.sp');
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it('connect rejects invalid domains with a warning and changes nothing', async () => {
    const { reload } = setLocation();
    await boot();
    const before = localStorage.getItem(SESSION_KEY);
    expect(sp().connect('evil.com')).toBe(false);
    expect(localStorage.getItem(SESSION_KEY)).toBe(before);
    expect(reload).not.toHaveBeenCalled();
    expect(joined(warns)).toMatch(/Invalid domain: evil\.com/);
  });

  it('connect rejects non-strings with a warning, without echoing the value', async () => {
    const { reload } = setLocation();
    await boot();
    const marker = { secret: 'do-not-echo' };
    expect(sp().connect(marker)).toBe(false);
    expect(sp().connect(1)).toBe(false);
    expect(sp().connect(null)).toBe(false);
    expect(sp().connect(true)).toBe(false);
    expect(localStorage.getItem(SESSION_KEY)).toBeNull();
    expect(reload).not.toHaveBeenCalled();
    expect(joined(warns)).toMatch(/Invalid domain/);
    expect(output()).not.toContain('do-not-echo');
  });

  it('connect works when the URL parameter is disabled and uses session-hours', async () => {
    const { reload } = setLocation();
    const now = Date.now();
    await bootAs(
      loaderTag({
        'data-stagepass-disable-url-param': 'true',
        'data-stagepass-session-hours': '2',
      })
    );
    expect(sp().connect('foo.sp')).toBe(true);
    const rec = JSON.parse(localStorage.getItem(SESSION_KEY) as string);
    expect(rec.domain).toBe('foo.sp');
    expect(rec.expires).toBeGreaterThanOrEqual(now + 2 * 60 * 60 * 1000 - 1000);
    expect(rec.expires).toBeLessThanOrEqual(now + 2 * 60 * 60 * 1000 + 1000);
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it('disconnect clears the session and reloads', async () => {
    startSession('foo.sp');
    const { reload } = setLocation();
    await boot();
    expect(sp().vars.domain).toBe('foo.sp');
    expect(sp().disconnect()).toBe(true);
    expect(localStorage.getItem(SESSION_KEY)).toBeNull();
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it('disconnect still returns true and reloads when removeItem throws', async () => {
    startSession('foo.sp');
    const { reload } = setLocation();
    await boot();
    vi.spyOn(Storage.prototype, 'removeItem').mockImplementation(() => {
      throw new Error('The quota has been exceeded.');
    });
    let result: boolean | undefined;
    expect(() => {
      result = sp().disconnect();
    }).not.toThrow();
    expect(result).toBe(true);
    expect(reload).toHaveBeenCalledTimes(1);
  });

  describe('single session write path (#220 F-2 / F-8)', () => {
    const frozenNow = 1_700_000_000_000;

    function freezeNow() {
      vi.spyOn(Date, 'now').mockReturnValue(frozenNow);
    }

    /** Historical put() payload: JSON.stringify({ domain, expires: Date.now() + hours * 36e5 }). */
    function previousRaw(domain: string, hours = 12) {
      return JSON.stringify({ domain, expires: frozenNow + hours * 36e5 });
    }

    function expectStored(domain: string, hours = 12) {
      const raw = localStorage.getItem(SESSION_KEY);
      expect(raw).toBe(previousRaw(domain, hours));
      expect(raw).toBe(serializeSession(createSession(domain, hours, frozenNow)));
    }

    it('?stagepass=foo.sp stores a record byte-identical to the previous format', async () => {
      freezeNow();
      setLocation({
        search: '?stagepass=foo.sp',
        href: 'https://www.example.com/?stagepass=foo.sp',
      });
      await boot();
      expectStored('foo.sp');
    });

    it.each([
      ['foo.sp', 'foo.sp'],
      ['debug', 'debug'],
      ['https://app.sp/', 'app.sp'],
    ] as const)('connect(%j) stores a record byte-identical to the previous format', async (input, domain) => {
      freezeNow();
      setLocation();
      await boot();
      expect(sp().connect(input)).toBe(true);
      expectStored(domain);
    });

    it('connect with data-stagepass-session-hours=2 stores a byte-identical 2h expiry', async () => {
      freezeNow();
      setLocation();
      await bootAs(loaderTag({ 'data-stagepass-session-hours': '2' }));
      expect(sp().connect('foo.sp')).toBe(true);
      expectStored('foo.sp', 2);
    });

    it('connect returns false and does not reload when setItem throws', async () => {
      const { reload } = setLocation();
      await boot();
      vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
        throw new Error('The quota has been exceeded.');
      });
      let result: boolean | undefined;
      expect(() => {
        result = sp().connect('foo.sp');
      }).not.toThrow();
      expect(result).toBe(false);
      expect(reload).not.toHaveBeenCalled();
      expect(localStorage.getItem(SESSION_KEY)).toBeNull();
    });

    it.each([
      ['QuotaExceededError', 'The quota has been exceeded.'],
      ['SecurityError', 'The operation is insecure.'],
    ] as const)(
      '?stagepass=foo.sp does not start a session when setItem throws %s',
      async (name, message) => {
        const { reload } = setLocation({
          search: '?stagepass=foo.sp',
          href: 'https://www.example.com/?stagepass=foo.sp',
        });
        document.body.innerHTML =
          '<script data-stagepass data-stagepass-path="js/app.js" data-src="https://cdn.example.com/bundle.min.js"></script>';
        vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
          const err = new Error(message);
          err.name = name;
          throw err;
        });
        await expect(boot()).resolves.toBeUndefined();
        await new Promise((r) => setTimeout(r, 0));
        expect(localStorage.getItem(SESSION_KEY)).toBeNull();
        expect(sp().vars.domain).toBe('www.example.com');
        expect(sp().vars.isLocal).toBe(false);
        expect(sp().env()).toBe('production');
        expect(sp().is('local')).toBe(false);
        expect(sp().resolveLocalUrl('js/app.js')).toBe('');
        const el = document.querySelector('script[src*="cdn.example.com/bundle.min.js"]') as HTMLScriptElement;
        expect(el).toBeTruthy();
        expect(el.src).not.toContain('js/app.js');
        expect(document.querySelector('script[src*=".sp/"]')).toBeNull();
        expect(reload).not.toHaveBeenCalled();
        expect(joined(logs)).not.toMatch(/connected to|debug mode/);
      }
    );
  });

  it('exposes connect/disconnect without session side effects until called', async () => {
    const { reload } = setLocation();
    await boot();
    expect(typeof sp().connect).toBe('function');
    expect(typeof sp().disconnect).toBe('function');
    expect(sp().connect).toBe((window as unknown as { stagepass: any }).stagepass.connect);
    expect(localStorage.getItem(SESSION_KEY)).toBeNull();
    expect(localStorage.length).toBe(0);
    expect(sp().vars.domain).toBe('www.example.com');
    expect(sp().env()).toBe('production');
    expect(sp().vars.isLocal).toBe(false);
    expect(reload).not.toHaveBeenCalled();
    expect(joined(logs)).not.toMatch(/connected to|debug mode|disconnected/);
  });
});
