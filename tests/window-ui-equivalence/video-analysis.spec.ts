// docs/video-analysis/TC.md VA-3, VA-4: the page as an extension, with a stand-in
// worker instead of the model and a drawn video.

import { test, expect, type Page } from '@playwright/test';
import { openPage } from './support';

const WORKER = `
  let busy = false;
  postMessage({ type: 'ready' });
  onmessage = ({ data }) => {
    if (busy) postMessage({ type: 'error', message: 'a second picture' });
    busy = true;
    const size = [data.picture.width, data.picture.height];
    data.picture.close();
    if (data.classes.includes('dog')) { postMessage({ type: 'error', message: 'no memory' }); return; }
    setTimeout(() => {
      busy = false;
      const found = data.classes.includes('person') ? [{ className: 'person', confidence: data.minConfidence + 0.2, x: 0.25, y: 0.5, width: 0.1, height: 0.4 }] : [];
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
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem('wisenet-analysis')!))).toEqual({ classes: ['person', 'bicycle', 'car', 'motorcycle', 'bus', 'truck'], minConfidence: 0.3, boxes: true });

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
