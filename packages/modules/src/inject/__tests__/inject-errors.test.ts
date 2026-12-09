import { afterEach, describe, expect, it, vi } from 'vitest';

/** Public-API mock; vars is a throwing getter so accidental reads fail loudly. */
function mockLoader(overrides: Record<string, unknown> = {}) {
  const stagepassObj: any = {
    env: () => 'production',
    is: (name: string) => name === 'production',
    log: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
    resolveLocalUrl: () => '',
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

type Visibility =
  | 'session'
  | 'no-error-nonprod'
  | 'noop-nonprod'
  | 'production';

async function loadInject(kind: Visibility) {
  vi.resetModules();
  document.head.innerHTML = '';
  document.body.innerHTML = '';

  const overrides: Record<string, unknown> =
    kind === 'session'
      ? { env: () => 'local', is: (n: string) => n === 'local' }
      : kind === 'production'
        ? { env: () => 'production', is: (n: string) => n === 'production' }
        : { env: () => 'staging', is: (n: string) => n === 'staging' };

  const sp = mockLoader(overrides);
  if (kind === 'no-error-nonprod') delete sp.error;
  await import('../index.ts');
  return sp;
}

function stagepassConsoleCalls(consoleError: ReturnType<typeof vi.spyOn>) {
  return consoleError.mock.calls.filter(
    (call) =>
      call[0] === '[Stagepass]' ||
      (typeof call[0] === 'string' && call[0].startsWith('[Stagepass]'))
  );
}

function expectSessionOnly(sp: any, consoleError: ReturnType<typeof vi.spyOn>) {
  expect(sp.error).toHaveBeenCalled();
  expect(stagepassConsoleCalls(consoleError)).toHaveLength(0);
}

function expectConsoleFallback(sp: any, consoleError: ReturnType<typeof vi.spyOn>) {
  expect(stagepassConsoleCalls(consoleError).length).toBeGreaterThan(0);
  if (typeof sp.error === 'function') {
    expect(sp.error).not.toHaveBeenCalled();
  }
}

function expectProductionSilent(sp: any, consoleError: ReturnType<typeof vi.spyOn>) {
  expect(stagepassConsoleCalls(consoleError)).toHaveLength(0);
}

function fireScriptError(src: string) {
  const el = document.querySelector(`script[src="${src}"]`) as HTMLScriptElement;
  expect(el).toBeTruthy();
  if (typeof el.onerror === 'function') {
    el.onerror(new Event('error'));
  } else {
    el.dispatchEvent(new Event('error'));
  }
}

/**
 * Public inject() filters empty src before injectSingle. Two reads pass the
 * filter; the third (injectSingle's `!options.src`) is empty so the guard runs.
 */
function optionsReachingMissingSrc() {
  let reads = 0;
  const options: any = { position: 'head' };
  Object.defineProperty(options, 'src', {
    configurable: true,
    enumerable: true,
    get() {
      reads += 1;
      return reads <= 2 ? 'https://cdn.example.com/missing.js' : '';
    },
  });
  return options;
}

const scriptSrc = 'https://cdn.example.com/fail.js';
const styleSrc = 'https://cdn.example.com/fail.css';

describe('Inject #179 error visibility', () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  describe.each([
    ['session with sp.error', 'session' as const],
    ['no sp.error in non-production', 'no-error-nonprod' as const],
    ['no-op sp.error without session in non-production', 'noop-nonprod' as const],
    ['production silent', 'production' as const],
  ])('%s', (_label, kind) => {
    function assertVisibility(sp: any, consoleError: ReturnType<typeof vi.spyOn>) {
      if (kind === 'session') expectSessionOnly(sp, consoleError);
      else if (kind === 'production') expectProductionSilent(sp, consoleError);
      else expectConsoleFallback(sp, consoleError);
    }

    it('missing src', async () => {
      const sp = await loadInject(kind);
      const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});
      await sp.inject(optionsReachingMissingSrc());
      assertVisibility(sp, consoleError);
    });

    it('script load failure', async () => {
      const sp = await loadInject(kind);
      const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});
      const done = sp.inject({ src: scriptSrc, position: 'head' });
      await Promise.resolve();
      fireScriptError(scriptSrc);
      await expect(done).resolves.toBeUndefined();
      assertVisibility(sp, consoleError);
    });

    it('stylesheet load failure', async () => {
      const sp = await loadInject(kind);
      const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});
      vi.useFakeTimers({
        toFake: ['setTimeout', 'setInterval', 'clearTimeout', 'clearInterval'],
      });
      const done = sp.inject({
        src: styleSrc,
        type: 'style',
        stagepass: false,
        position: 'head',
      });
      await Promise.resolve();
      await vi.advanceTimersByTimeAsync(5_000);
      await expect(done).resolves.toBeUndefined();
      assertVisibility(sp, consoleError);
    });

    it('batch errors', async () => {
      const sp = await loadInject(kind);
      const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});
      const okSrc = 'https://cdn.example.com/ok.js';
      const done = sp.inject([
        { src: scriptSrc, id: 'fail', position: 'head' },
        { src: okSrc, id: 'ok', position: 'head' },
      ]);
      await Promise.resolve();
      fireScriptError(scriptSrc);
      for (let i = 0; i < 10 && !document.querySelector(`script[src="${okSrc}"]`); i++) {
        await Promise.resolve();
      }
      const ok = document.querySelector(`script[src="${okSrc}"]`) as HTMLScriptElement;
      expect(ok).toBeTruthy();
      if (typeof ok.onload === 'function') ok.onload(new Event('load'));
      await expect(done).resolves.toBeUndefined();
      assertVisibility(sp, consoleError);
      expect(document.getElementById('ok')).toBeTruthy();
    });
  });

  it('session with sp.error does not also print console.error', async () => {
    const sp = await loadInject('session');
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});
    const done = sp.inject({ src: scriptSrc, position: 'head' });
    await Promise.resolve();
    fireScriptError(scriptSrc);
    await expect(done).resolves.toBeUndefined();
    expect(sp.error).toHaveBeenCalledWith(expect.any(Error));
    expect(sp.error).toHaveBeenCalledWith('Injection error:', expect.any(Error));
    expect(stagepassConsoleCalls(consoleError)).toHaveLength(0);
  });

  it('non-production fallback uses the [Stagepass] prefix (2.2.2)', async () => {
    const sp = await loadInject('no-error-nonprod');
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});
    const done = sp.inject({ src: scriptSrc, position: 'head' });
    await Promise.resolve();
    fireScriptError(scriptSrc);
    await expect(done).resolves.toBeUndefined();
    expect(
      stagepassConsoleCalls(consoleError).some(
        (call) =>
          call[0] === '[Stagepass]' ||
          (typeof call[0] === 'string' && call[0].startsWith('[Stagepass]'))
      )
    ).toBe(true);
  });
});
