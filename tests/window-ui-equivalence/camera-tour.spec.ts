// docs/window-ui/TC.md TC-124 (FR-2.17). Every camera is the mock SUNAPI
// server under its own address; the player's video is a stand-in.

import { test, expect, Page } from '@playwright/test';
import { MOCK_SUNAPI_PORT } from '../../playwright.config';
import { openPage } from './support';

const statusText = (page: Page) => page.locator('#tour_status');

async function openWithCameras(page: Page, ips: string[], refusing = ''): Promise<string[]> {
  const asked: string[] = [];
  await page.route(/^http:\/\/10\.0\.0\.\d+(:80)?\/stw-cgi\//, async (route) => {
    const url = new URL(route.request().url());
    if (url.pathname.endsWith('attributes.cgi') && asked.at(-1) !== url.hostname) asked.push(url.hostname);
    if (url.hostname === refusing) {
      await route.fulfill({ status: 401, body: '', headers: { 'Access-Control-Allow-Origin': '*' } });
      return;
    }
    const response = await route.fetch({ url: `http://127.0.0.1:${MOCK_SUNAPI_PORT}${url.pathname}${url.search}` });
    await route.fulfill({ response });
  });
  await page.addInitScript((list) => {
    localStorage.setItem('wisenet-saved-devices', JSON.stringify({ kind: 'wisenet-saved-devices', version: 1, devices: list.map((ip, i) => ({
      name: `TOUR-${i + 1}`, ip, mac: '', port: '80', url: '', protocol: 'http', site: '', note: '',
    })) }));
  }, ips);
  await openPage(page);
  await page.evaluate(() => {
    const player = document.querySelector('rtsp-over-websocket') as any;
    const { PLAYING, STOPPED } = (window as any).RTSPOverWebSocketPlayState;
    let current = STOPPED;
    Object.defineProperty(player, 'readyState', { configurable: true, get: () => current });
    Object.defineProperty(player, 'isplay', { configurable: true, get: () => current === PLAYING });
    player.play = () => { current = PLAYING; };
    player.stop = () => { current = STOPPED; };
  });
  return asked;
}

test('TC-124: shows the cameras in turn and leaves out one that refuses the login', async ({ page }) => {
  test.setTimeout(90000);
  const asked = await openWithCameras(page, ['10.0.0.1', '10.0.0.2', '10.0.0.3'], '10.0.0.2');
  await page.locator('#password').fill('admin1234');
  await page.locator('#password').dispatchEvent('change');
  await page.locator('#tour_interval').selectOption('5');
  await page.locator('#discovery_tour').click();
  await expect(page.locator('#discovery_tour')).toHaveText('Stop tour');
  await expect(statusText(page)).toHaveText('Tour 1/3: TOUR-1 (10.0.0.1)');
  await expect(page.locator('#connection_status_text')).toContainText('Connected', { timeout: 15000 });
  await expect(statusText(page)).toHaveText(/^Tour 2\/3: TOUR-2 \(10\.0\.0\.2\)/, { timeout: 20000 });
  await expect(statusText(page)).toHaveText('Tour 3/3: TOUR-3 (10.0.0.3) · Left out after a refused login: 1', { timeout: 20000 });
  await expect(statusText(page)).toContainText('Tour 1/3', { timeout: 20000 });
  await expect(statusText(page)).toContainText('Tour 3/3', { timeout: 20000 });
  expect(asked.filter((ip) => ip === '10.0.0.2')).toHaveLength(1);

  // No dialog that somebody would have to close.
  await expect(page.locator('#myModal')).toBeHidden();

  // The user's own recent devices are not replaced.
  expect(await page.evaluate(() => localStorage.getItem('wisenet-recent-devices'))).toBeNull();

  // Taking over ends the tour.
  await page.locator('#camera_disconnect').click();
  await expect(page.locator('#discovery_tour')).toHaveText('Start tour');
  await expect(page.locator('#connection_status_text')).toHaveText('Not connected');
});

test('TC-124: needs a password, and ends when another device is chosen', async ({ page }) => {
  await openWithCameras(page, ['10.0.0.1', '10.0.0.2']);
  const tour = page.locator('#discovery_tour');
  await tour.click();
  await expect(tour).toHaveText('Start tour'); // no password typed
  await expect(page.locator('#connection_status')).toHaveAttribute('data-phase', 'attention');
  await page.locator('#myModal .close-popup').click(); // as after Connect

  await page.locator('#password').fill('admin1234');
  await page.locator('#password').dispatchEvent('change');
  await tour.click();
  await expect(tour).toHaveText('Stop tour');
  await page.locator('#datatable tbody tr', { hasText: '10.0.0.2' }).locator('td').first().click();
  await expect(tour).toHaveText('Start tour');
  await expect(statusText(page)).toBeHidden();

  await page.locator('#datatable_search').fill('nothing like this');
  await expect(tour).toBeDisabled();
  await page.setViewportSize({ width: 390, height: 800 });
  const box = (await page.locator('#tour_interval').boundingBox())!;
  expect(box.x + box.width).toBeLessThanOrEqual(390);
});
