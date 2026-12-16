// docs/window-ui/TC.md TC-78 -- FR-12.10 Discovery panel Use/Clear/Beautify
// and RTSP panel Clear (src/shared-v2/modules/debugPanels.ts). New-page only
// (NEW_URL): src/shared-v2/-only, same pattern as log-dock.spec.ts.
//
// Discovery lines are driven through the page's own global `socket` object
// (the unmodified src/shared/scripts/socket.ts), exactly as a `/discover`
// WebSocket message would: socket.onDevice() -> socket.displayResult().

import { test, expect, type Page } from '@playwright/test';
import { NEW_URL } from '../../playwright.config';

const DEVICE = {
  chDeviceName: 'TC78-CAM',
  chMac: '00:09:18:AA:BB:CC',
  chIP: '192.0.2.78',
  httpType: 0,
  nHttpPort: 80,
  nHttpsPort: 443,
  DDNSURL: '',
  modelType: 'TC-78',
  nDevicePort: 4520,
};

async function open(page: Page): Promise<void> {
  await page.goto(NEW_URL, { timeout: 60000 });
  await page.waitForTimeout(200);
}

/** Feeds one device through socket.onDevice() and reports what reached
 *  #result, the discovery table, and how many `discover` events fired. */
async function feedDevice(page: Page, device: Record<string, unknown>) {
  return page.evaluate((d) => {
    let discoverEvents = 0;
    const onDiscover = () => { discoverEvents += 1; };
    window.addEventListener('discover', onDiscover);
    (window as any).socket.onDevice(d);
    window.removeEventListener('discover', onDiscover);
    const rows = [...document.querySelectorAll('#datatable tbody tr')].map((tr) => tr.textContent ?? '');
    return {
      result: (document.getElementById('result') as HTMLTextAreaElement).value,
      discoverEvents,
      rowFound: rows.some((text) => text.includes(String(d.chIP))),
      resultIdIntact: document.getElementById('result') instanceof HTMLTextAreaElement
        && document.getElementById('result-suppressed') === null,
    };
  }, device);
}

test.describe('FR-12.10 Discovery/RTSP panel controls', () => {
  test('TC-78a: Discovery has Use (on), Clear and Beautify (Off); RTSP has Clear; header controls do not toggle the tab', async ({ page }) => {
    await open(page);
    await expect(page.locator('#discovery_disclosure > summary #use_discovery')).toBeChecked();
    await expect(page.locator('#discovery_disclosure > summary #clear_discovery')).toBeVisible();
    await expect(page.locator('#discovery_disclosure #discovery_beautify')).not.toBeChecked();
    await expect(page.locator('#discovery_beautify_toggle .ws-switch-option').first()).toBeAttached();
    await expect(page.locator('#rtsp_disclosure > summary #clear_rtsp')).toBeVisible();

    await page.locator('#clear_discovery').click();
    await page.locator('label[for="use_discovery"]').click();
    await page.locator('#clear_rtsp').click();
    const openStates = await page.evaluate(() => ['discovery_disclosure', 'rtsp_disclosure']
      .map((id) => (document.getElementById(id) as HTMLDetailsElement).open));
    expect(openStates).toEqual([false, false]);
    await expect(page.locator('#use_discovery')).not.toBeChecked();
  });

  test('TC-78b: Use on, Beautify off -- one JSON line per device, one discover event, table row added', async ({ page }) => {
    await open(page);
    await page.evaluate(() => { (document.getElementById('result') as HTMLTextAreaElement).value = ''; });
    const out = await feedDevice(page, DEVICE);
    expect(out.discoverEvents).toBe(1);
    expect(out.rowFound).toBe(true);
    expect(out.resultIdIntact).toBe(true);
    const lines = out.result.split('\n').filter((line) => line !== '');
    expect(lines).toHaveLength(1);
    expect(JSON.parse(lines[0])).toMatchObject({ DeviceName: 'TC78-CAM', IPAddress: '192.0.2.78', Port: 80, Protocol: 'http' });
  });

  test('TC-78c: Beautify on -- the device is written as indented multi-line JSON', async ({ page }) => {
    await open(page);
    await page.locator('#discovery_beautify').evaluate((el: HTMLInputElement) => el.click());
    await expect(page.locator('#discovery_beautify')).toBeChecked();
    await page.evaluate(() => { (document.getElementById('result') as HTMLTextAreaElement).value = ''; });
    const out = await feedDevice(page, DEVICE);
    expect(out.result).toContain('\n  "DeviceName": "TC78-CAM"');
    expect(JSON.parse(out.result)).toMatchObject({ IPAddress: '192.0.2.78' });
  });

  test('TC-78d: Use off -- no #result output (device lines and status lines), but the table still fills', async ({ page }) => {
    await open(page);
    await page.locator('#use_discovery').evaluate((el: HTMLInputElement) => el.click());
    await page.evaluate(() => { (document.getElementById('result') as HTMLTextAreaElement).value = ''; });
    const out = await feedDevice(page, DEVICE);
    expect(out.result).toBe('');
    expect(out.discoverEvents).toBe(1);
    expect(out.rowFound).toBe(true);
    const afterStatus = await page.evaluate(() => {
      (window as any).socket.logStatus('TC78 status line');
      return (document.getElementById('result') as HTMLTextAreaElement).value;
    });
    expect(afterStatus).toBe('');

    // Back on: status lines go through the panel's append path again.
    await page.locator('#use_discovery').evaluate((el: HTMLInputElement) => el.click());
    const resumed = await page.evaluate(() => {
      (window as any).socket.logStatus('TC78 status line');
      return (document.getElementById('result') as HTMLTextAreaElement).value;
    });
    expect(resumed).toBe('TC78 status line\n');
  });

  test('TC-78e: Clear empties #result and #rtsp', async ({ page }) => {
    await open(page);
    await feedDevice(page, DEVICE);
    await page.evaluate(() => { (document.getElementById('rtsp') as HTMLTextAreaElement).value = 'RTSP: OPTIONS\n'; });
    await expect(page.locator('#result')).not.toHaveValue('');
    await page.locator('#clear_discovery').click();
    await page.locator('#clear_rtsp').click();
    await expect(page.locator('#result')).toHaveValue('');
    await expect(page.locator('#rtsp')).toHaveValue('');

    // The append path's own accounting survives the clear.
    const out = await feedDevice(page, { ...DEVICE, chIP: '192.0.2.79' });
    expect(out.result.split('\n').filter((line) => line !== '')).toHaveLength(1);
  });
});
