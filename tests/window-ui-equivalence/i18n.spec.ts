// docs/i18n-component/TC.md -- UI language (ROADMAP F9, phase 1): the
// ⚙️ Settings Language section, Auto following the browser, and the
// translated text on the src/shared-v2/ page. New page only (NEW_URL): the
// legacy page has no translation. The equivalence specs run with the
// config's en-US locale; these tests open their own contexts.

import { test, expect, type Browser, type Page } from '@playwright/test';
import { NEW_URL } from '../../playwright.config';
import { LANGUAGES, TABLES } from '../../src/component/i18n/messages/index';

async function openPage(browser: Browser, locale: string): Promise<Page> {
  const context = await browser.newContext({ locale, ignoreHTTPSErrors: true });
  const page = await context.newPage();
  await page.goto(NEW_URL, { timeout: 60000 });
  return page;
}

async function chooseLanguage(page: Page, value: string): Promise<void> {
  if (!(await page.locator('#settings_modal').isVisible())) {
    await page.click('#settings_button');
  }
  await page.selectOption('#settings_language_select', value);
}

test('TC-I18N-1: an English browser shows the English page, Auto selected', async ({ browser }) => {
  const page = await openPage(browser, 'en-US');
  await expect(page.locator('html')).toHaveAttribute('lang', 'en');
  await expect(page.locator('#control_tab_video_button')).toHaveText('Video');
  await expect(page.locator('#connection_status_text')).toHaveText('Not connected');
  await expect(page.locator('#init')).toHaveText('Start Discovery');
  await page.click('#settings_button');
  await expect(page.locator('#settings_language_select')).toHaveValue('auto');
  await expect(page.locator('#settings_language h3')).toHaveText('Language');
  await page.context().close();
});

test('TC-I18N-2: choosing 한국어 translates right away, survives a reload, and English restores the text', async ({ browser }) => {
  const page = await openPage(browser, 'en-US');
  const ko = TABLES.ko;
  await chooseLanguage(page, 'ko');

  await expect(page.locator('html')).toHaveAttribute('lang', 'ko');
  await expect(page.locator('#control_tab_video_button')).toHaveText(ko['tab.video']);
  await expect(page.locator('#camera_connect')).toHaveText(ko['connection.connect']);
  await expect(page.locator('#connection_status_text')).toHaveText(ko['status.notConnected']);
  await expect(page.locator('label[for="hostname"]')).toHaveText(ko['connection.host']);
  await expect(page.locator('#hostname')).toHaveAttribute('placeholder', ko['connection.hostPlaceholder']);
  await expect(page.locator('#settings_button')).toHaveAttribute('aria-label', ko['header.settings']);
  await expect(page.locator('#settings_language h3')).toHaveText(ko['settings.language.heading']);
  await expect(page.locator('label[for="settings_rotate_threshold_mb"]')).toHaveText(ko['settings.rotateThreshold']);
  await expect(page.locator('#settings_camera_certificate h3')).toHaveText(ko['settings.cert.heading']);

  await page.reload();
  await expect(page.locator('#control_tab_video_button')).toHaveText(ko['tab.video']);
  await page.click('#settings_button');
  await expect(page.locator('#settings_language_select')).toHaveValue('ko');

  await chooseLanguage(page, 'en');
  await expect(page.locator('html')).toHaveAttribute('lang', 'en');
  await expect(page.locator('#control_tab_video_button')).toHaveText('Video');
  await expect(page.locator('#connection_status_text')).toHaveText('Not connected');
  await expect(page.locator('label[for="settings_rotate_threshold_mb"]')).toHaveText('Rotate log file at (MB)');
  await page.context().close();
});

test('TC-I18N-3: Auto follows the browser language, including Chinese by region', async ({ browser }) => {
  for (const [locale, expected] of [['ko-KR', 'ko'], ['zh-HK', 'zh-TW'], ['zh-CN', 'zh-CN'], ['pt-PT', 'pt-BR'], ['ar-EG', 'en']] as const) {
    const page = await openPage(browser, locale);
    await expect(page.locator('html'), locale).toHaveAttribute('lang', expected);
    await expect(page.locator('#control_tab_video_button'), locale).toHaveText(TABLES[expected]['tab.video']);
    await page.context().close();
  }
});

test('TC-I18N-4: text a module changes later stays in the chosen language', async ({ browser }) => {
  const page = await openPage(browser, 'en-US');
  const ko = TABLES.ko;
  await chooseLanguage(page, 'ko');
  await page.click('#settings_modal .close-popup');

  await page.click('#discovery_collapse');
  await expect(page.locator('#discovery_collapse')).toHaveText(ko['discovery.showList']);
  await page.click('#password_toggle');
  await expect(page.locator('#password_toggle')).toHaveAttribute('aria-label', ko['connection.hidePassword']);

  // Switching back rewrites what the modules set, not only the markup.
  await chooseLanguage(page, 'en');
  await expect(page.locator('#discovery_collapse')).toHaveText('Show list');
  await expect(page.locator('#password_toggle')).toHaveAttribute('aria-label', 'Hide password');
  await page.context().close();
});

test('TC-I18N-5: every listed language applies its own table', async ({ browser }) => {
  const page = await openPage(browser, 'en-US');
  const options = await page.locator('#settings_language_select option').evaluateAll(
    (els) => els.map((el) => (el as HTMLOptionElement).value));
  expect(options).toEqual(['auto', ...LANGUAGES.map((l) => l.code)]);
  for (const { code } of LANGUAGES) {
    await chooseLanguage(page, code);
    await expect(page.locator('html'), code).toHaveAttribute('lang', code);
    await expect(page.locator('#control_tab_video_button'), code).toHaveText(TABLES[code]['tab.video']);
    await expect(page.locator('#settings_language h3'), code).toHaveText(TABLES[code]['settings.language.heading']);
  }
  await page.context().close();
});

test('TC-I18N-6: discovery list, player controls and event history follow the language', async ({ browser }) => {
  const ko = TABLES.ko;
  const page = await openPage(browser, 'en-US');
  await page.evaluate(() => window.dispatchEvent(new CustomEvent('discover', {
    detail: { data: { DeviceName: 'X', IPAddress: '192.168.1.100', MACAddress: 'AA:BB:CC:00:00:01', Port: 80, URL: '', Protocol: 'http' } },
  })));
  await expect(page.locator('#datatable_info')).toHaveText('Showing 1 to 1 of 1 entries');
  await page.locator('#datatable tbody tr').click();

  await chooseLanguage(page, 'ko');
  await expect(page.locator('#datatable_info')).toHaveText(ko['list.showing'].replaceAll('{count}', '1'));
  await expect(page.locator('#datatable th[data-column="1"]')).toHaveText(ko['list.ipAddress']);
  await expect(page.locator('.discovery-flag-default-ip')).toHaveAttribute('data-label', ko['list.defaultIp']);
  await expect(page.locator('#datatable tbody tr')).toHaveClass(/selected/);
  await expect(page.locator('#datatable .row-connect')).toHaveAttribute('title', ko['connection.connect']);
  await expect(page.locator('#play_button')).toHaveText(ko['player.play']);
  await expect(page.locator('#play_button')).toHaveAttribute('title', ko['player.shortcutSpace']);
  await expect(page.locator('#speed_direction')).toHaveAttribute('aria-label', ko['player.reverse']);
  await expect(page.locator('label[for="live_radio"]')).toHaveText(ko['player.live']);
  await expect(page.locator('#player_list_label')).toHaveText(ko['player.list'].trim());
  // The switch labels are built at startup: a reload must not bring English back.
  await page.reload();
  await expect(page.locator('label[for="live_radio"]')).toHaveText(ko['player.live']);
  await page.evaluate(() => window.dispatchEvent(new CustomEvent('discover', {
    detail: { data: { DeviceName: 'X', IPAddress: '192.168.1.100', MACAddress: 'AA:BB:CC:00:00:01', Port: 80, URL: '', Protocol: 'http' } },
  })));
  await page.locator('#onvif_disclosure summary .disclosure-title').click();
  await page.locator('#event_history_button').click();
  await expect(page.locator('#event_history_info')).toHaveText(ko['history.empty']);
  await expect(page.locator('#event_history_modal .close-popup')).toHaveText('×');
  await page.keyboard.press('Escape');

  await chooseLanguage(page, 'en');
  await expect(page.locator('#datatable_info')).toHaveText('Showing 1 to 1 of 1 entries');
  await expect(page.locator('#play_button')).toHaveText('Play');
  await page.context().close();
});

test('TC-I18N-7: the Audio, Tools and Advanced tabs follow the language', async ({ browser }) => {
  const ko = TABLES.ko;
  const page = await openPage(browser, 'en-US');
  await expect(page.locator('label[for="statistics"]')).toContainText('Show Statistics:');
  await chooseLanguage(page, 'ko');
  await page.keyboard.press('Escape');
  await expect(page.locator('#unmute')).toHaveText(ko['audio.unmute']);
  await expect(page.locator('#mute')).toHaveText(ko['audio.mute']);
  await expect(page.locator('#talk_toggle [aria-label]').first()).toHaveAttribute('aria-label', ko['audio.talkOn']);
  await expect(page.locator('label[for="backup_filename"]')).toHaveText(ko['tools.filename']);
  await expect(page.locator('label[for="fullscreen"]')).toHaveText(ko['tools.fullscreen']);
  await expect(page.locator('label[for="statistics"]')).toContainText(ko['advanced.statistics']);
  // The checkbox inside that label must survive the text change.
  await expect(page.locator('label[for="statistics"] #statistics')).toHaveCount(1);
  await page.reload();
  await expect(page.locator('#unmute')).toHaveText(ko['audio.unmute']);
  await page.context().close();
});

test('TC-I18N-8: log panels, search bar and message dialog follow the language', async ({ browser }) => {
  const ko = TABLES.ko;
  const page = await openPage(browser, 'en-US');
  const debug = page.locator('#debug_disclosure');
  await expect(debug.locator('summary')).toContainText('Debug Information');
  await expect(page.locator('#debug_search .ts-search-input')).toHaveAttribute('placeholder', /^e\.g\. Motion/);

  await chooseLanguage(page, 'ko');
  await expect(debug.locator('.disclosure-title')).toHaveText(ko['log.debug']);
  await expect(page.locator('#clear_debug')).toHaveText(ko['log.clear']);
  await expect(page.locator('label[for="use_debug"] #use_debug')).toHaveCount(1); // the checkbox stays in its label
  await expect(page.locator('#debug_search .ts-search-next')).toHaveText(ko['log.next']);
  await expect(page.locator('#debug_search .ts-search-input')).toHaveAttribute('placeholder', /^예: Motion/);
  await expect(page.locator('#debug_archive .la-connect-button')).toHaveText(ko['log.saveToFile']);

  await page.keyboard.press('Escape');
  // A 503 from the camera; its text is shown as text, not as markup.
  await page.evaluate(() => {
    document.querySelector('rtsp-over-websocket')!.dispatchEvent(new CustomEvent('error', { detail: { error: 513, message: 'busy <b>now</b>' } }));
  });
  await expect(page.locator('#myModal')).toBeVisible();
  await expect(page.locator('#myModal .message')).toContainText('오류: busy <b>now</b>');
  await page.context().close();
});
