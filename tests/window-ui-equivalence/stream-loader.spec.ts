// docs/window-ui/TC.md TC-80 -- FR-6.15 "waiting for video" loader
// (src/shared-v2/modules/streamLoader.ts). New-page only (NEW_URL). No real
// RTSP stream exists in this suite, so the player element's own events
// (statechange / timestamp / waiting / rtsp / close) are dispatched directly,
// with the same detail shapes the player package dispatches.

import { test, expect, type Page } from '@playwright/test';
import { NEW_URL } from '../../playwright.config';

const PLAYER = '#rtsp-over-websocket1';
const OVERLAY = `${PLAYER} > .stream-loader`;

async function open(page: Page): Promise<void> {
  await page.goto(NEW_URL, { timeout: 60000 });
  await page.waitForTimeout(200);
}

async function fire(page: Page, type: string, detail: Record<string, unknown> = {}): Promise<void> {
  await page.evaluate(([t, d]) => {
    const el = document.getElementById('rtsp-over-websocket1')!;
    el.dispatchEvent(new CustomEvent(t as string, { detail: { elementId: 'rtsp-over-websocket1', ...(d as object) } }));
  }, [type, detail] as const);
}

async function setState(page: Page, name: 'PLAYING' | 'PAUSED' | 'STOPPED' | 'STEP'): Promise<void> {
  const readyState = await page.evaluate((n) => (window as any).RTSPOverWebSocketPlayState[n], name);
  await fire(page, 'statechange', { error: 0, readyState, message: '' });
}

test.describe('FR-6.15 stream loader', () => {
  test('TC-80a: the package loader is off; nothing shows before Play', async ({ page }) => {
    await open(page);
    expect(await page.locator(PLAYER).evaluate((el: any) => el.loading)).toBe(false);
    await expect(page.locator('#use_waiting_icon')).toBeChecked();
    await page.waitForTimeout(3000);
    await expect(page.locator(OVERLAY)).toHaveCount(0);
  });

  test('TC-80b: PLAYING with no frames shows the loader after the grace period; a frame hides it', async ({ page }) => {
    await open(page);
    await setState(page, 'PLAYING');
    await page.waitForTimeout(1200);
    await expect(page.locator(OVERLAY)).toHaveCount(0);
    await expect(page.locator(OVERLAY)).toBeVisible({ timeout: 4000 });
    await expect(page.locator(OVERLAY)).toContainText('Waiting for video…');
    await expect(page.locator(OVERLAY)).toContainText(/No video for \ds/);
    await fire(page, 'timestamp', { mode: 'live', timestamp: new Date().toISOString() });
    await expect(page.locator(OVERLAY)).toBeHidden();
  });

  test('TC-80c: RTSP keep-alives while stalled say the connection is alive', async ({ page }) => {
    await open(page);
    await setState(page, 'PLAYING');
    await fire(page, 'rtsp', { message: 'GET_PARAMETER rtsp://camera/profile2/media.smp RTSP/1.0' });
    await expect(page.locator(OVERLAY)).toContainText('connection alive', { timeout: 5000 });
  });

  test('TC-80d: Stop, Pause and close hide it at once and keep it hidden', async ({ page }) => {
    await open(page);
    for (const end of ['STOPPED', 'PAUSED', 'close'] as const) {
      await setState(page, 'PLAYING');
      await expect(page.locator(OVERLAY)).toBeVisible({ timeout: 5000 });
      if (end === 'close') await fire(page, 'close', { message: 'closed' });
      else await setState(page, end);
      await expect(page.locator(OVERLAY)).toBeHidden();
      await page.waitForTimeout(3200);
      await expect(page.locator(OVERLAY)).toBeHidden();
    }
  });

  test('TC-80e: a video `waiting` hint shows it without waiting for the grace period; not while paused', async ({ page }) => {
    await open(page);
    await fire(page, 'waiting', { media: 'video', waiting: true });
    await page.waitForTimeout(600);
    await expect(page.locator(OVERLAY)).toHaveCount(0);
    await setState(page, 'PLAYING');
    await fire(page, 'waiting', { media: 'video', waiting: true });
    await expect(page.locator(OVERLAY)).toBeVisible({ timeout: 1000 });
    await fire(page, 'statistics', { statistics: { media: 'video', fps: 20 } });
    await expect(page.locator(OVERLAY)).toBeHidden();
  });

  test('TC-80f: a leftover package loader div is removed on Stop', async ({ page }) => {
    await open(page);
    await page.locator(PLAYER).evaluate((el) => {
      const div = document.createElement('div');
      div.id = 'loader';
      div.className = 'loader';
      el.append(div);
    });
    await setState(page, 'PLAYING');
    await setState(page, 'STOPPED');
    await expect(page.locator(`${PLAYER} > div#loader`)).toHaveCount(0);
  });

  test('TC-80g: "Use Loading Icon when onwait state" off never shows it', async ({ page }) => {
    await open(page);
    await page.locator('#control_tab_tools_button').click();
    await page.locator('#use_waiting_icon').uncheck();
    await setState(page, 'PLAYING');
    await page.waitForTimeout(3500);
    await expect(page.locator(OVERLAY)).toHaveCount(0);
    await page.locator('#use_waiting_icon').check();
    await expect(page.locator(OVERLAY)).toBeVisible({ timeout: 2000 });
  });
});
