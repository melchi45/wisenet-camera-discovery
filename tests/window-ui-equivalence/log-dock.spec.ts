// docs/window-ui/TC.md TC-77 -- FR-2.8 log dock (src/shared-v2/modules/
// logDock.ts + split-layout.css). New-page only (NEW_URL): src/shared-v2/-only,
// same pattern as split-layout-persistence.spec.ts.
// The RTSP tab is opened by clicking its title: since FR-12.10 its <summary>
// also holds a Clear button, which can sit under the summary's centre point
// (where a plain summary click lands) and deliberately does not toggle.

import { test, expect, type Page } from '@playwright/test';
import { NEW_URL } from '../../playwright.config';

const TABS = ['debug_disclosure', 'discovery_disclosure', 'rtsp_disclosure', 'onvif_disclosure'];

async function open(page: Page): Promise<void> {
  await page.goto(NEW_URL, { timeout: 60000 });
  await page.waitForTimeout(200);
}

const box = (page: Page, selector: string) => page.locator(selector).evaluate((el) => {
  const r = el.getBoundingClientRect();
  return { top: r.top, bottom: r.bottom, left: r.left, right: r.right, width: r.width, height: r.height };
});

/** Waits until the dock is open, its handle is visible, and its height has
 *  stopped changing between two animation frames. */
async function waitForOpenDock(page: Page): Promise<void> {
  await expect(page.locator('#stage')).toHaveClass(/log-dock-open/);
  await expect(page.locator('#log_dock_drag')).toBeVisible();
  await expect.poll(() => page.evaluate(() => new Promise<boolean>((resolve) => {
    const h = () => document.getElementById('log_dock')!.getBoundingClientRect().height;
    const first = h();
    requestAnimationFrame(() => requestAnimationFrame(() => resolve(h() === first)));
  }))).toBe(true);
}

test.describe('FR-2.8 log dock', () => {
  test('TC-77a: the four log panels sit under the video as one tab row, all closed by default', async ({ page }) => {
    await open(page);
    const layout = await page.evaluate((ids) => ({
      inDock: ids.every((id) => document.getElementById(id)!.closest('#log_dock') !== null),
      inControlPanel: ids.some((id) => document.getElementById(id)!.closest('#control-panel') !== null),
      open: ids.map((id) => (document.getElementById(id) as HTMLDetailsElement).open),
      summaryTops: ids.map((id) => Math.round(document.querySelector(`#${id} > summary`)!.getBoundingClientRect().top)),
      stageHasVideoThenDock: (() => {
        const stage = document.getElementById('stage')!;
        return [...stage.children].map((c) => c.id);
      })(),
      dockOpenClass: document.getElementById('stage')!.classList.contains('log-dock-open'),
    }), TABS);
    expect(layout.inDock).toBe(true);
    expect(layout.inControlPanel).toBe(false);
    expect(layout.open).toEqual([false, false, false, false]);
    // FR-2.9: #playback_dock (hidden outside Playback) and FR-5.5's bar (hidden without the grid) sit between the video and the handle.
    expect(layout.stageHasVideoThenDock).toEqual(['video-panel', 'playback_dock', 'channel_grid_bar', 'log_dock_drag', 'log_dock']);
    expect(layout.dockOpenClass).toBe(false);
    for (const id of TABS) {
      await expect(page.locator(`#${id} > summary`)).toBeVisible();
    }
    // Closed: the dock is only the tab row, and the resize handle is hidden.
    // (FR-12.10 added header controls to Discovery/RTSP, so at this test's
    // narrow #stage the tabs wrap onto more rows -- compare against the tab
    // row itself rather than a fixed pixel count.)
    expect((await box(page, '#log_dock')).height).toBeLessThanOrEqual((await box(page, '#log_dock .log-dock-tabs')).height + 24);
    await expect(page.locator('#log_dock_drag')).toBeHidden();
  });

  test('TC-77b: opening a tab closes the others; the open panel fills the dock below the tab row', async ({ page }) => {
    await open(page);
    await page.locator('#debug_disclosure > summary').click();
    await page.locator('#rtsp_disclosure > summary .disclosure-title').click();
    const openStates = await page.evaluate((ids) => ids.map((id) => (document.getElementById(id) as HTMLDetailsElement).open), TABS);
    expect(openStates).toEqual([false, false, true, false]);
    await expect(page.locator('#stage')).toHaveClass(/log-dock-open/);
    await expect(page.locator('#log_dock_drag')).toBeVisible();

    const dock = await box(page, '#log_dock');
    const tabs = await box(page, '#log_dock .log-dock-tabs');
    const textarea = await box(page, '#rtsp');
    expect(dock.height).toBeGreaterThan(150);
    expect(textarea.top).toBeGreaterThanOrEqual(tabs.bottom);
    expect(textarea.bottom).toBeLessThanOrEqual(dock.bottom);
    expect(textarea.height).toBeGreaterThan(60);
    // Every tab header is still clickable while another panel is open.
    for (const id of TABS) {
      await expect(page.locator(`#${id} > summary`)).toBeVisible();
    }

    // Closing the open tab collapses the dock back to the tab row.
    await page.locator('#rtsp_disclosure > summary .disclosure-title').click();
    await expect(page.locator('#stage')).not.toHaveClass(/log-dock-open/);
    expect((await box(page, '#log_dock')).height).toBeLessThanOrEqual((await box(page, '#log_dock .log-dock-tabs')).height + 24);
  });

  test('TC-77c: a closed tab counts new lines in a badge; opening it clears the badge', async ({ page }) => {
    await open(page);
    await page.evaluate(() => {
      const el = document.querySelector('rtsp-over-websocket')!;
      for (let i = 0; i < 5; i++) {
        el.dispatchEvent(new CustomEvent('rtsp', { detail: { message: `RTSP/1.0 200 OK ${i}` } }));
      }
    });
    const badge = page.locator('#rtsp_disclosure .log-dock-badge');
    await expect(badge).toBeVisible();
    await expect(badge).toHaveText('5');
    await expect(page.locator('#debug_disclosure .log-dock-badge')).toBeHidden();

    await page.locator('#rtsp_disclosure > summary .disclosure-title').click();
    await expect(badge).toBeHidden();
    // While open, new lines don't count.
    await page.evaluate(() => {
      document.querySelector('rtsp-over-websocket')!.dispatchEvent(new CustomEvent('rtsp', { detail: { message: 'more' } }));
    });
    await page.waitForTimeout(100);
    await expect(badge).toBeHidden();
  });

  test('TC-77d: dragging the handle resizes the dock, and the height survives a reload', async ({ page }) => {
    await open(page);
    await page.locator('#debug_disclosure > summary').click();
    // logDock.ts opens the dock from the <details> 'toggle' event (an async
    // task) and settles its height via ResizeObserver, so on a slow runner
    // the dock can still be closed -- handle hidden, box all zeros -- right
    // after the click. Measure only once it is open and its height is stable.
    await waitForOpenDock(page);
    const before = (await box(page, '#log_dock')).height;
    const handle = await box(page, '#log_dock_drag');
    await page.mouse.move(handle.left + handle.width / 2, handle.top + handle.height / 2);
    await page.mouse.down();
    await page.mouse.move(handle.left + handle.width / 2, handle.top - 80, { steps: 5 });
    await page.mouse.up();
    await expect.poll(async () => (await box(page, '#log_dock')).height).toBeGreaterThan(before + 60);
    await expect.poll(() => page.evaluate(() => localStorage.getItem('wisenet-log-dock-height'))).not.toBeNull();
    const after = (await box(page, '#log_dock')).height;
    const stored = Number(await page.evaluate(() => localStorage.getItem('wisenet-log-dock-height')));
    expect(stored).toBeCloseTo(after, -1);

    await page.reload();
    await page.waitForTimeout(200);
    await page.locator('#debug_disclosure > summary').click();
    await waitForOpenDock(page);
    expect((await box(page, '#log_dock')).height).toBeCloseTo(after, -1);
  });

  test('TC-77e: row mode fits the video into the space the dock leaves, keeping its aspect ratio', async ({ page }) => {
    await open(page);
    await page.locator('#onvif_disclosure > summary').click();
    const panel = await box(page, '#video-panel');
    const player = await box(page, '#rtsp-over-websocket1');
    const dock = await box(page, '#log_dock');
    expect(player.bottom).toBeLessThanOrEqual(panel.bottom + 1);
    expect(player.top).toBeGreaterThanOrEqual(panel.top - 1);
    expect(panel.bottom).toBeLessThanOrEqual(dock.top);
    expect(player.width / player.height).toBeCloseTo(16 / 9, 1);
  });

  test('TC-77f: portrait layout stacks video, dock and Control vertically', async ({ browser }) => {
    const context = await browser.newContext({ viewport: { width: 700, height: 1100 } });
    const page = await context.newPage();
    await open(page);
    await expect(page.locator('#container')).toHaveClass(/split-portrait/);
    await page.locator('#debug_disclosure > summary').click();
    const video = await box(page, '#video-panel');
    const dock = await box(page, '#log_dock');
    const control = await box(page, '#control-panel');
    expect(dock.top).toBeGreaterThanOrEqual(video.bottom);
    expect(control.top).toBeGreaterThanOrEqual(dock.bottom);
    expect(dock.height).toBeGreaterThan(150);
    await context.close();
  });
});
