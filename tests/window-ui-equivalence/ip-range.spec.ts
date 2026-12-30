// docs/window-ui/TC.md TC-135 (FR-2.20): the page as an extension, with a stand-in
// `chrome` whose native host answers for a few addresses.

import { test, expect } from '@playwright/test';
import { openPage } from './support';

test('TC-135: search of an IP range; only chosen devices are added', async ({ page }) => {
  await page.addInitScript(() => {
    const w = window as any;
    w.requests = [];
    w.openPorts = 0;
    const event = () => ({ addListener() {}, removeListener() {} });
    const area = { get: (_keys: unknown, done?: (items: object) => void) => (done ? done({}) : Promise.resolve({})), set: (_items: unknown, done?: () => void) => (done ? done() : Promise.resolve()) };
    w.chrome = {
      storage: { local: area, sync: area, onChanged: event() },
      runtime: {
        id: 'test', onMessage: event(), onConnect: event(), sendMessage: (_message: unknown, done?: (reply: unknown) => void) => done?.({}),
        getURL: (name: string) => name, getManifest: () => ({ version: '0' }),
        connect: () => ({ onMessage: event(), onDisconnect: event(), postMessage() {}, disconnect() {} }),
        connectNative: () => {
          let listener: (message: unknown) => void = () => {};
          w.openPorts++;
          return {
            onMessage: { addListener: (fn: typeof listener) => { listener = fn; } }, onDisconnect: event(), disconnect() { w.openPorts--; },
            postMessage(m: any) {
              if (m.command === 'tcpProbe') {
                if (w.silent) return;
                const isOpen = (port: number) => (m.host === '192.168.5.11' && port === 80) || (m.host === '192.168.5.12' && port === 443) || (m.host === '192.168.5.13' && port === 80);
                setTimeout(() => listener({ type: 'tcpProbeResult', requestId: m.requestId, ports: m.ports.map((port: number) => ({ port, state: isOpen(port) ? 'open' : 'noAnswer' })) }), 2);
              } else if (m.command === 'httpRequest') {
                w.requests.push(m);
                const realm = m.url.includes('.13:') ? null : m.url.includes('.11:') ? 'Cam <b>1' : 'Cam 2';
                setTimeout(() => listener({ type: 'httpResponse', requestId: m.requestId, status: realm === null ? 404 : 401, headers: realm === null ? {} : { 'www-authenticate': `Digest realm="${realm}", nonce="1"` }, body: '' }), 2);
              }
            },
          };
        },
      },
    };
  });
  await openPage(page);
  const before = await page.evaluate(() => (window as any).openPorts);
  const message = page.locator('#ip_range_message');
  const rows = page.locator('#ip_range_results tbody tr');
  await page.getByRole('button', { name: 'Search IP range' }).click();
  await expect(page.locator('#ip_range_results')).toBeHidden();
  await page.locator('#ip_range_first').fill('192.168.5.1');
  await page.locator('#ip_range_last').fill('192.168.4.1');
  await page.locator('#ip_range_start').click();
  await expect(message).toHaveText('Enter a range of at most 65536 private IP addresses, the lower one first');

  await page.locator('#ip_range_last').fill('192.168.5.40');
  await page.locator('#ip_range_start').click();
  await expect(message).toHaveText('Possible cameras found: 2. Already in the list: 0.');
  await expect(rows).toHaveText(['192.168.5.11httpCam <b>1', '192.168.5.12httpsCam 2']);
  // No account is sent, and the process is gone.
  expect(await page.evaluate(() => (window as any).requests.every((m: any) => m.username === undefined && m.password === undefined))).toBe(true);
  expect(await page.evaluate(() => (window as any).openPorts)).toBe(before);
  const add = page.locator('#ip_range_add');
  await expect(add).toBeDisabled(); // nothing is chosen by itself
  if (process.env.SHOT) { await rows.nth(1).getByRole('checkbox').check(); await page.screenshot({ path: process.env.SHOT }); await rows.nth(1).getByRole('checkbox').uncheck(); }
  await rows.nth(1).getByRole('checkbox').check();
  await add.click();
  await expect(page.locator('#ip_range_modal')).toBeHidden();
  await expect(page.locator('#datatable tbody')).toContainText('192.168.5.12');
  await expect(page.locator('#datatable tbody')).not.toContainText('192.168.5.11');
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem('wisenet-saved-devices')!).devices.map((d: any) => [d.ip, d.port, d.protocol]))).toEqual([['192.168.5.12', '443', 'https']]);

  // The range is kept; a listed device is only counted.
  await page.reload();
  await page.getByRole('button', { name: 'Search IP range' }).click();
  await expect(page.locator('#ip_range_last')).toHaveValue('192.168.5.40');
  await page.locator('#ip_range_start').click();
  await expect(message).toHaveText('Possible cameras found: 1. Already in the list: 1.');

  // Stop, and closing the dialog, end the process.
  for (const end of ['stop', 'close']) {
    await page.evaluate(() => { (window as any).silent = true; });
    await page.locator('#ip_range_start').click();
    await expect(message).toHaveText('0 of 40 addresses asked');
    if (end === 'stop') {
      await page.locator('#ip_range_stop').click();
      await expect(message).toHaveText('Stopped');
      await expect(page.locator('#ip_range_start')).toBeEnabled();
    } else await page.keyboard.press('Escape');
    expect(await page.evaluate(() => (window as any).openPorts)).toBe(before);
  }
});
