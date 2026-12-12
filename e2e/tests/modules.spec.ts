import { test, expect, type Page } from '@playwright/test';
import { gotoPage, installRoutes } from '../helpers/serve.js';

type WfStub = {
  destroyCount: number;
  readyCount: number;
  ix2InitCount: number;
  envCalls: string[];
  editor: boolean;
  initialized: boolean;
};

function collectErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (msg) => {
    if (msg.type() === 'error') errors.push(msg.text());
  });
  return errors;
}

async function openModules(
  page: Page,
  file: string,
  opts?: { search?: string }
): Promise<string[]> {
  const errors = collectErrors(page);
  await installRoutes(page);
  await gotoPage(page, file, opts);
  await expect.poll(() => page.evaluate(() => (window as any).__wf?.initialized === true)).toBe(
    true
  );
  return errors;
}

test.describe('modules 2.3 browser acceptance', () => {
  test.afterEach(async ({ page, context }) => {
    expect(await context.cookies()).toEqual([]);
    let origin: string;
    try {
      origin = new URL(page.url()).origin;
    } catch {
      return;
    }
    if (origin !== 'https://site.test') return;
    expect(await page.evaluate(() => localStorage.length)).toBe(0);
  });

  test('sp.webflow.ready runs exactly once after the stub Webflow.js initialises', async ({
    page,
  }) => {
    const errors = await openModules(page, 'modules-webflow.html');
    await expect.poll(() => page.evaluate(() => (window as any).__spReadyCount)).toBe(1);
    await page.evaluate(() => new Promise((r) => setTimeout(r, 50)));
    expect(await page.evaluate(() => (window as any).__spReadyCount)).toBe(1);
    expect(errors).toEqual([]);
  });

  test('breakpoint event fires once when the viewport changes from 1200 to 700 px', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1200, height: 800 });
    const errors = await openModules(page, 'modules-webflow.html');
    await page.evaluate(() => {
      (window as any).__bpEvents = [];
      (window as any).sp.webflow.on('breakpoint', (payload: unknown) => {
        (window as any).__bpEvents.push(payload);
      });
    });
    expect(await page.evaluate(() => (window as any).__bpEvents)).toEqual([]);
    await page.setViewportSize({ width: 700, height: 800 });
    await expect.poll(() => page.evaluate(() => (window as any).__bpEvents.length)).toBe(1);
    expect(await page.evaluate(() => (window as any).__bpEvents)).toEqual([
      { name: 'mobile-landscape', maxWidth: 767 },
    ]);
    expect(errors).toEqual([]);
  });

  test('utm_source fills from the query and gclid stays empty without opt-in', async ({
    page,
  }) => {
    const errors = await openModules(page, 'modules-webflow.html', {
      search: '?utm_source=e2e&gclid=x',
    });
    await expect.poll(() => page.locator('#utm-source').inputValue()).toBe('e2e');
    expect(await page.locator('#gclid').inputValue()).toBe('');
    expect(errors).toEqual([]);
  });

  test.describe('format in de-DE', () => {
    test.use({ locale: 'de-DE' });

    test('date uses the page locale medium Intl form and year is the current year', async ({
      page,
    }) => {
      const errors = await openModules(page, 'modules-webflow.html');
      const state = await page.evaluate(() => {
        const dateEl = document.getElementById('cms-date') as HTMLElement;
        const yearEl = document.getElementById('cms-year') as HTMLElement;
        const loc = navigator.language;
        const raw = dateEl.getAttribute('data-sp-format-value') || '';
        const expectedDate = new Intl.DateTimeFormat(loc, { dateStyle: 'medium' }).format(
          new Date(Date.parse(raw))
        );
        const expectedYear = new Intl.NumberFormat(loc, { useGrouping: false }).format(
          new Date().getFullYear()
        );
        return {
          loc,
          dateText: dateEl.textContent,
          dateRaw: raw,
          expectedDate,
          yearText: yearEl.textContent,
          yearRaw: yearEl.getAttribute('data-sp-format-value'),
          expectedYear,
        };
      });
      expect(state.loc).toBe('de-DE');
      expect(state.dateRaw).toBe('December 7, 2026');
      expect(state.dateText).toBe(state.expectedDate);
      expect(state.yearRaw).toBe('');
      expect(state.yearText).toBe(state.expectedYear);
      expect(errors).toEqual([]);
    });
  });

  test('Finsweet list load formats new items, bumps ix2.init once, and stays silent', async ({
    page,
  }) => {
    const errors = await openModules(page, 'modules-finsweet.html');
    await expect.poll(() => page.evaluate(() => (window as any).__fs?.hooked === true)).toBe(
      true
    );
    const before = await page.evaluate(() => (window as any).__wf.ix2InitCount as number);
    await page.evaluate(() => {
      (window as any).__waitForCount = 0;
      (window as any).sp.webflow.waitFor('.cms-added', () => {
        (window as any).__waitForCount += 1;
      });
    });
    await page.locator('#load-more').click();
    await expect.poll(() => page.locator('.cms-added [data-sp-format="date"]').count()).toBe(1);
    await expect
      .poll(() =>
        page.evaluate(() => (window as any).__wf.ix2InitCount as number)
      )
      .toBe(before + 1);
    await expect.poll(() => page.evaluate(() => (window as any).__waitForCount)).toBe(1);
    const added = await page.evaluate(() => {
      const el = document.querySelector('.cms-added [data-sp-format="date"]') as HTMLElement;
      const loc = navigator.language;
      const raw = el.getAttribute('data-sp-format-value') || '';
      const expected = new Intl.DateTimeFormat(loc, { dateStyle: 'medium' }).format(
        new Date(Date.parse(raw))
      );
      return { text: el.textContent, raw, expected };
    });
    expect(added.raw).toBe('January 15, 2026');
    expect(added.text).toBe(added.expected);
    expect(errors).toEqual([]);
  });

  // Recorded behaviour (no product change in #233): modules never call
  // Webflow.env. With the stub returning true for env('editor'), ready /
  // reinit / format / params still run and do not throw.
  test("Webflow.env('editor') true: modules do not throw", async ({ page }) => {
    const errors = await openModules(page, 'modules-webflow.html', { search: '?editor=1' });
    const recorded = await page.evaluate(() => {
      const wf = (window as any).__wf as WfStub;
      const moduleEnvCalls = wf.envCalls.slice();
      const editor = (window as any).Webflow.env('editor');
      (window as any).sp.webflow.reinit();
      (window as any).sp.format.run();
      (window as any).sp.params.fill();
      return {
        editor,
        moduleEnvCalls,
        readyCount: (window as any).__spReadyCount,
        ix2AfterReinit: wf.ix2InitCount,
      };
    });
    expect(recorded.editor).toBe(true);
    expect(recorded.moduleEnvCalls).toEqual([]);
    expect(recorded.readyCount).toBe(1);
    expect(recorded.ix2AfterReinit).toBe(1);
    expect(errors).toEqual([]);
  });
});
