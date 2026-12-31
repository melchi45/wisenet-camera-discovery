// docs/window-ui/TC.md TC-126 (FR-5.5). The mock SUNAPI server with the
// channels of a multi-sensor camera; the players' video is a stand-in.

import { test, expect, Page } from '@playwright/test';
import { fillCredentials, openPage, selectFirstDevice, startDiscovery } from './support';

const tile = (page: Page, channel: number) => page.locator('.channel-tile').filter({ has: page.getByText(`Channel ${channel}`, { exact: true }) });
const playing = (page: Page) => page.locator('.channel-tile[data-phase="playing"]');
/** What was called on the players so far: [channel, call, profile]. */
const calls = (page: Page): Promise<[number, string, string][]> => page.evaluate(() => (window as any).calls);
const callsSince = async (page: Page, count: number) => (await calls(page)).slice(count);

async function connect(page: Page, channels: number): Promise<{ logins: string[]; refuse: () => void; errors: string[] }> {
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
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await openPage(page);
  await page.evaluate(() => {
    const w = window as any;
    w.calls = [];
    const { PLAYING, PAUSED, STOPPED } = w.RTSPOverWebSocketPlayState;
    const proto = customElements.get('rtsp-over-websocket')!.prototype as any;
    const answer = (player: any, readyState: unknown, picture = false) => setTimeout(() => {
      player.dispatch('statechange', { readyState });
      if (picture) player.dispatch('timestamp', { mode: 'live', timestamp: '2026-01-01T00:00:00Z' });
    }, 30);
    const define = (name: string, readyState: unknown) => {
      proto[name] = function () {
        w.calls.push([Number(this.channel), name, this.getAttribute('profile')]);
        this._readyState = readyState;
        this.muted = name === 'play' ? true : this.muted;
        answer(this, readyState, name === 'play');
      };
    };
    define('play', PLAYING);
    define('stop', STOPPED);
    define('pause', PAUSED);
    define('resume', PLAYING);
    Object.defineProperty(proto, 'isplay', { get() { return this._readyState === PLAYING; } });
    Object.defineProperty(proto, 'ismute', { get() {
      if (this.channel === 3) throw new Error('The current profile is not support audio in.'); // as the real player does
      return this.muted !== false;
    } });
    proto.mute = function () { this.muted = true; this.dispatch('changemute', { status: true }); };
    proto.unmute = function () { this.muted = false; this.dispatch('changemute', { status: false }); };
  });
  await startDiscovery(page);
  await selectFirstDevice(page);
  await fillCredentials(page, 'admin', 'admin1234');
  await expect(page.locator('#multi_channels')).toBeHidden();
  await page.locator('#camera_connect').click();
  await expect(page.locator('#connection_status')).toHaveAttribute('data-phase', 'connected', { timeout: 15000 });
  return { logins, refuse: () => { refusing = true; }, errors };
}

const openGrid = async (page: Page, tiles = 4) => {
  await page.locator('#multi_channels').click();
  await expect(playing(page)).toHaveCount(tiles);
};

test('TC-126: the channels of a camera, and one of them in the controls', async ({ page }) => {
  await connect(page, 6);
  await expect(page.locator('#channel_grid')).toBeHidden(); // not without being asked, the first time
  const before = (await calls(page)).length;
  await openGrid(page);

  // The page's own stream ends; each channel plays its small picture.
  const opened = await callsSince(page, before);
  expect(opened[0].slice(0, 2)).toEqual([1, 'stop']);
  expect(opened.slice(1).sort()).toEqual([[1, 'play', 'small0'], [2, 'play', 'small1'], [3, 'play', 'small2'], [4, 'play', 'small3']]);
  await expect(page.locator('#rtsp-over-websocket1')).toBeHidden();
  await expect(page.locator('#channel_grid_count')).toHaveText('Channels 1–4 of 6');
  await expect(page.locator('#player_list option')).toHaveText(['rtsp-over-websocket2', 'rtsp-over-websocket3', 'rtsp-over-websocket4', 'rtsp-over-websocket5']);
  await expect(page.locator('#channel_grid_bar')).toBeInViewport();

  // Each way of choosing a channel moves all the controls to it, without a new stream.
  const chosen = async (n: number) => {
    await expect(page.locator('.channel-tile.is-selected')).toHaveCount(1);
    await expect(tile(page, n)).toHaveClass(/is-selected/);
    await expect(page.locator('#channel')).toHaveValue(String(n));
    await expect(page.locator('#player_list')).toHaveValue(`rtsp-over-websocket${n + 1}`);
    await expect(page.locator('#profile')).toHaveValue(`small${n - 1}`);
  };
  await chosen(1);
  const count = (await calls(page)).length;
  await tile(page, 3).click();
  await chosen(3);
  await page.locator('#channel').selectOption('2');
  await chosen(2);
  await page.locator('#player_list').selectOption('rtsp-over-websocket5');
  await chosen(4);
  expect(await callsSince(page, count)).toEqual([]);

  // Stop is for that channel; the buttons follow the choice.
  await page.locator('#stop_button').click();
  await expect(tile(page, 4)).toHaveAttribute('data-phase', 'stopped');
  await expect(page.locator('#play_button')).toBeEnabled();
  await expect(page.locator('#stop_button')).toBeDisabled();
  await tile(page, 1).click();
  await expect(page.locator('#play_button')).toBeDisabled();
  await expect(page.locator('#pause_button')).toBeEnabled();
  expect((await callsSince(page, count)).map((call) => call.slice(0, 2))).toEqual([[4, 'stop']]);

  // For all: only the stopped one starts, then all stop.
  await page.locator('label[for="channel_grid_scope_all"]').click();
  await page.locator('#play_button').click();
  await expect(playing(page)).toHaveCount(4);
  await page.locator('#pause_button').click();
  await expect(page.locator('#resume_button')).toBeEnabled();
  await page.locator('#resume_button').click();
  await expect(page.locator('#pause_button')).toBeEnabled();
  await page.locator('#stop_button').click();
  await expect(page.locator('.channel-tile[data-phase="stopped"]')).toHaveCount(4);
  const names = (await callsSince(page, count)).map((call) => call[1]);
  expect(names).toEqual(['stop', 'play', ...Array(4).fill('pause'), ...Array(4).fill('resume'), ...Array(4).fill('stop')]);
});

test('TC-126: one channel enlarged', async ({ page }) => {
  const { errors } = await connect(page, 4);
  await openGrid(page);
  const count = (await calls(page)).length;
  const small = (await tile(page, 2).boundingBox())!;
  await tile(page, 2).dblclick();
  await expect(tile(page, 1)).toBeHidden();
  await expect.poll(() => callsSince(page, count)).toEqual([[2, 'stop', 'big1'], [2, 'play', 'big1']]);
  expect((await tile(page, 2).boundingBox())!.width).toBeGreaterThan(small.width * 1.9);
  await expect(page.locator('#profile')).toHaveValue('big1');
  await expect(playing(page)).toHaveCount(4); // the others go on
  expect(await page.evaluate(() => document.fullscreenElement)).toBeNull();

  await page.keyboard.press('Escape');
  await expect(tile(page, 1)).toBeVisible();
  await expect.poll(async () => (await callsSince(page, count)).slice(2)).toEqual([[2, 'stop', 'small1'], [2, 'play', 'small1']]);

  // By the button too, and another channel takes its place.
  await page.locator('#channel_grid_enlarge').click();
  await page.locator('#channel').selectOption('3');
  await expect(tile(page, 3)).toBeVisible();
  await expect(tile(page, 2)).toBeHidden();
  await expect(page.locator('#profile')).toHaveValue('big2');
  await expect.poll(async () => (await calls(page)).pop()).toEqual([3, 'play', 'big2']);
  await page.locator('#channel_grid_enlarge').click();
  await expect(tile(page, 2)).toBeVisible();
  await expect(playing(page)).toHaveCount(4);
  expect(errors).toEqual([]);
});

test('TC-126: pages of four', async ({ page }) => {
  await connect(page, 6);
  await openGrid(page);
  await expect(page.locator('#channel_grid_previous')).toBeDisabled();
  await page.locator('#channel_grid_next').click();
  await expect(page.locator('#channel_grid_count')).toHaveText('Channels 5–6 of 6');
  await expect(playing(page)).toHaveCount(2);
  await expect(page.locator('#channel')).toHaveValue('5');
  await expect(page.locator('#channel_grid_next')).toBeDisabled();
  await page.locator('#channel').selectOption('2'); // on the other page
  await expect(page.locator('#channel_grid_count')).toHaveText('Channels 1–4 of 6');
  await expect(tile(page, 2)).toHaveClass(/is-selected/);
  await expect(playing(page)).toHaveCount(4);
  await expect(page.locator('rtsp-over-websocket')).toHaveCount(5); // the page's own and four
});

test('TC-140: the bandwidth of each channel', async ({ page }) => {
  await connect(page, 4);
  await openGrid(page);
  await page.locator('#rtsp-over-websocket3').evaluate((player: any) => player.dispatch('statistics', { statistics: { type: 'recv', bits: 1234567, totalBits: 1 } }));
  await expect(tile(page, 2).locator('.multi-view-caption')).toHaveText('Channel 21.2 Mbps');
  await expect(tile(page, 1).locator('.stream-rate')).toHaveText('');
  await page.locator('#rtsp-over-websocket3').evaluate((player: any) => {
    const { STOPPED } = (window as any).RTSPOverWebSocketPlayState;
    player._readyState = STOPPED;
    player.dispatch('statechange', { readyState: STOPPED });
  });
  await expect(tile(page, 2).locator('.stream-rate')).toHaveText('');
});

test('TC-126: sound and events of the selected channel only', async ({ page }) => {
  await connect(page, 4);
  await openGrid(page);
  const muted = () => page.locator('.channel-tile-player').evaluateAll((players) => players.map((player: any) => player.channel === 3 || player.ismute));
  await page.locator('#control_tab_audio_button').click();
  await page.locator('#unmute').click();
  expect(await muted()).toEqual([false, true, true, true]);
  await tile(page, 2).click();
  expect(await muted()).toEqual([true, false, true, true]);
  await expect(page.locator('#mute')).toBeEnabled();

  // Channel 4 says something; the controls are channel 2's.
  await page.locator('#rtsp-over-websocket5').evaluate((player: any) => {
    const { STOPPED } = (window as any).RTSPOverWebSocketPlayState;
    player.dispatch('changemute', { status: true });
    player._readyState = STOPPED;
    player.dispatch('statechange', { readyState: STOPPED });
  });
  await expect(tile(page, 4)).toHaveAttribute('data-phase', 'stopped');
  await expect(page.locator('#mute')).toBeEnabled();
  await page.locator('#control_tab_video_button').click();
  await expect(page.locator('#stop_button')).toBeEnabled();
  await expect(page.locator('#stream_status')).toBeVisible();
});

test('TC-126: closed, the page plays the selected channel; the next Connect opens it again', async ({ page }) => {
  await connect(page, 4);
  await openGrid(page);
  await tile(page, 3).click();
  const count = (await calls(page)).length;
  await page.locator('#multi_channels').click();
  await expect(page.locator('#rtsp-over-websocket1')).toBeVisible();
  await expect(page.locator('rtsp-over-websocket')).toHaveCount(1);
  expect(await callsSince(page, count)).toContainEqual([3, 'play', 'big2']);
  await expect(page.locator('#channel')).toHaveValue('3');
  await expect(page.locator('#player_list')).toHaveValue('rtsp-over-websocket1');

  await openGrid(page);
  await page.locator('#camera_disconnect').click();
  await expect(page.locator('rtsp-over-websocket')).toHaveCount(1);
  await expect(page.locator('#multi_channels')).toBeHidden();
  await page.locator('#camera_connect').click();
  await expect(playing(page)).toHaveCount(4);

  // Playback has one player, with the selected channel.
  await tile(page, 2).click();
  await page.locator('label[for="playback_radio"]').click();
  await expect(page.locator('rtsp-over-websocket')).toHaveCount(1);
  await expect(page.locator('#channel')).toHaveValue('2');
  await expect(page.locator('#multi_channels')).toBeHidden();
  await page.locator('label[for="live_radio"]').click();
  await expect(page.locator('#multi_channels')).toBeVisible();
});

test('TC-126: another password ends the grid and is used', async ({ page }) => {
  await connect(page, 4);
  await openGrid(page);
  await page.locator('#password').fill('changed1234');
  await page.locator('#password').press('Tab');
  await expect(page.locator('rtsp-over-websocket')).toHaveCount(1);
  expect(await page.locator('#rtsp-over-websocket1').evaluate((player: any) => player.password)).toBe('changed1234');
  await expect(page.locator('#connection_status')).toHaveAttribute('data-phase', 'connected', { timeout: 15000 });
});

const layout = (page: Page, size: number | string) => page.locator(`label[for="channel_grid_layout_${size}"]`);

test('TC-126: 1×1, 2×2 and 3×3; what stays on the page plays on', async ({ page }) => {
  const { errors } = await connect(page, 10);
  await openGrid(page);
  await expect(page.locator('#channel_grid_layout_4')).toBeChecked();
  await tile(page, 3).click();
  let count = (await calls(page)).length;

  // Nine: only the five others start.
  await layout(page, 9).click();
  await expect(playing(page)).toHaveCount(9);
  expect((await callsSince(page, count)).sort((a, b) => a[0] - b[0])).toEqual([5, 6, 7, 8, 9].map((n) => [n, 'play', `small${n - 1}`]));
  await expect(tile(page, 3)).toHaveClass(/is-selected/);
  await expect(page.locator('#player_list')).toHaveValue('rtsp-over-websocket4');
  await expect(page.locator('#channel_grid_count')).toHaveText('Channels 1–9 of 10');
  const boxOf = async (n: number) => (await tile(page, n).boundingBox())!;
  expect((await boxOf(9)).y).toBeGreaterThan((await boxOf(6)).y);
  expect((await boxOf(6)).y).toBe((await boxOf(4)).y);
  const panel = (await page.locator('#video-panel').boundingBox())!;
  expect((await boxOf(9)).y + (await boxOf(9)).height).toBeLessThanOrEqual(panel.y + panel.height + 1);
  const ids = await page.locator('.channel-tile-player').evaluateAll((players) => players.map(({ id }) => id));
  expect(new Set(ids).size).toBe(9);

  // One: the selected channel with its large picture; the others stop.
  await tile(page, 7).click();
  count = (await calls(page)).length;
  await layout(page, 1).click();
  await expect(page.locator('.channel-tile')).toHaveCount(1);
  await expect.poll(async () => (await calls(page)).pop()).toEqual([7, 'play', 'big6']);
  expect((await callsSince(page, count)).filter(([, call]) => call === 'stop')).toHaveLength(9);
  await expect(page.locator('#profile')).toHaveValue('big6');
  await expect(page.locator('#channel_grid_enlarge')).toBeHidden();
  await expect(page.locator('#channel_grid_count')).toHaveText('Channels 7 of 10');
  await expect(playing(page)).toHaveCount(1);
  await tile(page, 7).dblclick();
  await expect(page.locator('#channel_grid')).not.toHaveClass(/is-enlarged/);
  await page.locator('#channel_grid_next').click();
  await expect(page.locator('#channel')).toHaveValue('8');
  await expect.poll(async () => (await calls(page)).pop()).toEqual([8, 'play', 'big7']);

  // Four again: the page with channel 8, in the order of the channels.
  await layout(page, 4).click();
  await expect(playing(page)).toHaveCount(4);
  await expect(page.locator('#channel_grid_count')).toHaveText('Channels 5–8 of 10');
  await expect(page.locator('#profile')).toHaveValue('small7');
  expect((await boxOf(5)).x).toBeLessThan((await boxOf(6)).x);
  expect((await boxOf(7)).y).toBeGreaterThan((await boxOf(5)).y);
  expect(await page.locator('#player_list option').count()).toBe(4);

  // Remembered.
  await layout(page, 9).click();
  await page.locator('#multi_channels').click();
  await openGrid(page, 9);
  expect(errors).toEqual([]);
});

test('TC-126: 3×3 only where it shows more; sound and Enlarge across a change', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('wisenet-channel-grid-layout', '9'));
  const { errors } = await connect(page, 4);
  await openGrid(page);
  await expect(layout(page, 9)).toBeHidden();
  await expect(page.locator('#channel_grid_layout_4')).toBeChecked();
  await page.locator('#control_tab_audio_button').click();
  await tile(page, 2).click();
  await page.locator('#unmute').click();
  await page.locator('#channel_grid_enlarge').click();
  await expect.poll(async () => (await calls(page)).pop()).toEqual([2, 'play', 'big1']);
  const heard = () => page.locator('#rtsp-over-websocket3').evaluate((player: any) => player.ismute === false);
  await expect.poll(heard).toBe(true);
  const count = (await calls(page)).length;
  await layout(page, 1).click(); // the large picture already plays
  await expect(page.locator('.channel-tile')).toHaveCount(1);
  expect((await callsSince(page, count)).filter(([channel]) => channel === 2)).toEqual([]);
  await layout(page, 4).click();
  await expect(playing(page)).toHaveCount(4);
  await expect(tile(page, 1)).toBeVisible();
  await expect.poll(heard).toBe(true);
  expect(errors).toEqual([]);
});

test('TC-126: two channels, and one large with small ones beside it', async ({ page }) => {
  const { errors } = await connect(page, 7);
  await openGrid(page);
  const boxOf = async (n: number) => (await tile(page, n).boundingBox())!;
  await layout(page, '1x2').click();
  await expect(page.locator('#channel_grid_count')).toHaveText('Channels 1–2 of 7');
  expect((await boxOf(2)).y).toBe((await boxOf(1)).y);
  await layout(page, '2x1').click();
  expect((await boxOf(2)).x).toBe((await boxOf(1)).x);
  expect((await boxOf(2)).y).toBeGreaterThan((await boxOf(1)).y);

  // The selected channel is the large one, with its large picture.
  await layout(page, '1_5').click();
  await expect(playing(page)).toHaveCount(6);
  await expect(page.locator('#profile')).toHaveValue('big0');
  const [large, right, last] = [await boxOf(1), await boxOf(2), await boxOf(6)];
  expect(large.width / right.width).toBeGreaterThan(1.95);
  expect(right.x).toBeGreaterThan(large.x + large.width);
  expect(right.y).toBe(large.y);
  expect(last.y).toBeGreaterThan(large.y + large.height); // three below
  expect(Math.abs(large.width / large.height - 16 / 9)).toBeLessThan(0.05);
  const panel = (await page.locator('#video-panel').boundingBox())!;
  expect(last.y + last.height).toBeLessThanOrEqual(panel.y + panel.height + 1);

  // Another one takes the place, with the sound; only these two streams start again.
  await page.locator('#control_tab_audio_button').click();
  await page.locator('#unmute').click();
  let count = (await calls(page)).length;
  await tile(page, 4).click();
  await expect.poll(async () => (await callsSince(page, count)).filter(([, call]) => call === 'play').sort()).toEqual([[1, 'play', 'small0'], [4, 'play', 'big3']]);
  expect((await boxOf(4)).width).toBe(large.width);
  await expect(playing(page)).toHaveCount(6);
  await expect.poll(() => page.locator('.channel-tile.is-selected .channel-tile-player').evaluate((player: any) => player.ismute)).toBe(false);

  // Enlarged and back: it had the large picture already. Another channel meanwhile leaves one large picture.
  count = (await calls(page)).length;
  await page.locator('#channel_grid_enlarge').click();
  await expect(tile(page, 1)).toBeHidden();
  expect(await callsSince(page, count)).toEqual([]);
  await page.locator('#control_tab_video_button').click();
  await page.locator('#channel').selectOption('5');
  await page.locator('#channel_grid_enlarge').click();
  await expect(playing(page)).toHaveCount(6);
  expect(await page.locator('.channel-tile-player').evaluateAll((players) => players.map((player) => player.getAttribute('profile')).sort())).toEqual(['big4', 'small0', 'small1', 'small2', 'small3', 'small5']);

  // The second page has one channel only; 1+3.
  await page.locator('#channel_grid_next').click();
  await expect(page.locator('#channel_grid_count')).toHaveText('Channels 7 of 7');
  expect((await boxOf(7)).width).toBeGreaterThan(large.width);
  await layout(page, '1_3').click();
  await expect(page.locator('#channel_grid_count')).toHaveText('Channels 5–7 of 7');
  expect((await boxOf(7)).width / (await boxOf(5)).width).toBeGreaterThan(2.9);
  expect(errors).toEqual([]);
});

test('TC-126: no button for a camera with one channel', async ({ page }) => {
  await connect(page, 1);
  await expect(page.locator('#multi_channels')).toBeHidden();
});

test('TC-126: after a refused login the other channels do not try', async ({ page }) => {
  const { logins, refuse } = await connect(page, 4);
  refuse(); // the password was changed after Connect
  const before = logins.length;
  const count = (await calls(page)).length;
  await page.locator('#multi_channels').click();
  await expect(page.locator('.channel-tile[data-phase="refused"]')).toHaveCount(4);
  await expect(page.locator('#play_button')).toBeDisabled();
  expect(logins.length - before).toBeLessThanOrEqual(2); // one login: challenge and answer
  expect((await callsSince(page, count)).filter((call) => call[1] === 'play')).toEqual([]);
});
