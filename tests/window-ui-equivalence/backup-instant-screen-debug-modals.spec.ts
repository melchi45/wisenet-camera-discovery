// TC-20..TC-24 -- SRS FR-9 (Backup), FR-10 (Instant playback), FR-11
// (Screen), FR-12 (Debug/Discovery/RTSP panels), FR-13 (Modals). All
// client-side-only (no discovery/SUNAPI needed) except where noted.
import { test, expect } from '@playwright/test';
import { openPage, expectState } from './support';

test.describe('FR-9 Backup / FR-10 Instant playback / FR-11 Screen', () => {
  test.beforeEach(async ({ page }) => { await openPage(page); });

  test('TC-20: empty-filename Backup toggle shows an alert and reverts', async ({ page }) => {
    const messages: string[] = [];
    page.on('dialog', (d) => { messages.push(d.message()); d.accept(); });

    await page.locator('#backup_checkbox').evaluate((el: HTMLInputElement) => el.click());

    expect(messages).toEqual(['Backup file name is empty!!!']);
    await expectState(page, '#backup_checkbox', { checked: false });
  });

  test('TC-21: #instantplayback_checkbox writes player .playType', async ({ page }) => {
    // Nothing is written before a player is selected.
    await page.locator('#player_list').dispatchEvent('change');
    // The player reports no playType until it plays, so record what the page
    // writes to it.
    const { writes, types } = await page.evaluate(() => {
      const player = document.querySelector('rtsp-over-websocket') as any;
      const checkbox = document.getElementById('instantplayback_checkbox') as HTMLInputElement;
      const writes: unknown[] = [];
      Object.defineProperty(player, 'playType', { configurable: true, get: () => writes.at(-1), set: (value) => writes.push(value) });
      checkbox.click();
      checkbox.click();
      return { writes, types: { ...(window as any).RTSPOverWebSocketPlayType } };
    });
    expect(writes).toEqual([types.INSTANTPLAYBACK, types.LIVE]);
  });

  test('TC-22: #fullscreen click enters fullscreen; .fullscreen and the checkbox follow the real state (FR-11.1 v3.03)', async ({ page }) => {
    // FR-11.1 v3.03: 'changefullscreen' must not toggle .fullscreen again, or
    // the page leaves fullscreen right after entering it.
    await page.locator('#fullscreen').evaluate((el: HTMLInputElement) => el.click());
    await page.waitForFunction(() => document.fullscreenElement?.id === 'rtsp-over-websocket1');
    await expect.poll(() => page.evaluate(() => (document.querySelector('rtsp-over-websocket') as any).fullscreen)).toBe(true);
    await expect(page.locator('#fullscreen')).toBeChecked();
    // Still fullscreen a moment later: nothing toggles it back.
    await page.waitForTimeout(300);
    expect(await page.evaluate(() => document.fullscreenElement?.id ?? null)).toBe('rtsp-over-websocket1');

    await page.evaluate(() => document.exitFullscreen().catch(() => undefined));
    await page.waitForFunction(() => !document.fullscreenElement);
    await expect.poll(() => page.evaluate(() => (document.querySelector('rtsp-over-websocket') as any).fullscreen)).toBe(false);
    await expect(page.locator('#fullscreen')).not.toBeChecked();
  });
});

test.describe('FR-12 Debug/Discovery/RTSP panels', () => {
  test.beforeEach(async ({ page }) => { await openPage(page); });

  test('TC-23: Use Debug toggle, a log line, Clear, and panel expand', async ({ page }) => {
    await expectState(page, '#use_debug', { checked: true });
    await page.locator('#use_debug').evaluate((el: HTMLInputElement) => el.click());
    await expectState(page, '#use_debug', { checked: false });

    // Re-enable, trigger a real debug line via the fullscreen click from
    // FR-11 (onchangefullscreen doesn't log, so use a control that does:
    // #instantplayback_checkbox's own state.getSelectedPlayer() access is
    // silent too -- statechange is the simplest reliable debug-log source).
    await page.locator('#use_debug').evaluate((el: HTMLInputElement) => el.click());
    await page.evaluate(() => {
      const el = document.querySelector('rtsp-over-websocket') as any;
      const readyState = (window as any).RTSPOverWebSocketPlayState.PLAYING;
      el.dispatchEvent(new CustomEvent('statechange', { detail: { readyState, elementId: el.id } }));
    });
    await expectState(page, '#debug', { value: 'onstatechange: {"readyState":1,"elementId":"rtsp-over-websocket1"}\n' });

    await page.locator('#clear_debug').click();
    await expectState(page, '#debug', { value: '' });

    await page.locator('#debug_disclosure summary').click();
    await expectState(page, '#debug_disclosure', { open: true });
  });
});

test.describe('FR-13 Modals', () => {
  test.beforeEach(async ({ page }) => { await openPage(page); });

  test('TC-24: popup() shows #myModal, close button hides both modals', async ({ page }) => {
    await page.evaluate(() => (window as any).popup('<div>test</div>'));
    await expect(page.locator('#myModal')).toHaveCSS('display', 'block');

    await page.locator('#myModal .close-popup').click();
    await expect(page.locator('#myModal')).toHaveCSS('display', 'none');
    await expect(page.locator('#myCapture')).toHaveCSS('display', 'none');
  });
});

// TC-54 -- SRS FR-12.7 / DESIGN.md v1.68 (DEVIATION from the original page): every
// log panel is bounded. The original grew `el.value` without limit (its
// `maxlength="5000"` only ever limited *typed* input), which is the real
// ~9GB-over-a-long-Live-session leak reported by the user; the new page caps
// each panel at LOG_PANEL_MAX_CHARS (100,000 chars), trimming whole lines
// from the front. `helpers.ts`'s TRIM_HYSTERESIS_RATIO (1.25) means the
// buffer isn't re-trimmed back down to exactly MAX the instant it's crossed
// -- it's allowed to grow up to MAX * TRIM_HYSTERESIS_RATIO between trims
// (see helpers.ts/MEMORY.md/docs/textarea-search-component/DESIGN.md for
// why), so a flood ending mid-cycle can legitimately still sit anywhere up
// to that higher ceiling, not exactly MAX.
test.describe('FR-12.7 log panels are bounded ', () => {
  test.beforeEach(async ({ page }) => { await openPage(page); });

  const MAX = 100_000;
  const TRIM_HYSTERESIS_RATIO = 1.25; // mirrors helpers.ts's own constant
  const MAX_WITH_HYSTERESIS = MAX * TRIM_HYSTERESIS_RATIO;

  test('TC-54a: #onvif_info stays within LOG_PANEL_MAX_CHARS under a flood of meta events', async ({ page }) => {
    test.setTimeout(60_000);
    // Beautify off so each frame is exactly one line -- the cap trims at a
    // line boundary, and with beautify on a "line" is one of the indented
    // XML lines, which makes "starts on a whole line" awkward to assert.
    await page.locator('#onvif_beautify').evaluate((el: HTMLInputElement) => el.click());
    const result = await page.evaluate((max) => {
      const el = document.querySelector('rtsp-over-websocket') as any;
      // ~1KB of raw XML per frame; 400 frames is ~4x the cap, i.e. a few
      // seconds of a per-video-frame metadata feed.
      const xml = '<tt:MetadataStream>' + '<tt:Frame UtcTime="2026-09-09T00:00:00Z"><tt:Object ObjectId="1"><tt:Appearance><tt:Shape><tt:BoundingBox left="0" top="0" right="1" bottom="1"/></tt:Shape></tt:Appearance></tt:Object></tt:Frame>'.repeat(4) + '</tt:MetadataStream>';
      for (let i = 0; i < 400; i++) {
        el.dispatchEvent(new CustomEvent('meta', { detail: { xml: xml.replace('ObjectId="1"', `ObjectId="${i}"`) } }));
      }
      const value = (document.getElementById('onvif_info') as HTMLTextAreaElement).value;
      return { length: value.length, startsWholeLine: value.startsWith('onmeta: '), endsWithLast: value.trimEnd().endsWith('</tt:MetadataStream>'), hasLastId: value.includes('ObjectId="399"'), hasFirstId: value.includes('ObjectId="0"') };
    }, MAX);
    expect(result.length).toBeLessThanOrEqual(MAX_WITH_HYSTERESIS);
    expect(result.length).toBeGreaterThan(MAX / 2);
    expect(result.startsWholeLine).toBe(true);
    expect(result.endsWithLast).toBe(true);
    expect(result.hasLastId).toBe(true);
    expect(result.hasFirstId).toBe(false);
  });

  test('TC-54b: #debug stays within LOG_PANEL_MAX_CHARS under a flood of statechange events', async ({ page }) => {
    // onstatechange() does real button-state DOM work per call, not just the
    // changedebug() append -- 2000 synchronous dispatches (well past the
    // ~1250 needed to exceed the cap at this line length) is comfortably
    // over it without risking the default test timeout on a slow runner.
    test.setTimeout(60_000);
    const COUNT = 2000;
    const result = await page.evaluate(({ max, count }) => {
      const el = document.querySelector('rtsp-over-websocket') as any;
      const readyState = (window as any).RTSPOverWebSocketPlayState.PLAYING;
      for (let i = 0; i < count; i++) {
        el.dispatchEvent(new CustomEvent('statechange', { detail: { readyState, elementId: el.id, seq: i } }));
      }
      const value = (document.getElementById('debug') as HTMLTextAreaElement).value;
      return { length: value.length, startsWholeLine: value.startsWith('onstatechange: '), hasLast: value.includes(`"seq":${count - 1}`), hasFirst: value.includes('"seq":0}') };
    }, { max: MAX, count: COUNT });
    expect(result.length).toBeLessThanOrEqual(MAX_WITH_HYSTERESIS);
    expect(result.startsWholeLine).toBe(true);
    expect(result.hasLast).toBe(true);
    expect(result.hasFirst).toBe(false);
  });
});
