// docs/log-archive-component/TC.md + docs/settings-dashboard-component/TC.md
// -- src/component/log-archive/ and src/component/settings-dashboard/'s own
// behavior, exercised through the Debug Information panel. New-page only
// (NEW_URL) -- src/shared-v2/-only per explicit user decision, same pattern
// as textarea-search.spec.ts/event-timeline.spec.ts.
//
// showDirectoryPicker() opens a real OS-level dialog Playwright cannot
// drive -- window.showDirectoryPicker is monkey-patched (via
// page.addInitScript(), BEFORE window.js itself runs) to a small in-memory
// fake implementing just what log-archive.ts calls
// (getFileHandle/removeEntry/createWritable/getFile), so
// isFileSystemAccessSupported()'s feature-detection and every real call
// site behave exactly as they would against the genuine API, with no
// picker dialog ever appearing.

import { test, expect } from '@playwright/test';
import { NEW_URL } from '../../playwright.config';

const FAKE_FILE_SYSTEM_INIT_SCRIPT = `
  class FakeWritable {
    constructor(handle) { this.handle = handle; this.pos = 0; }
    async seek(position) { this.pos = position; }
    async write(data) {
      const str = typeof data === 'string' ? data : String(data);
      const before = this.handle._content.slice(0, this.pos);
      const after = this.handle._content.slice(this.pos + str.length);
      this.handle._content = before + str + after;
      this.pos += str.length;
    }
    async close() {}
  }
  class FakeFileHandle {
    constructor(name) { this.kind = 'file'; this.name = name; this._content = ''; }
    async createWritable() { return new FakeWritable(this); }
    async getFile() {
      const content = this._content;
      return { size: content.length, text: async () => content };
    }
  }
  class FakeDirectoryHandle {
    constructor(name) { this.kind = 'directory'; this.name = name; this._files = new Map(); }
    async getFileHandle(name, options) {
      if (this._files.has(name)) return this._files.get(name);
      if (options && options.create) {
        const handle = new FakeFileHandle(name);
        this._files.set(name, handle);
        return handle;
      }
      throw new DOMException('not found', 'NotFoundError');
    }
    async removeEntry(name) { this._files.delete(name); }
  }
  window.__fakeLogFolder = new FakeDirectoryHandle('fake-log-folder');
  window.showDirectoryPicker = async () => window.__fakeLogFolder;
`;

async function openPageWithFakeFileSystem(page: import('@playwright/test').Page): Promise<void> {
  await page.addInitScript(FAKE_FILE_SYSTEM_INIT_SCRIPT);
  await page.goto(NEW_URL, { timeout: 60000 });
  await page.waitForTimeout(200);
}

test.describe('Settings Dashboard', () => {
  test('gear icon opens/closes the modal; changing values persists to localStorage immediately', async ({ page }) => {
    await openPageWithFakeFileSystem(page);

    const modal = page.locator('#settings_modal');
    await expect(modal).not.toBeVisible();
    await page.locator('#settings_button').click();
    await expect(modal).toBeVisible();

    await page.locator('#settings_rotate_threshold_mb').fill('5');
    await page.locator('#settings_rotate_threshold_mb').dispatchEvent('change');
    await page.locator('#settings_max_rotated_files').fill('3');
    await page.locator('#settings_max_rotated_files').dispatchEvent('change');

    const stored = await page.evaluate(() => localStorage.getItem('wisenet-log-archive-settings'));
    expect(JSON.parse(stored as string)).toEqual({ rotateThresholdMB: 5, maxRotatedFiles: 3 });

    await modal.locator('.close-popup').first().click();
    await expect(modal).not.toBeVisible();
  });

  test('defaults are 10MB / 20 files when nothing has been saved yet', async ({ page }) => {
    await openPageWithFakeFileSystem(page);
    await page.locator('#settings_button').click();
    await expect(page.locator('#settings_rotate_threshold_mb')).toHaveValue('10');
    await expect(page.locator('#settings_max_rotated_files')).toHaveValue('20');
  });

  test('TC-6: #app_header\'s height is budgeted out of the viewport -- #container never overflows body and clips #control-panel', async ({ page }) => {
    // Regression test for a real, screenshot-reported bug: #app_header
    // (a normal-flow sibling before #container) didn't reduce body's own
    // fixed 100% height, so #container silently overflowed by the header's
    // height and was clipped (not scrolled) by window.css's
    // `overflow: hidden` on html/body -- permanently hiding the bottom of
    // #control-panel. Fixed by making `body` a column flex container so
    // #container (flex: 1 1 auto; min-height: 0) only ever claims the space
    // actually left after the header.
    await openPageWithFakeFileSystem(page);

    const layout = await page.evaluate(() => {
      const header = document.getElementById('app_header')!;
      const container = document.getElementById('container')!;
      const controlPanel = document.getElementById('control-panel')!;
      return {
        headerHeight: header.getBoundingClientRect().height,
        containerHeight: container.getBoundingClientRect().height,
        bodyClientHeight: document.body.clientHeight,
        controlPanelBottom: controlPanel.getBoundingClientRect().bottom,
        bodyBottom: document.body.getBoundingClientRect().bottom,
      };
    });

    // Header + container together must fit within body's own client
    // height (a couple pixels of slack for border/rounding) -- if they
    // didn't, the excess would silently overflow past body's clipped edge.
    expect(layout.headerHeight + layout.containerHeight).toBeLessThanOrEqual(layout.bodyClientHeight + 2);
    // #control-panel's own bottom edge must not extend past body's --
    // otherwise window.css's `overflow: hidden` on html/body clips it.
    expect(layout.controlPanelBottom).toBeLessThanOrEqual(layout.bodyBottom + 2);
  });
});

test.describe('Log archive (fake File System Access backend)', () => {
  test('connecting from one panel connects all four, reactively', async ({ page }) => {
    await openPageWithFakeFileSystem(page);
    await page.locator('#debug_disclosure summary').click();

    await expect(page.locator('#debug_archive .la-status')).toHaveText('Not connected');
    await page.locator('#debug_archive .la-connect-button').click();
    await expect(page.locator('#debug_archive .la-status')).toHaveText('Connected: fake-log-folder/');

    // The other three panels' buttons were never clicked, but should have
    // reacted to the same shared directory connecting.
    for (const containerId of ['discovery_archive', 'rtsp_archive', 'onvif_archive']) {
      await expect(page.locator(`#${containerId} .la-status`)).toHaveText('Connected: fake-log-folder/');
    }
  });

  // helpers.ts's appendLogPanelLine() hands every line to the archive as it
  // ARRIVES (FR-32) -- it no longer archives "whatever trimming discards",
  // because a numeric trim has no trimmed-off text to hand over and reading
  // it back would reintroduce the full-buffer read that redesign removed.
  // So both tests below must push content through a REAL append path;
  // seeding `.value` directly (as they used to) bypasses appendLogPanelLine()
  // entirely and therefore never reaches the archive at all.
  //
  // The player's 'meta' event -> changeonvif() -> #onvif_info is the only
  // real path that can move megabytes without tens of thousands of UI
  // interactions. Each frame is deliberately ONE long attribute value rather
  // than many elements, so beautifyXml() (on by default) doesn't expand it
  // into thousands of lines.
  async function dispatchOnvifFrames(
    page: import('@playwright/test').Page,
    count: number,
    payloadChars: number,
    marker?: string
  ): Promise<void> {
    await page.evaluate(({ count, payloadChars, marker }) => {
      const player = document.querySelector('rtsp-over-websocket') as HTMLElement;
      if (marker !== undefined) {
        player.dispatchEvent(new CustomEvent('meta', { detail: { xml: `<tt:Marker>${marker}</tt:Marker>` } }));
      }
      const filler = 'x'.repeat(payloadChars);
      for (let i = 0; i < count; i++) {
        player.dispatchEvent(new CustomEvent('meta', {
          detail: { xml: `<tt:MetadataStream><tt:Frame Seq="${i}" Data="${filler}"/></tt:MetadataStream>` },
        }));
      }
    }, { count, payloadChars, marker });
  }

  test('appended content is written to the fake file, and rotation happens at the configured threshold', async ({ page }) => {
    test.setTimeout(60_000);
    await openPageWithFakeFileSystem(page);

    // A 2MB threshold (still at/above logArchive.ts's own 1MB floor,
    // getRotateThresholdChars()'s Math.max(1, ...) guard) -- proves the
    // dynamic-settings wiring (not the 10MB default) without needing
    // megabytes of real UI-driven traffic to observe a rotation.
    await page.evaluate(() => {
      localStorage.setItem('wisenet-log-archive-settings', JSON.stringify({ rotateThresholdMB: 2, maxRotatedFiles: 20 }));
    });

    // Connecting from ANY panel connects all four (see the test above), so
    // this also opens #onvif_info's own file.
    await page.locator('#debug_disclosure summary').click();
    await page.locator('#debug_archive .la-connect-button').click();
    await expect(page.locator('#debug_archive .la-status')).toHaveText('Connected: fake-log-folder/');

    await page.locator('#onvif_disclosure summary').click();

    // Forces a deterministic flush: appendToArchive() only auto-flushes past
    // its own 32,000-char buffer or a ~3s idle timer, but searchArchive()
    // awaits scheduleFlush() before reading, regardless of whether the query
    // matches anything. runArchiveSearch() memoizes by (query, regex, case),
    // so each forced flush needs its OWN distinct query or the second click
    // is a no-op.
    const forceFlush = async (query: string): Promise<void> => {
      await page.locator('#onvif_search .ts-search-input').fill(query);
      await page.locator('#onvif_search .ts-search-button').click();
    };

    // First batch: ~2.5MB of real appends, past the 2MB rotate threshold.
    // This alone does NOT rotate -- the frames all land in one buffered
    // chunk, and rotate()'s own guard (entry.writtenLength > 0) means the
    // write that CROSSES the threshold is never itself the rotation trigger
    // (nothing had been written to the current file yet). See MEMORY.md.
    await dispatchOnvifFrames(page, 50, 50_000);
    await forceFlush('force-a-flush-1');
    await page.waitForFunction(() => {
      const files = (window as any).__fakeLogFolder._files as Map<string, { _content: string }>;
      let total = 0;
      files.forEach((handle) => { total += handle._content.length; });
      return total > 2_000_000;
    }, undefined, { timeout: 20_000 });

    // Second batch + flush: NOW writtenLength is past the threshold, so this
    // write is the one that actually rotates.
    await dispatchOnvifFrames(page, 2, 10_000);
    await forceFlush('force-a-flush-2');
    await page.waitForFunction(() => {
      const names = Array.from((window as any).__fakeLogFolder._files.keys()) as string[];
      return names.filter((n) => /^onvif_info\.\d+\.log$/.test(n)).length >= 2;
    }, undefined, { timeout: 20_000 });

    const fileNames: string[] = await page.evaluate(() => Array.from((window as any).__fakeLogFolder._files.keys()));
    const onvifFiles = fileNames.filter((n) => /^onvif_info\.\d+\.log$/.test(n));
    expect(onvifFiles.length).toBeGreaterThanOrEqual(2); // rotated at least once
  });

  test('archive search results appear only on commit, not on typing', async ({ page }) => {
    test.setTimeout(60_000);
    await openPageWithFakeFileSystem(page);
    await page.locator('#debug_disclosure summary').click();
    await page.locator('#debug_archive .la-connect-button').click();
    await expect(page.locator('#debug_archive .la-status')).toHaveText('Connected: fake-log-folder/');

    // The marker frame is archived the moment it arrives (FR-32); the ~200KB
    // of frames after it then push it out of the LIVE panel (past the
    // 100,000-char live ceiling and its 1.25 hysteresis), so it exists only
    // in the archive by the time the search runs -- which is also what keeps
    // it out of renderArchiveResults()'s live-match de-duplication.
    await dispatchOnvifFrames(page, 20, 10_000, '10.0.0.5');
    await expect(page.locator('#onvif_info')).not.toHaveValue(/10\.0\.0\.5/);

    await page.locator('#onvif_disclosure summary').click();
    await page.locator('#onvif_search .ts-search-input').fill('10.0.0.5');
    await expect(page.locator('#onvif_search .ts-archive-results')).toBeHidden();
    await page.locator('#onvif_search .ts-search-button').click();
    await expect(page.locator('#onvif_search .ts-archive-results-item')).toContainText('10.0.0.5');
  });
});

// docs/local-ws-discovery-server/TC.md TC-LDS-9 / window-ui TC-102: the
// extension-only "Local WebSocket discovery server" section (FR-12.11) is
// never mounted on the nodejs page (IS_EXTENSION false) -- there is no native
// host there, and the example server already is a WS /discover server.
test('TC-102: Local WebSocket discovery server settings are absent outside the extension', async ({ page }) => {
  await page.goto(NEW_URL, { timeout: 60000 });
  await page.locator('#settings_button').click();
  await expect(page.locator('#settings_form #settings_rotate_threshold_mb')).toBeVisible();
  await expect(page.locator('#settings_local_discovery_server')).toHaveCount(0);
});

// window-ui TC-107: the extension-only "Browser startup" section (FR-12.12)
// is never mounted on the nodejs page (IS_EXTENSION false) -- a web page
// cannot open itself when the browser starts. Its extension-side behaviour
// (background.ts's onStartup) is checked by hand in Edge, as for TC-102.
test('TC-107: Browser startup settings are absent outside the extension', async ({ page }) => {
  await page.goto(NEW_URL, { timeout: 60000 });
  await page.locator('#settings_button').click();
  await expect(page.locator('#settings_form #settings_rotate_threshold_mb')).toBeVisible();
  await expect(page.locator('#settings_startup_window')).toHaveCount(0);
});
