// docs/window-ui/TC.md TC-118 -- playback bookmarks (SRS FR-7.11). New page
// only; the position comes from a synthetic `timestamp` event.

import { readFileSync } from 'fs';
import { test, expect, type Page } from '@playwright/test';
import { NEW_URL } from '../../playwright.config';

const report = (page: Page, iso: string) => page.evaluate((timestamp) => {
  document.querySelector('rtsp-over-websocket')!.dispatchEvent(new CustomEvent('timestamp', {
    detail: { mode: 'playback', timestamp },
  }));
}, iso);
const setHost = (page: Page, host: string) => page.evaluate((value) => {
  (document.querySelector('rtsp-over-websocket') as any).hostname = value;
}, host);

test.describe('FR-7.11 Playback bookmarks', () => {
  test('TC-118: add at the current position, go back to it, other device, export, delete', async ({ page }) => {
    await page.goto(NEW_URL);
    await page.evaluate(() => { document.getElementById('playback_transport')!.hidden = false; });
    await setHost(page, '10.0.0.5');
    await page.locator('#bookmark_button').click();
    await expect(page.locator('#bookmark_add')).toBeDisabled();
    await expect(page.locator('#bookmark_empty')).toBeVisible();
    await page.keyboard.press('Escape');

    await report(page, '2026-12-16T03:24:19.500Z');
    await page.locator('#bookmark_button').click();
    // The recording goes on while the note is typed: the bookmark does not move.
    await report(page, '2026-12-16T03:30:00.000Z');
    await page.locator('#bookmark_note').fill('=person, red');
    await page.keyboard.press('Enter');
    const rows = page.locator('#bookmark_table tbody tr');
    await expect(rows).toHaveCount(1);
    await expect(rows.first()).toContainText('10.0.0.5');

    const waiting = page.waitForEvent('download');
    await page.locator('#bookmark_export').click();
    const csv = readFileSync(await (await waiting).path(), 'utf8').split('\r\n');
    expect(csv[1]).toMatch(/^2026-12-16T03:24:19\.500Z,/);
    expect(csv[1]).toContain(`"'=person, red"`);

    await page.reload();
    await page.evaluate(() => { document.getElementById('playback_transport')!.hidden = false; });
    await setHost(page, '10.0.0.6');
    await page.locator('#bookmark_button').click();
    const go = rows.first().getByRole('button', { name: 'Go to' });
    await expect(go).toBeDisabled();
    await expect(go).toHaveAttribute('title', /^Connect to 10\.0\.0\.5/);
    await page.keyboard.press('Escape');

    await setHost(page, '10.0.0.5');
    await page.locator('#bookmark_button').click();
    await go.click();
    await expect(page.locator('#bookmark_modal')).toBeHidden();
    expect(await page.evaluate(() => new Date((document.querySelector('rtsp-over-websocket') as any).startTime).toISOString()))
      .toMatch(/^2026-12-16T03:24:19/);

    await page.locator('#bookmark_button').click();
    await rows.first().getByRole('button', { name: 'Delete' }).click();
    await expect(page.locator('#bookmark_empty')).toBeVisible();
  });
});
