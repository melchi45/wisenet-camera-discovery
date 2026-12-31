// TC-14..TC-19 -- SRS FR-6 (Video Control state machine), FR-7 (Playback),
// FR-8 (Audio). See docs/window-ui/TC.md's "Not verifiable in this
// environment" section for why FR-6/FR-8 use synthetic player events
// instead of a real stream.
import { test, expect, Page } from '@playwright/test';
import { openPage, startDiscovery, fillCredentials, expectState, selectFirstDevice } from './support';

/** Dispatches a synthetic 'statechange' CustomEvent on the one
 *  <rtsp-over-websocket> element -- substitutes for a real
 *  stream reaching that readyState (TC.md's documented boundary). */
async function dispatchStatechange(page: Page, stateName: 'PLAYING' | 'STOPPED' | 'PAUSED' | 'STEP'): Promise<void> {
  await page.evaluate((stateName) => {
    const el = document.querySelector('rtsp-over-websocket') as any;
    const readyState = (window as any).RTSPOverWebSocketPlayState[stateName];
    el.dispatchEvent(new CustomEvent('statechange', { detail: { readyState, elementId: el.id } }));
  }, stateName);
}

const BUTTON_IDS = ['play_button', 'stop_button', 'pause_button', 'resume_button', 'capture_button', 'capture2_button'];

test.describe('FR-6 Video Control state machine (synthetic statechange)', () => {
  test.beforeEach(async ({ page }) => { await openPage(page); });

  // Which buttons are disabled in each state.
  const DISABLED = {
    PLAYING: ['play_button', 'resume_button'],
    PAUSED: ['play_button', 'pause_button'],
    STEP: ['stop_button', 'pause_button'],
  };
  for (const stateName of ['PLAYING', 'PAUSED', 'STEP'] as const) {
    test(`TC-14: statechange(${stateName}) sets the buttons' disabled states`, async ({ page }) => {
      await dispatchStatechange(page, stateName);
      for (const id of BUTTON_IDS) {
        await expectState(page, '#' + id, { disabled: DISABLED[stateName].includes(id) });
      }
    });
  }

  test('TC-14: statechange(STOPPED) before any timestamp sets the stopped state', async ({ page }) => {
    // The original page threw here (no #timestamp_date yet) and kept the old
    // button states; see DESIGN.md "Deviations from legacy behavior".
    await dispatchStatechange(page, 'STOPPED');
    await expectState(page, '#play_button', { disabled: false });
    await expectState(page, '#stop_button', { disabled: true });
  });
});

test.describe('FR-8 Audio (synthetic player events)', () => {
  test.beforeEach(async ({ page }) => { await openPage(page); });

  test('TC-19: changemute/changevolume update the controls', async ({ page }) => {
    await page.evaluate(() => {
      const el = document.querySelector('rtsp-over-websocket') as any;
      el.dispatchEvent(new CustomEvent('changemute', { detail: { status: true } }));
    });
    await expectState(page, '#unmute', { disabled: false });
    await expectState(page, '#mute', { disabled: true });

    await page.evaluate(() => {
      const el = document.querySelector('rtsp-over-websocket') as any;
      el.dispatchEvent(new CustomEvent('changevolume', { detail: { volume: 3 } }));
    });
    await expect(page.locator('#volume')).toHaveValue('3');
  });
});

// Search is driven by the Event Timeline's preset buttons and the FR-7.8
// Calendar. The original page's typed date range has no equivalent (SRS.md
// FR-7.1-7.4, v2.0).
test.describe('FR-7 Playback (mock SUNAPI)', () => {
  test.beforeEach(async ({ page }) => {
    await openPage(page);
    await startDiscovery(page);
    await selectFirstDevice(page);
    await fillCredentials(page, 'admin', 'admin1234');

    // #playback_control starts display:none -- FR-6.3's onchangeplaytype()
    // only reveals it once "Playback" is selected over the default "Live"
    // radio.
    await page.locator('#playback_radio').evaluate((el: HTMLInputElement) => el.click());

    // Playback search needs SUNAPI On (SRS.md v2.51): turn it on, then click a
    // day with recordings, as playback-calendar.spec.ts's TC-32 does.
    await page.locator('#use_sunapi_client_checkbox').evaluate((el: HTMLInputElement) => el.click());
    await page.waitForFunction(() => (document.getElementById('channel') as HTMLElement)?.tagName === 'SELECT');
    await page.waitForFunction(() => ((document.getElementById('event_rules_type') as HTMLSelectElement | null)?.options.length ?? 0) > 0);
    await page.locator('#playback_calendar .calendar-day-has-recording').first().click();
    await page.waitForSelector('#timeline .event-timeline-item', { timeout: 10000 });
  });

  test('TC-15: Playback fills the Event Timeline (Overlapped Id + items) from a Calendar day search', async ({ page }) => {
    await page.waitForTimeout(500);
    // FR-15 (event-timeline-component's SRS): Overlapped Id now renders
    // inside the Event Timeline widget's own toolbar, not a standalone
    // #overlapped_id_area -- moved directly per the user's request.
    const overlappedIdHtml = await page.locator('#timeline .event-timeline-overlapped-id').innerHTML();
    expect(overlappedIdHtml).toContain('select');
    await expect(page.locator('#timeline')).toBeVisible();
    expect(await page.locator('#timeline .event-timeline-item').count()).toBeGreaterThan(0);
  });

  test('TC-16: Event Timeline preset buttons re-fetch a fresh Timeline range instead of only re-zooming', async ({ page }) => {
    await page.waitForTimeout(500);
    let timelineRequestUrl: string | null = null;
    page.on('request', (req) => {
      if (req.url().includes('msubmenu=timeline')) {
        timelineRequestUrl = req.url();
      }
    });
    await page.locator('.event-timeline-preset-btn', { hasText: '6H' }).click();
    await page.waitForTimeout(500);
    expect(timelineRequestUrl).not.toBeNull();
    expect(timelineRequestUrl!).toContain('msubmenu=timeline');
  });

  test('TC-18: the timeline renders all ~150 results of a search', async ({ page }) => {
    await page.locator('.event-timeline-preset-btn', { hasText: '1Y' }).click();
    await page.waitForTimeout(500);

    // Every result once in the overview row (tools/mock-sunapi-server's
    // fixture has 150), and the non-Normal ones again in their Rule's row.
    const overviewItemCount = await page.locator('#timeline .event-timeline-overview-row .event-timeline-item').count();
    const totalItemCount = await page.locator('#timeline .event-timeline-item').count();
    expect(overviewItemCount).toBe(150);
    expect(totalItemCount).toBeGreaterThan(overviewItemCount);
  });

  test('TC-17: Selected Time\'s "Has End Time" checkbox clears/restores the player\'s endTime', async ({ page }) => {
    await page.waitForTimeout(500);
    // Select an item first so Selected Time has both a start and an end
    // (Has End Time checked) -- a Calendar day click alone does not fill
    // Selected Time (TC.md v2.0), so the box would start unchecked and the
    // uncheck() below would be a no-op that never fires 'change'.
    // The mock's events are 20 to 10 hours old: in the first hours of a day, today has none.
    await page.locator('.event-timeline-preset-btn', { hasText: '1D' }).click();
    await page.waitForTimeout(500);
    await page.locator('#timeline .event-timeline-item:not(.evt-normal)').first().click();
    expect(await page.locator('#selected_has_end_time').isChecked()).toBe(true);
    // event-timeline FR-26 (v2.30): the end fields live in a popover.
    await page.locator('#timeline .event-timeline-end-toggle').click();
    await page.locator('#selected_has_end_time').uncheck();
    const endTimeAfterUncheck = await page.evaluate(() => (document.querySelector('rtsp-over-websocket') as any).endTime);
    expect(endTimeAfterUncheck).toBeNull();

    await page.locator('#selected_has_end_time').check();
    const endTimeAfterCheck = await page.evaluate(() => (document.querySelector('rtsp-over-websocket') as any).endTime);
    expect(endTimeAfterCheck).not.toBeNull();
  });
});
