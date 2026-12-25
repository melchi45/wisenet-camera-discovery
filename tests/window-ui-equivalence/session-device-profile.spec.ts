// TC-7..TC-13 -- SRS FR-3 (Session), FR-4 (Device), FR-5 (Video Source/Profile List).
import { test, expect } from '@playwright/test';
import {
  openBothPages, startDiscoveryBoth, fillCredentialsBoth, clickCheckboxBoth,
  expectSameState, BothPages, selectFirstDeviceBoth,
} from './support';
import { rec } from './support';

/** Common setup shared by TC-8 through TC-13: discover, select the camera
 *  row, fill credentials -- everything short of turning SUNAPI on. */
async function setupSelectedDevice(browser: any): Promise<BothPages> {
  const pages = await openBothPages(browser);
  await startDiscoveryBoth(pages);
  await selectFirstDeviceBoth(pages);
  await fillCredentialsBoth(pages, 'admin', 'admin1234');
  return pages;
}

test.describe('FR-3 Session', () => {
  let pages: BothPages;
  test.beforeEach(async ({ browser }) => {
    pages = await openBothPages(browser);
    await startDiscoveryBoth(pages);
  });
  test.afterEach(async () => { await pages.close(); });

  test('TC-7: #player_list has one option and change matches (docs/control-panel-data-binding.md §2)', async () => {
    await expectSameState(pages, '#player_list', ['value']);
    const oldOptions = await pages.oldPage.locator('#player_list option').count();
    const newOptions = await pages.newPage.locator('#player_list option').count();
    rec('newOptions', { n: newOptions, o: oldOptions });
    expect(newOptions).toBe(oldOptions);

    await pages.oldPage.locator('#player_list').dispatchEvent('change');
    await pages.newPage.locator('#player_list').dispatchEvent('change');
    await expectSameState(pages, '#user', ['style']);
    await expectSameState(pages, '#device', ['style']);
    await expectSameState(pages, '#play_button', ['disabled']);
    await expectSameState(pages, '#stop_button', ['disabled']);
  });

  test('TC-8: username/password/statistics writes match', async () => {
    await fillCredentialsBoth(pages, 'admin', 'admin1234');
    const oldUser = await pages.oldPage.evaluate(() => (document.querySelector('rtsp-over-websocket') as any).username);
    const newUser = await pages.newPage.evaluate(() => (document.querySelector('rtsp-over-websocket') as any).username);
    rec('newUser', { n: newUser, o: oldUser });
    expect(newUser).toBe(oldUser);

    await pages.oldPage.locator('#statistics').evaluate((el: HTMLInputElement) => { el.checked = false; el.dispatchEvent(new Event('change', { bubbles: true })); });
    await pages.newPage.locator('#statistics').evaluate((el: HTMLInputElement) => { el.checked = false; el.dispatchEvent(new Event('change', { bubbles: true })); });
    const oldStats = await pages.oldPage.evaluate(() => (document.querySelector('rtsp-over-websocket') as any).statistics);
    const newStats = await pages.newPage.evaluate(() => (document.querySelector('rtsp-over-websocket') as any).statistics);
    rec('newStats', { n: newStats, o: oldStats });
    expect(newStats).toBe(oldStats);
  });

  test('TC-39: #password show/hide toggle (new page only)', async () => {
    await pages.newPage.locator('#password').fill('admin1234');

    const passwordInput = pages.newPage.locator('#password');
    const toggleButton = pages.newPage.locator('#password_toggle');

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
  let pages: BothPages;
  test.beforeEach(async ({ browser }) => {
    pages = await openBothPages(browser);
    await startDiscoveryBoth(pages);
    await selectFirstDeviceBoth(pages);
  });
  test.afterEach(async () => { await pages.close(); });

  test('TC-9: device type / hostname / port / profile writes match', async () => {
    await pages.oldPage.selectOption('#device_type', { index: 1 });
    await pages.newPage.selectOption('#device_type', { index: 1 });
    let oldDevice = await pages.oldPage.evaluate(() => (document.querySelector('rtsp-over-websocket') as any).device);
    let newDevice = await pages.newPage.evaluate(() => (document.querySelector('rtsp-over-websocket') as any).device);
    rec('newDevice', { n: newDevice, o: oldDevice });
    expect(newDevice).toBe(oldDevice);
    // Restore to camera for the rest of this file's tests.
    await pages.oldPage.selectOption('#device_type', { index: 0 });
    await pages.newPage.selectOption('#device_type', { index: 0 });

    await pages.oldPage.locator('#hostname').fill('10.0.0.9');
    await pages.newPage.locator('#hostname').fill('10.0.0.9');
    await pages.oldPage.locator('#hostname').dispatchEvent('change');
    await pages.newPage.locator('#hostname').dispatchEvent('change');
    const oldHost = await pages.oldPage.evaluate(() => (document.querySelector('rtsp-over-websocket') as any).hostname);
    const newHost = await pages.newPage.evaluate(() => (document.querySelector('rtsp-over-websocket') as any).hostname);
    rec('newHost', { n: newHost, o: oldHost });
    expect(newHost).toBe(oldHost);
  });

  test('TC-12: HTTP/HTTPS switch sets #port default and player .https on the old page; locked on the new page (documented deviation)', async () => {
    // Old page: FR-4.7 -- the switch is free and sets the default port.
    // New page: FR-4.10 (SRS.md v2.5) -- outside the extension both radios
    // are disabled and locked to the page's own scheme (http:// here), so
    // the user cannot pick HTTPS and #port/player.https stay as they were.
    // Clicked the same way a user would (Playwright's own actionability
    // check refuses a disabled control), not via a scripted .click().
    const newPortBefore = await pages.newPage.locator('#port').inputValue();
    await expect(pages.newPage.locator('#https_radio')).toBeDisabled();
    await expect(pages.newPage.locator('#http_radio')).toBeDisabled();
    await expect(pages.newPage.locator('#http_radio')).toBeChecked();

    await pages.oldPage.locator('#https_radio').evaluate((el: HTMLElement) => (el as HTMLInputElement).click());
    expect(await pages.oldPage.locator('#port').inputValue()).toBe('443');
    expect(await pages.oldPage.evaluate(() => (document.querySelector('rtsp-over-websocket') as any).https)).toBe(true);

    await pages.oldPage.locator('#http_radio').evaluate((el: HTMLElement) => (el as HTMLInputElement).click());
    expect(await pages.oldPage.locator('#port').inputValue()).toBe('80');
    expect(await pages.oldPage.evaluate(() => (document.querySelector('rtsp-over-websocket') as any).https)).toBe(false);

    expect(await pages.newPage.locator('#port').inputValue()).toBe(newPortBefore);
    expect(await pages.newPage.evaluate(() => (document.querySelector('rtsp-over-websocket') as any).https)).toBe(false);
  });
});

test.describe('FR-4.5/FR-5 Device SUNAPI bootstrap + Video Profile List (mock SUNAPI)', () => {
  let pages: BothPages;
  test.beforeEach(async ({ browser }) => {
    pages = await setupSelectedDevice(browser);
  });
  test.afterEach(async () => { await pages.close(); });

  test('TC-10/TC-11: turning SUNAPI on drives the full bootstrap chain identically', async () => {
    await clickCheckboxBoth(pages, '#use_sunapi_client_checkbox');
    await pages.oldPage.waitForFunction(() => (document.getElementById('channel') as HTMLElement)?.tagName === 'SELECT');
    await pages.newPage.waitForFunction(() => (document.getElementById('channel') as HTMLElement)?.tagName === 'SELECT');

    await expectSameState(pages, '#use_sunapi_client_checkbox', ['checked']);
    await expectSameState(pages, '#is_android', ['checked']);
    await expectSameState(pages, '#channel', ['tagName', 'value']);
    await expectSameState(pages, '#channel option', ['textContent']);
    await expectSameState(pages, '#video_source_summary', ['textContent']);
    // #video_profile_list's innerHTML is NOT compared here -- see TC-13's
    // own dedicated assertion of the #profile select-vs-input deviation
    // this now causes (new page: <select> auto-defaults to the channel's
    // first profile, highlighting its row; old page: #profile stays an
    // empty <input>, no row highlighted).
    // Documented deviation (SRS.md FR-4.6): once SUNAPI reports the
    // device's TimeZoneIndex, the new page's onchangetimezone() force-CHECKS
    // #use_gmt; the original force-unchecks it (which made the switch
    // impossible to turn on). #timezone's value/disabled still match.
    expect(await pages.newPage.locator('#use_gmt').isChecked()).toBe(true);
    expect(await pages.oldPage.locator('#use_gmt').isChecked()).toBe(false);
    await expectSameState(pages, '#timezone', ['value', 'disabled']);
    await expectSameState(pages, '#play_button', ['disabled']);
  });

  test('TC-27: enabling "Use SUNAPI" does not start a second, redundant bootstrap chain (new page only, deviation)', async () => {
    // Deviation from legacy behavior -- reported by the user as a
    // real-device performance complaint (vis.Timeline display felt slow).
    // Profiling traced most of the wall-clock time to redundant SUNAPI
    // round trips, not to vis.Timeline's own rendering (confirmed
    // elsewhere to be <50ms and identical on both pages). Root cause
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
    pages.newPage.on('request', (req) => {
      if (req.url().includes('attributes.cgi')) attributesRequests += 1;
    });

    await pages.newPage.locator('#use_sunapi_client_checkbox').evaluate((el: HTMLInputElement) => el.click());
    await pages.newPage.locator('#password').dispatchEvent('change');
    await pages.newPage.waitForTimeout(1000);

    expect(attributesRequests).toBe(1);
  });

  test('TC-71: turning SUNAPI Off while its bootstrap is still running leaves it Off (new page only)', async () => {
    // Real bug found by TC-28 on CI's slower runner: initSunapiManager()'s
    // last step re-checked #use_sunapi_client_checkbox and re-attached
    // player.sunapiClient even if the user had turned SUNAPI Off meanwhile.
    // attributes.cgi (the chain's first request) is held back so the Off
    // click always lands mid-chain.
    await pages.newPage.route('**/stw-cgi/attributes.cgi*', async (route) => {
      await new Promise((resolve) => setTimeout(resolve, 1500));
      await route.continue();
    });
    await pages.newPage.locator('#use_sunapi_client_checkbox').evaluate((el: HTMLInputElement) => el.click());
    await pages.newPage.waitForTimeout(300);
    await pages.newPage.locator('#use_sunapi_client_checkbox').evaluate((el: HTMLInputElement) => el.click());
    await pages.newPage.waitForTimeout(3000);

    expect(await pages.newPage.locator('#use_sunapi_client_checkbox').isChecked()).toBe(false);
    expect(await pages.newPage.evaluate(() => (document.querySelector('rtsp-over-websocket') as any).sunapiClient ?? null)).toBeNull();
    expect(await pages.newPage.locator('#channel').evaluate((el) => el.tagName)).toBe('INPUT');
  });

  test('TC-13: clicking a profile row sets #profile identically; new page also applies it to the player (fixed deviation)', async () => {
    // The old page's #profile starts with its <rtsp-over-websocket>
    // element's own profile="H.264" attribute (onPlayerSelect() copies it).
    const oldProfileBeforeSunapi = await pages.oldPage.locator('#profile').inputValue();
    await clickCheckboxBoth(pages, '#use_sunapi_client_checkbox');
    await pages.oldPage.waitForSelector('.profile-row');
    await pages.newPage.waitForSelector('.profile-row');

    // New deviation (SRS.md FR-5.1-style, DESIGN.md v1.57): #profile
    // becomes a real <select> of the channel's profile Names once any
    // exist, mirroring #channel's own input-vs-select swap -- requested
    // directly by the user ("Channel 처럼 ... Profiles의 Name 을 select
    // box 으로 적용"). A native <select> always has some option selected,
    // so it silently defaults to the channel's first profile without
    // firing 'change' -- same precedent #channel's own select already
    // set (defaults to its first channel the same way). The old page's
    // #profile stays a plain <input>, unchanged by SUNAPI, until a row is
    // clicked.
    const newProfileTag = await pages.newPage.locator('#profile').evaluate((el) => el.tagName);
    const oldProfileTag = await pages.oldPage.locator('#profile').evaluate((el) => el.tagName);
    expect(newProfileTag).toBe('SELECT');
    expect(oldProfileTag).toBe('INPUT');
    const newDefaultedValue = await pages.newPage.locator('#profile').inputValue();
    const oldDefaultedValue = await pages.oldPage.locator('#profile').inputValue();
    expect(newDefaultedValue).not.toBe('');
    expect(oldDefaultedValue).toBe(oldProfileBeforeSunapi);

    await pages.oldPage.locator('.profile-row').first().click();
    await pages.newPage.locator('.profile-row').first().click();

    // #profile's own value and the .selected highlight still match --
    // FR-5.3's DOM-visible behavior is unchanged by the fix below.
    await expectSameState(pages, '#profile', ['value']);
    await expectSameState(pages, '.profile-row.selected', ['textContent']);

    const clickedProfileName = await pages.newPage.locator('#profile').inputValue();

    // Fixed on the new page (reported directly by the user: a profile
    // picked in Video Source wasn't taking effect on the rtsp-over-websocket
    // player): the row-click handler now calls changeprofile() directly
    // instead of relying on a 'change' event that direct .value assignment
    // never dispatches, so the player's own .profile is updated immediately.
    // See docs/window-ui/DESIGN.md's "Deviations from legacy behavior".
    const newPlayerProfile = await pages.newPage.evaluate(() => (document.querySelector('rtsp-over-websocket') as any).profile);
    expect(newPlayerProfile).toBe(clickedProfileName);

    // Old page: legacy gap preserved exactly, per
    // docs/control-panel-data-binding.md §4 -- the click alone never
    // updates the player's .profile there.
    const oldPlayerProfile = await pages.oldPage.evaluate(() => (document.querySelector('rtsp-over-websocket') as any).profile);
    expect(oldPlayerProfile).not.toBe(clickedProfileName);
  });
});
