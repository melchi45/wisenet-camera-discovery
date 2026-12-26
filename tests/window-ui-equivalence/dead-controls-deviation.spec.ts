// TC-25 (Known dead controls stay inert) and TC-26 (the one documented,
// intentionally-not-reproduced deviation) -- see docs/window-ui/SRS.md's
// "Known dead controls" table and docs/window-ui/DESIGN.md's "Deviations
// from legacy behavior" section.
import { test, expect } from '@playwright/test';
import { MOCK_SUNAPI_PORT } from '../../playwright.config';
import { openPage, startDiscovery, fillCredentials, clickCheckbox } from './support';

// Controls the page shows but doesn't wire (SRS.md "Known dead controls").
const DEAD_CONTROL_IDS = [
  'talk',
  'media_record_stop', 'media_record_show',
];

test.describe('Known dead controls', () => {
  test.beforeEach(async ({ page }) => { await openPage(page); });

  test('TC-25: clicking every dead control does nothing and leaves the page responsive', async ({ page }) => {
    const errors: string[] = [];
    let dialogFired = false;
    page.on('pageerror', (e) => errors.push(e.message));
    page.on('dialog', (d) => { dialogFired = true; d.dismiss(); });

    for (const id of DEAD_CONTROL_IDS) {
      const control = page.locator('#' + id);
      if (await control.count() > 0) await control.evaluate((el: HTMLElement) => el.click());
    }

    expect(dialogFired).toBe(false);
    expect(errors).toEqual([]);
    await page.locator('#hostname').fill('still-alive');
    await expect(page.locator('#hostname')).toHaveValue('still-alive');
  });
});

test.describe('Documented deviation: #forward/#backward wired (SRS.md FR-6.11 v2.25)', () => {
  test.beforeEach(async ({ page }) => { await openPage(page); });

  test('TC-42: #forward/#backward call player.forward()/backward()', async ({ page }) => {
    // state.getSelectedPlayer() (videoControl.ts) resolves via
    // state.selectedPlayerId, only set by #player_list's own 'change'
    // handler (session.ts) -- not automatically just because the page's
    // one <rtsp-over-websocket> is the <select>'s only/default option.
    // Same pattern as TC-7 (session-device-profile.spec.ts) for selecting
    // the page's one player.
    await page.locator('#player_list').dispatchEvent('change');

    // Clicking each button calls the underlying element's own
    // forward()/backward() (stubbed on the instance so this test exercises
    // this repo's own click-wiring, not @melchi45/rtsp-over-websocket's
    // internal frame-stepping, which is that package's own concern).
    // #forward/#backward start `disabled` (playback.ts's setupPlayback())
    // and only become enabled via onstatechange() (videoControl.ts) once
    // playType is PLAYBACK -- a synthetic PAUSED statechange (not PLAYING)
    // both enables them AND doubles as this test's proof that they work
    // independent of Pause/Resume state, per the user's explicit request.
    const result = await page.evaluate(() => {
      const el = document.querySelector('rtsp-over-websocket') as any;
      let forwardCalled = 0;
      let backwardCalled = 0;
      el.forward = () => { forwardCalled++; };
      el.backward = () => { backwardCalled++; };
      el.playType = (window as any).RTSPOverWebSocketPlayType.PLAYBACK;
      const enableStepButtons = () => el.dispatchEvent(new CustomEvent('statechange', {
        detail: { readyState: (window as any).RTSPOverWebSocketPlayState.PAUSED, elementId: el.id },
      }));
      // Either click disables BOTH buttons until the player reports the
      // step finished (videoControl.ts's forward()/backward(), f1b78a2 --
      // a second step while one is in flight corrupts its direction), so
      // re-enable them before the second click, as the next statechange
      // would on a real device.
      enableStepButtons();
      (document.getElementById('forward') as HTMLButtonElement).click();
      enableStepButtons();
      (document.getElementById('backward') as HTMLButtonElement).click();
      return { forwardCalled, backwardCalled };
    });
    expect(result).toEqual({ forwardCalled: 1, backwardCalled: 1 });
  });
});

test.describe('Documented deviation: NVR dateInfo branch', () => {
  test.beforeEach(async ({ page }) => { await openPage(page); });

  test('TC-26: NVR device type + SUNAPI on keeps SUNAPI on and fills the channels', async ({ page }) => {
    // The original page always failed here: a TypeError turned SUNAPI off again
    // (DESIGN.md "Deviations from legacy behavior").
    await startDiscovery(page);
    await page.locator('#datatable tbody tr').nth(1).click();
    // FR-4.10: the page defaults #port to 80 on selection -- point it
    // back at the mock SUNAPI server (see support.ts's selectFirstDevice()).
    await page.locator('#port').fill(String(MOCK_SUNAPI_PORT));
    await page.locator('#port').dispatchEvent('change');
    await page.selectOption('#device_type', { index: 1 });
    await fillCredentials(page, 'admin', 'admin1234');

    await clickCheckbox(page, '#use_sunapi_client_checkbox');

    await page.waitForFunction(() => (document.getElementById('channel') as HTMLElement)?.tagName === 'SELECT');

    await expect(page.locator('#use_sunapi_client_checkbox')).toBeChecked();
  });
});
