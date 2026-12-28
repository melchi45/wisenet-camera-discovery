// TC-7..TC-13 -- SRS FR-3 (Session), FR-4 (Device), FR-5 (Video Source/Profile List).
import { test, expect, Page } from '@playwright/test';
import { openPage, startDiscovery, fillCredentials, clickCheckbox, expectState, selectFirstDevice } from './support';

/** Common setup shared by TC-8 through TC-13: discover, select the camera
 *  row, fill credentials -- everything short of turning SUNAPI on. */
async function setupSelectedDevice(page: Page): Promise<void> {
  await openPage(page);
  await startDiscovery(page);
  await selectFirstDevice(page);
  await fillCredentials(page, 'admin', 'admin1234');
}

test.describe('FR-3 Session', () => {
  test.beforeEach(async ({ page }) => {
    await openPage(page);
    await startDiscovery(page);
  });

  test('TC-7: #player_list has one option and change shows the form (docs/control-panel-data-binding.md §2)', async ({ page }) => {
    await expectState(page, '#player_list', { value: 'rtsp-over-websocket1' });
    await expect(page.locator('#player_list option')).toHaveCount(1);

    await page.locator('#player_list').dispatchEvent('change');
    await expect(page.locator('#user')).toHaveCSS('display', 'block');
    await expect(page.locator('#device')).toHaveCSS('display', 'block');
    await expectState(page, '#play_button', { disabled: false });
    await expectState(page, '#stop_button', { disabled: true });
  });

  test('TC-8: username/password/statistics reach the player', async ({ page }) => {
    await fillCredentials(page, 'admin', 'admin1234');
    expect(await page.evaluate(() => {
      const player = document.querySelector('rtsp-over-websocket') as any;
      return [player.username, player.password];
    })).toEqual(['admin', 'admin1234']);

    await page.locator('#statistics').evaluate((el: HTMLInputElement) => { el.checked = false; el.dispatchEvent(new Event('change', { bubbles: true })); });
    expect(await page.evaluate(() => (document.querySelector('rtsp-over-websocket') as any).statistics)).toBe(false);
  });

  test('TC-39: #password show/hide toggle', async ({ page }) => {
    await page.locator('#password').fill('admin1234');

    const passwordInput = page.locator('#password');
    const toggleButton = page.locator('#password_toggle');

    await expect(passwordInput).toHaveAttribute('type', 'password');
    await expect(toggleButton).toHaveAttribute('aria-pressed', 'false');

    await toggleButton.click();
    await expect(passwordInput).toHaveAttribute('type', 'text');
    await expect(toggleButton).toHaveAttribute('aria-pressed', 'true');
    await expect(passwordInput).toHaveValue('admin1234');

    await toggleButton.click();
    await expect(passwordInput).toHaveAttribute('type', 'password');
    await expect(toggleButton).toHaveAttribute('aria-pressed', 'false');
    await expect(passwordInput).toHaveValue('admin1234');
  });
});

test.describe('FR-4 Device (client-side only)', () => {
  test.beforeEach(async ({ page }) => {
    await openPage(page);
    await startDiscovery(page);
    await selectFirstDevice(page);
  });

  test('TC-9: device type / hostname / port reach the player', async ({ page }) => {
    await page.selectOption('#device_type', { index: 1 });
    expect(await page.evaluate(() => (document.querySelector('rtsp-over-websocket') as any).device)).toBe('nvr');
    // Restore to camera for the rest of this file's tests.
    await page.selectOption('#device_type', { index: 0 });

    await page.locator('#hostname').fill('10.0.0.9');
    await page.locator('#hostname').dispatchEvent('change');
    expect(await page.evaluate(() => (document.querySelector('rtsp-over-websocket') as any).hostname)).toBe('10.0.0.9');
  });

  test('TC-12: outside the extension the HTTP/HTTPS switch is locked to the page\'s own scheme', async ({ page }) => {
    // FR-4.10. The free switch (FR-4.7, extension) is TC-EXT-5/7 in tests/extension/.
    const portBefore = await page.locator('#port').inputValue();
    await expect(page.locator('#https_radio')).toBeDisabled();
    await expect(page.locator('#http_radio')).toBeDisabled();
    await expect(page.locator('#http_radio')).toBeChecked();

    expect(await page.locator('#port').inputValue()).toBe(portBefore);
    expect(await page.evaluate(() => (document.querySelector('rtsp-over-websocket') as any).https)).toBe(false);
  });
});

test.describe('FR-4.5/FR-5 Device SUNAPI bootstrap + Video Profile List (mock SUNAPI)', () => {
  test.beforeEach(async ({ page }) => {
    await setupSelectedDevice(page);
  });

  test('TC-10/TC-11: turning SUNAPI on drives the full bootstrap chain', async ({ page }) => {
    await clickCheckbox(page, '#use_sunapi_client_checkbox');
    await page.waitForFunction(() => (document.getElementById('channel') as HTMLElement)?.tagName === 'SELECT');

    await expectState(page, '#use_sunapi_client_checkbox', { checked: true });
    await expectState(page, '#is_android', { checked: false });
    await expectState(page, '#channel', { tagName: 'SELECT', value: '1' });
    await expectState(page, '#channel option', { textContent: 'Channel 1' });
    await expectState(page, '#video_source_summary', { textContent: 'Video Source Token: VideoSourceToken_0  /  Sensor Capture Frame Rate: 30' });
    // SRS.md FR-4.6: once SUNAPI reports the device's TimeZoneIndex, #use_gmt is checked.
    expect(await page.locator('#use_gmt').isChecked()).toBe(true);
    await expectState(page, '#timezone', { value: '9', disabled: false });
    await expectState(page, '#play_button', { disabled: false });
  });

  test('TC-27: enabling "Use SUNAPI" does not start a second, redundant bootstrap chain', async ({ page }) => {
    // Deviation from legacy behavior -- reported by the user as a
    // real-device performance complaint (vis.Timeline display felt slow).
    // Profiling traced most of the wall-clock time to redundant SUNAPI
    // round trips, not to vis.Timeline's own rendering (confirmed
    // elsewhere to be <50ms). Root cause
    // found live, via Playwright, not by reading source: clicking
    // #use_sunapi_client_checkbox right after filling #username/#password
    // moves focus away from #password, and the browser's own native
    // blur-triggered 'change' event fires there even though the value
    // never actually changed -- session.ts's password 'change' handler
    // (unconditionally, in the original) re-runs the whole ~6-7-round-trip
    // initSunapiManager() chain a second time for a field nobody edited.
    // Fixed with two independent guards (see state.ts's
    // sunapiInitInFlight comment and session.ts's username/password
    // handlers): a re-entrancy flag for genuinely-overlapping calls, and
    // a same-value check for this specific stale-blur case.
    //
    // The second trigger is that exact case: a 'change' on #password whose
    // value did not change. It used to be #hostname's 'change', but since
    // FR-4.11 (connection-target change) a hostname change legitimately
    // restarts the SUNAPI session for the new target, so it is no longer a
    // redundant chain.
    let attributesRequests = 0;
    page.on('request', (req) => {
      if (req.url().includes('attributes.cgi')) attributesRequests += 1;
    });

    await page.locator('#use_sunapi_client_checkbox').evaluate((el: HTMLInputElement) => el.click());
    await page.locator('#password').dispatchEvent('change');
    await page.waitForTimeout(1000);

    expect(attributesRequests).toBe(1);
  });

  test('TC-71: turning SUNAPI Off while its bootstrap is still running leaves it Off', async ({ page }) => {
    // Real bug found by TC-28 on CI's slower runner: initSunapiManager()'s
    // last step re-checked #use_sunapi_client_checkbox and re-attached
    // player.sunapiClient even if the user had turned SUNAPI Off meanwhile.
    // attributes.cgi (the chain's first request) is held back so the Off
    // click always lands mid-chain.
    await page.route('**/stw-cgi/attributes.cgi*', async (route) => {
      await new Promise((resolve) => setTimeout(resolve, 1500));
      await route.continue();
    });
    await page.locator('#use_sunapi_client_checkbox').evaluate((el: HTMLInputElement) => el.click());
    await page.waitForTimeout(300);
    await page.locator('#use_sunapi_client_checkbox').evaluate((el: HTMLInputElement) => el.click());
    await page.waitForTimeout(3000);

    expect(await page.locator('#use_sunapi_client_checkbox').isChecked()).toBe(false);
    expect(await page.evaluate(() => (document.querySelector('rtsp-over-websocket') as any).sunapiClient ?? null)).toBeNull();
    expect(await page.locator('#channel').evaluate((el) => el.tagName)).toBe('INPUT');
  });

  test.describe('TC-119: Play pressed while the SUNAPI bootstrap is running (FR-4.11)', () => {
    /** Counts the element's play() calls, with the chain in flight or not, and
     *  presses Play while attributes.cgi (the first request) is held back. */
    async function playMidChain(page: Page, status?: number): Promise<void> {
      await page.route('**/stw-cgi/attributes.cgi*', async (route) => {
        await new Promise((resolve) => setTimeout(resolve, 1500));
        await (status === undefined ? route.continue() : route.fulfill({ status, body: '' }));
      });
      await page.evaluate(() => {
        const player = document.querySelector('rtsp-over-websocket') as any;
        (window as any).playCalls = [];
        player.play = () => (window as any).playCalls.push(Boolean(player.sunapiClient));
      });
      await page.locator('#use_sunapi_client_checkbox').evaluate((el: HTMLInputElement) => el.click());
      await page.locator('#play_button').evaluate((el: HTMLButtonElement) => { el.disabled = false; el.click(); });
      await expectState(page, '#play_button', { disabled: true });
      await expectState(page, '#stop_button', { disabled: false });
      expect(await playCalls(page)).toEqual([]);
    }
    const playCalls = (page: Page) => page.evaluate(() => (window as any).playCalls);

    test('it starts once, after the SUNAPI client is attached', async ({ page }) => {
      await playMidChain(page);
      await expect.poll(() => playCalls(page), { timeout: 10000 }).toEqual([true]);
      await page.waitForTimeout(500);
      expect(await playCalls(page)).toEqual([true]);
    });

    test('Stop cancels it', async ({ page }) => {
      await playMidChain(page);
      await page.locator('#stop_button').evaluate((el: HTMLButtonElement) => el.click());
      await expectState(page, '#play_button', { disabled: false });
      await expectState(page, '#stop_button', { disabled: true });
      await page.waitForFunction(() => document.getElementById('channel')?.tagName === 'SELECT');
      await page.waitForTimeout(1000);
      expect(await playCalls(page)).toEqual([]);
    });

    test('a failed chain drops it', async ({ page }) => {
      await playMidChain(page, 500);
      await expect(page.locator('#use_sunapi_client_checkbox')).not.toBeChecked({ timeout: 10000 });
      await expectState(page, '#play_button', { disabled: false });
      await expectState(page, '#stop_button', { disabled: true });
      expect(await playCalls(page)).toEqual([]);
    });
  });

  test('TC-13: clicking a profile row sets #profile and applies it to the player', async ({ page }) => {
    await clickCheckbox(page, '#use_sunapi_client_checkbox');
    await page.waitForSelector('.profile-row');

    // DESIGN.md v1.57: #profile becomes a <select> of the channel's profile
    // names, on the first one.
    expect(await page.locator('#profile').evaluate((el) => el.tagName)).toBe('SELECT');
    await expect(page.locator('#profile')).toHaveValue('Profile1');

    // The second one: the first is already selected.
    await page.locator('.profile-row').nth(1).click();

    const second = await page.locator('#profile option').nth(1).getAttribute('value');
    await expect(page.locator('#profile')).toHaveValue(second!);
    await expect(page.locator('.profile-row.selected')).toHaveCount(1);
    await expect(page.locator('.profile-row.selected')).toContainText(second!);

    // Applied to the player at once, not only shown (DESIGN.md).
    const playerProfile = await page.evaluate(() => (document.querySelector('rtsp-over-websocket') as any).profile);
    expect(playerProfile).toBe(second);
  });
});
