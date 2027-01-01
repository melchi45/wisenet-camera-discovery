// Shared helpers for the page's Playwright tests -- see docs/window-ui/TC.md.

import { Page, expect } from '@playwright/test';
import { MOCK_SUNAPI_PORT, NEW_URL } from '../../playwright.config';

/** Puts the page server's in-memory /settings back to the fixture default
 *  (auto discovery OFF). The server keeps this flag for the whole run, so a
 *  test that turns it on and is cut short (or closes its context before the
 *  page's fire-and-forget POST lands) would otherwise leave #init disabled
 *  for every later test. */
export async function resetServerSettings(): Promise<void> {
  const res = await fetch(`${NEW_URL}/settings`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ autoDiscoveryEnabled: false }),
  });
  if (!res.ok) throw new Error(`resetServerSettings: the server answered ${res.status}`);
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

/** Opens the page with the server's settings reset. */
export async function openPage(page: Page): Promise<void> {
  await resetServerSettings();
  // The dark-mode icons are on img.icons8.com: not needed here, and blocked in
  // some environments.
  await page.route('https://img.icons8.com/**', (route) => route.abort());
  await page.route('https://api.github.com/**', (route) => route.abort()); // FR-12.17, looking for a new version
  await page.goto(NEW_URL);
}

/** Clicks #init and waits for the fixture WS devices to land. */
export async function startDiscovery(page: Page): Promise<void> {
  await page.locator('#init').click();
  await expect(page.locator('#datatable tbody tr')).toHaveCount(2);
}

/** Clicks the first discovered row, then points #port at the mock SUNAPI
 *  server: outside the extension FR-4.10 sets it to 80/443 on selection
 *  instead of the device's advertised port. The 'change' event makes
 *  changeport() update player.port. */
export async function selectFirstDevice(page: Page): Promise<void> {
  await page.locator('#datatable tbody tr').first().click();
  await page.locator('#port').fill(String(MOCK_SUNAPI_PORT));
  await page.locator('#port').dispatchEvent('change');
}

/** Fills #username/#password and dispatches 'change' (matches a real
 *  blur-after-typing interaction -- the listeners are on 'change', not
 *  'input'). */
export async function fillCredentials(page: Page, username: string, password: string): Promise<void> {
  await page.locator('#username').fill(username);
  await page.locator('#username').dispatchEvent('change');
  await page.locator('#password').fill(password);
  await page.locator('#password').dispatchEvent('change');
}

/** Native .click() on a checkbox -- required over Playwright's own .check()
 *  for controls mounted via src/component/switch/ (mountSwitch() visually
 *  hides the underlying <input>, which Playwright's actionability checks
 *  then refuse to act on even with force:true). */
export async function clickCheckbox(page: Page, selector: string): Promise<void> {
  await page.locator(selector).evaluate((el: HTMLElement) => (el as HTMLInputElement).click());
}

/** Asserts DOM properties of one element. */
export async function expectState(page: Page, selector: string, expected: Record<string, unknown>): Promise<void> {
  const state = await page.locator(selector).evaluate((el: any, props: string[]) => {
    const out: Record<string, unknown> = {};
    for (const p of props) out[p] = el[p];
    return out;
  }, Object.keys(expected));
  expect(state, selector).toEqual(expected);
}
