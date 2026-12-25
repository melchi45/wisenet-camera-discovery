// Shared helpers for the window-ui-equivalence suite -- see
// docs/window-ui/TC.md's "Method" section for the pattern every spec file
// here follows: perform the identical action on both the original page and
// the new one, then assert identical resulting DOM state.

import { Browser, Page, expect, test } from '@playwright/test';
import { MOCK_SUNAPI_PORT, NEW_URL, OLD_URL } from '../../playwright.config';

/** Puts both page servers' in-memory /settings back to the fixture default
 *  (auto discovery OFF). The equivalence-test-server keeps this flag for the
 *  whole run, so a test that turns it on and is cut short (or closes its
 *  contexts before the page's fire-and-forget POST lands) would otherwise
 *  leave #init disabled for every later test on that page. */
export async function resetServerSettings(): Promise<void> {
  for (const base of [OLD_URL, NEW_URL]) {
    const res = await fetch(`${base}/settings`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ autoDiscoveryEnabled: false }),
    });
    if (!res.ok) throw new Error(`resetServerSettings: ${base} answered ${res.status}`);
  }
}

/** Clicks the auto-discovery toggle on one page and waits until that page's
 *  POST /settings has been answered, so a reload or context close right
 *  after it can't drop the save. */
export async function toggleAutoDiscovery(page: Page): Promise<void> {
  const saved = page.waitForResponse(
    (r) => r.url().endsWith('/settings') && r.request().method() === 'POST',
  );
  await page.locator('#auto_discovery_toggle').evaluate((el: HTMLInputElement) => el.click());
  await saved;
}

export interface BothPages {
  oldPage: Page;
  newPage: Page;
  close(): Promise<void>;
}

/** Opens both pages in separate browser contexts (so WS/discovery state,
 *  chosen because each page keeps independent socket.ts/discovery state,
 *  never shares cookies/storage). */
export async function openBothPages(browser: Browser): Promise<BothPages> {
  await resetServerSettings();
  const oldContext = await browser.newContext({ ignoreHTTPSErrors: true });
  const newContext = await browser.newContext({ ignoreHTTPSErrors: true });
  const oldPage = await oldContext.newPage();
  const newPage = await newContext.newPage();

  // Both dark-mode icon URLs point at img.icons8.com, which this sandbox
  // can't reach with a trusted cert (net::ERR_CERT_AUTHORITY_INVALID) --
  // expected on both pages identically, not a functional divergence to
  // chase. Block the requests so it doesn't spam each test's console.
  await oldPage.route('https://img.icons8.com/**', (route) => route.abort());
  await newPage.route('https://img.icons8.com/**', (route) => route.abort());

  await oldPage.goto(OLD_URL);
  await newPage.goto(NEW_URL);

  return {
    oldPage,
    newPage,
    close: async () => {
      await oldContext.close();
      await newContext.close();
    },
  };
}

/** Clicks #init on both pages and waits for the fixture WS devices to land. */
export async function startDiscoveryBoth(pages: BothPages): Promise<void> {
  await pages.oldPage.locator('#init').click();
  await pages.newPage.locator('#init').click();
  await expect(pages.oldPage.locator('#datatable tbody tr')).toHaveCount(2);
  await expect(pages.newPage.locator('#datatable tbody tr')).toHaveCount(2);
}

/** Clicks the first discovered row on both pages, then points the new
 *  page's #port back at the mock SUNAPI server. FR-4.10 (src/shared-v2/
 *  only) defaults #port to 80/443 on device selection outside the
 *  extension instead of the device's advertised port; the old page still
 *  takes the advertised one (MOCK_SUNAPI_PORT). Without this, every new-page
 *  SUNAPI call goes to 127.0.0.1:80 and is refused. Same fill + 'change'
 *  pattern as fillCredentialsBoth(), so changeport() updates player.port. */
export async function selectFirstDeviceBoth(pages: BothPages): Promise<void> {
  await pages.oldPage.locator('#datatable tbody tr').first().click();
  await pages.newPage.locator('#datatable tbody tr').first().click();
  await pages.newPage.locator('#port').fill(String(MOCK_SUNAPI_PORT));
  await pages.newPage.locator('#port').dispatchEvent('change');
}

/** Fills #username/#password on both pages and dispatches 'change' (matches
 *  a real blur-after-typing interaction -- the listeners are on 'change',
 *  not 'input'). */
export async function fillCredentialsBoth(pages: BothPages, username: string, password: string): Promise<void> {
  for (const page of [pages.oldPage, pages.newPage]) {
    await page.locator('#username').fill(username);
    await page.locator('#username').dispatchEvent('change');
    await page.locator('#password').fill(password);
    await page.locator('#password').dispatchEvent('change');
  }
}

/** Native .click() on a checkbox -- required over Playwright's own .check()
 *  for controls mounted via src/component/switch/ (mountSwitch() visually
 *  hides the underlying <input>, which Playwright's actionability checks
 *  then refuse to act on even with force:true). */
export async function clickCheckboxBoth(pages: BothPages, selector: string): Promise<void> {
  await pages.oldPage.locator(selector).evaluate((el: HTMLElement) => (el as HTMLInputElement).click());
  await pages.newPage.locator(selector).evaluate((el: HTMLElement) => (el as HTMLInputElement).click());
}

/** Reads a small set of DOM properties from one element, on one page --
 *  used to build "does old's state match new's state" assertions. */
export async function readState(page: Page, selector: string, props: string[]): Promise<Record<string, unknown>> {
  return page.locator(selector).evaluate((el: any, props: string[]) => {
    const out: Record<string, unknown> = {};
    for (const p of props) out[p] = el[p];
    return out;
  }, props);
}

/** Asserts readState(oldPage, ...) === readState(newPage, ...) for the same selector/props. */
export async function expectSameState(pages: BothPages, selector: string, props: string[]): Promise<void> {
  const oldState = await readState(pages.oldPage, selector, props);
  const newState = await readState(pages.newPage, selector, props);
  const extra = await pages.newPage.locator(selector).evaluate((el: any) => ({ css: el.style?.cssText, shown: getComputedStyle(el).display, theme: el.dataset?.theme }));
  rec(selector, props[0] === 'style' ? extra : { newState, extra });
  expect(newState, `#${selector} ${props.join('/')}`).toEqual(oldState);
}

export function rec(label: string, value: unknown): void {
  console.log(`REC|${test.info().title.slice(0, 40)}|${label}|${JSON.stringify(value)}`);
}
