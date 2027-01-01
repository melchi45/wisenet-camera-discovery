// TC-81 -- SRS FR-7.9 (v2.91, src/shared-v2/ only): Playback UI cleanup.
// New page only. Player state is driven with synthetic events (same boundary
// as TC-14/TC-80: no real stream in this environment).
import { test, expect, Page } from '@playwright/test';
import { NEW_URL, MOCK_SUNAPI_PORT } from '../../playwright.config';

async function openNewPage(browser: any): Promise<Page> {
  const context = await browser.newContext({ ignoreHTTPSErrors: true });
  const page = await context.newPage();
  await page.route('https://img.icons8.com/**', (route: any) => route.abort());
  await page.goto(NEW_URL);
  await page.waitForTimeout(200);
  // state.getSelectedPlayer() needs #player_list's own change handler to run.
  await page.locator('#player_list').dispatchEvent('change');
  return page;
}

/** Connects to the mock camera with Play Type on Playback. */
async function connectForPlayback(page: Page): Promise<void> {
  await page.goto(NEW_URL);
  await page.waitForTimeout(200);
  // Disabled while another test has the automatic discovery of the shared server on; the rows come then too.
  await page.locator('#init').evaluate((button: HTMLButtonElement) => button.click());
  await page.waitForSelector('#datatable tbody tr:nth-child(1)');
  await page.locator('#datatable tbody tr').first().click();
  await page.locator('#port').fill(String(MOCK_SUNAPI_PORT));
  await page.locator('#port').dispatchEvent('change');
  await page.locator('#username').fill('admin');
  await page.locator('#username').dispatchEvent('change');
  await page.locator('#password').fill('admin1234');
  await page.locator('#password').dispatchEvent('change');
  await page.locator('#playback_radio').evaluate((el: HTMLInputElement) => el.click());
  await page.locator('#use_sunapi_client_checkbox').evaluate((el: HTMLInputElement) => el.click());
  await page.waitForFunction(() => ((document.getElementById('event_rules_type') as HTMLSelectElement | null)?.options.length ?? 0) > 0);
  await page.waitForFunction(() => (document.querySelector('rtsp-over-websocket') as any)?.sunapiClient != null);
}

/** Same bootstrap as playback-calendar.spec.ts: Playback + SUNAPI On against
 *  the mock server, then a Calendar day click so #timeline is populated. */
async function openPlaybackWithTimeline(browser: any, overlappedIds?: string[], beforeGoto?: (page: Page) => Promise<void>, contextOptions: Record<string, unknown> = {}): Promise<Page> {
  const context = await browser.newContext({ ignoreHTTPSErrors: true, ...contextOptions });
  const page = await context.newPage();
  await page.route('https://img.icons8.com/**', (route: any) => route.abort());
  if (beforeGoto !== undefined) {
    await beforeGoto(page);
  }
  if (overlappedIds !== undefined) {
    await page.route(/msubmenu=overlapped/, (route: any) => route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ OverlappedIDList: overlappedIds }),
    }));
  }
  await connectForPlayback(page);
  await page.locator('#playback_calendar .calendar-day-has-recording').first().click();
  await page.waitForSelector('#timeline .event-timeline-item', { timeout: 10000 });
  return page;
}

/** `withLocal` false sends only the true-UTC `timestamp` field, which
 *  ontimestamp() places on the timeline as that exact instant. */
async function dispatchTimestamp(page: Page, utcMs: number, withLocal = true): Promise<void> {
  await page.evaluate(({ utcMs, withLocal }) => {
    const el = document.querySelector('rtsp-over-websocket') as any;
    el.dispatchEvent(new CustomEvent('timestamp', { detail: { mode: 'live', local: withLocal ? utcMs : null, timestamp: utcMs } }));
  }, { utcMs, withLocal });
}

async function dispatchState(page: Page, name: 'PLAYING' | 'PAUSED' | 'STOPPED'): Promise<void> {
  await page.evaluate((name) => {
    const el = document.querySelector('rtsp-over-websocket') as any;
    const readyState = (window as any).RTSPOverWebSocketPlayState[name];
    el.dispatchEvent(new CustomEvent('statechange', { detail: { readyState, elementId: el.id } }));
  }, name);
}

test.describe('FR-7.9 Playback UI (new page only)', () => {
  test('TC-81a: transport sits next to Play/Pause and only in Playback; FrameDrop only in Live', async ({ browser }) => {
    const page = await openNewPage(browser);
    await expect(page.locator('#playback_transport')).toBeHidden();
    await expect(page.locator('#framedrop_info')).toBeVisible();

    await page.locator('#playback_radio').evaluate((el: HTMLInputElement) => el.click());
    await expect(page.locator('#playback_transport')).toBeVisible();
    await expect(page.locator('#framedrop_info')).toBeHidden();
    await expect(page.locator('#iframe_info')).toBeVisible();
    for (const id of ['backward', 'forward', 'speed', 'go_live']) {
      expect(await page.locator(`#live_control #playback_transport #${id}`).count()).toBe(1);
    }
    // v2.95: the bestshot filter sits in the Play Type row next to Show AI
    // Bestshot; the separate "Playback filter" group is gone.
    expect(await page.locator('#playback_video_controls').count()).toBe(0);
    await expect(page.locator('#bestshotfilter_info #use_bestshotfilter')).toBeVisible();
    expect(await page.locator('#bestshot').evaluate((el) => el.closest('.field-row')!.contains(document.getElementById('bestshotfilter_info')))).toBe(true);
    await expect(page.locator('#backward')).toHaveAttribute('aria-label', 'Step back one frame');
    await expect(page.locator('#forward')).toHaveAttribute('aria-label', 'Step forward one frame');

    await page.locator('#live_radio').evaluate((el: HTMLInputElement) => el.click());
    await expect(page.locator('#playback_transport')).toBeHidden();
    await expect(page.locator('#framedrop_info')).toBeVisible();
    await expect(page.locator('#bestshotfilter_info')).toBeHidden();
    await page.context().close();
  });

  test('TC-81b: one locale-independent position readout; the native inputs keep the value but are hidden', async ({ browser }) => {
    const page = await openNewPage(browser);
    await dispatchTimestamp(page, Date.UTC(2026, 11, 16, 12, 0, 32, 736));
    await expect(page.locator('#timestamp_readout')).toHaveText('2026-12-16 12:00:32.736');
    await expect(page.locator('#timestamp_date')).toHaveValue('2026-12-16');
    await expect(page.locator('#timestamp_time')).toHaveValue('12:00:32.736');
    await expect(page.locator('#timestamp_date')).toBeHidden();
    await expect(page.locator('#timestamp_time')).toBeHidden();
    expect(await page.locator('#timestamp_readout').count()).toBe(1);

    await dispatchState(page, 'STOPPED');
    expect(await page.locator('#timestamp_readout').count()).toBe(0);
    await page.context().close();
  });

  test('TC-81c: Go Live -- stopped: switch to Live and play at once; playing: stop, then switch and play on STOPPED', async ({ browser }) => {
    const page = await openNewPage(browser);
    await page.locator('#playback_radio').evaluate((el: HTMLInputElement) => el.click());
    await dispatchState(page, 'STOPPED'); // enables #play_button
    await page.evaluate(() => {
      const el = document.querySelector('rtsp-over-websocket') as any;
      const w = window as any;
      w.__calls = { play: 0, stop: 0 };
      w.__fakeState = w.RTSPOverWebSocketPlayState.STOPPED;
      Object.defineProperty(el, 'readyState', { configurable: true, get: () => w.__fakeState });
      el.play = () => { w.__calls.play++; };
      el.stop = () => { w.__calls.stop++; };
    });

    await page.locator('#go_live').click();
    await expect(page.locator('#live_radio')).toBeChecked();
    expect(await page.evaluate(() => (window as any).__calls)).toEqual({ play: 1, stop: 0 });
    await expect(page.locator('#playback_transport')).toBeHidden();

    // Back to Playback, "playing".
    await page.locator('#playback_radio').evaluate((el: HTMLInputElement) => el.click());
    await page.evaluate(() => { (window as any).__fakeState = (window as any).RTSPOverWebSocketPlayState.PLAYING; });
    await page.locator('#go_live').click();
    expect(await page.evaluate(() => (window as any).__calls)).toEqual({ play: 1, stop: 1 });
    await expect(page.locator('#playback_radio')).toBeChecked();

    await page.evaluate(() => { (window as any).__fakeState = (window as any).RTSPOverWebSocketPlayState.STOPPED; });
    await dispatchState(page, 'STOPPED');
    await expect(page.locator('#live_radio')).toBeChecked();
    expect(await page.evaluate(() => (window as any).__calls)).toEqual({ play: 2, stop: 1 });
    await page.context().close();
  });

  test('TC-81h: I Frame Only toggles the player\'s iframe both ways, and restarts a running session', async ({ browser }) => {
    const page = await openNewPage(browser);
    // Starts in step with the player (off), not with the markup's checked="false".
    await expect(page.locator('#iframe')).not.toBeChecked();
    const read = () => page.evaluate(() => {
      const el = document.querySelector('rtsp-over-websocket') as any;
      return { iframe: el.iframe, attr: el.getAttribute('iframe') };
    });
    await page.locator('#iframe').check();
    expect(await read()).toEqual({ iframe: true, attr: 'true' });
    // The player package used to turn iframe ON for any attribute change.
    await page.locator('#iframe').uncheck();
    expect(await read()).toEqual({ iframe: false, attr: 'false' });

    await dispatchState(page, 'STOPPED'); // enables #play_button
    await page.evaluate(() => {
      const el = document.querySelector('rtsp-over-websocket') as any;
      const w = window as any;
      w.__calls = { play: 0, stop: 0 };
      w.__fakeState = w.RTSPOverWebSocketPlayState.PLAYING;
      Object.defineProperty(el, 'readyState', { configurable: true, get: () => w.__fakeState });
      el.play = () => { w.__calls.play++; };
      el.stop = () => { w.__calls.stop++; };
    });
    await page.locator('#iframe').check();
    expect(await page.evaluate(() => (window as any).__calls)).toEqual({ play: 0, stop: 1 });
    await page.evaluate(() => { (window as any).__fakeState = (window as any).RTSPOverWebSocketPlayState.STOPPED; });
    await dispatchState(page, 'STOPPED');
    expect(await page.evaluate(() => (window as any).__calls)).toEqual({ play: 1, stop: 1 });
    expect((await read()).iframe).toBe(true);
    await page.context().close();
  });

  test('TC-81d: Overlapped Id is hidden with one id and shown with several', async ({ browser }) => {
    const single = await openPlaybackWithTimeline(browser);
    await expect(single.locator('#overlapped_id')).toHaveCount(1);
    await expect(single.locator('#timeline .event-timeline-overlapped-id')).toBeHidden();
    await single.context().close();

    const multi = await openPlaybackWithTimeline(browser, ['0', '1']);
    await expect(multi.locator('#timeline .event-timeline-overlapped-id')).toBeVisible();
    await expect(multi.locator('#overlapped_id option')).toHaveCount(2);
    await multi.context().close();
  });

  test('TC-81e: Selected Time is a chip in the toolbar; end fields only with Has End Time', async ({ browser }) => {
    const page = await openPlaybackWithTimeline(browser);
    expect(await page.locator('#timeline .event-timeline-toolbar .event-timeline-selected-time').count()).toBe(1);
    await expect(page.locator('#selected_has_end_time')).not.toBeChecked();
    await expect(page.locator('#selected_end_date')).toBeHidden();
    // event-timeline FR-26 (v2.30): the end fields live in a popover.
    await page.locator('#timeline .event-timeline-end-toggle').click();
    await page.locator('#selected_has_end_time').check();
    await expect(page.locator('#selected_end_date')).toBeVisible();
    await expect(page.locator('#selected_end_date')).toBeEnabled();
    await page.locator('#selected_has_end_time').uncheck();
    await expect(page.locator('#selected_end_date')).toBeHidden();
    await page.context().close();
  });

  test('TC-81f: axis end labels stay inside the track; the playhead carries a time label', async ({ browser }) => {
    const page = await openPlaybackWithTimeline(browser);
    const bounds = await page.evaluate(() => {
      const track = document.querySelector('#timeline .event-timeline-axis-track') as HTMLElement;
      const ticks = Array.from(track.querySelectorAll('.event-timeline-axis-tick')) as HTMLElement[];
      const t = track.getBoundingClientRect();
      const first = ticks[0].getBoundingClientRect();
      const last = ticks[ticks.length - 1].getBoundingClientRect();
      return { trackLeft: t.left, trackRight: t.right, firstLeft: first.left, lastRight: last.right };
    });
    expect(bounds.firstLeft).toBeGreaterThanOrEqual(bounds.trackLeft - 0.5);
    expect(bounds.lastRight).toBeLessThanOrEqual(bounds.trackRight + 0.5);

    // The 1D preset re-searches the 24 h ending now, so 2 h ago is inside
    // the window. Sent as an exact instant (no `local` digits).
    await page.locator('.event-timeline-preset-btn', { hasText: '1D' }).click();
    await page.waitForTimeout(500);
    await dispatchTimestamp(page, Date.now() - 2 * 60 * 60 * 1000, false);
    await expect(page.locator('#event_timeline_custom_time_label')).toBeVisible();
    // FR-27 (v2.32): the 24 h window still fits a day, so time of day only.
    await expect(page.locator('#event_timeline_custom_time_label')).toHaveText(/^\d\d:\d\d:\d\d$/);
    await page.context().close();
  });

  test('TC-81g: the calendar has a legend', async ({ browser }) => {
    const page = await openPlaybackWithTimeline(browser);
    // v2.98 (FR-7.8.9): after the day pick the legend is in the popup.
    await page.locator('#playback_calendar_toggle').click();
    await expect(page.locator('#playback_calendar_legend')).toBeVisible();
    await expect(page.locator('#playback_calendar_legend .calendar-legend-item')).toHaveText(['Recording', 'Selected', 'No recording']);
    await page.context().close();
  });
});

// TC-82 -- SRS FR-7.7 v2.94 / FR-7.8.7 (src/shared-v2/ only): per-frame
// `timestamp` work is coalesced to one animation frame, and a reply to a
// superseded Calendar search is ignored.
test.describe('FR-7.7/FR-7.8.7 Playback efficiency (new page only)', () => {
  /** Resolves after two animation frames -- any queued flush has run. */
  async function afterPaint(page: Page): Promise<void> {
    await page.evaluate(() => new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
  }

  test('TC-82a: a burst of timestamp events writes the readout once, with the newest value', async ({ browser }) => {
    const page = await openNewPage(browser);
    await dispatchTimestamp(page, Date.UTC(2026, 11, 16, 12, 0, 0, 0));
    await expect(page.locator('#timestamp_readout')).toHaveText('2026-12-16 12:00:00.000');

    const writes = await page.evaluate(async () => {
      const readout = document.getElementById('timestamp_readout')!;
      let count = 0;
      const observer = new MutationObserver((records) => { count += records.length; });
      observer.observe(readout, { childList: true, characterData: true, subtree: true });
      const el = document.querySelector('rtsp-over-websocket') as any;
      const base = Date.UTC(2026, 11, 16, 12, 0, 1, 0);
      for (let i = 0; i < 50; i += 1) {
        el.dispatchEvent(new CustomEvent('timestamp', { detail: { mode: 'live', local: base + i * 40, timestamp: base + i * 40 } }));
      }
      await new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
      observer.disconnect();
      return count;
    });
    expect(writes).toBe(1);
    await expect(page.locator('#timestamp_readout')).toHaveText('2026-12-16 12:00:02.960');
    await expect(page.locator('#timestamp_time')).toHaveValue('12:00:02.960');
    await page.context().close();
  });

  test('TC-82b: STOPPED right after a queued timestamp applies it first and nothing re-creates the readout', async ({ browser }) => {
    const page = await openNewPage(browser);
    const lastTime = await page.evaluate(() => {
      const el = document.querySelector('rtsp-over-websocket') as any;
      // Captures what STOPPED reads before it removes the inputs.
      const realRemove = Element.prototype.remove;
      let seen: string | null = null;
      Element.prototype.remove = function (this: Element) {
        if (this.id === 'timestamp_time') {
          seen = (this as HTMLInputElement).value;
        }
        return realRemove.call(this);
      };
      const ms = Date.UTC(2026, 11, 16, 9, 30, 15, 250);
      el.dispatchEvent(new CustomEvent('timestamp', { detail: { mode: 'live', local: ms, timestamp: ms } }));
      const readyState = (window as any).RTSPOverWebSocketPlayState.STOPPED;
      el.dispatchEvent(new CustomEvent('statechange', { detail: { readyState, elementId: el.id } }));
      Element.prototype.remove = realRemove;
      return seen;
    });
    expect(lastTime).toBe('09:30:15.250');
    await afterPaint(page);
    expect(await page.locator('#timestamp_readout').count()).toBe(0);
    expect(await page.locator('#timestamp_date').count()).toBe(0);
    await page.context().close();
  });

  test('TC-82c: a search superseded before its Overlapped Id reply arrives sends no Timeline request of its own', async ({ browser }) => {
    const page = await openPlaybackWithTimeline(browser);
    // Hold the next Overlapped Id request, so the second click starts while
    // the first is still in flight and the first reply lands last.
    let held = false;
    await page.route(/msubmenu=overlapped/, async (route: any) => {
      if (!held) {
        held = true;
        await new Promise((resolve) => setTimeout(resolve, 1500));
      }
      await route.continue();
    });
    const timelineRequests: string[] = [];
    page.on('request', (req) => {
      if (req.url().includes('msubmenu=timeline')) {
        timelineRequests.push(req.url());
      }
    });

    // The 1D preset (a "now"-relative range, never cached -- FR-7.8.8), so
    // both clicks really go to the network; a repeated day click would be
    // served from the cache since v2.96.
    const preset = page.locator('#timeline .event-timeline-preset-btn', { hasText: /^1D$/ });
    await preset.click();
    await page.waitForTimeout(100);
    await preset.click();
    // Past the held reply's 1.5 s, plus slack for its (suppressed) follow-up.
    await page.waitForTimeout(2500);

    expect(held).toBe(true);
    expect(timelineRequests.length).toBe(1);
    await expect(page.locator('#timeline .event-timeline-item').first()).toBeVisible();
    await page.context().close();
  });
});

// TC-83 -- SRS FR-7.9 v2.95 (src/shared-v2/ only): Playback screen cleanup,
// step 2 -- Selected Time in HH:mm:ss, speed as direction + magnitude.
// (The bestshot filter move is asserted in TC-81a.)
test.describe('FR-7.9 v2.95 Playback cleanup (new page only)', () => {
  test('TC-83a: Selected Time times are 24-hour HH:mm:ss text; a typed time is normalized, an invalid one reverts', async ({ browser }) => {
    const page = await openPlaybackWithTimeline(browser);
    const start = page.locator('#selected_start_time');
    expect(await start.getAttribute('type')).toBe('text');
    expect(await page.locator('#selected_end_time').getAttribute('type')).toBe('text');
    expect(await start.inputValue()).toMatch(/^\d{2}:\d{2}:\d{2}$/);

    await start.fill('9:5');
    await start.dispatchEvent('change');
    await expect(start).toHaveValue('09:05:00');
    const startTimeAfterValid = await page.evaluate(() => String((document.querySelector('rtsp-over-websocket') as any).startTime));

    await start.focus();
    await start.fill('25:00');
    await start.dispatchEvent('change');
    await expect(start).toHaveValue('09:05:00');
    // The invalid entry emitted nothing: the player's start time is unchanged.
    expect(await page.evaluate(() => String((document.querySelector('rtsp-over-websocket') as any).startTime))).toBe(startTimeAfterValid);
    await page.context().close();
  });

  test('TC-83b: speed is a direction toggle plus a magnitude; player corrections and disabled state follow', async ({ browser }) => {
    const page = await openNewPage(browser);
    await page.locator('#playback_radio').evaluate((el: HTMLInputElement) => el.click());
    const speed = page.locator('#speed');
    const direction = page.locator('#speed_direction');
    const values = await speed.locator('option').evaluateAll((els) => els.map((el) => (el as HTMLOptionElement).value));
    expect(values).toEqual(['0.25', '0.5', '0.75', '1', '2', '4', '8', '16', '32', '64', '128', '256']);
    await expect(direction).toBeDisabled();

    // Enabled the way PLAYING does it: only #speed is touched.
    await speed.evaluate((el: HTMLSelectElement) => { el.disabled = false; });
    await expect(direction).toBeEnabled();

    const playSpeed = () => page.evaluate(() => (document.querySelector('rtsp-over-websocket') as any).playSpeed);
    await speed.selectOption('2');
    expect(await playSpeed()).toBe(2);
    await direction.click();
    await expect(direction).toHaveAttribute('aria-pressed', 'true');
    expect(await playSpeed()).toBe(-2);

    const fireChangespeed = (value: number) => page.evaluate((value) => {
      const el = document.querySelector('rtsp-over-websocket') as any;
      el.dispatchEvent(new CustomEvent('changespeed', { detail: { speed: value } }));
    }, value);
    await fireChangespeed(-4);
    await expect(speed).toHaveValue('4');
    await expect(direction).toHaveAttribute('aria-pressed', 'true');
    await fireChangespeed(1);
    await expect(speed).toHaveValue('1');
    await expect(direction).toHaveAttribute('aria-pressed', 'false');

    await speed.evaluate((el: HTMLSelectElement) => { el.disabled = true; });
    await expect(direction).toBeDisabled();
    await page.context().close();
  });
});

// TC-84 -- SRS FR-7.6 v2.96 / FR-7.8.8, event-timeline FR-18 (src/shared-v2/
// only): the timeline is updated in place, and calendar searches are cached.
test.describe('FR-7.6/FR-7.8.8 timeline update in place, search cache (new page only)', () => {
  function recordRecordingRequests(page: Page): string[] {
    const urls: string[] = [];
    page.on('request', (req) => {
      if (/recording\.cgi/.test(req.url())) {
        urls.push(req.url());
      }
    });
    return urls;
  }
  const count = (urls: string[], submenu: string) => urls.filter((u) => u.includes('msubmenu=' + submenu)).length;

  test('TC-84a: a Rule change re-search keeps the same widget, its zoom and its collapsed rows', async ({ browser }) => {
    const page = await openPlaybackWithTimeline(browser);
    await page.evaluate(() => { (document.querySelector('#timeline .event-timeline') as HTMLElement).dataset.tc84 = 'mounted'; });
    await page.locator('#timeline .event-timeline-zoom-btn[aria-label="Zoom in"]').click();
    const zoomBefore = await page.locator('#timeline .event-timeline-zoom-readout').textContent();
    expect(zoomBefore).not.toBe('x1.0');
    await page.locator('#timeline .event-timeline-collapse-btn').click();

    const urls = recordRecordingRequests(page);
    const ruleValues = await page.locator('#event_rules_type option').evaluateAll((els) => els.map((el) => (el as HTMLOptionElement).value));
    await page.selectOption('#event_rules_type', ruleValues.find((v) => v !== 'All')!);
    await expect.poll(() => count(urls, 'timeline')).toBe(1);
    await expect(page.locator('#event_rules_type')).not.toHaveValue('All');

    expect(await page.locator('#timeline .event-timeline').count()).toBe(1);
    await expect(page.locator('#timeline .event-timeline')).toHaveAttribute('data-tc84', 'mounted');
    await expect(page.locator('#timeline .event-timeline-zoom-readout')).toHaveText(zoomBefore!);
    await expect(page.locator('#timeline .event-timeline-collapse-btn')).toHaveAttribute('aria-expanded', 'false');
    await expect(page.locator('#timeline .event-timeline-item').first()).toBeAttached();
    await page.context().close();
  });

  test('TC-84b: re-opening a day or month already searched sends no request; a new month does', async ({ browser }) => {
    const page = await openPlaybackWithTimeline(browser);
    const urls = recordRecordingRequests(page);

    // v2.98 (FR-7.8.9): the calendar is collapsed after the first pick.
    await page.locator('#playback_calendar_toggle').click();
    await page.locator('#playback_calendar .calendar-day-has-recording').first().click();
    await page.waitForTimeout(500);
    expect(count(urls, 'overlapped')).toBe(0);
    expect(count(urls, 'timeline')).toBe(0);
    await expect(page.locator('#timeline .event-timeline-item').first()).toBeAttached();

    await page.locator('#playback_calendar_toggle').click();
    await page.locator('#playback_calendar .calendar-nav-next').click(); // next month: not searched yet
    await expect.poll(() => count(urls, 'calendarsearch')).toBe(1);
    await page.locator('#playback_calendar .calendar-nav-prev').click(); // back: cached
    await page.waitForTimeout(500);
    expect(count(urls, 'calendarsearch')).toBe(1);
    await expect(page.locator('#playback_calendar .calendar-day-has-recording').first()).toBeVisible();
    await page.context().close();
  });

  test('TC-84c: reconnecting (Connect) clears the cache', async ({ browser }) => {
    const page = await openPlaybackWithTimeline(browser);
    await page.locator('#camera_connect').click();
    await page.waitForFunction(() => (document.querySelector('rtsp-over-websocket') as any)?.sunapiClient != null);
    const urls = recordRecordingRequests(page);
    // Connect also presses Play, which has no stream here and opens the error
    // popup over the page -- click the day cell directly instead.
    await page.locator('#playback_calendar .calendar-day-has-recording').first().evaluate((el: HTMLElement) => el.click());
    await expect.poll(() => count(urls, 'overlapped')).toBe(1);
    await page.context().close();
  });
});

// TC-85 -- event-timeline FR-19 (v2.22), SRS FR-7.9 v2.97: search presets and
// zoom are two labelled groups; Reset is "Fit", in the Zoom group.
test.describe('event-timeline FR-19 toolbar groups (new page only)', () => {
  test('TC-85: "Last" presets search, the "Zoom" group only zooms; Fit returns to the whole range', async ({ browser }) => {
    const page = await openPlaybackWithTimeline(browser);
    const presets = page.locator('#timeline .event-timeline-presets');
    const zoom = page.locator('#timeline .event-timeline-zoom-controls');
    await expect(presets).toHaveAttribute('role', 'group');
    await expect(presets).toHaveAttribute('aria-label', 'Search the last');
    await expect(presets.locator('.event-timeline-group-label')).toHaveText('Last');
    await expect(presets.locator('.event-timeline-preset-btn')).toHaveText(['1H', '6H', '1D', '1W', '1M', '1Y']);
    await expect(presets.locator('.event-timeline-preset-btn', { hasText: /^1D$/ })).toHaveAttribute('title', 'Search the last 1 day, ending now');

    await expect(zoom).toHaveAttribute('aria-label', 'Zoom');
    await expect(zoom.locator('.event-timeline-group-label')).toHaveText('Zoom');
    const fit = zoom.locator('.event-timeline-reset-btn');
    await expect(fit).toHaveText('Fit');
    expect(await page.locator('#timeline .event-timeline-reset-btn').count()).toBe(1);

    // Zoom controls send no request; Fit undoes the zoom.
    const requests: string[] = [];
    page.on('request', (req) => { if (req.url().includes('recording.cgi')) requests.push(req.url()); });
    await zoom.locator('.event-timeline-zoom-btn[aria-label="Zoom in"]').click();
    await expect(zoom.locator('.event-timeline-zoom-readout')).not.toHaveText('x1.0');
    await fit.click();
    await expect(zoom.locator('.event-timeline-zoom-readout')).toHaveText('x1.0');
    expect(requests).toEqual([]);
    await page.context().close();
  });
});

// TC-86 -- SRS FR-7.8.9 (v2.98): the calendar collapses to a date button once
// a day is picked, and opens as a popup.
test.describe('FR-7.8.9 calendar collapse (new page only)', () => {
  test('TC-86: pick collapses to a date button, the popup opens/closes, a channel change expands it', async ({ browser }) => {
    const page = await openPlaybackWithTimeline(browser);
    const toggle = page.locator('#playback_calendar_toggle');
    const grid = page.locator('#playback_calendar .calendar-grid');

    // openPlaybackWithTimeline() picked a day: collapsed.
    await expect(toggle).toBeVisible();
    await expect(toggle).toHaveText(/\d{4}-\d{2}-\d{2}/);
    await expect(toggle).toHaveAttribute('aria-expanded', 'false');
    await expect(grid).toBeHidden();
    const panelWidth = await page.locator('#playback_control_calendar').evaluate((el) => el.getBoundingClientRect().width);
    expect(panelWidth).toBeLessThan(240);

    // Keyboard open: focus lands on the selected day; Escape closes and
    // refocuses the button. (A mouse open leaves focus where it is.)
    await toggle.focus();
    await page.keyboard.press('Enter');
    await expect(toggle).toHaveAttribute('aria-expanded', 'true');
    await expect(grid).toBeVisible();
    await expect(page.locator('#playback_calendar .calendar-day-selected')).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(grid).toBeHidden();
    await expect(toggle).toBeFocused();
    // That Escape must not reach the player's document-wide keyup handler,
    // which toggles its fullscreen on any Escape.
    const videoWidth = await page.locator('.video-container').evaluate((el) => el.getBoundingClientRect().width);
    expect(videoWidth).toBeLessThan(page.viewportSize()!.width);

    // Outside click closes.
    await toggle.click();
    await expect(grid).toBeVisible();
    await expect(toggle).toBeFocused(); // mouse open: focus not moved into the popup
    await page.locator('#connection_status_text').click();
    await expect(grid).toBeHidden();

    // Picking a day in the popup closes it and refocuses the button.
    await toggle.click();
    await page.locator('#playback_calendar .calendar-day-has-recording').first().click();
    await expect(grid).toBeHidden();
    await expect(toggle).toBeFocused();

    // A channel change clears the picked day: full calendar again, no button.
    await page.locator('#channel').evaluate((el: HTMLSelectElement) => {
      const option = document.createElement('option');
      option.value = '2';
      option.textContent = 'Channel 2';
      el.append(option);
      el.value = '2';
      el.dispatchEvent(new Event('change'));
    });
    await expect(toggle).toBeHidden();
    await expect(grid).toBeVisible();
    await page.context().close();
  });
});

// TC-87 -- SRS FR-2.9 (v2.99): #timeline sits under the video in
// #playback_dock (#stage), Playback + SUNAPI On only; the log dock's height
// leaves room for it; the axis drops intervals rather than overlap labels in
// the narrow column (event-timeline FR-20).
test.describe('FR-2.9 Playback timeline dock (new page only)', () => {
  test('TC-87: timeline under the video, hidden in Live, log dock sized around it, axis labels do not overlap', async ({ browser }) => {
    const page = await openPlaybackWithTimeline(browser);
    const dock = page.locator('#playback_dock');
    await expect(dock).toBeVisible();
    await expect(page.locator('#playback_dock > #timeline .event-timeline')).toBeVisible();
    const order = await page.evaluate(() => Array.from(document.getElementById('stage')!.children).map((el) => el.id));
    expect(order.indexOf('playback_dock')).toBe(order.indexOf('video-panel') + 1);
    expect(order.indexOf('playback_dock')).toBeLessThan(order.indexOf('log_dock'));
    // Not inside the control panel any more, so visible on any control tab.
    await page.locator('#control_tab_tools_button').click();
    await expect(dock).toBeVisible();
    await page.locator('#control_tab_video_button').click();

    // Axis: no two tick labels overlap.
    const overlaps = await page.locator('#timeline .event-timeline-axis-track').evaluate((track) => {
      const boxes = Array.from(track.querySelectorAll('.event-timeline-axis-tick')).map((el) => el.getBoundingClientRect());
      return boxes.slice(1).filter((box, i) => box.left < boxes[i].right).length;
    });
    expect(overlaps).toBe(0);

    // Log dock open: video, timeline dock and log dock all fit #stage.
    await page.locator('#debug_disclosure > summary').click();
    await expect(page.locator('#stage')).toHaveClass(/log-dock-open/);
    await page.waitForTimeout(200);
    const heights = await page.evaluate(() => {
      const h = (id: string): number => document.getElementById(id)!.getBoundingClientRect().height;
      return { stage: h('stage'), video: h('video-panel'), dock: h('playback_dock'), log: h('log_dock') };
    });
    expect(heights.dock).toBeGreaterThan(0);
    expect(heights.video).toBeGreaterThanOrEqual(120);
    expect(heights.video + heights.dock + heights.log).toBeLessThanOrEqual(heights.stage);

    // Live hides the dock.
    await page.locator('#live_radio').evaluate((el: HTMLInputElement) => el.click());
    await expect(dock).toBeHidden();
    await page.context().close();
  });
});

// TC-88 -- SRS FR-2.10: Playback widens the left column (row mode), Live
// restores the Live ratio, and a drag during Playback is remembered on its own.
test.describe('FR-2.10 Playback widens the left column (new page only)', () => {
  test('TC-88: >= 50% in Playback, Live ratio restored, Playback drag kept separately', async ({ browser }) => {
    const page = await openPlaybackWithTimeline(browser);
    const ratio = () => page.evaluate(() => {
      const stage = document.getElementById('stage')!.getBoundingClientRect().width;
      const container = document.getElementById('container')!.getBoundingClientRect().width;
      return Math.round((stage / container) * 100);
    });
    const setPlayType = (id: string) => page.locator(id).evaluate((el: HTMLInputElement) => el.click());

    await expect.poll(ratio).toBe(50);
    await setPlayType('#live_radio');
    await expect.poll(ratio).toBe(30); // the default Live ratio, untouched
    await setPlayType('#playback_radio');
    await expect.poll(ratio).toBe(50);

    // Drag #drag to 60% during Playback.
    const container = (await page.locator('#container').boundingBox())!;
    const drag = (await page.locator('#drag').boundingBox())!;
    await page.mouse.move(drag.x + drag.width / 2, drag.y + drag.height / 2);
    await page.mouse.down();
    await page.mouse.move(container.x + container.width * 0.6, drag.y + drag.height / 2, { steps: 5 });
    await page.mouse.up();
    await expect.poll(ratio).toBe(60);
    const stored = await page.evaluate(() => ({
      playback: localStorage.getItem('wisenet-row-split-ratio-playback'),
      live: localStorage.getItem('wisenet-row-split-ratio'),
    }));
    expect(Math.round(Number(stored.playback))).toBe(60);
    expect(stored.live).toBeNull();

    // Live keeps its own ratio; Playback comes back at the dragged one.
    await setPlayType('#live_radio');
    await expect.poll(ratio).toBe(30);
    await setPlayType('#playback_radio');
    await expect.poll(ratio).toBe(60);
    await page.context().close();
  });
});

/** Serves recording.cgi Timeline results built by `build(day, call)` for the
 *  requested day (`YYYY-MM-DD`, local) -- the mock's own results are anchored
 *  to "now", outside the Calendar day these tests click. Times are local
 *  `YYYY-MM-DD HH:mm:ss`, like the mock's. */
async function routeTimeline(page: Page, build: (day: string, call: number) => { Result: number; Type: string; StartTime: string; EndTime: string }[]): Promise<void> {
  let call = 0;
  await page.route(/msubmenu=timeline/, async (route: any) => {
    const from = new URL(route.request().url()).searchParams.get('FromDate') ?? '';
    const day = from.slice(0, 10);
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ TimeLineSearchResults: [{ Channel: 0, Results: build(day, call++) }] }) });
  });
}

/** Clicks the Normal row's track at the time `hhmmss` (local) of the
 *  current window, computed from two items' own pixel positions. */
async function clickNormalRowAt(page: Page, refA: string, refB: string, hhmmss: string): Promise<void> {
  const point = await page.evaluate(({ refA, refB, hhmmss }) => {
    const byTitle = (t: string) => [...document.querySelectorAll<HTMLElement>('#timeline .event-timeline-item.evt-normal[data-item-id$="__group"]')].find((e) => (e.getAttribute('aria-label') ?? '').includes(t))!;
    const a = byTitle(refA).getBoundingClientRect();
    const b = byTitle(refB).getBoundingClientRect();
    const toSec = (t: string) => { const [h, m, s] = t.split(':').map(Number); return h * 3600 + m * 60 + s; };
    // refA/refB are item start times: x = a.left at refA, b.left at refB.
    const pxPerSec = (b.left - a.left) / (toSec(refB) - toSec(refA));
    return { x: a.left + (toSec(hhmmss) - toSec(refA)) * pxPerSec, y: a.top + a.height / 2 };
  }, { refA, refB, hhmmss });
  await page.mouse.click(point.x, point.y);
}

const selected = (page: Page) => page.evaluate(() => (document.getElementById('selected_start_time') as HTMLInputElement).value);

// docs/window-ui/TC.md TC-90..TC-92 -- SRS v3.02: Playback item selection
// against a running stream, the STOPPED resume rule, and the switch to
// Playback (src/shared-v2/ only), plus event-timeline FR-21.
test.describe('FR-6.3/FR-6.9/FR-7.6 v3.02 selecting a Playback time (new page only)', () => {
  // Two short items 30 s apart: at a day-wide zoom both fit in about one
  // pixel, so their 2 px bars overlap and the later one is drawn on top.
  const twoShort = (day: string, call: number) => {
    const base = call === 0 ? '10' : '14';
    return [
      { Result: 1, Type: 'Normal', StartTime: `${day} ${base}:00:00`, EndTime: `${day} ${base}:00:20` },
      { Result: 2, Type: 'Normal', StartTime: `${day} ${base}:00:30`, EndTime: `${day} ${base}:00:50` },
      { Result: 3, Type: 'Normal', StartTime: `${day} ${base}:30:00`, EndTime: `${day} ${base}:31:00` },
      { Result: 4, Type: 'Normal', StartTime: `${day} 20:00:00`, EndTime: `${day} 20:01:00` },
    ];
  };

  test('TC-92a: a click selects the item whose time is under the pointer, not the bar drawn on top (event-timeline FR-21)', async ({ browser }) => {
    const page = await openPlaybackWithTimeline(browser, undefined, (p) => routeTimeline(p, twoShort));
    // 10:00:10 is inside item 1 (10:00:00-10:00:20); item 2's bar covers that pixel too.
    await clickNormalRowAt(page, '10:30:00', '20:00:00', '10:00:10');
    await expect.poll(() => selected(page)).toBe('10:00:00');
    await page.context().close();
  });

  test('TC-92b: after an in-place update (Rule change), a click resolves against the new items (event-timeline FR-21)', async ({ browser }) => {
    const page = await openPlaybackWithTimeline(browser, undefined, (p) => routeTimeline(p, twoShort));
    await page.evaluate(() => document.querySelector('#timeline .event-timeline')!.setAttribute('data-tc92b', '1'));
    // A Rule change re-runs the search and updates the timeline in place (FR-7.6 v2.96).
    const rule = page.locator('#event_rules_type');
    const values = await rule.evaluate((el: HTMLSelectElement) => [...el.options].map((o) => o.value));
    await rule.selectOption(values[values.length - 1]);
    await page.waitForFunction(() => [...document.querySelectorAll('#timeline .event-timeline-item')].some((e) => (e.getAttribute('aria-label') ?? '').includes('14:30:00')));
    // Same element: updated in place, not remounted.
    await expect(page.locator('#timeline .event-timeline[data-tc92b="1"]')).toHaveCount(1);
    await clickNormalRowAt(page, '14:30:00', '20:00:00', '14:30:30');
    await expect.poll(() => selected(page)).toBe('14:30:00');
    await page.context().close();
  });

  test('TC-90: while PLAYING a click updates Selected Time without seeking, and Stop keeps that pick (FR-7.6/FR-6.9 v3.02)', async ({ browser }) => {
    const page = await openPlaybackWithTimeline(browser, undefined, (p) => routeTimeline(p, twoShort));
    await clickNormalRowAt(page, '10:30:00', '20:00:00', '10:30:30');
    await expect.poll(() => selected(page)).toBe('10:30:00');
    await page.evaluate(() => { (window as any).__seeks = 0; const el = document.querySelector('rtsp-over-websocket') as any; const proto = Object.getPrototypeOf(el); const d = Object.getOwnPropertyDescriptor(proto, 'seekingTime'); Object.defineProperty(el, 'seekingTime', { configurable: true, get: () => d?.get?.call(el), set: () => { (window as any).__seeks++; } }); });
    await dispatchState(page, 'PLAYING');
    // A played position, as the STOPPED branch would otherwise resume from it.
    const played = await page.evaluate(() => {
      const t = new Date(); t.setHours(10, 30, 20, 0);
      return t.getTime();
    });
    await dispatchTimestamp(page, played);
    await page.waitForTimeout(100);
    await clickNormalRowAt(page, '10:30:00', '20:00:00', '20:00:30');
    await expect.poll(() => selected(page)).toBe('20:00:00');
    expect(await page.evaluate(() => (window as any).__seeks)).toBe(0);
    const picked = await page.evaluate(() => (document.querySelector('rtsp-over-websocket') as any).startTime);
    await dispatchState(page, 'STOPPED');
    expect(await page.evaluate(() => (document.querySelector('rtsp-over-websocket') as any).startTime)).toBe(picked);
    await page.context().close();
  });

  test('TC-91: switching to Playback stops a running Live stream first; playType changes after STOPPED (FR-6.3 v3.02)', async ({ browser }) => {
    const page = await openNewPage(browser);
    await page.evaluate(() => {
      const el = document.querySelector('rtsp-over-websocket') as any;
      const S = (window as any).RTSPOverWebSocketPlayState;
      let rs = S.PLAYING;
      (window as any).__stops = 0;
      Object.defineProperty(el, 'readyState', { configurable: true, get: () => rs });
      el.stop = () => {
        (window as any).__stops++;
        (window as any).__playTypeAtStop = el.playType;
        setTimeout(() => { rs = S.STOPPED; el.dispatchEvent(new CustomEvent('statechange', { detail: { readyState: S.STOPPED, elementId: el.id } })); }, 50);
      };
    });
    const PLAYBACK = await page.evaluate(() => (window as any).RTSPOverWebSocketPlayType.PLAYBACK);
    // Live: the page's initial (unset) play type, as after Connect.
    expect(await page.evaluate(() => (document.querySelector('rtsp-over-websocket') as any).playType)).not.toBe(PLAYBACK);
    await page.locator('#playback_radio').evaluate((el: HTMLInputElement) => el.click());
    expect(await page.evaluate(() => (window as any).__stops)).toBe(1);
    expect(await page.evaluate(() => (window as any).__playTypeAtStop)).not.toBe(PLAYBACK);
    await expect.poll(() => page.evaluate(() => (document.querySelector('rtsp-over-websocket') as any).playType)).toBe(PLAYBACK);
    await page.context().close();
  });
});

// TC-93 -- event-timeline FR-22 (v2.25), SRS FR-7.9 v3.05: the toolbar fits
// one row at the widget's usual width (the left column under the video),
// wraps to at most two rows when narrower, and shows its captions again on a
// wide host. Captions hidden on narrow hosts stay in the DOM text and each
// control keeps an accessible name.
test.describe('event-timeline FR-22 one-row toolbar (new page only)', () => {
  const groupCenters = (page: Page) => page.evaluate(() =>
    ['.event-timeline-selected-time', '.event-timeline-rule-type', '.event-timeline-presets', '.event-timeline-zoom-controls'].map((selector) => {
      const rect = document.querySelector('#timeline ' + selector)!.getBoundingClientRect();
      return Math.round(rect.top + rect.height / 2);
    }));
  // FR-26 (v2.30): the group captions are off-screen at every width; the
  // "Selected time" caption is the one that shows on a wide host.
  const captionWidth = (page: Page) => page.locator('#timeline .event-timeline-selected-time-label')
    .evaluate((el) => el.getBoundingClientRect().width);

  test('TC-93: one toolbar row at the usual width, at most two when narrower, captions back on a wide host', async ({ browser }) => {
    const page = await openPlaybackWithTimeline(browser);

    await page.setViewportSize({ width: 1600, height: 1000 });
    await expect.poll(async () => page.locator('#timeline .event-timeline').evaluate((el) => el.getBoundingClientRect().width)).toBeLessThan(900);
    const centers = await groupCenters(page);
    expect(Math.max(...centers) - Math.min(...centers)).toBeLessThanOrEqual(4);
    expect(await captionWidth(page)).toBeLessThanOrEqual(1);
    await expect(page.locator('#timeline .event-timeline-presets .event-timeline-group-label')).toHaveText('Last');
    await expect(page.locator('#event_rules_type')).toHaveAttribute('aria-label', 'Rule');
    await expect(page.locator('#selected_start_date')).toHaveAttribute('aria-label', 'Selected start date');

    await page.setViewportSize({ width: 1280, height: 720 });
    await expect.poll(async () => new Set(await groupCenters(page)).size).toBeLessThanOrEqual(2);

    await page.setViewportSize({ width: 2400, height: 1000 });
    await expect.poll(async () => captionWidth(page)).toBeGreaterThan(10);
    const wideCenters = await groupCenters(page);
    expect(Math.max(...wideCenters) - Math.min(...wideCenters)).toBeLessThanOrEqual(4);
    await page.context().close();
  });
});

// TC-94 -- event-timeline FR-23 (v2.26), SRS FR-7.9.9 v3.06: each detail row
// shows its event type and item count under the RuleName, and hovering an
// item shows a card (RuleName, time range, type · Rule# · channel) in place
// of the native tooltip. The type comes from dynamicrules' own
// EventName_<Language>, else dynamicrulesoptions' Type_<Language>.
test.describe('event-timeline FR-23 lane sub-labels and hover card (new page only)', () => {
  const ruleItems = (day: string) => [
    { Result: 1, Type: 'Normal', StartTime: `${day} 09:00:00`, EndTime: `${day} 12:00:00` },
    { Result: 2, Type: 'Rule1', StartTime: `${day} 10:00:00`, EndTime: `${day} 10:30:00` },
    { Result: 3, Type: 'Rule1', StartTime: `${day} 11:00:00`, EndTime: `${day} 11:20:00` },
    { Result: 4, Type: 'Rule2', StartTime: `${day} 10:40:00`, EndTime: `${day} 10:50:00` },
  ];
  // Rule 1 (Rule2 in the Timeline) loses its EventName_Korean, so its type
  // must come from dynamicrulesoptions' Type_English instead.
  const dropRule2EventName = async (page: Page) => {
    await page.route(/msubmenu=dynamicrules(&|$)/, async (route: any) => {
      const response = await route.fetch();
      const body = await response.json();
      for (const source of body.Rules[1].EventSources) delete source.EventName_Korean;
      await route.fulfill({ response, json: body });
    });
  };
  const sublabel = (page: Page, label: string) => page.locator('#timeline .event-timeline-detail-row', { has: page.locator('.event-timeline-row-label', { hasText: label }) })
    .locator('.event-timeline-row-sublabel');

  test('TC-94: rows show type · count under the RuleName; hovering an item shows the card, pressing hides it', async ({ browser }) => {
    const page = await openPlaybackWithTimeline(browser, undefined, async (p) => { await dropRule2EventName(p); await routeTimeline(p, ruleItems); });
    await expect(sublabel(page, 'Normal')).toHaveText('Recording · 1');
    await expect(sublabel(page, '움직임 감지 (CH1)')).toHaveText('움직임 감지 · 2');
    await expect(sublabel(page, '화재 조기 감지 (CH1)')).toHaveText('Early fire detection · 1');
    await expect(page.locator('#timeline .event-timeline-detail-row').first()).toHaveClass(/event-timeline-row-has-sublabel/);

    const item = page.locator('#timeline .event-timeline-detail-row .event-timeline-item[data-item-id="2__group"]');
    expect(await item.getAttribute('title')).toBeNull();
    await expect(item).toHaveAttribute('aria-label', /움직임 감지 \(CH1\)/);
    const box = (await item.boundingBox())!;
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    const card = page.locator('#timeline .event-timeline-tooltip');
    await expect(card).toBeVisible();
    await expect(card.locator('.event-timeline-tooltip-title')).toHaveText('움직임 감지 (CH1)');
    await expect(card.locator('.event-timeline-tooltip-time')).toContainText('10:00:00 – ');
    await expect(card.locator('.event-timeline-tooltip-detail')).toHaveText('움직임 감지 · Rule1 · CH1');

    await page.mouse.down();
    await expect(card).toBeHidden();
    await page.mouse.up();
    await page.mouse.move(5, 5);
    await expect(card).toBeHidden();
    await page.context().close();
  });

  // TC-95 -- FR-23 v2.26: the playhead used a fixed 150 px label column, but
  // CSS narrows it on hosts at most 768 px wide (the usual width under the
  // video), so it was drawn to the right of the time it marks. A fresh mount
  // puts the playhead on the first item's start.
  test('TC-95: on a narrow host the playhead sits on the first item\'s start (label column measured, not assumed)', async ({ browser }) => {
    const page = await openPlaybackWithTimeline(browser, undefined, (p) => routeTimeline(p, ruleItems));
    await page.setViewportSize({ width: 1600, height: 1000 });
    const header = page.locator('#timeline .event-timeline-axis-spacer');
    await expect.poll(async () => Math.round((await header.boundingBox())!.width)).toBe(120);
    const line = page.locator('#timeline .event-timeline-rows > .event-timeline-custom-time');
    const firstItem = page.locator('#timeline .event-timeline-detail-row .event-timeline-item[data-item-id="1__group"]');
    await expect.poll(async () => {
      const lineBox = await line.boundingBox();
      const itemBox = await firstItem.boundingBox();
      return lineBox !== null && itemBox !== null ? Math.abs(lineBox.x + lineBox.width / 2 - itemBox.x) : Infinity;
    }).toBeLessThanOrEqual(2);

    // Dragging the playhead still works (a press that moves is a drag, not a
    // click-through).
    const hit = page.locator('#timeline .event-timeline-custom-time-hit');
    const hitBox = (await hit.boundingBox())!;
    const before = (await line.boundingBox())!.x;
    await page.mouse.move(hitBox.x + hitBox.width / 2, hitBox.y + 10);
    await page.mouse.down();
    await page.mouse.move(hitBox.x + hitBox.width / 2 + 120, hitBox.y + 10, { steps: 6 });
    await page.mouse.up();
    await expect.poll(async () => Math.round((await line.boundingBox())!.x - before)).toBeGreaterThan(100);
    await page.context().close();
  });

  // TC-99 -- FR-23.5 (v2.28): the card sits under the item, but under the
  // last row it ran past the widget's bottom and was cut off (seen with a
  // real camera's single Rule12 row); there it is placed above the item.
  test('TC-99: the hover card stays inside the widget -- above an item of the last row, below one of the first', async ({ browser }) => {
    const page = await openPlaybackWithTimeline(browser, undefined, (p) => routeTimeline(p, ruleItems));
    // FR-25 (v2.29): with the event list showing, the widget has a minimum
    // height and the card fits under the last row; the list is collapsed here.
    await page.setViewportSize({ width: 1600, height: 1000 });
    // FR-27 (v2.32): the list shows at this width now; close it for this case.
    const listToggle = page.locator('#timeline .event-timeline-list-toggle');
    await expect(listToggle).toHaveAttribute('aria-expanded', 'true');
    await listToggle.click();
    await expect(listToggle).toHaveAttribute('aria-expanded', 'false');
    await expect.poll(async () => Math.round((await page.locator('#timeline .event-timeline-axis-spacer').boundingBox())!.width)).toBe(120);
    const widget = page.locator('#timeline .event-timeline');
    const card = page.locator('#timeline .event-timeline-tooltip');
    const hover = async (id: string) => {
      const item = page.locator(`#timeline .event-timeline-detail-row .event-timeline-item[data-item-id="${id}"]`);
      // The viewport change re-renders the bars from a ResizeObserver, which
      // can land after a first read of the box: re-read and move until the
      // card shows.
      let box = (await item.boundingBox())!;
      await expect(async () => {
        await page.mouse.move(5, 5);
        box = (await item.boundingBox())!;
        await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
        await expect(card).toBeVisible({ timeout: 500 });
      }).toPass({ timeout: 5000 });
      return { item: box, card: (await card.boundingBox())!, widget: (await widget.boundingBox())! };
    };
    const last = await hover('4__group');
    expect(last.card.y + last.card.height).toBeLessThanOrEqual(last.item.y);
    expect(last.card.y).toBeGreaterThanOrEqual(last.widget.y);
    await expect(card).toHaveClass(/event-timeline-tooltip-above/);
    await page.mouse.move(5, 5);
    const first = await hover('1__group');
    expect(first.card.y).toBeGreaterThanOrEqual(first.item.y + first.item.height);
    expect(first.card.y + first.card.height).toBeLessThanOrEqual(first.widget.y + first.widget.height);
    await expect(card).not.toHaveClass(/event-timeline-tooltip-above/);
    await page.context().close();
  });
});

// TC-96..TC-98 -- event-timeline FR-24 (v2.27), SRS FR-7.9.10 v3.07: an event
// list beside the rows (the event rows' items in the zoom window, Normal left
// out) and previous/next event buttons under the row labels. The list is
// collapsed on a host at most 900 px wide (the usual width under the video)
// and opened with the "Events" toggle; on a wider host it shows by default.
test.describe('event-timeline FR-24 event list and previous/next event (new page only)', () => {
  const eventItems = (day: string) => [
    { Result: 1, Type: 'Normal', StartTime: `${day} 09:00:00`, EndTime: `${day} 20:00:00` },
    { Result: 2, Type: 'Rule1', StartTime: `${day} 10:00:00`, EndTime: `${day} 10:30:00` },
    { Result: 3, Type: 'Rule2', StartTime: `${day} 12:00:00`, EndTime: `${day} 12:10:00` },
    { Result: 4, Type: 'Rule1', StartTime: `${day} 15:00:00`, EndTime: `${day} 15:20:00` },
  ];
  const list = (page: Page) => page.locator('#timeline .event-timeline-list');
  const entries = (page: Page) => page.locator('#timeline .event-timeline-list-item');
  const toggle = (page: Page) => page.locator('#timeline .event-timeline-list-toggle');
  const prev = (page: Page) => page.locator('#timeline .event-timeline-prev-event');
  const next = (page: Page) => page.locator('#timeline .event-timeline-next-event');

  test('TC-96: on a narrow host the list starts collapsed; the toggle opens it; picking an entry selects that event', async ({ browser }) => {
    const page = await openPlaybackWithTimeline(browser, undefined, (p) => routeTimeline(p, eventItems));
    await page.setViewportSize({ width: 1600, height: 1000 });
    // FR-27 (v2.32): the list starts collapsed only on a host at most 640 px wide.
    await page.locator('#timeline').evaluate((el) => { (el as HTMLElement).style.width = '620px'; });
    await expect(list(page)).toBeHidden();
    await expect(toggle(page)).toHaveAttribute('aria-expanded', 'false');
    await toggle(page).click();
    await expect(list(page)).toBeVisible();
    await expect(toggle(page)).toHaveAttribute('aria-expanded', 'true');

    // Normal is not listed; entries are in time order and named by RuleName.
    await expect(page.locator('#timeline .event-timeline-list-count')).toHaveText('3');
    await expect(entries(page).locator('.event-timeline-list-name')).toHaveText(['움직임 감지 (CH1)', '화재 조기 감지 (CH1)', '움직임 감지 (CH1)']);
    await expect(entries(page).nth(0).locator('.event-timeline-list-duration')).toHaveText('30m 0s');

    await entries(page).nth(1).click();
    await expect.poll(() => selected(page)).toBe('12:00:00');
    await expect(page.locator('#timeline .event-timeline-item[data-item-id="3__group"]')).toHaveClass(/event-timeline-item-selected/);
    await expect(entries(page).nth(1)).toHaveAttribute('aria-current', 'true');

    // A click on a bar marks its list entry too.
    await page.locator('#timeline .event-timeline-detail-row .event-timeline-item[data-item-id="4__group"]').click();
    await expect(entries(page).nth(2)).toHaveClass(/event-timeline-list-item-selected/);
    await expect(entries(page).nth(1)).not.toHaveClass(/event-timeline-list-item-selected/);

    await toggle(page).click();
    await expect(list(page)).toBeHidden();
    await expect(toggle(page)).toHaveAttribute('aria-expanded', 'false');
    await page.context().close();
  });

  test('TC-97: previous/next step through the events in time order, pan the window to them, and disable at the ends', async ({ browser }) => {
    const page = await openPlaybackWithTimeline(browser, undefined, (p) => routeTimeline(p, eventItems));
    await page.setViewportSize({ width: 1600, height: 1000 });
    // The fresh mount puts the playhead on 09:00 (the Normal item): no event before it.
    await expect(prev(page)).toBeDisabled();
    await expect(next(page)).toBeEnabled();
    await next(page).click();
    await expect.poll(() => selected(page)).toBe('10:00:00');
    await next(page).click();
    await expect.poll(() => selected(page)).toBe('12:00:00');
    await prev(page).click();
    await expect.poll(() => selected(page)).toBe('10:00:00');

    // Zoomed in, the 15:00 event is outside the window until next pans to it.
    const zoomIn = page.locator('#timeline .event-timeline-zoom-btn[aria-label="Zoom in"]');
    for (let i = 0; i < 4; i += 1) await zoomIn.click();
    const bar = page.locator('#timeline .event-timeline-item[data-item-id="4__group"]');
    const track = page.locator('#timeline .event-timeline-detail-row .event-timeline-row-track').first();
    const inTrack = async () => {
      const barBox = await bar.boundingBox();
      const trackBox = (await track.boundingBox())!;
      return barBox !== null && barBox.x >= trackBox.x && barBox.x < trackBox.x + trackBox.width;
    };
    expect(await inTrack()).toBe(false);
    await next(page).click();
    await next(page).click();
    await expect.poll(() => selected(page)).toBe('15:00:00');
    await expect(next(page)).toBeDisabled();
    await expect(bar).toHaveClass(/event-timeline-item-selected/);
    await expect.poll(inTrack).toBe(true);
    await page.context().close();
  });

  test('TC-98: on a wide host the list shows by default', async ({ browser }) => {
    const page = await openPlaybackWithTimeline(browser, undefined, async (p) => {
      await p.setViewportSize({ width: 2400, height: 1000 });
      await routeTimeline(p, eventItems);
    });
    await expect(list(page)).toBeVisible();
    await expect(toggle(page)).toHaveAttribute('aria-expanded', 'true');
    await expect(entries(page)).toHaveCount(3);
    await page.context().close();
  });
});

// TC-100 -- event-timeline FR-25 (v2.29), SRS FR-7.9.11 v3.08: the layout of
// the approved design. The overview is its own row above the list and the
// lanes, with tick labels and a label column as wide as the list (as the lane
// labels when the list is collapsed); list entries show the time of day and
// the header the window's range; lanes have a colour dot and gridlines.
test.describe('event-timeline FR-25 design layout (new page only)', () => {
  const eventItems = (day: string) => [
    { Result: 1, Type: 'Normal', StartTime: `${day} 09:00:00`, EndTime: `${day} 20:00:00` },
    { Result: 2, Type: 'Rule1', StartTime: `${day} 10:00:00`, EndTime: `${day} 10:30:00` },
    { Result: 3, Type: 'Rule2', StartTime: `${day} 12:00:00`, EndTime: `${day} 12:10:00` },
  ];
  const width = (page: Page, selector: string) => page.locator(selector).evaluate((el) => Math.round(el.getBoundingClientRect().width));

  test('TC-100: overview row above list and lanes; clock-only list times and window range; lane dots and gridlines', async ({ browser }) => {
    const page = await openPlaybackWithTimeline(browser, undefined, async (p) => {
      await p.setViewportSize({ width: 2400, height: 1000 });
      await routeTimeline(p, eventItems);
    });
    const overview = page.locator('#timeline .event-timeline > .event-timeline-overview > .event-timeline-overview-row');
    await expect(overview).toHaveCount(1);
    await expect(page.locator('#timeline .event-timeline-body .event-timeline-overview-row')).toHaveCount(0);
    await expect(overview.locator('.event-timeline-row-label')).toHaveText('Day overview');
    await expect(overview.locator('.event-timeline-row-sublabel')).toHaveText('Drag the window to zoom');
    expect(await overview.locator('.event-timeline-overview-tick').count()).toBeGreaterThanOrEqual(2);
    // FR-27 (v2.32): round times, HH:mm.
    await expect(overview.locator('.event-timeline-overview-tick').first()).toHaveText(/^\d\d:\d\d$/);
    await expect.poll(() => width(page, '#timeline .event-timeline-overview-row .event-timeline-row-header'))
      .toBe(await width(page, '#timeline .event-timeline-list'));

    const entries = page.locator('#timeline .event-timeline-list-item');
    await expect(entries.locator('.event-timeline-list-time')).toHaveText([/^\d\d:\d\d:\d\d$/, /^\d\d:\d\d:\d\d$/]);
    await expect(entries.first()).toHaveAttribute('title', /^\d\d-\d\d \d\d:\d\d:\d\d$/);
    await expect(page.locator('#timeline .event-timeline-list-range')).toHaveText(/^\d\d:\d\d:\d\d – \d\d:\d\d:\d\d$/);

    const rule1Row = page.locator('#timeline .event-timeline-detail-row', { has: page.locator('.event-timeline-row-label', { hasText: '움직임 감지 (CH1)' }) });
    await expect(rule1Row.locator('.event-timeline-row-dot')).toHaveClass(/evt-/);
    expect(Math.round((await rule1Row.locator('.event-timeline-row-track').boundingBox())!.height)).toBe(36);
    expect(await page.locator('#timeline .event-timeline-grid-line').count())
      .toBe(await page.locator('#timeline .event-timeline-axis-tick').count());

    // Collapsed list: the label column follows the lane labels. FR-27
    // (v2.32): the list shows at 1600 too, so it is closed with its toggle.
    await page.setViewportSize({ width: 1600, height: 1000 });
    await page.locator('#timeline .event-timeline-list-toggle').click();
    await expect(page.locator('#timeline .event-timeline-list')).toBeHidden();
    await expect.poll(() => width(page, '#timeline .event-timeline-overview-row .event-timeline-row-header'))
      .toBe(await width(page, '#timeline .event-timeline-axis-spacer'));
    await page.context().close();
  });
});

// TC-101 -- event-timeline FR-26 (v2.30), SRS FR-7.9.12 v3.09: the toolbar of
// the approved design. Start date and the "Selected time" chip, then Rule, on
// the left; previous/next event with the list toggle, the presets and the
// zoom group on the right, on one row at the usual width. The end time is in
// a popover opened from the chip, which shows "→ <end>" while one is set.
test.describe('event-timeline FR-26 design toolbar (new page only)', () => {
  const eventItems = (day: string) => [
    { Result: 1, Type: 'Normal', StartTime: `${day} 09:00:00`, EndTime: `${day} 20:00:00` },
    { Result: 2, Type: 'Rule1', StartTime: `${day} 10:00:00`, EndTime: `${day} 10:30:00` },
  ];

  test('TC-101: nav sits in the toolbar before the presets; the end time is a popover from the chip', async ({ browser }) => {
    const page = await openPlaybackWithTimeline(browser, undefined, (p) => routeTimeline(p, eventItems));
    await page.setViewportSize({ width: 1600, height: 1000 });
    const right = page.locator('#timeline .event-timeline-toolbar > .event-timeline-toolbar-right');
    await expect(right.locator(':scope > *')).toHaveClass([/event-timeline-nav/, /event-timeline-presets/, /event-timeline-zoom-controls/]);
    await expect(page.locator('#timeline .event-timeline-axis-spacer .event-timeline-nav')).toHaveCount(0);
    await expect(page.locator('#timeline .event-timeline-list-toggle')).toHaveAttribute('aria-label', 'Event list');
    const tops = await page.evaluate(() => ['.event-timeline-selected-time', '.event-timeline-rule-type', '.event-timeline-nav', '.event-timeline-presets', '.event-timeline-zoom-controls']
      .map((selector) => { const r = document.querySelector('#timeline ' + selector)!.getBoundingClientRect(); return Math.round(r.top + r.height / 2); }));
    expect(Math.max(...tops) - Math.min(...tops)).toBeLessThanOrEqual(4);

    const endToggle = page.locator('#timeline .event-timeline-end-toggle');
    const popover = page.locator('#timeline .event-timeline-end-popover');
    await expect(page.locator('#timeline .event-timeline-selected-chip #selected_start_time')).toHaveCount(1);
    await expect(endToggle).toHaveText('+ End');
    await expect(popover).toBeHidden();
    await expect(page.locator('#selected_has_end_time')).toBeHidden();

    // An item click sets an end time; the chip shows it.
    await page.locator('#timeline .event-timeline-detail-row .event-timeline-item[data-item-id="2__group"]').click();
    await expect(endToggle).toHaveText(/^→ \d\d:\d\d:\d\d$/);
    await expect(endToggle).toHaveText(`→ ${await page.locator('#selected_end_time').inputValue()}`);

    await endToggle.click();
    await expect(popover).toBeVisible();
    await expect(endToggle).toHaveAttribute('aria-expanded', 'true');
    await expect(page.locator('#selected_has_end_time')).toBeChecked();
    await page.keyboard.press('Escape');
    await expect(popover).toBeHidden();
    await expect(endToggle).toHaveAttribute('aria-expanded', 'false');

    await endToggle.click();
    await page.locator('#selected_has_end_time').uncheck();
    await expect(endToggle).toHaveText('+ End');
    await page.mouse.click(5, 5);
    await expect(popover).toBeHidden();
    await page.context().close();
  });
});

// TC-103 -- SRS FR-7.10 (v3.11): Playback times are the device's wall clock,
// whatever zone the browser is in. The mock camera is at GMT+09:00 and the
// browser runs in UTC here. A camera search sends the device's own digits
// (the player package strips T/Z for cameras), the camera answers in the same
// digits, and the timeline, the list and Selected Time show those digits.
test.describe('FR-7.10 Playback time zone (new page only)', () => {
  test('TC-103: browser in UTC, camera at +09:00 -- the search, the window range, list entries and Selected Time use device digits', async ({ browser }) => {
    const requests: { from: string; to: string }[] = [];
    const page = await openPlaybackWithTimeline(browser, undefined, async (p) => {
      await p.setViewportSize({ width: 2400, height: 1000 });
      await p.route(/msubmenu=timeline/, async (route: any) => {
        const params = new URL(route.request().url()).searchParams;
        const from = params.get('FromDate') ?? '';
        requests.push({ from, to: params.get('ToDate') ?? '' });
        const day = from.slice(0, 10);
        await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ TimeLineSearchResults: [{ Channel: 0, Results: [
          { Result: 1, Type: 'Normal', StartTime: `${day} 09:00:00`, EndTime: `${day} 20:00:00` },
          { Result: 2, Type: 'Rule1', StartTime: `${day} 10:00:00`, EndTime: `${day} 10:30:00` },
        ] }] }) });
      });
    }, { timezoneId: 'UTC' });
    expect(await page.evaluate(() => new Date().getTimezoneOffset())).toBe(0);
    const day = requests[0].from.slice(0, 10);
    expect(requests[0]).toEqual({ from: `${day} 00:00:00`, to: `${day} 23:59:59` });

    await expect(page.locator('#timeline .event-timeline-list-range')).toHaveText('00:00:00 – 23:59:59');
    const entry = page.locator('#timeline .event-timeline-list-item').first();
    await expect(entry.locator('.event-timeline-list-time')).toHaveText('10:00:00');
    await entry.click();
    await expect.poll(() => selected(page)).toBe('10:00:00');
    await expect(page.locator('#selected_end_time')).toHaveValue('10:30:00');
    await page.context().close();
  });

  // The day can be clicked before the camera's `date` answer has set the zone.
  test('TC-132: a day picked before the time zone is known waits for it', async ({ browser }) => {
    let release = (): void => undefined;
    const held = new Promise<void>((resolve) => { release = resolve; });
    let timelineRequests = 0;
    let dateRequests = 0;
    const context = await browser.newContext({ ignoreHTTPSErrors: true, timezoneId: 'UTC', viewport: { width: 2400, height: 1000 } });
    const page = await context.newPage();
    await page.route('https://img.icons8.com/**', (route: any) => route.abort());
    await page.route(/system\.cgi\?.*msubmenu=date&action=view/, async (route: any) => {
      dateRequests++;
      await held;
      await route.continue();
    });
    await page.route(/msubmenu=timeline/, async (route: any) => {
      timelineRequests++;
      const day = (new URL(route.request().url()).searchParams.get('FromDate') ?? '').slice(0, 10);
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ TimeLineSearchResults: [{ Channel: 0, Results: [
        { Result: 1, Type: 'Rule1', StartTime: `${day} 10:00:00`, EndTime: `${day} 10:30:00` },
      ] }] }) });
    });
    await connectForPlayback(page);
    await expect.poll(() => dateRequests).toBeGreaterThan(0);
    await page.locator('#playback_calendar .calendar-day-has-recording').first().click();
    await page.waitForTimeout(500);
    expect(timelineRequests).toBe(0);
    release();

    const entry = page.locator('#timeline .event-timeline-list-item').first();
    await expect(entry.locator('.event-timeline-list-time')).toHaveText('10:00:00');
    await entry.click();
    await expect.poll(() => selected(page)).toBe('10:00:00');
    await context.close();
  });
});

// TC-133 -- SRS FR-4.12.1 and FR-4.11 (v3.49): the element's own play() refuses
// Playback without a start time (0x0411). Its video needs a real camera, so
// only an accepted play() is counted instead of run.
test.describe('Connect in Playback (new page only)', () => {
  async function open(browser: any): Promise<Page> {
    const context = await browser.newContext({ ignoreHTTPSErrors: true });
    const page = await context.newPage();
    await page.route('https://img.icons8.com/**', (route: any) => route.abort());
    await page.goto(NEW_URL);
    await page.waitForTimeout(200);
    await page.locator('#init').click();
    await page.locator('#datatable tbody tr').first().click();
    for (const [id, value] of [['port', String(MOCK_SUNAPI_PORT)], ['username', 'admin'], ['password', 'admin1234']]) {
      await page.locator(`#${id}`).fill(value);
      await page.locator(`#${id}`).dispatchEvent('change');
    }
    await page.locator('#playback_radio').evaluate((el: HTMLInputElement) => el.click());
    await page.evaluate(() => {
      const el = document.querySelector('rtsp-over-websocket') as any;
      const play = el.play;
      (window as any).__played = [];
      el.play = () => { if (el.startTime) (window as any).__played.push(el.startTime); else play.call(el); };
    });
    return page;
  }
  const played = (page: Page) => page.evaluate(() => (window as any).__played.length);

  test('TC-133a: no error and Play stays enabled; a picked time plays', async ({ browser }) => {
    const page = await open(browser);
    await page.setViewportSize({ width: 1600, height: 1000 });
    await routeTimeline(page, (day) => [
      { Result: 1, Type: 'Normal', StartTime: `${day} 09:00:00`, EndTime: `${day} 20:00:00` },
      { Result: 2, Type: 'Rule1', StartTime: `${day} 10:00:00`, EndTime: `${day} 10:30:00` },
    ]);
    await page.locator('#camera_connect').click();
    await expect(page.locator('#connection_status')).toHaveAttribute('data-phase', 'connected', { timeout: 15000 });
    await expect(page.locator('#play_button')).toBeEnabled();
    await expect(page.locator('#stop_button')).toBeDisabled();
    await expect(page.locator('#myModal')).toBeHidden();
    expect(await played(page)).toBe(0);

    await page.locator('#playback_calendar .calendar-day-has-recording').first().click();
    await page.locator('#timeline .event-timeline-detail-row .event-timeline-item[data-item-id="2__group"]').dblclick();
    await expect.poll(() => played(page)).toBe(1);

    // With a time picked, Connect plays from it as before.
    await page.locator('#camera_connect').click();
    await expect.poll(() => played(page), { timeout: 15000 }).toBe(2);
    await page.context().close();
  });

  test('TC-133b: Play stays enabled when the player refuses the Play of Connect', async ({ browser }) => {
    const page = await open(browser);
    await page.locator('#live_radio').evaluate((el: HTMLInputElement) => el.click());
    await page.evaluate(() => {
      (document.querySelector('rtsp-over-websocket') as any).play = () => { (window as any).__played.push('refused'); throw new Error('refused'); };
    });
    await page.locator('#camera_connect').click();
    await expect.poll(() => played(page), { timeout: 15000 }).toBe(1);
    await expect(page.locator('#play_button')).toBeEnabled();
    await expect(page.locator('#stop_button')).toBeDisabled();
    await page.context().close();
  });
});

// TC-104 -- SRS FR-7.6 (v3.11): a double-click always plays from what was
// double-clicked. Stopped, it plays at once; in a session started with an end
// time it stops and plays again (a seek cannot leave that range); in an
// open-ended session it seeks. Player state is faked as in TC-81c.
test.describe('FR-7.6 timeline double-click (new page only)', () => {
  const eventItems = (day: string) => [
    { Result: 1, Type: 'Normal', StartTime: `${day} 09:00:00`, EndTime: `${day} 20:00:00` },
    { Result: 2, Type: 'Rule1', StartTime: `${day} 10:00:00`, EndTime: `${day} 10:30:00` },
    { Result: 3, Type: 'Rule2', StartTime: `${day} 12:00:00`, EndTime: `${day} 12:10:00` },
    { Result: 4, Type: 'Rule1', StartTime: `${day} 15:00:00`, EndTime: `${day} 15:20:00` },
  ];
  const bar = (page: Page, id: string) => page.locator(`#timeline .event-timeline-detail-row .event-timeline-item[data-item-id="${id}__group"]`);
  const calls = (page: Page) => page.evaluate(() => (window as any).__calls);
  const setFake = (page: Page, name: 'PLAYING' | 'STOPPED', hasEnd?: boolean) => page.evaluate(({ name, hasEnd }) => {
    const w = window as any;
    w.__fakeState = w.RTSPOverWebSocketPlayState[name];
    if (hasEnd !== undefined) w.__fakeEnd = hasEnd ? '2026-01-01T00:00:00' : null;
  }, { name, hasEnd });

  test('TC-104: stopped -> play; playing with an end -> stop, then play on STOPPED; open-ended -> seek', async ({ browser }) => {
    let day = '';
    const page = await openPlaybackWithTimeline(browser, undefined, (p) => routeTimeline(p, (d) => { day = d; return eventItems(d); }));
    await page.setViewportSize({ width: 1600, height: 1000 });
    await dispatchState(page, 'STOPPED'); // enables #play_button
    await page.evaluate(() => {
      const el = document.querySelector('rtsp-over-websocket') as any;
      const w = window as any;
      w.__calls = { play: 0, stop: 0, seek: [] as string[] };
      w.__fakeState = w.RTSPOverWebSocketPlayState.STOPPED;
      w.__fakeEnd = null;
      Object.defineProperty(el, 'readyState', { configurable: true, get: () => w.__fakeState });
      Object.defineProperty(el, 'endTime', { configurable: true, get: () => w.__fakeEnd, set: () => {} });
      Object.defineProperty(el, 'seekingTime', { configurable: true, get: () => null, set: (v: string) => { w.__calls.seek.push(v); } });
      el.play = () => { w.__calls.play++; };
      el.stop = () => { w.__calls.stop++; };
    });

    // Stopped: plays the double-clicked event at once.
    await bar(page, '2').dblclick();
    await expect.poll(() => selected(page)).toBe('10:00:00');
    expect(await calls(page)).toEqual({ play: 1, stop: 0, seek: [] });

    // Playing a session with an end: stop first, play again on STOPPED.
    await setFake(page, 'PLAYING', true);
    await dispatchState(page, 'PLAYING');
    await bar(page, '3').dblclick();
    await expect.poll(() => selected(page)).toBe('12:00:00');
    expect(await calls(page)).toEqual({ play: 1, stop: 1, seek: [] });
    await setFake(page, 'STOPPED');
    await dispatchState(page, 'STOPPED');
    expect(await calls(page)).toEqual({ play: 2, stop: 1, seek: [] });
    await expect.poll(() => selected(page)).toBe('12:00:00');

    // Playing an open-ended session: seek to the event's start, no stop.
    await setFake(page, 'PLAYING', false);
    await dispatchState(page, 'PLAYING');
    await bar(page, '4').dblclick();
    await expect.poll(() => selected(page)).toBe('15:00:00');
    const expected = await page.evaluate((d) => {
      // Device digits at GMT+09:00 (the mock camera's zone) as an instant.
      const [y, m, dd] = d.split('-').map(Number);
      return new Date(Date.UTC(y, m - 1, dd, 15 - 9, 0, 0)).toISOString();
    }, day);
    expect(await calls(page)).toEqual({ play: 2, stop: 1, seek: [expected] });
    await page.context().close();
  });

  // TC-109 -- event-timeline FR-28 (v2.33): a double-click on an event-list
  // entry plays that event, exactly as a double-click on its bar does. The
  // first click selects the entry and rebuilds the list, so the second click
  // lands on a new element; the component listens on the list itself.
  test('TC-109: double-clicking an event-list entry plays that event', async ({ browser }) => {
    let day = '';
    const page = await openPlaybackWithTimeline(browser, undefined, (p) => routeTimeline(p, (d) => { day = d; return eventItems(d); }));
    await page.setViewportSize({ width: 1600, height: 1000 });
    await dispatchState(page, 'STOPPED');
    await page.evaluate(() => {
      const el = document.querySelector('rtsp-over-websocket') as any;
      const w = window as any;
      w.__calls = { play: 0, stop: 0, seek: [] as string[] };
      w.__fakeState = w.RTSPOverWebSocketPlayState.STOPPED;
      w.__fakeEnd = null;
      Object.defineProperty(el, 'readyState', { configurable: true, get: () => w.__fakeState });
      Object.defineProperty(el, 'endTime', { configurable: true, get: () => w.__fakeEnd, set: () => {} });
      Object.defineProperty(el, 'seekingTime', { configurable: true, get: () => null, set: (v: string) => { w.__calls.seek.push(v); } });
      el.play = () => { w.__calls.play++; };
      el.stop = () => { w.__calls.stop++; };
    });
    const entries = page.locator('#timeline .event-timeline-list-item');
    await expect(entries).toHaveCount(3);

    // A single click only selects.
    await entries.nth(1).click();
    await expect.poll(() => selected(page)).toBe('12:00:00');
    expect(await calls(page)).toEqual({ play: 0, stop: 0, seek: [] });

    // Stopped: a double-click plays the entry's event at once.
    await entries.nth(0).dblclick();
    await expect.poll(() => selected(page)).toBe('10:00:00');
    await expect(entries.nth(0)).toHaveAttribute('aria-current', 'true');
    expect(await calls(page)).toEqual({ play: 1, stop: 0, seek: [] });

    // Playing an open-ended session: seek to the entry's start.
    await setFake(page, 'PLAYING', false);
    await dispatchState(page, 'PLAYING');
    await entries.nth(2).dblclick();
    await expect.poll(() => selected(page)).toBe('15:00:00');
    const expected = await page.evaluate((d) => {
      const [y, m, dd] = d.split('-').map(Number);
      return new Date(Date.UTC(y, m - 1, dd, 15 - 9, 0, 0)).toISOString();
    }, day);
    expect(await calls(page)).toEqual({ play: 1, stop: 0, seek: [expected] });
    await page.context().close();
  });
});

// TC-105 -- event-timeline FR-24.6/FR-26.5 (v2.31): the list never scrolls
// sideways, and the toolbar stays on one row with the widget about 940 px wide.
test.describe('event-timeline list width and compact toolbar (new page only)', () => {
  const eventItems = (day: string) => [
    { Result: 1, Type: 'Normal', StartTime: `${day} 09:00:00`, EndTime: `${day} 20:00:00` },
    { Result: 2, Type: 'Rule1', StartTime: `${day} 10:00:00`, EndTime: `${day} 10:30:00` },
    { Result: 3, Type: 'Rule2', StartTime: `${day} 12:00:00`, EndTime: `${day} 12:10:00` },
  ];

  test('TC-105: no horizontal scroll in the list; one toolbar row at a 940 px widget', async ({ browser }) => {
    const page = await openPlaybackWithTimeline(browser, undefined, async (p) => {
      await p.setViewportSize({ width: 2400, height: 1000 });
      await routeTimeline(p, eventItems);
    });
    const scroll = page.locator('#timeline .event-timeline-list-scroll');
    await expect(scroll).toBeVisible();
    const widths = await scroll.evaluate((el) => ({ scroll: el.scrollWidth, client: el.clientWidth }));
    expect(widths.scroll).toBeLessThanOrEqual(widths.client);

    await page.locator('#timeline').evaluate((el) => { (el as HTMLElement).style.width = '940px'; });
    await expect.poll(() => page.evaluate(() => {
      const tops = ['.event-timeline-selected-time', '.event-timeline-rule-type', '.event-timeline-nav', '.event-timeline-presets', '.event-timeline-zoom-controls']
        .map((selector) => { const r = document.querySelector('#timeline ' + selector)!.getBoundingClientRect(); return Math.round(r.top + r.height / 2); });
      return Math.max(...tops) - Math.min(...tops);
    })).toBeLessThanOrEqual(4);
    await page.context().close();
  });
});

// TC-106 -- event-timeline FR-27 (v2.32), SRS FR-7.9.13 v3.12: the approved
// design's look, matched on a real camera. A day's overview reads 00:00 ...
// 24:00 on round hours, the axis is round HH:mm times, the list shows beside
// the lanes at the usual width, and with nothing playing a selected event
// carries the playhead and its time of day.
test.describe('event-timeline FR-27 design match (new page only)', () => {
  const eventItems = (day: string) => [
    { Result: 1, Type: 'Normal', StartTime: `${day} 09:00:00`, EndTime: `${day} 20:00:00` },
    { Result: 2, Type: 'Rule1', StartTime: `${day} 10:00:00`, EndTime: `${day} 10:30:00` },
    { Result: 3, Type: 'Rule2', StartTime: `${day} 12:00:00`, EndTime: `${day} 12:10:00` },
  ];

  test('TC-106: round ticks, Day overview, list beside the lanes, playhead on the selected event', async ({ browser }) => {
    const page = await openPlaybackWithTimeline(browser, undefined, (p) => routeTimeline(p, eventItems));
    await page.setViewportSize({ width: 1736, height: 1000 });
    await expect(page.locator('#timeline .event-timeline-overview-row .event-timeline-row-label')).toHaveText('Day overview');
    await expect(page.locator('#timeline .event-timeline-overview-tick')).toHaveText(['00:00', '06:00', '12:00', '18:00', '24:00']);
    for (const text of await page.locator('#timeline .event-timeline-axis-tick').allTextContents()) {
      expect(text).toMatch(/^\d\d:\d\d$/);
    }
    await expect(page.locator('#timeline .event-timeline-list')).toBeVisible();

    await page.locator('#timeline .event-timeline-detail-row .event-timeline-item[data-item-id="3__group"]').click();
    await expect(page.locator('#event_timeline_custom_time_label')).toHaveText('12:00:00');
    await expect(page.locator('#timeline .event-timeline-zoom-btn[aria-label="Zoom in"] svg')).toHaveCount(1);
    const tops = await page.evaluate(() => ['.event-timeline-selected-time', '.event-timeline-rule-type', '.event-timeline-nav', '.event-timeline-presets', '.event-timeline-zoom-controls']
      .map((selector) => { const r = document.querySelector('#timeline ' + selector)!.getBoundingClientRect(); return Math.round(r.top + r.height / 2); }));
    expect(Math.max(...tops) - Math.min(...tops)).toBeLessThanOrEqual(4);
    await page.context().close();
  });
});
