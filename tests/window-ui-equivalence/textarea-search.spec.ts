// docs/textarea-search-component/TC.md -- src/component/textarea-search/'s
// own behavior (sticky-scroll pause/resume, plain-text/regex/case-sensitive
// search, deferred-reveal Prev/Next/Search/Esc navigation, match gutter),
// exercised through the Debug Information panel. New-page only (NEW_URL) --
// this feature is src/shared-v2/-only per explicit user decision
// (docs/window-ui/PRD.md's Non-Goals), so there is no old-page equivalent to
// compare against, same pattern as event-timeline.spec.ts/
// playback-calendar.spec.ts.
//
// #debug's real content normally arrives via changedebug()'s
// appendLogPanelLine() (a plain `.value =` assignment, no 'input' event) --
// these tests set `.value` directly the same way, rather than driving a
// real discovery/device flow just to produce log lines, since the component
// under test only ever reads the target's current `.value`/scroll position.

import { test, expect } from '@playwright/test';
import { NEW_URL } from '../../playwright.config';

const SAMPLE_LINES = [
  'line 0: startup',
  'line 1: connecting to 192.168.1.10',
  'line 2: ERROR timeout',
  'line 3: connecting to 192.168.1.20',
  'line 4: ok',
  'line 5: Error retry',
  // Decoy for TC-5: a literal "." in the query must NOT match this line's
  // "1x10" the way a wildcard regex "." would -- only line 1's real "1.10"
  // should match with Regex off.
  'line 6: code 1x10 mismatch',
];

async function openDebugPanel(page: import('@playwright/test').Page): Promise<void> {
  // A longer navigation timeout than this suite's default (playwright.config.ts's
  // 30s) just for this first goto() -- a freshly-started dist/shared-v2-preview/
  // static server's first real request can be slow on this repo's WSL/DrvFs mount
  // (CLAUDE.md's own documented transient-latency gotcha), even though the
  // `port` readiness check the webServer config waits on has already succeeded;
  // every later request/test against the same already-warm server is normally
  // sub-second.
  await page.goto(NEW_URL, { timeout: 60000 });
  await page.waitForTimeout(200);
  await page.locator('#debug_disclosure summary').click();
}

async function setDebugContent(page: import('@playwright/test').Page, lines: string[]): Promise<void> {
  await page.locator('#debug').evaluate((el: HTMLTextAreaElement, text: string) => {
    el.value = text;
  }, lines.join('\n'));
}

/** Changes #hostname's value and fires 'change' purely via JS, without
 *  moving document.activeElement the way Playwright's own .fill()/UI-driven
 *  interaction would (which focuses #hostname first, and so would blur
 *  whatever else -- e.g. #debug -- had focus). Used where a test needs a
 *  real changedebug()->appendLogPanelLine() append to happen while #debug
 *  itself keeps focus. */
async function appendRealDebugLineWithoutMovingFocus(page: import('@playwright/test').Page, hostname: string): Promise<void> {
  await page.evaluate((value) => {
    const hostnameInput = document.getElementById('hostname') as HTMLInputElement;
    hostnameInput.value = value;
    hostnameInput.dispatchEvent(new Event('change', { bubbles: true }));
  }, hostname);
}

test.describe('textarea-search: sticky-scroll pause/resume (FR-1/FR-2)', () => {
  test('TC-2/TC-3: a real #debug append respects/resumes sticky-scroll based on scroll position', async ({ page }) => {
    await openDebugPanel(page);
    // Enough lines to make #debug (rows="50" but a fixed 90px CSS height,
    // src/common/css/window.css) actually scrollable.
    await setDebugContent(page, Array.from({ length: 80 }, (_, i) => `line ${i}`));

    // #hostname's 'change' handler (device.ts's changehostname()) fires the
    // player's own 'changehostname' event, which playerEvents.ts's
    // onchangehostname() logs via changedebug() -- a real, always-available
    // #debug append path (no discovery/device-selection setup needed),
    // exercising the actual scrollbottom() gate end-to-end rather than
    // simulating its effect.
    let hostCounter = 0;
    async function appendRealDebugLine(): Promise<void> {
      hostCounter += 1;
      await page.locator('#hostname').fill(`192.168.0.${hostCounter}`);
      await page.locator('#hostname').dispatchEvent('change');
    }
    const geometry = () => page.locator('#debug').evaluate((el: HTMLTextAreaElement) => ({
      scrollTop: el.scrollTop, scrollHeight: el.scrollHeight, clientHeight: el.clientHeight,
    }));
    const isAtBottom = (g: { scrollTop: number; scrollHeight: number; clientHeight: number }) =>
      g.scrollTop + g.clientHeight >= g.scrollHeight - 4;

    // Start pinned to the bottom (as real usage always does via
    // scrollbottom() itself) -- the next append should keep it there.
    await page.locator('#debug').evaluate((el: HTMLTextAreaElement) => {
      el.scrollTop = el.scrollHeight;
      el.dispatchEvent(new Event('scroll'));
    });
    await appendRealDebugLine();
    // FR-12.8: the auto-scroll is deferred to the next animation frame.
    await expect.poll(async () => isAtBottom(await geometry())).toBe(true);

    // Scroll away from the bottom, then append -- must NOT jump back (FR-1).
    await page.locator('#debug').evaluate((el: HTMLTextAreaElement) => {
      // FR-1 v1.9: a scroll away from the bottom only pauses when preceded
      // by real user input on the target -- simulate the wheel that would
      // have caused it.
      el.dispatchEvent(new WheelEvent('wheel', { deltaY: -100, bubbles: true }));
      el.scrollTop = 0;
      el.dispatchEvent(new Event('scroll'));
    });
    const scrollTopBeforeAppend = (await geometry()).scrollTop;
    await appendRealDebugLine();
    expect((await geometry()).scrollTop).toBe(scrollTopBeforeAppend);

    // Scroll back to the bottom, then append -- resumes (FR-2).
    await page.locator('#debug').evaluate((el: HTMLTextAreaElement) => {
      el.scrollTop = el.scrollHeight;
      el.dispatchEvent(new Event('scroll'));
    });
    await appendRealDebugLine();
    // FR-12.8: the auto-scroll is deferred to the next animation frame.
    await expect.poll(async () => isAtBottom(await geometry())).toBe(true);
  });

  test('an active search keeps sticky-scroll paused even while scrolled to the bottom (FR-3)', async ({ page }) => {
    await openDebugPanel(page);
    await setDebugContent(page, Array.from({ length: 80 }, (_, i) => `line ${i}`));
    await page.locator('#debug').evaluate((el: HTMLTextAreaElement) => {
      el.scrollTop = el.scrollHeight;
      el.dispatchEvent(new Event('scroll'));
    });

    // Typing alone (deferred reveal -- see below) never moves scrollTop, so
    // this stays at the bottom where it started; what matters is that the
    // append below does not additionally re-pin it to a NEW bottom.
    await page.locator('#debug_search .ts-search-input').fill('line 5');
    const scrollTopWithSearchActive = await page.locator('#debug').evaluate((el: HTMLTextAreaElement) => el.scrollTop);

    await page.locator('#hostname').fill('192.168.0.901');
    await page.locator('#hostname').dispatchEvent('change');

    const scrollTopAfterAppend = await page.locator('#debug').evaluate((el: HTMLTextAreaElement) => el.scrollTop);
    expect(scrollTopAfterAppend).toBe(scrollTopWithSearchActive);
  });

  test('scroll position is preserved even while the paused panel itself has focus (native value-reset guard)', async ({ page }) => {
    // Regression test: appendLogPanelLine()'s `el.value = next` can itself
    // reset a FOCUSED textarea's scrollTop as a native browser side effect,
    // independent of scrollbottom()'s own explicit-scroll gating -- see
    // helpers.ts's appendLogPanelLine() and docs/textarea-search-component/
    // DESIGN.md's "Why appendLogPanelLine() also needs to preserve
    // scrollTop/selection". Reproducing this needs #debug to still hold
    // focus at the moment of the append, so this uses
    // appendRealDebugLineWithoutMovingFocus() rather than Playwright's own
    // .fill()-driven interaction on #hostname (which would focus #hostname
    // first, blurring #debug before the append ever happens).
    await openDebugPanel(page);
    await setDebugContent(page, Array.from({ length: 80 }, (_, i) => `line ${i}`));
    await page.locator('#debug').evaluate((el: HTMLTextAreaElement) => {
      el.focus();
      // FR-1 v1.9: a scroll away from the bottom only pauses when preceded
      // by real user input on the target -- simulate the wheel that would
      // have caused it.
      el.dispatchEvent(new WheelEvent('wheel', { deltaY: -100, bubbles: true }));
      el.scrollTop = 0;
      el.dispatchEvent(new Event('scroll'));
    });
    await expect(page.locator('#debug')).toBeFocused();
    const scrollTopBefore = await page.locator('#debug').evaluate((el: HTMLTextAreaElement) => el.scrollTop);

    await appendRealDebugLineWithoutMovingFocus(page, '192.168.0.910');

    await expect(page.locator('#debug')).toBeFocused();
    const scrollTopAfter = await page.locator('#debug').evaluate((el: HTMLTextAreaElement) => el.scrollTop);
    expect(scrollTopAfter).toBe(scrollTopBefore);
  });

  test('an active search defers trimming -- content at a revealed match does not shift out from under the user', async ({ page }) => {
    // Regression test for a deeper root cause behind repeated "scroll keeps
    // moving" reports: even with scrollTop numerically preserved (the test
    // above), trimming removes characters from the FRONT of the buffer,
    // which shifts every character after it -- including whatever's
    // currently revealed. The text shown at a fixed pixel position kept
    // changing underneath the user as trimming continued, indistinguishable
    // from continuous scrolling. helpers.ts's appendLogPanelLine() now uses
    // a much higher cap (LOG_PANEL_PAUSED_MAX_CHARS) while paused specifically
    // so this doesn't happen for any realistic search session.
    await openDebugPanel(page);
    // Just under the NORMAL (100,000-char) cap -- the next real append
    // would trim MARK_LINE_AT_FRONT away under the old single-cap behavior.
    await setDebugContent(page, ['MARK_LINE_AT_FRONT', 'y'.repeat(90_000)]);

    await page.locator('#debug_search .ts-search-input').fill('MARK_LINE_AT_FRONT');
    await page.locator('#debug_search .ts-search-button').click();
    await expect(page.locator('#debug_search .ts-search-count')).toHaveText('1/1');

    await page.locator('#hostname').fill('192.168.70.1');
    await page.locator('#hostname').dispatchEvent('change');

    const value = await page.locator('#debug').evaluate((el: HTMLTextAreaElement) => el.value);
    expect(value).toContain('MARK_LINE_AT_FRONT');
  });

  test('TC-33: trimming does not fire on every single over-cap append (hysteresis)', async ({ page }) => {
    // Regression test for a real, distinct root cause behind "memory keeps
    // climbing" reported directly by the user for the ONVIF Information
    // panel: trimming back down to ~cap on EVERY single over-cap append (the
    // previous behavior) meant a full O(buffer size) read-back+scan+copy ran
    // on every single line once a high-frequency source (one append per
    // video frame) pushed the panel to its steady-state size. helpers.ts's
    // TRIM_HYSTERESIS_RATIO (1.25) means the buffer is allowed to grow past
    // the normal 100,000-char cap, up to 125,000, before another trim fires.
    await openDebugPanel(page);
    // Already over the normal cap (100,000) but under the hysteresis
    // ceiling (125,000) -- seeded directly (bypassing appendLogPanelLine)
    // to set up this in-between state without needing a flood of real
    // appends first.
    await setDebugContent(page, ['MARK_LINE_AT_FRONT', 'y'.repeat(104_980)]);

    await page.locator('#hostname').fill('192.168.90.1');
    await page.locator('#hostname').dispatchEvent('change');

    const value = await page.locator('#debug').evaluate((el: HTMLTextAreaElement) => el.value);
    // NOT trimmed -- still over the normal cap, but under the hysteresis
    // ceiling, so the real append just grew the buffer further instead of
    // triggering the O(buffer size) trim path.
    expect(value).toContain('MARK_LINE_AT_FRONT');
    expect(value.length).toBeGreaterThan(105_000);
  });

  test('TC-34: the hysteresis ceiling still bounds the panel long-term', async ({ page }) => {
    // Continuing TC-33's reasoning: hysteresis changes how OFTEN trimming
    // fires, not whether the panel stays bounded -- once the buffer
    // genuinely crosses the hysteresis ceiling, it still trims back down
    // close to the normal cap, same final bound as before this change.
    await openDebugPanel(page);
    // Well past the hysteresis ceiling (125,000) -- the next real append
    // must trigger a trim.
    await setDebugContent(page, ['MARK_LINE_AT_FRONT', 'y'.repeat(149_980)]);

    await page.locator('#hostname').fill('192.168.90.2');
    await page.locator('#hostname').dispatchEvent('change');

    const value = await page.locator('#debug').evaluate((el: HTMLTextAreaElement) => el.value);
    expect(value).not.toContain('MARK_LINE_AT_FRONT');
    expect(value.length).toBeLessThanOrEqual(100_000);
  });

  test('TC-35: appending never reads the whole buffer back (no `value` getter on the append path)', async ({ page }) => {
    // The core of the log-panel memory redesign: appendLogPanelLine() used to
    // do `el.value + data + '\r\n'` and assign the result back, copying the
    // ENTIRE buffer on every single appended line regardless of trimming --
    // tens of MB/sec of large-string garbage for a per-video-frame source.
    // It now splices in place via setRangeText(). This asserts the property
    // directly by counting `value` getter calls across a burst of appends.
    await openDebugPanel(page);
    await setDebugContent(page, ['seed line']);

    await page.evaluate(() => {
      const el = document.getElementById('debug') as HTMLTextAreaElement;
      const proto = HTMLTextAreaElement.prototype;
      const original = Object.getOwnPropertyDescriptor(proto, 'value')!;
      (window as any).__valueGetCount = 0;
      Object.defineProperty(el, 'value', {
        configurable: true,
        get() {
          (window as any).__valueGetCount += 1;
          return original.get!.call(this);
        },
        set(v: string) { original.set!.call(this, v); },
      });
    });

    // 20 real appends through changedebug() -> appendLogPanelLine().
    for (let i = 0; i < 20; i++) {
      await page.locator('#hostname').fill(`10.1.1.${i}`);
      await page.locator('#hostname').dispatchEvent('change');
    }

    const getCount = await page.evaluate(() => (window as any).__valueGetCount as number);
    // One initial resync read is expected (the seeded value above was set
    // outside appendLogPanelLine(), so syncPanelTrimState() rebuilds once);
    // what must NOT happen is a read per append.
    expect(getCount).toBeLessThan(5);
  });

  test('TC-36: an embedded \\r\\n in one appended chunk does not drift the character accounting', async ({ page }) => {
    // beautifyXml() joins ONVIF metadata lines with '\r\n', and the element's
    // own value sanitization collapses each to a single '\n'. If the append
    // path assumed the pre-insert string length, the tracked length would
    // drift by one character per embedded newline, and the self-healing
    // resync would then do a full-buffer rebuild on every single append --
    // silently undoing the whole point of the rewrite.
    await openDebugPanel(page);

    const outcome = await page.evaluate(() => {
      const el = document.getElementById('onvif_info') as HTMLTextAreaElement;
      el.value = '';
      const player = document.querySelector('rtsp-over-websocket') as HTMLElement;
      // Beautify is on by default, so each frame arrives as a real
      // multi-line, '\r\n'-joined chunk via beautifyXml() -> changeonvif().
      for (let i = 0; i < 30; i++) {
        const xml = `<tt:MetadataStream><tt:Frame UtcTime="2026-09-17T00:00:00Z"><tt:Object ObjectId="${i}"/></tt:Frame></tt:MetadataStream>`;
        player.dispatchEvent(new CustomEvent('meta', { detail: { xml } }));
      }
      const value = el.value;
      return {
        endsWithNewest: value.trimEnd().endsWith('</tt:MetadataStream>'),
        newestIndex: value.lastIndexOf('ObjectId="29"'),
        oldestIndex: value.indexOf('ObjectId="0"'),
        containsAll: Array.from({ length: 30 }, (_, i) => value.includes(`ObjectId="${i}"`)).every(Boolean),
      };
    });
    // If the append path's own character accounting drifted (one character
    // per embedded '\r\n'), setRangeText() would splice each new frame at
    // the wrong offset -- i.e. INTO the middle of the buffer rather than at
    // its end -- so ordering, not total length, is what actually detects it.
    expect(outcome.containsAll).toBe(true);
    expect(outcome.endsWithNewest).toBe(true);
    expect(outcome.newestIndex).toBeGreaterThan(outcome.oldestIndex);
  });

  test('TC-37: #result is bounded too (socket.ts writes it directly, bypassing appendLogPanelLine)', async ({ page }) => {
    // #result had no ceiling at all: src/common/scripts/socket.ts's
    // logStatus()/displayResult() write `resultTextarea.value += ...`
    // directly and are reused unmodified from src/shared/ (a documented
    // Non-Goal to fork), so it grew for the life of the page. debugPanels.ts
    // now hooks the `discover` event socket.ts already dispatches on window
    // and applies the same numeric trim.
    await page.goto(NEW_URL, { timeout: 60000 });
    await page.waitForTimeout(200);

    const lengthAfter = await page.evaluate(() => {
      const el = document.getElementById('result') as HTMLTextAreaElement;
      el.value = 'MARK_RESULT_FRONT\n' + 'z'.repeat(200_000);
      window.dispatchEvent(new CustomEvent('discover', { detail: {} }));
      return { length: el.value.length, hasMark: el.value.includes('MARK_RESULT_FRONT') };
    });

    expect(lengthAfter.length).toBeLessThanOrEqual(100_000);
    expect(lengthAfter.hasMark).toBe(false);
  });
});

test.describe('textarea-search: deferred reveal (FR-19/FR-20)', () => {
  test.beforeEach(async ({ page }) => {
    await openDebugPanel(page);
    await setDebugContent(page, SAMPLE_LINES);
  });

  test('typing multiple characters never moves focus away from the search input', async ({ page }) => {
    // Regression test for the reported bug: revealMatch() used to call
    // target.focus() on every keystroke (via the old always-reveal-on-type
    // design), which stole focus back out of this very input after the
    // first character. pressSequentially fires one real keydown/input per
    // character, closer to actual typing than a single .fill() call.
    const input = page.locator('#debug_search .ts-search-input');
    await input.click();
    await input.pressSequentially('connecting', { delay: 20 });
    await expect(input).toHaveValue('connecting');
    await expect(input).toBeFocused();
    const debugIsFocused = await page.locator('#debug').evaluate((el) => document.activeElement === el);
    expect(debugIsFocused).toBe(false);
  });

  test('typing alone only updates the match count -- it does not select or scroll the target', async ({ page }) => {
    const before = await page.locator('#debug').evaluate((el: HTMLTextAreaElement) => ({
      selectionStart: el.selectionStart, selectionEnd: el.selectionEnd, scrollTop: el.scrollTop,
    }));
    await page.locator('#debug_search .ts-search-input').fill('connecting');
    await expect(page.locator('#debug_search .ts-search-count')).toHaveText('2 found');
    const after = await page.locator('#debug').evaluate((el: HTMLTextAreaElement) => ({
      selectionStart: el.selectionStart, selectionEnd: el.selectionEnd, scrollTop: el.scrollTop,
    }));
    expect(after).toEqual(before);
  });

  test('TC-4: the Search button commits to the first matching line', async ({ page }) => {
    await page.locator('#debug_search .ts-search-input').fill('connecting');
    await page.locator('#debug_search .ts-search-button').click();
    await expect(page.locator('#debug_search .ts-search-count')).toHaveText('1/2');
    const selection = await page.locator('#debug').evaluate((el: HTMLTextAreaElement) =>
      el.value.slice(el.selectionStart ?? 0, el.selectionEnd ?? 0));
    expect(selection).toBe(SAMPLE_LINES[1]);
  });

  test('TC-5: a literal "." is not treated as regex "any character" with Regex off', async ({ page }) => {
    const count = page.locator('#debug_search .ts-search-count');
    await page.locator('#debug_search .ts-search-input').fill('1.10');
    // Only line 1's real "1.10" should match -- line 6's "1x10" would ALSO
    // match if "." were compiled as a wildcard, so 1 found (not 2) confirms
    // the "." was escaped to a literal character.
    await expect(count).toHaveText('1 found');

    // Confirms the decoy line genuinely would match a real wildcard, i.e.
    // this query is a meaningful test of escaping, not just an absence of
    // any other coincidental match.
    await page.locator('#debug_search .ts-search-toggle-label').first().locator('input').check();
    await expect(count).toHaveText('2 found');
  });

  test('TC-6: Regex mode compiles the query as a pattern', async ({ page }) => {
    await page.locator('#debug_search .ts-search-toggle-label').first().locator('input').check();
    await page.locator('#debug_search .ts-search-input').fill('\\d{3}\\.\\d');
    await expect(page.locator('#debug_search .ts-search-count')).toHaveText('2 found');
  });

  test('TC-7: an invalid regex shows an error state and 0/0, does not throw', async ({ page }) => {
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));

    await page.locator('#debug_search .ts-search-toggle-label').first().locator('input').check();
    await page.locator('#debug_search .ts-search-input').fill('(unclosed');
    await expect(page.locator('#debug_search .ts-search-input')).toHaveClass(/ts-search-input-error/);
    await expect(page.locator('#debug_search .ts-search-count')).toHaveText('0/0');
    expect(errors).toEqual([]);
  });

  test('TC-8: the placeholder always shows both a plain-text and a regex example, regardless of the Regex toggle', async ({ page }) => {
    // Real user report: the placeholder only ever showed the literal word
    // "Search" outside Regex mode -- not an example of anything -- and the
    // regex example was only reachable by first finding/checking the .*
    // toggle. Now shown combined and unconditionally.
    const input = page.locator('#debug_search .ts-search-input');
    await expect(input).toHaveAttribute('placeholder', /e\.g\./);
    await expect(input).toHaveAttribute('placeholder', /\|/); // a regex example is present too
    await page.locator('#debug_search .ts-search-toggle-label').first().locator('input').check();
    await expect(input).toHaveAttribute('placeholder', /e\.g\./);
    await page.locator('#debug_search .ts-search-toggle-label').first().locator('input').uncheck();
    await expect(input).toHaveAttribute('placeholder', /e\.g\./);
  });

  test('TC-9: Next/Prev cycle through matches (first click lands on the first match), wrapping at both ends', async ({ page }) => {
    const count = page.locator('#debug_search .ts-search-count');
    await page.locator('#debug_search .ts-search-input').fill('connecting');
    await expect(count).toHaveText('2 found');
    await page.locator('#debug_search .ts-search-next').click();
    await expect(count).toHaveText('1/2');
    await page.locator('#debug_search .ts-search-next').click();
    await expect(count).toHaveText('2/2');
    await page.locator('#debug_search .ts-search-next').click();
    await expect(count).toHaveText('1/2');
    await page.locator('#debug_search .ts-search-prev').click();
    await expect(count).toHaveText('2/2');
  });

  test('TC-10: Enter/Shift+Enter navigate like Next/Prev (first Enter lands on the first match)', async ({ page }) => {
    const input = page.locator('#debug_search .ts-search-input');
    const count = page.locator('#debug_search .ts-search-count');
    await input.fill('connecting');
    await expect(count).toHaveText('2 found');
    await input.press('Enter');
    await expect(count).toHaveText('1/2');
    await input.press('Enter');
    await expect(count).toHaveText('2/2');
    await input.press('Shift+Enter');
    await expect(count).toHaveText('1/2');
  });

  test('a case-sensitive query only matches its exact case', async ({ page }) => {
    const count = page.locator('#debug_search .ts-search-count');
    // Case-insensitive default: matches both "ERROR" (line 2) and "Error" (line 5).
    await page.locator('#debug_search .ts-search-input').fill('Error');
    await expect(count).toHaveText('2 found');

    // Case-sensitive: "Error" (exact case) matches only line 5, not line 2's "ERROR".
    await page.locator('#debug_search .ts-search-toggle-label').nth(1).locator('input').check();
    await expect(count).toHaveText('1 found');
  });

  test('Escape clears the query and resets the match count', async ({ page }) => {
    const input = page.locator('#debug_search .ts-search-input');
    const count = page.locator('#debug_search .ts-search-count');
    await input.fill('connecting');
    await expect(count).toHaveText('2 found');
    await input.press('Escape');
    await expect(input).toHaveValue('');
    await expect(count).toHaveText('');
  });

  test('the match gutter renders one tick per matching line as soon as typed, and marks the current one only after a commit', async ({ page }) => {
    const wrap = () => page.locator('#debug').locator('xpath=parent::*');
    await expect(wrap().locator('.ts-match-tick')).toHaveCount(0);

    await page.locator('#debug_search .ts-search-input').fill('connecting');
    await expect(wrap().locator('.ts-match-tick')).toHaveCount(2);
    await expect(wrap().locator('.ts-match-tick-current')).toHaveCount(0);

    await page.locator('#debug_search .ts-search-next').click();
    await expect(wrap().locator('.ts-match-tick-current')).toHaveCount(1);
  });

  test('revealing a match scrolls the panel into the page\'s own view, separately from the textarea\'s internal scroll', async ({ page }) => {
    // Regression test for the reported bug: revealMatch() only ever moved
    // the target's own internal scrollTop, never checking whether the
    // panel itself was even visible within the page's own scroll -- a
    // no-op-looking "can't reach the match" symptom whenever it wasn't.
    // scrollIntoView() is spied on rather than asserting real pixel
    // positions (which would be viewport-size-dependent and fragile).
    await page.evaluate(() => {
      (window as any).__scrollIntoViewCalls = [] as unknown[];
      const original = HTMLElement.prototype.scrollIntoView;
      HTMLElement.prototype.scrollIntoView = function (this: HTMLElement, opts?: unknown) {
        (window as any).__scrollIntoViewCalls.push(opts);
        return (original as any).call(this, opts);
      };
    });
    await page.locator('#debug_search .ts-search-input').fill('connecting');
    await page.locator('#debug_search .ts-search-button').click();

    const calls = await page.evaluate(() => (window as any).__scrollIntoViewCalls);
    expect(calls.length).toBeGreaterThan(0);
    expect(calls[0]).toMatchObject({ block: 'nearest', inline: 'nearest' });
  });

  test('reveal accounts for line-wrapping when positioning the matched line, not just logical (\\n-delimited) line count', async ({ page }) => {
    // Regression test: the original scrollTop math was `lineIndex *
    // lineHeight`, silently assuming every logical line renders as exactly
    // one row -- false for any single long line that wraps. A 2,000-char
    // unbroken first line wraps into many rows within this narrow panel;
    // the fix's scrollTop should reflect that real wrapped height, not the
    // old naive single-row-per-logical-line estimate.
    const longLine = 'y'.repeat(2000);
    await setDebugContent(page, [longLine, 'MARK_HERE target line']);

    await page.locator('#debug_search .ts-search-input').fill('MARK_HERE');
    await page.locator('#debug_search .ts-search-button').click();

    const { scrollTop, naiveEstimate } = await page.evaluate(() => {
      const el = document.getElementById('debug') as HTMLTextAreaElement;
      const style = getComputedStyle(el);
      const lineHeight = parseFloat(style.lineHeight) || parseFloat(style.fontSize) * 1.2;
      // The match is logical line index 1 -- the OLD calculation would use
      // exactly that: 1 * lineHeight, ignoring that line 0 alone wraps into
      // many rows within this panel's width.
      return { scrollTop: el.scrollTop, naiveEstimate: 1 * lineHeight };
    });
    expect(scrollTop).toBeGreaterThan(naiveEstimate * 3);
  });

  test('TC-30: clicking a gutter tick reveals that match, same as Next/Prev', async ({ page }) => {
    const wrap = () => page.locator('#debug').locator('xpath=parent::*');
    await page.locator('#debug_search .ts-search-input').fill('connecting');
    await expect(wrap().locator('.ts-match-tick')).toHaveCount(2);

    // Click the SECOND tick directly, without ever pressing Next -- should
    // land straight on that match (line 3), not the first one.
    await wrap().locator('.ts-match-tick').nth(1).click();
    await expect(page.locator('#debug_search .ts-search-count')).toHaveText('2/2');
    const selection = await page.locator('#debug').evaluate((el: HTMLTextAreaElement) =>
      el.value.slice(el.selectionStart ?? 0, el.selectionEnd ?? 0));
    expect(selection).toBe(SAMPLE_LINES[3]);
  });

  test('TC-31: the current match\'s gutter tick position matches its actual (line-wrap-aware) scroll position', async ({ page }) => {
    // Regression test for a real user report: for wrapped content the
    // gutter tick and the actual revealed scroll position visibly
    // disagreed, because the gutter used a cheap `lineIndex * lineHeight`
    // approximation while revealMatch() itself used the accurate,
    // line-wrap-aware measureOffsetTop(). The CURRENT tick must now use
    // that same accurate measurement.
    const longLine = 'y'.repeat(2000);
    // Lines after the target keep the reveal's scrollTop from being clamped
    // at the end of the content: the reconstruction below assumes an
    // unclamped, centered reveal. In the FR-2.8 log dock the textarea is much
    // taller than the old fixed 90px, and a last-line match was clamped by
    // about half the panel height.
    const trailing = Array.from({ length: 60 }, (_, i) => `after ${i}`);
    await setDebugContent(page, [longLine, 'MARK_HERE target line', ...trailing]);
    await page.locator('#debug_search .ts-search-input').fill('MARK_HERE');
    await page.locator('#debug_search .ts-search-button').click();

    const { tickTopPx, expectedTopPx } = await page.evaluate(() => {
      const el = document.getElementById('debug') as HTMLTextAreaElement;
      const wrap = el.parentElement as HTMLElement;
      const tick = wrap.querySelector('.ts-match-tick-current') as HTMLElement;
      const gutterHeight = el.clientHeight;
      const totalHeight = Math.max(el.scrollHeight, 1);
      // What the reveal itself actually scrolled to, converted into the
      // same gutter-proportional space the tick's `top` is expressed in.
      const style = getComputedStyle(el);
      const lineHeight = parseFloat(style.lineHeight) || parseFloat(style.fontSize) * 1.2;
      const desiredContentTop = el.scrollTop + el.clientHeight / 2 - lineHeight / 2;
      return {
        tickTopPx: parseFloat(tick.style.top),
        expectedTopPx: (desiredContentTop * gutterHeight) / totalHeight,
      };
    });
    // A naive lineIndex*lineHeight estimate for logical line 1 here would be
    // wildly off (near 0, since line 0's 2000 chars wrap into many rows) --
    // this asserts near-equality (a few px of slack for clamping/rounding
    // in both the reveal's own scrollTop clamp and this reconstruction)
    // with the ACTUAL scrolled-to position instead.
    expect(Math.abs(tickTopPx - expectedTopPx)).toBeLessThan(15);
  });

  test('TC-32: a manual text selection pauses auto-scroll and survives a new incoming line (Ctrl+A/Ctrl+C while streaming)', async ({ page }) => {
    // Regression test for a real user report: Ctrl+A immediately followed
    // by Ctrl+C copied nothing/wrong content while a panel was actively
    // streaming (its "Use" checkbox still on) -- appendLogPanelLine()'s
    // `el.value = next` collapses any selection unless the panel is already
    // "paused" (scrolled away or a search active), and merely selecting
    // text at the bottom, with no search running, was neither.
    await setDebugContent(page, SAMPLE_LINES);
    await page.locator('#debug').evaluate((el: HTMLTextAreaElement) => {
      el.focus();
      el.setSelectionRange(0, el.value.length); // Ctrl+A
      el.dispatchEvent(new Event('select'));
    });

    await page.locator('#hostname').fill('192.168.80.1');
    await page.locator('#hostname').dispatchEvent('change');

    const selectionLength = await page.locator('#debug').evaluate((el: HTMLTextAreaElement) =>
      (el.selectionEnd ?? 0) - (el.selectionStart ?? 0));
    // The selection must still cover the ORIGINAL content (not have been
    // collapsed to a caret by the append's own `.value =` assignment).
    expect(selectionLength).toBe(SAMPLE_LINES.join('\n').length);
  });
});
