// docs/video-analysis/TC.md VA-3, VA-4: the page as an extension, with a stand-in
// worker instead of the model and a drawn video.

import { existsSync, readFileSync } from 'fs';
import path from 'path';
import { test, expect, type Page } from '@playwright/test';
import { MOCK_SUNAPI_PORT } from '../../playwright.config';
import { openPage } from './support';

const WORKER = `
  let busy = false;
  postMessage({ type: 'ready' });
  onmessage = ({ data }) => {
    if (busy) postMessage({ type: 'error', message: 'a second picture' });
    busy = true;
    const asked = Math.round(data.minConfidence / 0.6 * 100) / 100; // the engine asks for weaker boxes too
    if (asked === 0.7) self.shift = Math.min(0.4, (self.shift ?? 0) + 0.02);
    const size = [data.picture.width, data.picture.height];
    data.picture.close();
    if (data.classes.includes('dog')) { postMessage({ type: 'error', message: 'no memory' }); return; }
    setTimeout(() => {
      busy = false;
      const found = data.classes.includes('person') ? [{ className: 'person', confidence: asked + 0.2, x: 0.25 + (self.shift ??= 0), y: 0.5, width: 0.1, height: 0.4 }] : [];
      postMessage({ type: 'detections', detections: found, ms: 20, size });
    }, 60);
  };`;

async function openAsExtension(page: Page): Promise<void> {
  await page.route('**/analysis/worker.js', (route) => route.fulfill({ contentType: 'text/javascript', body: WORKER }));
  await page.addInitScript(() => {
    const event = () => ({ addListener() {}, removeListener() {} });
    const area = { get: (_keys: unknown, done?: (items: object) => void) => (done ? done({}) : Promise.resolve({})), set: (_items: unknown, done?: () => void) => (done ? done() : Promise.resolve()) };
    (window as any).chrome = {
      storage: { local: area, sync: area, onChanged: event() },
      runtime: {
        id: 'test', onMessage: event(), onConnect: event(), sendMessage: (_message: unknown, done?: (reply: unknown) => void) => done?.({}),
        getURL: (name: string) => name, getManifest: () => ({ version: '0' }),
        connect: () => ({ onMessage: event(), onDisconnect: event(), postMessage() {}, disconnect() {} }),
        connectNative: () => ({ onMessage: event(), onDisconnect: event(), postMessage() {}, disconnect() {} }),
      },
    };
  });
  await openPage(page);
  await page.locator('#control_tab_tools_button').click();
}

/** A 640x320 video in the selected player, in place of a camera's. */
const showVideo = (page: Page) => page.evaluate(() => {
  const w = window as any;
  const player = document.querySelector('rtsp-over-websocket') as any;
  w.playState = 1;
  Object.defineProperty(player, 'readyState', { configurable: true, get: () => w.playState });
  const canvas = document.createElement('canvas');
  [canvas.width, canvas.height] = [640, 320];
  const context = canvas.getContext('2d')!;
  let n = 0;
  setInterval(() => { context.fillStyle = `hsl(${n++ % 360} 50% 50%)`; context.fillRect(0, 0, 640, 320); }, 40);
  const video = document.createElement('video');
  [video.muted, video.autoplay] = [true, true];
  video.style.cssText = 'display:block;width:100%;height:100%;object-fit:contain';
  video.srcObject = canvas.captureStream(25);
  const wrapper = document.createElement('div');
  wrapper.style.cssText = 'position:relative;width:100%;height:100%';
  wrapper.append(video);
  player.replaceChildren(wrapper);
});

async function standInForPeople(page: Page): Promise<void> {
  // The stand-in compares the color in the middle of a person.
  await page.route('**/analysis/people.js', (route) => route.fulfill({ contentType: 'text/javascript', body: `
    onmessage = ({ data }) => {
      const context = new OffscreenCanvas(128, 256).getContext('2d');
      context.drawImage(data, 0, 0);
      const color = context.getImageData(64, 128, 1, 1).data.slice(0, 3);
      const length = Math.hypot(...color) || 1;
      postMessage({ type: 'vector', vector: Float32Array.from(color, (value) => value / length), ms: 1, size: [data.width, data.height] });
    };` }));
}

/** A file of the right size in the browser's storage. */
async function putPeopleModel(page: Page): Promise<void> {
  await page.evaluate(async () => {
    const folder = await (await navigator.storage.getDirectory()).getDirectoryHandle('analysis-models', { create: true });
    const file = await (await folder.getFileHandle('person_reid_youtu_2021nov_int8bq.onnx', { create: true })).createWritable();
    await file.truncate(29203236);
    await file.close();
  });
}

const turnPeople = (page: Page, on: boolean) => page.locator('#settings_people_enabled').evaluate((input: HTMLInputElement, value) => {
  input.checked = value;
  input.dispatchEvent(new Event('change'));
}, on);

test('VA-3: boxes and counts for the video that plays', async ({ page }) => {
  await openAsExtension(page);
  const line = page.locator('#analysis_state');
  const boxes = page.locator('.analysis-overlay rect');
  await expect(page.locator('#analysis_control')).toBeVisible();
  expect(page.workers()).toHaveLength(0);
  await page.locator('#analysis_enabled').check();
  await expect(line).toHaveText('Waiting for video');

  await showVideo(page);
  await expect(line).toHaveText(/^\d\.\d pictures\/s · Person 1$/);
  await expect(page.locator('.analysis-overlay text')).toHaveText('Person 70%');
  // Where the box is on the screen, against the picture within the <video>.
  const place = await page.evaluate(() => {
    const video = document.querySelector('rtsp-over-websocket video')!.getBoundingClientRect();
    const box = document.querySelector('.analysis-overlay rect')!.getBoundingClientRect();
    const scale = Math.min(video.width / 640, video.height / 320);
    const [left, top] = [video.x + (video.width - 640 * scale) / 2, video.y + (video.height - 320 * scale) / 2];
    return [(box.x - left) / (640 * scale), (box.y - top) / (320 * scale), box.width / (640 * scale), box.height / (320 * scale)];
  });
  [0.25, 0.5, 0.1, 0.4].forEach((expected, i) => expect(Math.abs(place[i] - expected)).toBeLessThan(0.02));

  // Settings: at once, and kept.
  await page.locator('#analysis_confidence').selectOption('0.3');
  await expect(page.locator('.analysis-overlay text')).toHaveText('Person 50%');
  await page.locator('#analysis_boxes').uncheck();
  await expect(boxes).toHaveCount(0);
  await expect(line).toContainText('Person 1');
  await page.locator('#analysis_boxes').check();
  await page.getByRole('group', { name: 'What to look for' }).getByLabel('Person').uncheck();
  await expect(line).toContainText('Nothing found');
  await expect(boxes).toHaveCount(0);
  await page.getByRole('group', { name: 'What to look for' }).getByLabel('Person').check();
  await expect(boxes).toHaveCount(1);
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem('wisenet-analysis')!))).toEqual({ classes: ['person', 'bicycle', 'car', 'motorcycle', 'bus', 'truck'], minConfidence: 0.3, boxes: true, model: 'nano', device: 'auto', detail: 'auto', people: false, keepDays: 0, unusual: false });

  // A stop takes the boxes away, also when an answer comes late; the next video brings them back.
  await page.evaluate(() => { (window as any).playState = 0; });
  await expect(boxes).toHaveCount(0);
  await expect(line).toHaveText('Waiting for video');
  await page.waitForTimeout(300);
  await expect(boxes).toHaveCount(0);
  await showVideo(page);
  await expect(boxes).toHaveCount(1);

  // A failure is told and ends it.
  await page.getByRole('group', { name: 'What to look for' }).getByLabel('Dog').check();
  await expect(line).toHaveText('Video analysis failed: no memory');
  await expect(page.locator('#analysis_enabled')).not.toBeChecked();
  await expect(boxes).toHaveCount(0);
  await expect.poll(() => page.workers().length).toBe(0);
  await page.getByRole('group', { name: 'What to look for' }).getByLabel('Dog').uncheck();
  await page.locator('#analysis_enabled').check();
  await expect(boxes).toHaveCount(1);
  await page.locator('#analysis_enabled').uncheck();
  await expect(line).toHaveText('');
  await expect(boxes).toHaveCount(0);
  await expect.poll(() => page.workers().length).toBe(0);
});

test('VA-4: not outside the extension', async ({ page }) => {
  await openPage(page);
  await page.locator('#control_tab_tools_button').click();
  await expect(page.locator('#analysis_control')).toBeHidden();
});

test('VA-8: draw a zone and a line; what enters and crosses is told', async ({ page }) => {
  await openAsExtension(page);
  await page.locator('#analysis_draw_zone').click();
  await expect(page.locator('#analysis_rules_message')).toHaveText('Play a video first');
  await showVideo(page);
  await page.evaluate(() => { (document.querySelector('rtsp-over-websocket') as any).hostname = '192.168.7.7'; });
  /** Clicks parts of the picture. */
  const clickAt = async (points: [number, number][], double = false) => {
    const { x, y, width, height } = await page.evaluate(() => {
      const video = document.querySelector('rtsp-over-websocket video')!.getBoundingClientRect();
      const scale = Math.min(video.width / 640, video.height / 320);
      return { x: video.x + (video.width - 640 * scale) / 2, y: video.y + (video.height - 320 * scale) / 2, width: 640 * scale, height: 320 * scale };
    });
    for (const [i, [px, py]] of points.entries()) {
      if (double && i === points.length - 1) await page.mouse.dblclick(x + px * width, y + py * height);
      else await page.mouse.click(x + px * width, y + py * height);
    }
  };
  const rows = page.locator('.analysis-rule');
  await page.locator('#analysis_draw_zone').click();
  await clickAt([[0.45, 0.6]]);
  await page.keyboard.press('Escape');
  await expect(page.locator('.analysis-editor')).toHaveCount(0);
  await expect(rows).toHaveCount(0);

  await page.locator('#analysis_draw_zone').click();
  await clickAt([[0.45, 0.6], [0.9, 0.6], [0.9, 0.98], [0.45, 0.98]], true);
  await expect(rows).toHaveCount(1);
  const points = (await rows.first().locator('.analysis-rule-points').inputValue()).split(' ').map((pair) => pair.split(',').map(Number));
  [[45, 60], [90, 60], [90, 98], [45, 98]].forEach((expected, i) => expected.forEach((value, k) => expect(Math.abs(points[i][k] - value)).toBeLessThan(1)));
  await rows.first().getByLabel('Name').fill('Gate <b>');
  await page.locator('#analysis_draw_line').click();
  await clickAt([[0.4, 0.5], [0.4, 0.98]]);
  await expect(rows).toHaveCount(2);
  await rows.nth(1).getByLabel('Rule').selectOption('crossAgainst');
  await expect(rows.nth(1).getByLabel('Limit')).toBeHidden();

  // The person stands to the left, then walks through the line into the zone.
  await page.locator('#analysis_enabled').check();
  await expect(page.locator('.analysis-overlay polygon')).toHaveCount(1);
  await expect(page.locator('.analysis-rule-name')).toHaveText(['Gate <b>', 'Line 1']);
  await page.waitForTimeout(2500);
  await page.locator('#analysis_confidence').selectOption('0.7');
  const toasts = page.locator('#onvif_toast_stack');
  await expect(toasts).toContainText('Analysis: Line 1', { timeout: 15000 });
  await expect(toasts).toContainText('Analysis: Gate <b>', { timeout: 15000 });
  if (process.env.SHOT) await page.screenshot({ path: process.env.SHOT });
  await page.locator('#onvif_disclosure summary').click();
  await page.locator('#event_history_button').click();
  const history = page.locator('#event_history_table tbody tr');
  await expect(history).toHaveCount(2);
  await expect(history.nth(0)).toContainText('192.168.7.7');
  await expect(history.nth(0)).toContainText('Enters · Person 90%');
  await expect(history.nth(1)).toContainText('Crosses against the arrow · Person 90%');
  await page.keyboard.press('Escape');

  // Typed points; a wrong one changes nothing. Another camera has its own.
  const typed = rows.first().locator('.analysis-rule-points');
  await typed.fill('10,10 20');
  await typed.press('Tab');
  await expect(typed).toHaveAttribute('aria-invalid', 'true');
  await typed.fill('10,10 20,10 20,20');
  await typed.press('Tab');
  await expect(typed).not.toHaveAttribute('aria-invalid', 'true');
  const stored = () => page.evaluate(() => JSON.parse(localStorage.getItem('wisenet-analysis-rules') ?? '{}'));
  expect((await stored())['192.168.7.7/0'] ?? (await stored())['192.168.7.7/1']).toHaveLength(2);
  await page.evaluate(() => { (document.querySelector('rtsp-over-websocket') as any).hostname = '192.168.7.8'; });
  await expect(rows).toHaveCount(0);
  await page.evaluate(() => { (document.querySelector('rtsp-over-websocket') as any).hostname = '192.168.7.7'; });
  await expect(rows).toHaveCount(2);
  await rows.first().getByRole('button', { name: 'Delete' }).click();
  await rows.first().getByRole('button', { name: 'Delete' }).click();
  await expect(rows).toHaveCount(0);
  expect(await stored()).toEqual({});
});

test('VA-9: the cameras of the multi-camera view take turns', async ({ page }) => {
  await page.route(/^http:\/\/10\.0\.0\.\d+(:80)?\/stw-cgi\//, async (route) => {
    const { pathname, search } = new URL(route.request().url());
    await route.fulfill({ response: await route.fetch({ url: `http://127.0.0.1:${MOCK_SUNAPI_PORT}${pathname}${search}` }) });
  });
  await page.addInitScript(() => {
    localStorage.setItem('wisenet-saved-devices', JSON.stringify({ kind: 'wisenet-saved-devices', version: 1, devices: [1, 2, 3].map((n) => ({
      name: `CAM-${n}`, ip: `10.0.0.${n}`, mac: '', port: '80', url: '', protocol: 'http', site: '', note: '' })) }));
    localStorage.setItem('wisenet-analysis', JSON.stringify({ classes: ['person'], minConfidence: 0.7, boxes: true }));
    // The right half of the second camera only.
    localStorage.setItem('wisenet-analysis-rules', JSON.stringify({ '10.0.0.2/1': [{ id: 'a', name: 'Gate', kind: 'enter', object: 'person', limit: 1,
      points: [{ x: 0.5, y: 0 }, { x: 1, y: 0 }, { x: 1, y: 1 }, { x: 0.5, y: 1 }] }] }));
  });
  await standInForPeople(page);
  await openAsExtension(page);
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.evaluate(() => {
    const w = window as any;
    // The native host, for the cameras' SUNAPI.
    w.chrome.runtime.connectNative = () => {
      let tell: (message: unknown) => void = () => {};
      return {
        onMessage: { addListener: (listener: typeof tell) => { tell = listener; }, removeListener() {} }, onDisconnect: { addListener() {}, removeListener() {} }, disconnect() {},
        postMessage: async ({ command, requestId, url }: any) => {
          if (command !== 'httpRequest') return;
          const response = await fetch(url);
          tell({ type: 'httpResponse', requestId, status: response.status, statusText: 'OK', headers: { 'content-type': 'application/json' }, body: await response.text() });
        },
      };
    };
    (customElements.get('rtsp-over-websocket')!.prototype as any).play = function () {
      Object.defineProperty(this, 'readyState', { configurable: true, get: () => (this.gone ? 0 : 1) });
      const canvas = document.createElement('canvas');
      [canvas.width, canvas.height] = [320, 160];
      const context = canvas.getContext('2d')!;
      let n = 0;
      setInterval(() => { context.fillStyle = `hsl(${n++ % 360} 50% 50%)`; context.fillRect(0, 0, 320, 160); }, 40);
      const video = document.createElement('video');
      [video.muted, video.autoplay] = [true, true];
      video.srcObject = canvas.captureStream(25);
      const wrapper = document.createElement('div');
      wrapper.append(video);
      this.replaceChildren(wrapper);
      this.dispatch('statechange', { readyState: w.RTSPOverWebSocketPlayState.PLAYING });
      this.dispatch('timestamp', {});
    };
  });
  await page.locator('#password').fill('admin1234');
  await page.locator('#password').dispatchEvent('change');
  // The page's own analysis waits meanwhile.
  await showVideo(page);
  await page.locator('#analysis_enabled').check();
  await expect(page.locator('#analysis_state')).toHaveText(/pictures\/s · Person 1$/);
  await page.locator('#datatable_search').fill('CAM-');
  await page.locator('#discovery_multi').click();
  await expect(page.locator('.multi-view-tile[data-phase="playing"]')).toHaveCount(3);
  await expect(page.locator('.multi-view-tile .analysis-overlay')).toHaveCount(0);

  await page.locator('#multi_view_analyze').check();
  const line = page.locator('#multi_view_analysis_state');
  await expect(line).toHaveText(/^\d+\.\d pictures\/s · Person 3/);
  await expect(page.locator('.multi-view-tile .analysis-overlay rect')).toHaveCount(3);
  await expect(page.locator('.multi-view-tile').nth(1).locator('.analysis-rule-name')).toHaveText('Gate');
  await expect(page.locator('.multi-view-tile .analysis-rule-name')).toHaveCount(1);
  await expect(line).toContainText(/CAM-2 \(10\.0\.0\.2\): Gate$/, { timeout: 15000 });

  // FR-10 in the view: everybody with the camera's name, over the view.
  await expect(page.locator('#multi_view_people')).toBeHidden();
  await putPeopleModel(page);
  await turnPeople(page, true);
  await page.locator('#multi_view_people').click();
  await expect(page.locator('#people_list .person-card')).toHaveCount(3, { timeout: 15000 });
  for (const n of [1, 2, 3]) await expect(page.locator('#people_list .person-card', { hasText: `CAM-${n} (10.0.0.${n})` })).toHaveCount(1);
  await page.keyboard.press('Escape');
  await expect(page.locator('#people_modal')).toBeHidden();
  await expect(page.locator('#multi_view_modal')).toBeVisible();
  await turnPeople(page, false);

  // A camera that stops loses its box; the others go on.
  await page.locator('#multi_view_player1').evaluate((player: any) => { player.gone = true; });
  await expect(line).toContainText('Person 2');
  await expect(page.locator('.multi-view-tile .analysis-overlay')).toHaveCount(2);
  expect(page.workers()).toHaveLength(2);
  await page.keyboard.press('Escape');
  await expect.poll(() => page.workers().length).toBe(1);
  await expect(page.locator('#analysis_state')).toHaveText(/pictures\/s · Person 1$/);
  await expect(line).toHaveText('');
  await expect(page.locator('#multi_view_analyze')).not.toBeChecked();
  await page.locator('#onvif_disclosure summary').click();
  await page.locator('#event_history_button').click();
  await expect(page.locator('#event_history_table tbody tr')).toHaveCount(1); // once, and only the camera with the zone
  await expect(page.locator('#event_history_table tbody tr')).toContainText('10.0.0.2');
  expect(errors).toEqual([]);
});

test('VA-12: the engine\'s settings start a running analysis again, and are kept', async ({ page }) => {
  await openAsExtension(page);
  await page.locator('#analysis_enabled').check();
  await showVideo(page);
  const engine = page.locator('#analysis_engine');
  await expect(engine).toHaveText('Processor · Fast · 2×2 · 20 ms'); // automatic: 640 wide, and quick
  const set = (name: string, value: string) => page.locator(`#settings_analysis_${name}`).evaluate((select: HTMLSelectElement, chosen) => {
    select.value = chosen;
    select.dispatchEvent(new Event('change'));
  }, value);
  await set('detail', '3x2');
  await expect(engine).toHaveText('Processor · Fast · 3×2 · 20 ms');
  // There is no graphics card here: it says so and goes on.
  await set('device', 'gpu');
  await expect(engine).toHaveText('Processor · Fast · 3×2 · 20 ms · no usable graphics card');
  // Not downloaded: the built-in one is used.
  await set('model', 'small');
  await expect(page.locator('#settings_analysis_state')).toHaveText('Not on this PC yet (36 MB). Until then, Fast is used.');
  await expect(engine).toHaveText(/the chosen model is not on this PC yet/);
  await expect(page.locator('#analysis_state')).toHaveText(/Person 1$/);
  await page.locator('#analysis_enabled').uncheck();
  await expect(engine).toHaveText('');
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem('wisenet-analysis')!))).toMatchObject({ model: 'small', device: 'gpu', detail: '3x2' });
});

test('VA-16: who looks alike on another camera', async ({ page }) => {
  await standInForPeople(page);
  await openAsExtension(page);
  const people = page.locator('#analysis_people');
  const box = page.locator('#settings_people_enabled');
  const turn = (on: boolean) => turnPeople(page, on);
  // Off at first: no button, no worker.
  await expect(box).not.toBeChecked();
  await expect(people).toBeHidden();
  await showVideo(page);
  // The person's box is filled with one color for each camera address.
  await page.evaluate(() => {
    const w = window as any;
    const player = document.querySelector('rtsp-over-websocket') as any;
    const canvas = document.createElement('canvas');
    [canvas.width, canvas.height] = [640, 320];
    const context = canvas.getContext('2d')!;
    let n = 0;
    setInterval(() => {
      context.fillStyle = n++ % 2 === 0 ? '#555' : '#565656';
      context.fillRect(0, 0, 640, 320);
      context.fillStyle = w.coat;
      context.fillRect(150, 140, 110, 170);
    }, 40);
    w.watch = (address: string, coat: string) => { [player.hostname, w.coat] = [address, coat]; };
    w.watch('10.0.0.1', '#c00000');
    player.querySelector('video').srcObject = canvas.captureStream(25);
  });
  await page.locator('#analysis_enabled').check();
  await expect(page.locator('#analysis_state')).toHaveText(/Person 1$/);
  expect(page.workers()).toHaveLength(1);

  // On, without the model: it says where to get it.
  await turn(true);
  await expect(page.locator('#settings_people_state')).toHaveText('Not on this PC yet (29 MB). Until then, nobody is compared.');
  await people.click();
  const message = page.locator('#people_message');
  await expect(message).toHaveText(/^The model for comparing people is not on this PC yet/);
  await page.keyboard.press('Escape');
  await putPeopleModel(page);
  await turn(true);
  await expect(page.locator('#settings_people_state')).toHaveText('On this PC (29 MB)');

  await people.click();
  const cards = page.locator('#people_list .person-card');
  await expect(cards).toHaveCount(1, { timeout: 15000 });
  await expect(cards).toContainText('10.0.0.1');
  await expect(message).toHaveText('');
  const watch = (address: string, coat: string) => page.evaluate(([a, c]) => (window as any).watch(a, c), [address, coat]);
  await watch('10.0.0.2', '#b01010');
  await expect(cards).toHaveCount(2, { timeout: 15000 });
  await watch('10.0.0.3', '#0000c0');
  await expect(cards).toHaveCount(3, { timeout: 15000 });

  // Newest first. The first camera's person looks like the second's, and not like the third's.
  await cards.nth(2).click();
  await expect(cards.nth(2)).toHaveAttribute('aria-pressed', 'true');
  const similar = page.locator('#people_similar_list .person-card');
  await expect(similar).toHaveCount(1);
  await expect(similar).toContainText('10.0.0.2');
  await expect(similar).toContainText(/(9\d|100)% alike/);
  await cards.nth(0).click();
  await expect(similar).toHaveCount(0);
  await expect(page.locator('#people_no_similar')).toBeVisible();
  // More pictures come in, and the keyboard stays where it is.
  await cards.nth(1).focus();
  await page.waitForTimeout(2500);
  await expect(cards.nth(1)).toBeFocused();
  await page.locator('#people_camera').selectOption('10.0.0.2/1');
  await expect(cards).toHaveCount(1);
  await page.locator('#people_camera').selectOption('');
  await expect(cards).toHaveCount(3);

  // Nothing of it is stored, and off forgets everybody.
  expect(await page.evaluate(() => JSON.stringify({ ...localStorage }).includes('10.0.0.2'))).toBe(false);
  await page.locator('#analysis_enabled').evaluate((input: HTMLInputElement) => input.click());
  await page.locator('#people_forget').click();
  await expect(cards).toHaveCount(0);
  await expect(message).toHaveText(/^Nobody yet/);
  await page.keyboard.press('Escape');
  await turn(false);
  await expect(people).toBeHidden();
  await expect.poll(() => page.workers().length).toBe(0);
});

// docs/window-ui/TC.md TC-158 (FR-6.17).
test('TC-158: pixel density of something marked in the picture', async ({ page }) => {
  await openAsExtension(page);
  const message = page.locator('#density_message');
  const measure = page.locator('#density_measure');
  const enough = page.locator('#density_table tr[data-enough="true"]');
  await measure.click();
  await expect(message).toHaveText('Play a video first');
  await showVideo(page);
  await page.waitForFunction(() => (document.querySelector('rtsp-over-websocket video') as HTMLVideoElement).readyState >= 2); // its first picture
  const clickAt = async (px: number, py: number) => {
    const { x, y, scale } = await page.evaluate(() => {
      const video = document.querySelector('rtsp-over-websocket video')!.getBoundingClientRect();
      const size = Math.min(video.width / 640, video.height / 320);
      return { x: video.x + (video.width - 640 * size) / 2, y: video.y + (video.height - 320 * size) / 2, scale: size };
    });
    await page.mouse.click(x + px * scale, y + py * scale);
  };
  const numbers = async () => (await message.textContent())!.match(/About (\d+) pixels per meter; one pixel is ([\d.]+) mm\. Measured in the 640 × 320 picture/)!.slice(1).map(Number);

  await expect(page.locator('#density_length')).toHaveValue('0.9');
  await measure.click();
  await expect(message).toContainText('Click both ends');
  await page.keyboard.press('Escape');
  await expect(message).toHaveText('');
  await measure.click();
  await clickAt(200, 160);
  await clickAt(317, 160); // 117 pixels for 0.9 m
  const [density, mm] = await numbers();
  expect(Math.abs(density - 130)).toBeLessThan(4);
  expect(Math.abs(mm - 7.7)).toBeLessThan(0.3);
  await expect(enough).toHaveCount(4);
  await expect(enough.last()).toContainText('Perceive');
  await expect(page.locator('.analysis-editor')).toHaveCount(0);
  await page.locator('#density_control').screenshot({ path: test.info().outputPath('density.png') });

  // Another length, with a comma; a short line; no length.
  await page.locator('#density_length').fill('0,2');
  await expect(page.locator('#density_object')).toHaveValue('own');
  await measure.click();
  await clickAt(200, 160);
  await clickAt(317, 160);
  expect(Math.abs((await numbers())[0] - 585)).toBeLessThan(15);
  await expect(enough).toHaveCount(6);
  await measure.click();
  await clickAt(200, 160);
  await clickAt(208, 160);
  await expect(message).toHaveText('The line is too short. Choose something larger.');
  await expect(page.locator('#density_table')).toBeHidden();
  await page.locator('#density_length').fill('a door');
  await measure.click();
  await expect(message).toContainText('between 0.05 and 50 m');

  // When the video stops, a line that is being drawn goes too.
  await page.locator('#density_object').selectOption('person');
  await expect(page.locator('#density_length')).toHaveValue('1.7');
  await measure.click();
  await expect(page.locator('.analysis-editor')).toHaveCount(1);
  await page.evaluate(() => {
    const w = window as any;
    w.playState = w.RTSPOverWebSocketPlayState.STOPPED;
    const player = document.querySelector('rtsp-over-websocket')!;
    player.dispatchEvent(new CustomEvent('statechange', { detail: { elementId: player.id, readyState: w.playState } }));
  });
  await expect(page.locator('.analysis-editor')).toHaveCount(0);
  await expect(message).toHaveText('');
});

test('VA-18: when somebody was seen is kept and found', async ({ page }) => {
  await openAsExtension(page);
  await showVideo(page);
  await page.evaluate(() => { (document.querySelector('rtsp-over-websocket') as any).hostname = '192.168.7.7'; });
  const line = page.locator('#analysis_state');
  const rows = page.locator('#recordings_seen_table tbody tr');
  const count = page.locator('#recordings_count');
  // Off at first: nothing is kept.
  await expect(page.locator('#analysis_keep')).toHaveValue('0');
  await page.locator('#analysis_enabled').check();
  await expect(line).toContainText('Person 1');
  await page.locator('#analysis_search').click();
  await expect(page.locator('#recordings_show')).toHaveValue('any');
  await expect(count).toHaveText('Found: 0');
  await page.keyboard.press('Escape');

  await page.locator('#analysis_keep').selectOption('30');
  await page.waitForTimeout(1500);
  await page.locator('#analysis_search').click();
  await expect(rows).toHaveCount(1);
  await expect(rows.first()).toContainText('192.168.7.7 · Channel ');
  await expect(rows.first()).toContainText('Person');
  await expect(rows.first()).toContainText('Not recorded');
  await page.screenshot({ path: test.info().outputPath('seen.png') });
  await page.locator('#recordings_show').selectOption('car');
  await expect(rows).toHaveCount(0);
  await page.locator('#recordings_show').selectOption('person');
  await page.locator('#recordings_day').fill('2026-01-01');
  await expect(rows).toHaveCount(0);
  await page.locator('#recordings_day').fill(''); // the last 7 days
  await expect(rows).toHaveCount(1);
  await page.locator('#recordings_show').selectOption('recordings');
  await expect(page.locator('#recordings_seen_table')).toBeHidden();
  await expect(page.locator('#recordings_times')).toBeHidden();
  await page.keyboard.press('Escape');

  // Kept after a reload, no picture among it, and deleted on request.
  await page.reload();
  await page.locator('#control_tab_tools_button').click();
  await expect(page.locator('#analysis_keep')).toHaveValue('30');
  await page.locator('#analysis_search').click();
  await expect(rows).toHaveCount(1);
  const kept = await page.evaluate(() => new Promise<any[]>((resolve) => {
    const request = indexedDB.open('wisenet-seen');
    request.onsuccess = () => { request.result.transaction('seen').objectStore('seen').getAll().onsuccess = (event) => resolve((event.target as IDBRequest).result); };
  }));
  expect(Object.keys(kept[0]).sort()).toEqual(['camera', 'className', 'from', 'id', 'most', 'rules', 'to']);
  page.once('dialog', (ask) => void ask.accept());
  await page.locator('#recordings_forget').click();
  await expect(rows).toHaveCount(0);
});

test('VA-19: recordings are analyzed for the search', async ({ page }) => {
  await openAsExtension(page);
  const [fixture, dash] = ['video.mp4', 'video-00001.m4s'].map((name) => path.join(__dirname, '..', 'extension', 'fixtures', 'vp9', name));
  expect(existsSync(dash)).toBe(true);
  const file = (id: string, name: string, more: object) => ({ id, name, folder: '/r', isFolder: false, size: 15000, changed: new Date(2027, 0, 1, 23).getTime(), hasEvidence: false, isMade: true, ...more });
  const list = [file('1', '10.1.2.3_ch1_20270101-100000.mp4', {}), file('2', '10.1.2.3_ch1_20270101-110000', { isFolder: true, size: null }), file('3', '10.1.2.3_ch1_20270101-120000.mp4', {}),
    file('4', '10.1.2.3_ch1_20270101-130000.mp4', { changed: Date.now() + 5000 })]; // still being recorded
  await page.route('**/recorded/**', (route) => {
    const [id, name] = new URL(route.request().url()).pathname.split('/').slice(2);
    if (id === 'list') return route.fulfill({ json: list });
    if (id === '3') return route.fulfill({ contentType: 'video/mp4', body: 'no video' });
    const body = readFileSync(name === 'video' ? fixture : path.join(path.dirname(fixture), name));
    const [, from, to] = /bytes=(\d+)-(\d*)/.exec(route.request().headers().range ?? '') ?? [];
    if (from === undefined) return route.fulfill({ contentType: 'video/mp4', body, headers: { 'Accept-Ranges': 'bytes' } });
    const end = to === '' ? body.length - 1 : Math.min(Number(to), body.length - 1);
    return route.fulfill({ status: 206, contentType: 'video/mp4', body: body.subarray(Number(from), end + 1), headers: { 'Accept-Ranges': 'bytes', 'Content-Range': `bytes ${from}-${end}/${body.length}` } });
  });
  await page.evaluate(() => {
    (window as any).chrome.runtime.connectNative = () => {
      let listener: (message: unknown) => void = () => {};
      return { onMessage: { addListener: (one: typeof listener) => { listener = one; } }, onDisconnect: { addListener() {} }, disconnect() {},
        postMessage: ({ command, requestId }: any) => setTimeout(() => listener({ type: 'recordingDone', requestId, ...(command === 'recordingList' ? { url: `${location.origin}/recorded/` } : { folder: '/r' }) }), 0) };
    };
  });
  const line = page.locator('#recordings_saved');
  const seen = page.locator('#recordings_seen_table tbody tr');
  const rows = page.locator('#recordings_table tbody tr');
  await page.locator('#recordings_open').click();
  await expect(rows).toHaveCount(4);
  await page.locator('#recordings_analyze').click();
  await expect(page.locator('#recordings_save_stop')).toBeVisible();
  await expect(line).toContainText('Analyzed: 2 of 3 recordings. Found: 2', { timeout: 30000 });
  await expect(line).toContainText('10.1.2.3_ch1_20270101-120000.mp4: ');
  await expect(rows.nth(3).getByRole('button', { name: 'Analyze again' })).toBeVisible();
  await expect(rows.nth(1).getByRole('button', { name: 'Analyze', exact: true })).toBeVisible();

  await page.locator('#recordings_show').selectOption('person');
  await page.locator('#recordings_day').fill('2027-01-01');
  await expect(seen).toHaveCount(2);
  await expect(seen.nth(1)).toContainText('1/1/2027, 10:00:00 AM – 10:00:03 AM');
  await seen.nth(1).getByRole('button', { name: 'Play' }).click();
  await expect.poll(() => page.locator('#recordings_video').evaluate((video: HTMLVideoElement) => video.currentTime)).toBeGreaterThan(0.2);

  // Again: nothing is there twice. Stop keeps what came until then.
  await page.locator('#recordings_show').selectOption('recordings');
  await rows.nth(3).getByRole('button', { name: 'Analyze again' }).click();
  await expect(line).toContainText('Analyzed: 1 of 1 recordings. Found: 1');
  await page.locator('#recordings_show').selectOption('person');
  await expect(seen).toHaveCount(2);
});

test('VA-21: what is usual at an hour, and a person where there is never anybody', async ({ page }) => {
  await openAsExtension(page);
  await showVideo(page);
  await page.evaluate(() => { (document.querySelector('rtsp-over-websocket') as any).hostname = '192.168.7.7'; });
  const message = page.locator('#usual_message');
  await page.locator('#analysis_usual').click();
  await expect(message).toContainText('"Keep for the search" is off.');
  await expect(message).toContainText('Nothing was counted yet.');
  await expect(page.locator('#usual_known')).toBeHidden();
  await expect(page.locator('#usual_tell')).not.toBeChecked();
  await page.locator('#usual_tell').check();
  await page.keyboard.press('Escape');

  // Four weeks: nobody at any hour, 12 vehicles, and 90 of them in one hour two days ago.
  const strange = await page.evaluate(() => new Promise<number>((resolve) => {
    const camera = `192.168.7.7/${(document.querySelector('rtsp-over-websocket') as any).channel ?? 1}`;
    const request = indexedDB.open('wisenet-counts', 1);
    request.onsuccess = () => {
      const transaction = request.result.transaction('counts', 'readwrite');
      const hour = new Date().setMinutes(0, 0, 0);
      const odd = hour - 48 * 3600_000;
      for (let i = 1; i <= 28 * 24; i++) {
        const from = hour - i * 3600_000;
        for (const [group, count] of [['person', 0], ['vehicle', from === odd ? 90 : 12]] as const) transaction.objectStore('counts').put({ id: `${camera} ${from} ${group} live 1`, camera, group, from, watched: 3600_000, count });
      }
      transaction.oncomplete = () => { request.result.close(); resolve(new Date(odd).getHours()); };
    };
  }));
  await page.locator('#analysis_keep').selectOption('7');
  await page.locator('#analysis_enabled').check();
  const toast = page.locator('.onvif-toast, [class*="toast"]').filter({ hasText: 'People: 1, more than usual (0)' }).first();
  await expect(toast).toBeVisible();
  await page.waitForTimeout(1000);
  await page.locator('#analysis_enabled').uncheck();

  await page.locator('#analysis_usual').click();
  await expect(message).toHaveText('');
  await expect(page.locator('#usual_table tbody tr')).toHaveCount(24);
  await expect(page.locator('#usual_none')).toBeHidden(); // both groups are in the list
  await page.locator('#usual_group').selectOption('vehicle');
  await expect(page.locator('#usual_table tbody tr').nth((strange + 12) % 24).locator('td').first()).toHaveText('12');
  const lines = page.locator('#usual_list li');
  await expect(lines).toHaveCount(1); // the hour that goes on is not among them
  await expect(lines).toContainText('Vehicles: 90, more than usual (12)');
  await page.screenshot({ path: test.info().outputPath('usual.png') });
  await lines.getByRole('button').click();
  await expect(page.locator('#usual_modal')).toBeHidden();
  await expect(page.locator('#recordings_after')).toHaveValue(`${String(strange).padStart(2, '0')}:00`);
  page.once('dialog', (ask) => void ask.accept());
  await page.locator('#recordings_forget').click();
  await page.keyboard.press('Escape');
  await page.locator('#analysis_usual').click();
  await expect(message).toHaveText('Nothing was counted yet.');
});
