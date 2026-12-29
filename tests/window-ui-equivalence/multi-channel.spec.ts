// docs/window-ui/TC.md TC-126 (FR-5.4). The mock SUNAPI server with the
// channels of a multi-sensor camera; the players' video is a stand-in.

import { test, expect, Page } from '@playwright/test';
import { fillCredentials, openPage, selectFirstDevice, startDiscovery } from './support';

const captions = (page: Page) => page.locator('.multi-view-tile').evaluateAll((tiles) => tiles
  .sort((a, b) => Number((a as HTMLElement).style.order) - Number((b as HTMLElement).style.order))
  .map((tile) => tile.querySelector('.multi-view-caption')!.textContent));
/** Every play() so far: [channel, profile]. */
const streams = (page: Page) => page.evaluate(() => (window as any).streams);

async function connect(page: Page, channels: number): Promise<{ logins: string[]; refuse: () => void }> {
  const logins: string[] = [];
  let refusing = false;
  const list = Array.from({ length: channels }, (_, i) => i);
  const answers: Record<string, unknown> = {
    'attributes.cgi': { Initialized: true, IsAndroid: false, MaxChannel: channels },
    videosource: { VideoSources: list.map((Channel) => ({ Channel, VideoSourceToken: `T${Channel}`, SensorCaptureFrameRate: 30 })) },
    videoprofilepolicy: { VideoProfilePolicies: list.map((Channel) => ({ Channel, DefaultProfile: 1, EventProfile: 1, RecordProfile: 1 })) },
    videoprofile: { VideoProfiles: list.map((Channel) => ({ Channel, Profiles: [
      { Profile: 1, Name: `big${Channel}`, EncodingType: 'H264', Resolution: '1920x1080', FrameRate: 30, Bitrate: 4096 },
      { Profile: 2, Name: `small${Channel}`, EncodingType: 'H264', Resolution: '640x480', FrameRate: 15, Bitrate: 512 },
    ] })) },
  };
  await page.route(/\/stw-cgi\//, async (route) => {
    const url = new URL(route.request().url());
    if (url.pathname.endsWith('/attributes.cgi')) logins.push(url.pathname);
    if (refusing) {
      await new Promise((resolve) => setTimeout(resolve, 200));
      await route.fulfill({ status: 401, body: '', headers: { 'Access-Control-Allow-Origin': '*' } });
      return;
    }
    const json = answers[url.pathname.split('/')[2]] ?? answers[url.searchParams.get('msubmenu') ?? ''];
    if (json === undefined) await route.fallback();
    else await route.fulfill({ json, headers: { 'Access-Control-Allow-Origin': '*' } });
  });
  await openPage(page);
  await page.evaluate(() => {
    const w = window as any;
    w.streams = [];
    const proto = customElements.get('rtsp-over-websocket')!.prototype as any;
    proto.play = function () {
      if (this.id === 'rtsp-over-websocket1') return;
      w.streams.push([Number(this.channel), this.getAttribute('profile')]);
      this.dispatch('statechange', { readyState: w.RTSPOverWebSocketPlayState.PLAYING });
      this.dispatch('timestamp', {});
    };
  });
  await startDiscovery(page);
  await selectFirstDevice(page);
  await fillCredentials(page, 'admin', 'admin1234');
  await expect(page.locator('#multi_channels')).toBeHidden();
  await page.locator('#camera_connect').click();
  await expect(page.locator('#connection_status')).toHaveAttribute('data-phase', 'connected', { timeout: 15000 });
  return { logins, refuse: () => { refusing = true; } };
}

test('TC-126: selected channels of one camera at once', async ({ page }) => {
  await connect(page, 6);
  await page.locator('#multi_channels').click();
  const count = page.locator('#multi_view_count');
  const box = (n: number) => page.locator('#multi_view_channels').getByLabel(`Channel ${n}`, { exact: true });
  await expect(count).toHaveText('Channels shown: 1–4 of 4 selected');
  await expect(page.locator('#multi_view_channels input')).toHaveCount(6);
  await expect(page.locator('.multi-view-tile[data-phase="playing"]')).toHaveCount(4);
  expect((await streams(page)).sort()).toEqual([[1, 'small0'], [2, 'small1'], [3, 'small2'], [4, 'small3']]);

  // One out, another in: the others go on without a new connection.
  await box(2).uncheck();
  await box(6).check();
  await expect(count).toHaveText('Channels shown: 1–4 of 4 selected');
  expect(await captions(page)).toEqual(['Channel 1', 'Channel 3', 'Channel 4', 'Channel 6']);
  await expect.poll(() => streams(page)).toHaveLength(5);
  expect((await streams(page))[4]).toEqual([6, 'small5']);
  expect(await page.locator('.multi-view-player').evaluateAll((players) => new Set(players.map((player) => player.id)).size)).toBe(4);

  // A fifth goes to a second page, and that page goes when it is empty.
  await box(5).check();
  await page.locator('#multi_view_next').click();
  expect(await captions(page)).toEqual(['Channel 6']);
  await box(6).uncheck();
  await expect(count).toHaveText('Channels shown: 1–4 of 4 selected');
  for (const n of [1, 3, 4, 5]) await box(n).uncheck();
  await expect(count).toHaveText('Channels shown: 0 of 0 selected');
  await expect(page.locator('.multi-view-tile')).toHaveCount(0);

  await page.keyboard.press('Escape');
  await expect(page.locator('rtsp-over-websocket')).toHaveCount(1);
  await expect(page.locator('#connection_status')).toHaveAttribute('data-phase', 'connected');

  // The list's 2x2 view has no channel choice, and Disconnect takes the button away.
  await page.locator('#discovery_multi').click();
  await expect(page.locator('#multi_view_channels')).toBeHidden();
  await page.keyboard.press('Escape');
  await page.locator('#camera_disconnect').click();
  await expect(page.locator('#multi_channels')).toBeHidden();
});

test('TC-126: no button for a camera with one channel', async ({ page }) => {
  await connect(page, 1);
  await expect(page.locator('#multi_channels')).toBeHidden();
});

test('TC-126: after a refused login the other channels do not try', async ({ page }) => {
  const { logins, refuse } = await connect(page, 4);
  refuse(); // the password was changed after Connect
  const before = logins.length;
  await page.locator('#multi_channels').click();
  await expect(page.locator('.multi-view-tile[data-phase="refused"]')).toHaveCount(4);
  expect(logins.length - before).toBeLessThanOrEqual(2); // one login: challenge and answer
  expect(await streams(page)).toEqual([]);
});
