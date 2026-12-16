// dynamicLayout.ts's #drag row-split-ratio persistence -- requested
// directly by the user. New-page only (NEW_URL) -- this feature is
// src/shared-v2/-only (docs/window-ui/DESIGN.md's "Dynamic split layout"),
// same pattern as textarea-search.spec.ts/log-archive-and-settings.spec.ts.

import { test, expect } from '@playwright/test';
import { NEW_URL } from '../../playwright.config';

const STORAGE_KEY = 'wisenet-row-split-ratio';

test.describe('Split layout: row-mode ratio persistence', () => {
  test('dragging #drag persists the new ratio, and it survives a reload', async ({ page }) => {
    // Default Playwright viewport (1280x720) is landscape -- row mode,
    // where #drag is visible/draggable (dynamicLayout.ts's own comment:
    // column mode hides it entirely).
    await page.goto(NEW_URL, { timeout: 60000 });
    await page.waitForTimeout(200);

    const before = await page.evaluate(() => localStorage.getItem('wisenet-row-split-ratio'));
    expect(before).toBeNull();

    const containerBox = (await page.locator('#container').boundingBox())!;
    const dragBox = (await page.locator('#drag').boundingBox())!;

    // Drag #drag to roughly 70% of the container's width.
    const targetX = containerBox.x + containerBox.width * 0.7;
    await page.mouse.move(dragBox.x + dragBox.width / 2, dragBox.y + dragBox.height / 2);
    await page.mouse.down();
    await page.mouse.move(targetX, dragBox.y + dragBox.height / 2);
    await page.mouse.up();

    const storedAfterDrag = await page.evaluate((key) => localStorage.getItem(key), STORAGE_KEY);
    expect(storedAfterDrag).not.toBeNull();
    const ratioAfterDrag = Number(storedAfterDrag);
    // Roughly 70%, allowing slack for the exact pixel math/clamping.
    expect(ratioAfterDrag).toBeGreaterThan(55);
    expect(ratioAfterDrag).toBeLessThan(85);

    // A fresh load should restore #stage's flex-basis (FR-2.8; #video-panel's before) from what was
    // just persisted, not the code's own hardcoded default (30).
    await page.reload();
    await page.waitForTimeout(200);
    const flexBasisAfterReload = await page.locator('#stage').evaluate((el: HTMLElement) => el.style.flexBasis);
    expect(parseFloat(flexBasisAfterReload)).toBeCloseTo(ratioAfterDrag, 0);
  });

  test('the ratio is clamped to [10, 90] even for an extreme drag', async ({ page }) => {
    await page.goto(NEW_URL, { timeout: 60000 });
    await page.waitForTimeout(200);

    const containerBox = (await page.locator('#container').boundingBox())!;
    const dragBox = (await page.locator('#drag').boundingBox())!;

    await page.mouse.move(dragBox.x + dragBox.width / 2, dragBox.y + dragBox.height / 2);
    await page.mouse.down();
    // Drag far past the container's own right edge.
    await page.mouse.move(containerBox.x + containerBox.width + 500, dragBox.y + dragBox.height / 2);
    await page.mouse.up();

    const stored = await page.evaluate((key) => localStorage.getItem(key), STORAGE_KEY);
    expect(Number(stored)).toBeLessThanOrEqual(90);
  });
});
