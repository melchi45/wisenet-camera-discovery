// docs/window-ui/TC.md TC-76 + docs/toast-component/TC.md -- ONVIF event
// popups (SRS FR-12.9) and src/component/toast/'s own behavior. New-page only
// (NEW_URL): src/shared-v2/-only, there is no old-page equivalent, same
// pattern as textarea-search.spec.ts.
//
// Events are synthetic 'meta' CustomEvents dispatched on the player element,
// the same way backup-instant-screen-debug-modals.spec.ts's TC-54a does;
// onmeta() only ever reads evt.detail.xml. The XML shapes are real Wisenet
// captures (see the player package's onvifMetadata.test.ts).

import { readFileSync } from 'fs';
import { test, expect, type Page } from '@playwright/test';
import { NEW_URL } from '../../playwright.config';

const NS = 'xmlns:tt="http://www.onvif.org/ver10/schema" xmlns:wsnt="http://docs.oasis-open.org/wsn/b-2" xmlns:tns1="http://www.onvif.org/ver10/topics" xmlns:tnssamsung="http://www.samsungcctv.com/2011/event/topics"';

interface EventSpec {
  topic: string;
  operation?: string;
  source?: Array<[string, string]>;
  key?: Array<[string, string]>;
  data?: Array<[string, string]>;
  /** Omit the root's namespace declarations (exercises the parser's retry). */
  undeclared?: boolean;
}

function eventXml(spec: EventSpec): string {
  const items = (tag: string, pairs: Array<[string, string]> | undefined) =>
    pairs === undefined ? '' : `<tt:${tag}>${pairs.map(([n, v]) => `<tt:SimpleItem${tag === 'Key' ? 'Description' : ''} Name="${n}" Value="${v}"/>`).join('')}</tt:${tag}>`;
  const operation = spec.operation === undefined ? '' : ` PropertyOperation="${spec.operation}"`;
  return `<?xml version="1.0" encoding="UTF-8"?><tt:MetadataStream ${spec.undeclared ? '' : NS}><tt:Event><wsnt:NotificationMessage>`
    + `<wsnt:Topic Dialect="http://www.onvif.org/ver10/tev/topicExpression/ConcreteSet">${spec.topic}</wsnt:Topic>`
    + `<wsnt:Message><tt:Message UtcTime="2026-12-16T03:24:19.000Z"${operation}>`
    + items('Source', spec.source) + items('Key', spec.key) + items('Data', spec.data)
    + '</tt:Message></wsnt:Message></wsnt:NotificationMessage></tt:Event></tt:MetadataStream>';
}

const MOTION_ON = (window = '0'): EventSpec => ({
  topic: 'tns1:VideoSource/MotionAlarm',
  operation: 'Changed',
  source: [['Source', 'VideoSourceToken-0']],
  key: [['Window', window]],
  data: [['State', 'true']],
});
const MOTION_OFF: EventSpec = {
  topic: 'tns1:VideoSource/MotionAlarm',
  operation: 'Changed',
  source: [['Source', 'VideoSourceToken-0']],
  data: [['State', 'false']],
};
const RELAY_ON: EventSpec = {
  topic: 'tns1:Device/tns1:Trigger/tns1:Relay',
  operation: 'Changed',
  source: [['RelayToken', 'Relay-0']],
  data: [['LogicalState', 'active']],
};

async function dispatchMeta(page: Page, xml: string): Promise<void> {
  await page.evaluate((payload) => {
    const el = document.querySelector('rtsp-over-websocket') as HTMLElement;
    el.dispatchEvent(new CustomEvent('meta', { detail: { xml: payload } }));
  }, xml);
}

const toasts = (page: Page) => page.locator('#onvif_toast_stack .toast:not(.toast--leaving)');

async function open(page: Page, settings?: Record<string, unknown>): Promise<void> {
  if (settings !== undefined) {
    await page.addInitScript((value) => {
      localStorage.setItem('wisenet-onvif-toast-settings', JSON.stringify(value));
    }, settings);
  }
  // Same longer first-navigation timeout as textarea-search.spec.ts.
  await page.goto(NEW_URL, { timeout: 60000 });
  await expect(page.locator('#onvif_toast_stack')).toHaveCount(1);
}

test.describe('FR-12.9 ONVIF event popups', () => {
  test('TC-76a: a Changed false->true event pops one toast with label, source and time', async ({ page }) => {
    await open(page);
    await dispatchMeta(page, eventXml(MOTION_ON()));
    await expect(toasts(page)).toHaveCount(1);
    const toast = toasts(page).first();
    await expect(toast.locator('.toast-title')).toHaveText('Motion');
    await expect(toast.locator('.toast-message')).toHaveText('Source: VideoSourceToken-0 · Window: 0');
    await expect(toast.locator('.toast-detail')).toHaveText('VideoSource/MotionAlarm');
    await expect(toast.locator('.toast-meta')).toHaveText(/^\d{2}:\d{2}:\d{2}$/);
    await expect(toast).toHaveClass(/toast--warn/);
  });

  test('TC-76b: repeated true, a clear without tt:Key, and the cooldown do not re-pop', async ({ page }) => {
    await open(page);
    await dispatchMeta(page, eventXml(MOTION_ON()));
    await dispatchMeta(page, eventXml(MOTION_ON())); // still on -> no edge
    await expect(toasts(page)).toHaveCount(1);
    await dispatchMeta(page, eventXml(MOTION_OFF)); // clears every window
    await dispatchMeta(page, eventXml(MOTION_ON())); // edge again, but inside the 5s cooldown
    await expect(toasts(page)).toHaveCount(1);
    await dispatchMeta(page, eventXml(MOTION_ON('1'))); // a different window is its own key
    await expect(toasts(page)).toHaveCount(2);
  });

  test('TC-76c: Initialized bursts, analytics frames and unparseable XML never pop', async ({ page }) => {
    await open(page);
    await dispatchMeta(page, eventXml({ ...MOTION_ON(), operation: 'Initialized' }));
    await dispatchMeta(page, `<tt:MetadataStream ${NS}><tt:VideoAnalytics><tt:Frame UtcTime="2026-12-16T00:00:00Z"/></tt:VideoAnalytics></tt:MetadataStream>`);
    await dispatchMeta(page, '<tt:MetadataStream><wsnt:NotificationMessage><broken');
    await page.waitForTimeout(300);
    await expect(toasts(page)).toHaveCount(0);
    // Initialized recorded the window as on: a later Changed true is no edge.
    await dispatchMeta(page, eventXml(MOTION_ON()));
    await page.waitForTimeout(300);
    await expect(toasts(page)).toHaveCount(0);
  });

  test('TC-76d: undeclared namespace prefixes still parse; Relay LogicalState=active pops as Relay', async ({ page }) => {
    await open(page);
    await dispatchMeta(page, eventXml({ ...RELAY_ON, undeclared: true }));
    await expect(toasts(page)).toHaveCount(1);
    await expect(toasts(page).first().locator('.toast-title')).toHaveText('Relay');
    await expect(toasts(page).first()).toHaveClass(/toast--info/);
  });

  test('TC-76e: the topic filter and the enabled switch are honored', async ({ page }) => {
    await open(page, { enabled: true, durationSec: 4, topicFilter: 'relay' });
    await dispatchMeta(page, eventXml(MOTION_ON()));
    await dispatchMeta(page, eventXml(RELAY_ON));
    await expect(toasts(page)).toHaveCount(1);
    await expect(toasts(page).first().locator('.toast-title')).toHaveText('Relay');

    await page.evaluate(() => localStorage.setItem('wisenet-onvif-toast-settings', JSON.stringify({ enabled: false, durationSec: 4, topicFilter: '' })));
    await dispatchMeta(page, eventXml(MOTION_ON('5')));
    await page.waitForTimeout(300);
    await expect(toasts(page)).toHaveCount(1);
  });

  test('TC-76f: popups still appear with the ONVIF panel\'s "Use" off', async ({ page }) => {
    await open(page);
    await page.locator('#use_onvif').evaluate((el: HTMLInputElement) => el.click());
    await expect(page.locator('#use_onvif')).not.toBeChecked();
    await dispatchMeta(page, eventXml(MOTION_ON()));
    await expect(toasts(page)).toHaveCount(1);
  });

  test('TC-76g: camera-supplied text is rendered as text, never as markup', async ({ page }) => {
    await open(page);
    await dispatchMeta(page, eventXml({ ...MOTION_ON(), source: [['Source', '&lt;img src=x onerror=&quot;window.__pwned=1&quot;&gt;']] }));
    await expect(toasts(page)).toHaveCount(1);
    await expect(toasts(page).first().locator('.toast-message')).toContainText('<img src=x');
    await expect(page.locator('#onvif_toast_stack img')).toHaveCount(0);
    expect(await page.evaluate(() => (window as any).__pwned)).toBeUndefined();
  });
});

test.describe('src/component/toast/', () => {
  test('TC-T1: clicking a toast opens the ONVIF Information panel and dismisses the toast', async ({ page }) => {
    await open(page);
    await page.evaluate(() => { (document.getElementById('onvif_disclosure') as HTMLDetailsElement).open = false; });
    await dispatchMeta(page, eventXml(MOTION_ON()));
    await toasts(page).first().locator('.toast-message').click();
    await expect(page.locator('#onvif_disclosure')).toHaveJSProperty('open', true);
    await expect(page.locator('#onvif_toast_stack .toast')).toHaveCount(0);
  });

  test('TC-T2: x dismisses; the configured duration auto-dismisses; at most 3 stay visible', async ({ page }) => {
    await open(page, { enabled: true, durationSec: 1, topicFilter: '' });
    await dispatchMeta(page, eventXml(MOTION_ON('0')));
    await page.locator('#onvif_toast_stack .toast-close').first().click();
    await expect(page.locator('#onvif_toast_stack .toast')).toHaveCount(0);
    // Move off the stack: the next toast appears right under the pointer,
    // and hovering pauses its timer (TC-T3).
    await page.mouse.move(0, 0);

    for (const window of ['1', '2', '3', '4']) {
      await dispatchMeta(page, eventXml(MOTION_ON(window)));
    }
    await expect(toasts(page)).toHaveCount(3);
    // Newest on top.
    await expect(toasts(page).first().locator('.toast-message')).toContainText('Window: 4');
    await expect(page.locator('#onvif_toast_stack .toast')).toHaveCount(0, { timeout: 3000 });
  });

  test('TC-T3: hovering pauses auto-dismiss', async ({ page }) => {
    await open(page, { enabled: true, durationSec: 1, topicFilter: '' });
    await dispatchMeta(page, eventXml(MOTION_ON()));
    await toasts(page).first().hover();
    await page.waitForTimeout(1600);
    await expect(toasts(page)).toHaveCount(1);
    await page.mouse.move(0, 0);
    await expect(page.locator('#onvif_toast_stack .toast')).toHaveCount(0, { timeout: 3000 });
  });

  test('TC-T4: the stack sits over the video (player element) and is out of normal flow', async ({ page }) => {
    await open(page);
    await dispatchMeta(page, eventXml(MOTION_ON()));
    await expect(toasts(page)).toHaveCount(1);
    const result = await page.evaluate(() => {
      const stack = document.getElementById('onvif_toast_stack')!;
      const video = document.querySelector('#video-panel rtsp-over-websocket')!.getBoundingClientRect();
      const box = stack.getBoundingClientRect();
      return {
        position: getComputedStyle(stack).position,
        parentIsBody: stack.parentElement === document.body,
        insideVideoRight: box.right <= video.right + 1 && box.right >= video.right - 40,
        nearVideoTop: box.top >= video.top && box.top <= video.top + 40,
      };
    });
    expect(result).toEqual({ position: 'fixed', parentIsBody: true, insideVideoRight: true, nearVideoTop: true });
  });
});

test.describe('docs/settings-dashboard-component/ FR-10', () => {
  test('TC-S7: ONVIF popup settings persist from the ⚙️ form; an out-of-range duration is ignored', async ({ page }) => {
    await open(page);
    await page.locator('#settings_button').click();
    await expect(page.locator('#settings_modal')).toBeVisible();
    await expect(page.locator('#settings_onvif_toast_enabled')).toBeChecked();
    await expect(page.locator('#settings_onvif_toast_duration_sec')).toHaveValue('4');

    await page.locator('#settings_onvif_toast_enabled').uncheck();
    await page.locator('#settings_onvif_toast_duration_sec').fill('2');
    await page.locator('#settings_onvif_toast_duration_sec').dispatchEvent('change');
    await page.locator('#settings_onvif_toast_topic_filter').fill('Motion');
    await page.locator('#settings_onvif_toast_topic_filter').dispatchEvent('change');
    const read = () => page.evaluate(() => JSON.parse(localStorage.getItem('wisenet-onvif-toast-settings') ?? 'null'));
    expect(await read()).toEqual({ enabled: false, durationSec: 2, topicFilter: 'Motion' });

    await page.locator('#settings_onvif_toast_duration_sec').fill('99');
    await page.locator('#settings_onvif_toast_duration_sec').dispatchEvent('change');
    expect(await read()).toEqual({ enabled: false, durationSec: 2, topicFilter: 'Motion' });
  });
});

test.describe('FR-12.13 Event history', () => {
  test('TC-113: lists every event, popups on or off; search, export, clear', async ({ page }) => {
    await open(page, { enabled: false, durationSec: 4, topicFilter: '' });
    await page.evaluate(() => { (document.querySelector('rtsp-over-websocket') as any).hostname = '10.0.0.5'; });
    await page.locator('#onvif_disclosure summary .disclosure-title').click();
    await page.locator('#event_history_button').click();
    const rows = page.locator('#event_history_table tbody tr');
    await expect(rows).toHaveCount(0);
    await expect(page.locator('#event_history_export')).toBeDisabled();

    await dispatchMeta(page, eventXml(MOTION_ON()));
    await dispatchMeta(page, eventXml(MOTION_ON())); // repeated state: not an event
    await dispatchMeta(page, eventXml(RELAY_ON));
    await expect(rows).toHaveCount(2);
    await expect(toasts(page)).toHaveCount(0);
    await expect(rows.first()).toContainText('Relay'); // newest first
    await expect(rows.last()).toContainText('10.0.0.5');

    await page.locator('#event_history_search').fill('motion');
    await expect(rows).toHaveCount(1);
    const waiting = page.waitForEvent('download');
    await page.locator('#event_history_export').click();
    const download = await waiting;
    expect(download.suggestedFilename()).toMatch(/^wisenet-events-\d{8}-\d{6}\.csv$/);
    const lines = readFileSync(await download.path(), 'utf8').split('\r\n');
    expect(lines).toHaveLength(3);
    expect(lines[0]).toBe('\uFEFFUTC,Local time,Device,Event,Source,Topic');
    expect(lines[1]).toContain('2026-12-16T03:24:19.000Z,');
    expect(lines[1]).toContain('VideoSource/MotionAlarm');

    await page.locator('#event_history_search').fill('');
    await page.locator('#event_history_clear').click();
    await expect(rows).toHaveCount(0);
    // Clear disables itself: Escape must work without focus inside the dialog too.
    await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
    await page.keyboard.press('Escape');
    await expect(page.locator('#event_history_modal')).toBeHidden();
    await expect(page.locator('#event_history_button')).toBeFocused();
  });
});
