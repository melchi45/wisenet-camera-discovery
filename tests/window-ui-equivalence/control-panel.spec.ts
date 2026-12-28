// docs/window-ui/TC.md TC-79 -- FR-4.12 Control panel layout (src/shared-v2/
// modules/connectionPanel.ts): connection card, device summary, Control
// tabs, discovery row actions and recent devices. New-page only (NEW_URL).

import { readFileSync } from 'fs';
import { test, expect, type Page } from '@playwright/test';
import { NEW_URL, MOCK_SUNAPI_PORT } from '../../playwright.config';

async function open(page: Page): Promise<void> {
  await page.goto(NEW_URL, { timeout: 60000 });
  await page.waitForTimeout(200);
}

/** Outside the extension, selecting a row locks the port to 80 (FR-4.10).
 *  Sends those port-80 SUNAPI requests to the mock server instead. */
async function routePort80ToMock(page: Page): Promise<void> {
  await page.route(/^http:\/\/127\.0\.0\.[12]\/stw-cgi\//, async (route) => {
    const url = new URL(route.request().url());
    url.host = `127.0.0.1:${MOCK_SUNAPI_PORT}`;
    const response = await route.fetch({ url: url.toString() });
    await route.fulfill({ response });
  });
}

async function discover(page: Page): Promise<void> {
  await page.locator('#init').click();
  await expect(page.locator('#datatable tbody tr')).toHaveCount(2);
}

/** Select the first row, point it at the mock server, fill the password. */
async function prepareFirstDevice(page: Page): Promise<void> {
  await discover(page);
  await page.locator('#datatable tbody tr').first().locator('td').first().click();
  await page.locator('#port').fill(String(MOCK_SUNAPI_PORT));
  await page.locator('#port').dispatchEvent('change');
  await page.locator('#password').fill('admin1234');
  await page.locator('#password').dispatchEvent('change');
}

const statusText = (page: Page) => page.locator('#connection_status_text');

test.describe('FR-4.12 Control panel layout', () => {
  test('TC-79a: connection card holds the connection fields; Video tab shown, other tabs hidden', async ({ page }) => {
    await open(page);
    const inCard = await page.evaluate(() => ['hostname', 'port', 'http_type_toggle', 'username', 'password', 'use_native_tls_proxy_checkbox', 'camera_connect', 'camera_disconnect']
      .every((id) => document.getElementById(id)!.closest('#device.connect-card') !== null));
    expect(inCard).toBe(true);
    await expect(statusText(page)).toHaveText('Not connected');
    await expect(page.locator('#camera_disconnect')).toBeDisabled();
    await expect(page.locator('#device_summary')).toBeHidden();
    await expect(page.locator('#control_tab_video_button')).toHaveAttribute('aria-selected', 'true');
    await expect(page.locator('#play_button')).toBeVisible();
    await expect(page.locator('#channel')).toBeVisible();
    for (const id of ['audio', 'backup_control', 'sunapi_toggle', 'renderer_type']) {
      await expect(page.locator(`#${id}`)).toBeHidden();
    }
    await expect(page.locator('#player_list_label')).toHaveText('Player List: ');
  });

  test('TC-79b: tabs switch by click and arrow keys, and the last tab is remembered', async ({ page }) => {
    await open(page);
    await page.locator('#control_tab_audio_button').click();
    await expect(page.locator('#audio')).toBeVisible();
    await expect(page.locator('#play_button')).toBeHidden();
    await page.keyboard.press('ArrowRight');
    await expect(page.locator('#control_tab_tools_button')).toHaveAttribute('aria-selected', 'true');
    await expect(page.locator('#control_tab_tools_button')).toBeFocused();
    await expect(page.locator('#backup_control')).toBeVisible();
    await page.keyboard.press('End');
    await expect(page.locator('#sunapi_toggle')).toBeVisible();
    await expect(page.locator('#renderer_type')).toBeVisible();
    await page.reload();
    await expect(page.locator('#control_tab_advanced_button')).toHaveAttribute('aria-selected', 'true');
    await expect(page.locator('#sunapi_toggle')).toBeVisible();
  });

  test('TC-79c: Connect runs SUNAPI On and shows the device summary; Disconnect turns it Off', async ({ page }) => {
    await open(page);
    await prepareFirstDevice(page);
    await page.locator('#camera_connect').click();
    await expect(statusText(page)).toHaveText('Connected · TNM-C2712TDR · FW 3.09.99_20260828', { timeout: 15000 });
    await expect(page.locator('#connection_status')).toHaveAttribute('data-phase', 'connected');
    await expect(page.locator('#use_sunapi_client_checkbox')).toBeChecked();
    await expect(page.locator('#device_summary')).toBeVisible();
    const summary = await page.locator('#device_summary_list').innerText();
    expect(summary).toContain('TNM-C2712TDR');
    expect(summary).toContain('ZV0970GW90018CD');
    expect(summary).toContain('00:09:18:EC:07:F0');
    expect(summary).toContain(`http://127.0.0.1:${MOCK_SUNAPI_PORT}`);
    await expect(page.locator('#device_capabilities')).toContainText('SIP call');
    await expect(page.locator('#camera_disconnect')).toBeEnabled();

    // FR-2.14: the installation report has the connected device's details.
    await page.evaluate(() => window.dispatchEvent(new CustomEvent('discover', {
      detail: { data: { DeviceName: 'CONNECTED', IPAddress: '10.0.0.5', MACAddress: '00:09:18:EC:07:F0', Port: 80, URL: '', Protocol: 'http' } },
    })));
    const download = page.waitForEvent('download');
    await page.locator('#discovery_report').click();
    const report = readFileSync(await (await download).path(), 'utf8');
    expect(report).toContain('<td>TNM-C2712TDR</td><td>3.09.99_20260828</td><td>ZV0970GW90018CD</td>');

    await page.locator('#camera_disconnect').click();
    await expect(statusText(page)).toHaveText('Not connected');
    await expect(page.locator('#use_sunapi_client_checkbox')).not.toBeChecked();
    await expect(page.locator('#device_summary')).toBeHidden();
  });

  test('TC-79d: a failed connection says why and what to do', async ({ page }) => {
    await open(page);
    await prepareFirstDevice(page);
    await page.locator('#port').fill('1');
    await page.locator('#port').dispatchEvent('change');
    await page.locator('#camera_connect').click();
    await expect(statusText(page)).toHaveText('Camera not reachable', { timeout: 15000 });
    await expect(page.locator('#connection_status')).toHaveAttribute('data-phase', 'failed');
    await expect(page.locator('#connection_hint')).toContainText("Can't reach http://127.0.0.1:1.");
    await expect(page.locator('#use_sunapi_client_checkbox')).not.toBeChecked();
    await expect(page.locator('#device_summary')).toBeHidden();
  });

  test('TC-79e: 401 is reported as an authentication failure', async ({ page }) => {
    await open(page);
    await page.route('**/stw-cgi/attributes.cgi**', (route) => route.fulfill({ status: 401, body: '' }));
    await prepareFirstDevice(page);
    await page.locator('#camera_connect').click();
    await expect(statusText(page)).toHaveText('Authentication failed (401)', { timeout: 15000 });
    await expect(page.locator('#connection_hint')).toHaveText('Check the user name and password.');
  });

  test('TC-79f: recent devices are remembered without credentials and reconnect on click', async ({ page }) => {
    await open(page);
    await expect(page.locator('#recent_devices')).toBeHidden();
    await prepareFirstDevice(page);
    await page.locator('#camera_connect').click();
    await expect(statusText(page)).toContainText('Connected', { timeout: 15000 });
    const chip = page.locator('#recent_devices .recent-device');
    await expect(chip).toHaveCount(1);
    await expect(chip).toHaveText('TNM-C2712TDR · 127.0.0.1');
    const stored = await page.evaluate(() => localStorage.getItem('wisenet-recent-devices') ?? '');
    expect(JSON.parse(stored)).toEqual([{ name: 'TNM-C2712TDR', ip: '127.0.0.1', port: String(MOCK_SUNAPI_PORT), protocol: 'http' }]);
    expect(stored).not.toContain('admin');

    await page.reload();
    await page.waitForTimeout(200);
    await page.locator('#password').fill('admin1234');
    await page.locator('#password').dispatchEvent('change');
    // Outside the extension the chip, like a row, gets FR-4.10's locked port 80.
    await routePort80ToMock(page);
    await page.locator('#recent_devices .recent-device').click();
    await expect(page.locator('#hostname')).toHaveValue('127.0.0.1');
    await expect(statusText(page)).toContainText('Connected', { timeout: 15000 });
  });

  test('TC-79g: row Connect / double-click connect; row web button opens the device page; row text unchanged', async ({ page }) => {
    await open(page);
    await routePort80ToMock(page);
    await page.evaluate(() => {
      (window as any).__opened = [];
      window.open = ((url: string) => { (window as any).__opened.push(url); return null; }) as any;
    });
    await discover(page);
    const firstRow = page.locator('#datatable tbody tr').first();
    expect(await firstRow.evaluate((tr) => tr.textContent)).toBe('MOCK-CAM-01127.0.0.1AA:BB:CC:00:00:019301http');

    await firstRow.locator('.row-web').click();
    expect(await page.evaluate(() => (window as any).__opened)).toEqual(['http://127.0.0.1:9301/']);
    await expect(firstRow).not.toHaveClass(/selected/);

    await page.locator('#password').fill('admin1234');
    await page.locator('#password').dispatchEvent('change');
    await firstRow.locator('.row-connect').click();
    await expect(firstRow).toHaveClass(/selected/);
    await expect(page.locator('#hostname')).toHaveValue('127.0.0.1');
    await expect(statusText(page)).toContainText('Connected', { timeout: 15000 });

    await page.locator('#camera_disconnect').click();
    await expect(statusText(page)).toHaveText('Not connected');
    await firstRow.locator('td').nth(1).dblclick();
    await expect(firstRow).toHaveClass(/selected/);
    await expect(statusText(page)).toContainText('Connected', { timeout: 15000 });
  });

  test('TC-79h: Hide list collapses the discovery table but keeps recent devices', async ({ page }) => {
    await open(page);
    await page.evaluate(() => localStorage.setItem('wisenet-recent-devices', JSON.stringify([{ name: 'X', ip: '192.0.2.1', port: '80', protocol: 'http' }])));
    await page.reload();
    await discover(page);
    await page.locator('#discovery_collapse').click();
    await expect(page.locator('#discovery_body')).toBeHidden();
    await expect(page.locator('#discovery_collapse')).toHaveAttribute('aria-expanded', 'false');
    await expect(page.locator('#recent_devices')).toBeVisible();
    await page.locator('#discovery_collapse').click();
    await expect(page.locator('#datatable')).toBeVisible();
  });

  test('TC-79i: the stream indicator follows the selected player (subscribed through playerEventHub)', async ({ page }) => {
    await open(page);
    const fireState = (name: string) => page.evaluate((n) => {
      const el = document.getElementById('rtsp-over-websocket1')!;
      const readyState = (window as any).RTSPOverWebSocketPlayState[n];
      el.dispatchEvent(new CustomEvent('statechange', { detail: { elementId: el.id, readyState, error: 0 } }));
    }, name);
    await expect(page.locator('#stream_status')).toBeHidden();
    await fireState('PLAYING');
    await expect(page.locator('#stream_status')).toHaveText('● Live');
    await fireState('PAUSED');
    await expect(page.locator('#stream_status')).toHaveText('Paused');
    await fireState('STOPPED');
    await expect(page.locator('#stream_status')).toBeHidden();
  });

  test('TC-79j: connection card is a label-above grid form; Connect sits right of Disconnect on the status row', async ({ page }) => {
    await page.setViewportSize({ width: 1600, height: 1000 });
    await open(page);
    const box = async (sel: string) => (await page.locator(sel).boundingBox())!;
    // Labels sit above their inputs, left-aligned with them.
    for (const id of ['hostname', 'port', 'username', 'password']) {
      const label = await box(`label[for="${id}"]`);
      const input = await box(`#${id}`);
      expect(label.y + label.height).toBeLessThanOrEqual(input.y + 1);
      expect(Math.abs(label.x - input.x)).toBeLessThanOrEqual(2);
    }
    await expect(page.locator('label[for="hostname"]')).toHaveText('Hostname / IP');
    // The host field takes the free width (no longer a size=16 box).
    const card = await box('#device');
    const host = await box('#hostname');
    expect(host.width).toBeGreaterThan(card.width * 0.25);
    expect(host.width).toBeGreaterThan((await box('#port')).width * 2);
    // User and Password share one row and the same width.
    const user = await box('#username');
    const pw = await box('#password');
    expect(Math.abs(user.y - pw.y)).toBeLessThanOrEqual(1);
    expect(Math.abs(user.width - pw.width)).toBeLessThanOrEqual(2);
    // Footer: status on the left, Disconnect then Connect on the right, one row.
    const status = await box('#connection_status');
    const disconnect = await box('#camera_disconnect');
    const connect = await box('#camera_connect');
    expect(connect.x).toBeGreaterThan(disconnect.x);
    expect(disconnect.x).toBeGreaterThan(status.x);
    expect(Math.abs((status.y + status.height / 2) - (connect.y + connect.height / 2))).toBeLessThanOrEqual(2);
    expect(connect.x + connect.width).toBeGreaterThan(card.x + card.width - 4);
  });

  test('TC-79l: an https:// connection that never completes offers to open the camera for its certificate', async ({ page, context }) => {
    await open(page);
    await prepareFirstDevice(page);
    // An http:// page locks the HTTP/HTTPS switch (FR-4.10); set the radio
    // directly, as a GitHub Pages (https://) page would have it.
    await page.locator('#port').fill('1');
    await page.locator('#port').dispatchEvent('change');
    await page.evaluate(() => {
      (document.getElementById('http_radio') as HTMLInputElement).checked = false;
      (document.getElementById('https_radio') as HTMLInputElement).checked = true;
    });
    const button = page.locator('#camera_accept_certificate');
    await expect(button).toBeHidden();
    await page.locator('#camera_connect').click();
    await expect(statusText(page)).toHaveText('Camera not reachable', { timeout: 15000 });
    await expect(page.locator('#connection_hint')).toContainText('accept the certificate');
    await expect(button).toBeVisible();
    await expect(button).toHaveText('Open camera to accept certificate');
    // The legacy error popup (FR-13) opens on the same failure; close it first, as a user would.
    await page.locator('#myModal .close-popup').first().click();
    await expect(page.locator('#myModal')).toBeHidden();

    await context.route('https://127.0.0.1:1/**', (route) => route.fulfill({ status: 200, contentType: 'text/html', body: '<p>camera</p>' }));
    const [tab] = await Promise.all([context.waitForEvent('page'), button.click()]);
    await tab.waitForURL('https://127.0.0.1:1/');
    await tab.close();

    // The next attempt hides it again until it fails the same way.
    await page.evaluate(() => {
      (document.getElementById('https_radio') as HTMLInputElement).checked = false;
      (document.getElementById('http_radio') as HTMLInputElement).checked = true;
    });
    await page.locator('#camera_connect').click();
    await expect(page.locator('#connection_hint')).toContainText("Can't reach http://127.0.0.1:1.", { timeout: 15000 });
    await expect(button).toBeHidden();
  });

  test('TC-79m: the Settings dashboard opens a typed camera address over https:// for its certificate', async ({ page, context }) => {
    await open(page);
    await page.locator('#hostname').fill('192.0.2.5');
    await page.locator('#settings_button').click();
    const section = page.locator('#settings_form #settings_camera_certificate');
    await expect(section).toBeVisible();
    const address = section.locator('#settings_camera_certificate_address');
    const openButton = section.locator('#settings_camera_certificate_open');
    // Refilled from the Connection card; an http:// port is not carried over.
    await expect(address).toHaveValue('192.0.2.5');

    await address.fill('');
    await expect(openButton).toBeDisabled();
    await address.fill('not a host');
    await expect(openButton).toBeDisabled();

    await address.fill('http://192.0.2.5:8443/stw-cgi/attributes.cgi');
    await expect(openButton).toBeEnabled();
    await context.route('https://192.0.2.5:8443/**', (route) => route.fulfill({ status: 200, contentType: 'text/html', body: '<p>camera</p>' }));
    const [tab] = await Promise.all([context.waitForEvent('page'), openButton.click()]);
    await tab.waitForURL('https://192.0.2.5:8443/');
    await tab.close();
  });

  test('TC-79k: Connect with an empty password asks for it without a red failure', async ({ page }) => {
    await open(page);
    await prepareFirstDevice(page);
    await page.locator('#password').fill('');
    await page.locator('#password').dispatchEvent('change');
    page.on('dialog', (d) => d.dismiss().catch(() => {}));
    await page.locator('#camera_connect').click();
    await expect(statusText(page)).toHaveText('Enter the password to connect');
    await expect(page.locator('#connection_status')).toHaveAttribute('data-phase', 'attention');
    await expect(page.locator('#connection_hint')).toBeHidden();
    await expect(page.locator('#password')).toHaveAttribute('aria-invalid', 'true');
    await page.locator('#password').pressSequentially('a');
    await expect(page.locator('#password')).not.toHaveAttribute('aria-invalid', 'true');
  });
});

// docs/window-ui/TC.md TC-89 -- FR-13.2 (DEVIATION, new page only): the
// Capture modal fits a full-size capture inside its box and the viewport.
// The legacy page keeps the image at its intrinsic size, wider than the
// 480 px box, so it spills past the close button.
test.describe('FR-13.2 Capture modal fits the image (new page only)', () => {
  for (const [w, h] of [[2592, 1944], [640, 360]]) {
    test(`TC-89: a ${w}x${h} capture stays inside the box and the viewport`, async ({ page }) => {
      await page.setViewportSize({ width: 1280, height: 720 });
      await open(page);
      await page.evaluate(async ([cw, ch]) => {
        const canvas = document.createElement('canvas');
        canvas.width = cw;
        canvas.height = ch;
        canvas.getContext('2d')!.fillRect(0, 0, cw, ch);
        const blob: Blob = await new Promise((r) => canvas.toBlob((b) => r(b!), 'image/png'));
        const img = document.getElementById('capture') as HTMLImageElement;
        const loaded = new Promise((r) => img.addEventListener('load', r, { once: true }));
        img.src = URL.createObjectURL(blob);
        (window as any).capture();
        await loaded;
      }, [w, h]);

      const r = await page.evaluate(() => {
        const box = document.querySelector('#myCapture .modal-content-popup')!.getBoundingClientRect();
        const img = document.getElementById('capture')!.getBoundingClientRect();
        const close = document.querySelector('#myCapture .close-popup')!.getBoundingClientRect();
        return { box, img, close, vw: innerWidth, vh: innerHeight };
      });
      // Inside the box (1 px rounding slack) ...
      expect(r.img.left).toBeGreaterThanOrEqual(r.box.left - 1);
      expect(r.img.right).toBeLessThanOrEqual(r.box.right + 1);
      expect(r.img.bottom).toBeLessThanOrEqual(r.box.bottom + 1);
      // ... below the close button, which stays inside the box ...
      expect(r.img.top).toBeGreaterThanOrEqual(r.close.bottom - 1);
      expect(r.close.right).toBeLessThanOrEqual(r.box.right + 1);
      // ... the whole box within the viewport ...
      expect(r.box.left).toBeGreaterThanOrEqual(0);
      expect(r.box.right).toBeLessThanOrEqual(r.vw);
      expect(r.box.bottom).toBeLessThanOrEqual(r.vh);
      // ... the box hugs the image (no wide empty margin) ...
      expect(r.box.width - r.img.width).toBeLessThan(30);
      // ... and the aspect ratio is kept (content box: minus 2*(5 px padding + 1 px border)).
      expect((r.img.width - 12) / (r.img.height - 12)).toBeCloseTo(w / h, 1);
    });
  }
});
