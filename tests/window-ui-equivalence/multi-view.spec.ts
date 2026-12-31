// docs/window-ui/TC.md TC-125 (FR-2.18). Every camera is the mock SUNAPI
// server under its own address; the players' video is a stand-in.

import { test, expect, Page } from '@playwright/test';
import { MOCK_SUNAPI_PORT } from '../../playwright.config';
import { openPage } from './support';

const REFUSING = '10.0.0.2';
const DOWN = '10.0.0.3';
const tile = (page: Page, n: number) => page.locator('.multi-view-tile').nth(n - 1);

// A test can end while a camera's answer is still on its way.
test.afterEach(async ({ page }) => { await page.unrouteAll({ behavior: 'ignoreErrors' }); });

async function openWithCameras(page: Page, count: number): Promise<{ asked: string[]; up: () => void; hold: (ms: number) => void }> {
  const asked: string[] = [];
  let down = true;
  let refuseAfter = 0;
  await page.route(/^http:\/\/10\.0\.0\.\d+(:80)?\/stw-cgi\//, async (route) => {
    const url = new URL(route.request().url());
    if (url.pathname.endsWith('attributes.cgi')) asked.push(url.hostname);
    if (url.hostname === REFUSING) {
      await new Promise((resolve) => setTimeout(resolve, refuseAfter));
      await route.fulfill({ status: 401, body: '', headers: { 'Access-Control-Allow-Origin': '*' } });
    } else if (url.hostname === DOWN && down) {
      await route.abort();
    } else {
      const response = await route.fetch({ url: `http://127.0.0.1:${MOCK_SUNAPI_PORT}${url.pathname}${url.search}` });
      await route.fulfill({ response });
    }
  });
  await page.addInitScript((n) => {
    localStorage.setItem('wisenet-saved-devices', JSON.stringify({ kind: 'wisenet-saved-devices', version: 1, devices: Array.from({ length: n }, (_, i) => ({
      name: `CAM-${i + 1}`, ip: `10.0.0.${i + 1}`, mac: '', port: '80', url: '', protocol: 'http', site: '', note: '',
    })) }));
  }, count);
  await openPage(page);
  await page.evaluate(() => {
    const w = window as any;
    w.streams = [];
    const proto = customElements.get('rtsp-over-websocket')!.prototype as any;
    proto.play = function () {
      w.streams.push([this.id, this.hostname, this.getAttribute('profile'), this.sunapiClient !== document.querySelector<any>('#rtsp-over-websocket1').sunapiClient]);
      this.dispatch('statechange', { readyState: w.RTSPOverWebSocketPlayState.PLAYING });
      if (this.hostname !== w.withoutPicture) this.dispatch('timestamp', {});
    };
  });
  return { asked, up: () => { down = false; }, hold: (ms) => { refuseAfter = ms; } };
}

test('TC-125: four cameras at once, each on its own', async ({ page }) => {
  const { asked, up } = await openWithCameras(page, 5);
  await page.locator('#password').fill('admin1234');
  await page.locator('#password').dispatchEvent('change');
  await page.locator('#discovery_multi').click();
  await expect(page.locator('#multi_view_modal')).toBeVisible();
  await expect(page.locator('#multi_view_count')).toHaveText('Cameras shown: 1–4 of 5 listed');
  await expect(page.locator('.multi-view-caption')).toHaveText(['CAM-1 (10.0.0.1)', 'CAM-2 (10.0.0.2)', 'CAM-3 (10.0.0.3)', 'CAM-4 (10.0.0.4)']);

  await expect(tile(page, 1)).toHaveAttribute('data-phase', 'playing');
  await expect(tile(page, 4)).toHaveAttribute('data-phase', 'playing');
  const streams = await page.evaluate(() => (window as any).streams.sort());
  // Profile2 is the smaller one; every tile has a login of its own.
  expect(streams).toEqual([['multi_view_player1', '10.0.0.1', 'Profile2', true], ['multi_view_player4', '10.0.0.4', 'Profile2', true]]);

  // Refused: asked once, no way to ask again here.
  await expect(tile(page, 2)).toHaveAttribute('data-phase', 'refused');
  await expect(tile(page, 2).getByRole('button')).toBeHidden();
  const loginRequests = asked.filter((ip) => ip === REFUSING).length; // challenge and answer
  expect(loginRequests).toBeLessThanOrEqual(2);
  // Unreachable: can be tried again.
  await expect(tile(page, 3)).toHaveAttribute('data-phase', 'failed', { timeout: 10000 });
  up();
  await tile(page, 3).getByRole('button', { name: 'Try again' }).click();
  await expect(tile(page, 3)).toHaveAttribute('data-phase', 'playing');
  expect(asked.filter((ip) => ip === REFUSING)).toHaveLength(loginRequests);

  // The player's own report of a refused stream login closes that tile only.
  await page.evaluate(() => (document.getElementById('multi_view_player4') as any).dispatch('error', { error: 0x0206 }));
  await expect(tile(page, 4)).toHaveAttribute('data-phase', 'refused');
  await expect(page.locator('#multi_view_player4')).toHaveCount(0);
  await expect(tile(page, 1)).toHaveAttribute('data-phase', 'playing');

  // The page's own player and connection card did not follow.
  await expect(page.locator('#hostname')).toHaveValue('');
  await expect(page.locator('#connection_status_text')).toHaveText('Not connected');
  await expect(page.locator('#player_list option')).toHaveCount(1);
  await expect(page.locator('#myModal')).toBeHidden();

  // The next page closes this one; a refused camera is not asked on the way back either.
  await expect(page.locator('#multi_view_previous')).toBeDisabled();
  await page.locator('#multi_view_next').click();
  await expect(page.locator('#multi_view_count')).toHaveText('Cameras shown: 5 of 5 listed');
  await expect(page.locator('.multi-view-caption')).toHaveText(['CAM-5 (10.0.0.5)']);
  await expect(tile(page, 1)).toHaveAttribute('data-phase', 'playing');
  await expect(page.locator('rtsp-over-websocket')).toHaveCount(2);
  await expect(page.locator('#multi_view_next')).toBeDisabled();
  const asked4 = asked.filter((ip) => ip === '10.0.0.4').length;
  await page.locator('#multi_view_previous').click();
  await expect(tile(page, 1)).toHaveAttribute('data-phase', 'playing');
  await expect(tile(page, 2)).toHaveAttribute('data-phase', 'refused');
  await expect(tile(page, 4)).toHaveAttribute('data-phase', 'refused');
  expect(asked.filter((ip) => ip === REFUSING)).toHaveLength(loginRequests);
  expect(asked.filter((ip) => ip === '10.0.0.4')).toHaveLength(asked4);

  await page.keyboard.press('Escape');
  await expect(page.locator('#multi_view_modal')).toBeHidden();
  await expect(page.locator('rtsp-over-websocket')).toHaveCount(1);
});

test('TC-125: a stream without a picture is not shown as playing', async ({ page }) => {
  await openWithCameras(page, 1);
  await page.evaluate(() => { (window as any).withoutPicture = '10.0.0.1'; });
  await page.clock.install();
  await page.locator('#password').fill('admin1234');
  await page.locator('#discovery_multi').click();
  await expect.poll(() => page.evaluate(() => (window as any).streams.length)).toBe(1);
  await expect(tile(page, 1)).toHaveAttribute('data-phase', 'connecting');
  await page.clock.runFor(21000);
  await expect(tile(page, 1)).toHaveAttribute('data-phase', 'failed');
  await expect(tile(page, 1).getByRole('button', { name: 'Try again' })).toBeVisible();
  await expect(page.locator('#multi_view_player1')).toHaveCount(0);
});

test('TC-125: needs a password, and fits a phone screen', async ({ page }) => {
  await openWithCameras(page, 1);
  await page.locator('#discovery_multi').click();
  await expect(page.locator('#multi_view_modal')).toBeHidden();
  await expect(page.locator('#connection_status')).toHaveAttribute('data-phase', 'attention');

  await page.locator('#password').fill('admin1234');
  await page.setViewportSize({ width: 390, height: 800 });
  await page.locator('#discovery_multi').click();
  await expect(tile(page, 1)).toHaveAttribute('data-phase', 'playing');
  await expect(page.locator('#multi_view_pages')).toBeHidden();
  const box = (await tile(page, 1).boundingBox())!;
  expect(box.x + box.width).toBeLessThanOrEqual(390);
  await page.locator('#multi_view_modal .close-popup').click();
  await page.locator('#datatable_search').fill('nothing like this');
  await expect(page.locator('#discovery_multi')).toBeDisabled();
});

test('TC-125: a refusal that arrives after the page was changed still counts', async ({ page }) => {
  const { asked, hold } = await openWithCameras(page, 5);
  hold(700);
  await page.locator('#password').fill('admin1234');
  await page.locator('#discovery_multi').click();
  await expect.poll(() => asked.includes(REFUSING)).toBe(true);
  await page.locator('#multi_view_next').click();
  await page.waitForTimeout(2500);
  const before = asked.filter((ip) => ip === REFUSING).length;
  await page.locator('#multi_view_previous').click();
  await expect(tile(page, 2)).toHaveAttribute('data-phase', 'refused');
  await expect(tile(page, 1)).toHaveAttribute('data-phase', 'playing');
  expect(asked.filter((ip) => ip === REFUSING)).toHaveLength(before);

  // Opened again (perhaps with another password), it is asked.
  await page.locator('#multi_view_modal .close-popup').click();
  await page.locator('#discovery_multi').click();
  await expect.poll(() => asked.filter((ip) => ip === REFUSING).length).toBeGreaterThan(before);
});

test('TC-129: 3x3 and back, without another login of the cameras that stay', async ({ page }) => {
  const { asked, up } = await openWithCameras(page, 11);
  up();
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.locator('#password').fill('admin1234');
  await page.locator('#discovery_multi').click();
  const layout = page.locator('#multi_view_layout');
  const count = page.locator('#multi_view_count');
  const tiles = page.locator('.multi-view-tile');
  const plays = (ip: string) => page.evaluate((host) => (window as any).streams.filter((stream: string[]) => stream[1] === host).length, ip);
  const fits = () => page.evaluate(() => {
    const box = document.getElementById('multi_view_grid')!.getBoundingClientRect();
    return box.bottom <= window.innerHeight && box.right <= window.innerWidth;
  });
  await expect(layout).toHaveValue('4'); // the first time
  await expect(tiles).toHaveCount(4);
  await expect(tile(page, 4)).toHaveAttribute('data-phase', 'playing');
  await expect(tile(page, 2)).toHaveAttribute('data-phase', 'refused');
  expect(await fits()).toBe(true);
  const refusals = asked.filter((ip) => ip === REFUSING).length;

  await layout.selectOption('9');
  await expect(count).toHaveText('Cameras shown: 1–9 of 11 listed');
  await expect(page.locator('.multi-view-tile[data-phase="playing"]')).toHaveCount(8);
  expect(await plays('10.0.0.1')).toBe(1); // not started again
  expect(await plays('10.0.0.4')).toBe(1);
  expect(asked.filter((ip) => ip === REFUSING)).toHaveLength(refusals);
  expect(await fits()).toBe(true);
  const [one, three, four] = await Promise.all([1, 3, 4].map((n) => tile(page, n).boundingBox()));
  expect(three!.y).toBe(one!.y); // three in a row
  expect(four!.y).toBeGreaterThan(one!.y);

  await page.locator('#multi_view_next').click();
  await expect(count).toHaveText('Cameras shown: 10–11 of 11 listed');
  await expect(page.locator('.multi-view-tile[data-phase="playing"]')).toHaveCount(2);
  await expect(page.locator('#multi_view_next')).toBeDisabled();

  // Back to 2x2: the page of four that has the first camera shown on it.
  await layout.selectOption('4');
  await expect(count).toHaveText('Cameras shown: 9–11 of 11 listed');
  await expect(page.locator('.multi-view-tile[data-phase="playing"]')).toHaveCount(3);
  expect(await plays('10.0.0.10')).toBe(1);
  expect(await page.evaluate(() => new Set([...document.querySelectorAll('.multi-view-player')].map((player) => player.id)).size)).toBe(3);

  // Kept for the next time; a narrow window shows four, in one column.
  await layout.selectOption('9');
  await page.keyboard.press('Escape');
  await expect(page.locator('rtsp-over-websocket')).toHaveCount(1);
  await page.locator('#discovery_multi').click();
  await expect(tiles).toHaveCount(9);
  await page.setViewportSize({ width: 390, height: 800 });
  await expect(tiles).toHaveCount(4);
  await expect(layout).toBeHidden();
  await page.setViewportSize({ width: 1280, height: 720 });
  await expect(tiles).toHaveCount(9);
  await page.reload();
  await expect(layout).toHaveValue('9');
});

test('TC-134: only the chosen cameras, also the next time', async ({ page }) => {
  const { asked, up } = await openWithCameras(page, 6);
  up();
  await page.locator('#password').fill('admin1234');
  await page.locator('#discovery_multi').click();
  const count = page.locator('#multi_view_count');
  const captions = page.locator('.multi-view-caption');
  const choose = page.getByRole('button', { name: 'Choose cameras' });
  const show = page.getByRole('button', { name: 'Show chosen cameras' });
  const all = page.getByRole('checkbox', { name: 'Select all' });
  const camera = (n: number) => page.getByRole('checkbox', { name: `CAM-${n} ` });
  const logins = (n: number) => asked.filter((ip) => ip === `10.0.0.${n}`).length;
  await expect(page.locator('.multi-view-tile[data-phase="playing"]')).toHaveCount(3);
  await expect(page.locator('#multi_view_chooser')).toBeHidden();
  const before = [logins(1), logins(4)];

  await choose.click();
  await expect(choose).toHaveAttribute('aria-expanded', 'true');
  await expect(all).toBeChecked();
  await all.uncheck();
  await expect(show).toBeDisabled();
  await camera(1).check();
  await camera(4).check();
  await camera(6).check();
  expect(await all.evaluate((input: HTMLInputElement) => input.indeterminate)).toBe(true);
  await expect(page.locator('.multi-view-tile')).toHaveCount(4); // nothing changes before Show
  if (process.env.SHOT) await page.screenshot({ path: process.env.SHOT + '-choose.png' });
  await show.click();
  await expect(count).toHaveText('Cameras shown: 1–3 of 3 chosen');
  await expect(captions).toHaveText(['CAM-1 (10.0.0.1)', 'CAM-4 (10.0.0.4)', 'CAM-6 (10.0.0.6)']);
  await expect(page.locator('.multi-view-tile[data-phase="playing"]')).toHaveCount(3);
  expect([logins(1), logins(4)]).toEqual(before); // they went on
  await expect(page.locator('#multi_view_pages')).toBeHidden();
  await expect(choose).toBeFocused();

  // Kept, also after a reload.
  await page.reload();
  await page.locator('#password').fill('admin1234');
  await page.locator('#discovery_multi').click();
  await expect(captions).toHaveText(['CAM-1 (10.0.0.1)', 'CAM-4 (10.0.0.4)', 'CAM-6 (10.0.0.6)']);
  await choose.click();
  await expect(camera(4)).toBeChecked();
  await expect(camera(2)).not.toBeChecked();

  // Every camera ticked is no choice.
  await all.check();
  await show.click();
  await expect(count).toHaveText('Cameras shown: 1–4 of 6 listed');
  expect(await page.evaluate(() => localStorage.getItem('wisenet-multi-view-cameras'))).toBe('[]');
  await page.setViewportSize({ width: 390, height: 800 });
  await choose.click();
  expect(await page.evaluate(() => document.querySelector('#multi_view_modal')!.scrollWidth <= window.innerWidth)).toBe(true);
});

test('TC-131: no camera can stop the page', async ({ page }) => {
  await page.addInitScript(() => {
    const w = window as any;
    w.blocking = [];
    w.asked = [];
    const open = XMLHttpRequest.prototype.open;
    XMLHttpRequest.prototype.open = function (this: XMLHttpRequest, ...args: any[]) {
      (args[2] === false ? w.blocking : w.asked).push(args[1]);
      return (open as any).apply(this, args);
    };
  });
  const { up } = await openWithCameras(page, 4);
  up();
  await page.locator('#password').fill('admin1234');
  await page.locator('#discovery_multi').click();
  await expect(page.locator('.multi-view-tile[data-phase="playing"]')).toHaveCount(3);
  // The player asks for it by itself, for every camera.
  await expect.poll(() => page.evaluate(() => (window as any).asked.filter((url: string) => url.includes('getclientip')).length)).toBeGreaterThanOrEqual(3);
  await page.keyboard.press('Escape');

  // The same for Connect.
  await page.locator('#hostname').fill('10.0.0.4');
  await page.locator('#password').fill('admin1234');
  await page.locator('#password').dispatchEvent('change');
  await page.locator('#camera_connect').click();
  await expect.poll(() => page.evaluate(() => (window as any).asked.filter((url: string) => url.includes('10.0.0.4') && url.includes('getclientip')).length)).toBeGreaterThan(1);
  expect(await page.evaluate(() => (window as any).blocking)).toEqual([]);
});

test('TC-140: the bandwidth of each camera and of all together', async ({ page }) => {
  await openWithCameras(page, 4);
  await page.locator('#password').fill('admin1234');
  await page.locator('#password').dispatchEvent('change');
  await page.locator('#discovery_multi').click();
  await expect(tile(page, 1)).toHaveAttribute('data-phase', 'playing');
  await expect(tile(page, 4)).toHaveAttribute('data-phase', 'playing');
  const received = (n: number, ...seconds: number[]) => page.locator(`#multi_view_player${n}`).evaluate((player: any, bits) => {
    bits.forEach((one) => player.dispatch('statistics', { statistics: { type: 'recv', bits: one, totalBits: 0 } }));
    player.dispatch('statistics', { statistics: { type: 'fps', fps: 25 } });
  }, seconds);
  await received(1, 6000000, 2000000);
  await expect(tile(page, 1).locator('.stream-rate')).toHaveText('4.0 Mbps');
  await expect(page.locator('#multi_view_rate')).toHaveText(''); // the same as the only one
  await received(4, 500000);
  await expect(tile(page, 4).locator('.multi-view-caption')).toHaveText('CAM-4 (10.0.0.4)500 kbps');
  await expect(page.locator('#multi_view_rate')).toHaveText('Together: 4.5 Mbps');
  await page.keyboard.press('Escape');
  await page.locator('#discovery_multi').click();
  await expect(tile(page, 1)).toHaveAttribute('data-phase', 'playing');
  await expect(page.locator('.stream-rate:not(:empty)')).toHaveCount(0);
  await expect(page.locator('#multi_view_rate')).toHaveText('');
});
