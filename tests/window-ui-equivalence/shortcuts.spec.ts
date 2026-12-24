// docs/window-ui/TC.md TC-114 -- player keyboard shortcuts (SRS FR-6.16).
// New page only. Buttons are enabled by hand, so no stream is needed: a
// shortcut is defined as a click on the page's own button.

import { test, expect, type Page } from '@playwright/test';
import { NEW_URL } from '../../playwright.config';

const IDS = ['play_button', 'pause_button', 'resume_button', 'backward', 'forward', 'fullscreen'];

async function open(page: Page): Promise<void> {
  await page.goto(NEW_URL);
  await page.evaluate((ids) => {
    (window as any).clicked = [];
    // Capture on window: records the click and keeps it from the page's handlers.
    window.addEventListener('click', (event) => {
      const id = (event.target as HTMLElement).id;
      if (ids.includes(id)) {
        (window as any).clicked.push(id);
        event.stopImmediatePropagation();
      }
    }, true);
  }, IDS);
}

const enableOnly = (page: Page, enabled: string[]) => page.evaluate(([ids, on]) => {
  ids.forEach((id) => { (document.getElementById(id) as HTMLButtonElement).disabled = !on.includes(id); });
}, [IDS, enabled]);

const press = async (page: Page, key: string): Promise<string[]> => {
  await page.evaluate(() => { (window as any).clicked = []; });
  await page.keyboard.press(key);
  return page.evaluate(() => (window as any).clicked);
};

test.describe('FR-6.16 Player keyboard shortcuts', () => {
  test('TC-114: keys click the enabled button, and stay out of the way elsewhere', async ({ page }) => {
    await open(page);
    await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());

    await enableOnly(page, ['pause_button', 'fullscreen']);
    expect(await press(page, 'Space')).toEqual(['pause_button']);
    expect(await press(page, 'f')).toEqual(['fullscreen']);
    expect(await press(page, 'Control+f')).toEqual([]);
    await enableOnly(page, ['resume_button', 'backward', 'forward']);
    expect(await press(page, 'Space')).toEqual(['resume_button']);
    await enableOnly(page, ['backward', 'forward']);
    expect(await press(page, 'Space')).toEqual([]);

    // Frame steps exist in Playback only.
    const transport = (hidden: boolean) => page.evaluate((value) => {
      document.getElementById('playback_transport')!.hidden = value;
    }, hidden);
    await transport(true);
    expect(await press(page, 'ArrowRight')).toEqual([]);
    await transport(false);
    expect(await press(page, 'ArrowRight')).toEqual(['forward']);
    expect(await press(page, 'ArrowLeft')).toEqual(['backward']);

    // Typing, a focused button and an open dialog keep their own keys.
    await enableOnly(page, ['play_button', 'forward', 'fullscreen']);
    await page.locator('#hostname').fill('');
    expect(await press(page, 'f')).toEqual([]);
    expect(await press(page, 'Space')).toEqual([]);
    await expect(page.locator('#hostname')).toHaveValue('f ');
    await page.locator('#init').focus();
    expect(await press(page, 'Space')).toEqual([]);
    await page.evaluate(() => {
      (document.activeElement as HTMLElement).blur();
      document.getElementById('settings_modal')!.style.display = 'block';
    });
    expect(await press(page, 'f')).toEqual([]);
  });
});
