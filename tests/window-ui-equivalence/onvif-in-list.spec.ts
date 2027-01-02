// docs/window-ui/TC.md TC-136 (FR-2.19): cameras of other vendors in the discovery
// list. The page as an extension, with a stand-in `chrome`.

import { test, expect, type Page } from '@playwright/test';
import { openPage } from './support';

const OTHER = { name: 'Lobby <b>cam', model: 'OV-1', ip: '192.168.6.20', url: 'http://192.168.6.20:8081/' };
const tell = (page: Page, device: object) => page.evaluate((detail) => { window.dispatchEvent(new CustomEvent('onvif-discover', { detail })); }, { device });
const addCamera = (page: Page, ip: string) => page.evaluate((address) => {
  window.dispatchEvent(new CustomEvent('discover', { detail: { data: { DeviceName: 'XNV-1', IPAddress: address, MACAddress: '00:09:18:00:00:01', Port: '80', URL: `http://${address}/`, Protocol: 'http' } } }));
}, ip);

test('TC-136: a camera of another vendor is listed, and nothing signs in to it', async ({ page }) => {
  await page.addInitScript(() => {
    const w = window as any;
    w.asked = [];
    const event = () => ({ addListener() {}, removeListener() {} });
    const area = {
      get: (keys: any, done?: (items: object) => void) => { const items = keys && typeof keys === 'object' && 'onvifDiscovery' in keys ? { ...keys, onvifDiscovery: true } : {}; return done ? done(items) : Promise.resolve(items); },
      set: (_items: unknown, done?: () => void) => (done ? done() : Promise.resolve()),
    };
    w.chrome = {
      storage: { local: area, sync: area, onChanged: event() },
      runtime: {
        id: 'test', onMessage: event(), onConnect: event(), sendMessage: (_message: unknown, done?: (reply: unknown) => void) => done?.({}),
        getURL: (name: string) => name, getManifest: () => ({ version: '0' }),
        connect: () => ({ onMessage: event(), onDisconnect: event(), postMessage() {}, disconnect() {} }),
        connectNative: () => ({ onMessage: event(), onDisconnect: event(), postMessage(m: any) { w.asked.push(JSON.stringify(m)); }, disconnect() {} }),
      },
    };
    w.opened = [];
    w.open = (url: string) => { w.opened.push(url); return null; };
  });
  await openPage(page);
  const rows = page.locator('#datatable tbody tr');
  const other = page.locator('#datatable tr.row-onvif');
  const hostname = page.locator('#hostname');
  const before = await hostname.inputValue();

  // Alone in the list: nothing to check, show or tour.
  await tell(page, OTHER);
  await expect(other).toHaveCount(1);
  await expect(other.locator('td').nth(0)).toHaveText('Lobby <b>cam');
  await expect(other.locator('.discovery-flag')).toHaveAttribute('aria-label', 'ONVIF. Other ONVIF devices · OV-1');
  for (const id of ['discovery_check', 'discovery_tour', 'discovery_multi', 'discovery_report']) await expect(page.locator('#' + id)).toBeDisabled();
  await expect(page.locator('#discovery_export_csv')).toBeEnabled();

  // Its row connects to nothing by itself; it has its live video and its web page.
  await expect(other.locator('.row-action')).toHaveCount(2);
  await other.locator('.row-connect').click();
  await expect(page.locator('#onvif_live_title')).toHaveText('Lobby <b>cam (192.168.6.20)');
  await expect(page.locator('#onvif_live_streams')).toBeHidden();
  await page.keyboard.press('Escape');
  await other.locator('td').nth(1).click();
  await other.locator('td').nth(1).dblclick();
  await expect(other).not.toHaveClass(/selected/);
  await expect(hostname).toHaveValue(before);
  await other.locator('.row-web').click();
  expect(await page.evaluate(() => (window as any).opened)).toEqual([OTHER.url]);

  // Sorted and searched with the Wisenet cameras.
  await addCamera(page, '192.168.6.30');
  await addCamera(page, '192.168.6.10');
  await page.locator('#datatable thead th[data-column="1"]').click();
  const addresses = () => rows.locator('td:nth-child(2)').allTextContents();
  expect((await addresses()).sort()).toEqual(['192.168.6.10', '192.168.6.20', '192.168.6.30']);
  expect(['192.168.6.10,192.168.6.20,192.168.6.30', '192.168.6.30,192.168.6.20,192.168.6.10']).toContain((await addresses()).join());
  if (process.env.SHOT) await page.screenshot({ path: process.env.SHOT });
  await page.locator('#datatable_search').fill('onvif');
  await expect(rows).toHaveCount(1);
  await expect(page.locator('#discovery_check')).toBeDisabled();
  await page.locator('#datatable_search').fill('');

  // The same answer each minute keeps the selected camera.
  await rows.filter({ hasText: '192.168.6.30' }).locator('td').nth(1).click();
  await tell(page, OTHER);
  await expect(rows.filter({ hasText: '192.168.6.30' })).toHaveClass(/selected/);

  // Check devices has the Wisenet cameras only.
  await page.locator('#discovery_check').click();
  await expect(page.locator('#device_check_modal tbody tr')).toHaveCount(2);
  await expect(page.locator('#device_check_modal')).not.toContainText(OTHER.ip);
  await page.keyboard.press('Escape');
  expect(await page.evaluate((ip) => (window as any).asked.some((m: string) => m.includes(ip)), OTHER.ip)).toBe(false);

  // Star Topology draws it without an error; a Wisenet answer from its address replaces it.
  await page.locator('#discovery_view_type').selectOption('topology');
  await expect(page.locator('#datatable_topology canvas')).toBeVisible();
  await page.locator('#discovery_view_type').selectOption('table');
  await addCamera(page, OTHER.ip);
  await expect(other).toHaveCount(0);
  await expect(rows).toHaveCount(3);
  await expect(page.locator('#onvif_devices_status')).toHaveText('Other ONVIF devices · Devices found: 0');
});
