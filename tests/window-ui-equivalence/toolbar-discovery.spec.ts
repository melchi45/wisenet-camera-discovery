// TC-1..TC-6 -- SRS FR-1 (Toolbar) and FR-2 (Discovery result panel).
import { readFileSync } from 'fs';
import { test, expect, Page } from '@playwright/test';
import { NEW_URL } from '../../playwright.config';
import { openPage, startDiscovery, expectState, toggleAutoDiscovery, resetServerSettings } from './support';

test.describe('FR-1 Toolbar', () => {
  test.beforeEach(async ({ page }) => { await openPage(page); });
  test.afterEach(async () => { await resetServerSettings(); });

  test('TC-1: #init/#disconnect disabled state flips', async ({ page }) => {
    await expectState(page, '#init', { disabled: false });
    await expectState(page, '#disconnect', { disabled: true });

    await page.locator('#init').click();
    await expectState(page, '#init', { disabled: true });
    await expectState(page, '#disconnect', { disabled: false });

    await page.locator('#disconnect').click();
    await expectState(page, '#init', { disabled: false });
    await expectState(page, '#disconnect', { disabled: true });
  });

  test('TC-2: #auto_discovery_toggle persists via /settings and round-trips on reload', async ({ page }) => {
    await expectState(page, '#auto_discovery_toggle', { checked: false });

    await toggleAutoDiscovery(page);
    await expectState(page, '#auto_discovery_toggle', { checked: true });
    await expectState(page, '#init', { disabled: true });

    await page.reload();
    await page.waitForTimeout(300);
    await expectState(page, '#auto_discovery_toggle', { checked: true });
    await expectState(page, '#init', { disabled: true });

    // Reset back to off so later tests get a clean #init. Waiting for each
    // POST matters: afterEach closes the context right away, which used to
    // cancel the page's save now and then and leave auto discovery ON on
    // the server -- every later startDiscovery() then timed out on a
    // disabled #init (TC-4..6 and FR-7 TC-15..18 on CI).
    await toggleAutoDiscovery(page);
  });

  test('TC-3: dark-mode switch flips data-theme + icon + label', async ({ page }) => {
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');

    await page.locator('#toggle').evaluate((el: HTMLInputElement) => el.click());

    await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
    await expectState(page, '.theme-icon em', { textContent: 'Light Mode' });
  });
});

test.describe('FR-2 Discovery result panel', () => {
  test.beforeEach(async ({ page }) => {
    await openPage(page);
    await startDiscovery(page);
  });

  test('TC-4: search + column sort', async ({ page }) => {
    await page.locator('#datatable_search').fill('nvr');
    await page.locator('#datatable_search').dispatchEvent('input');

    await expectState(page, '#datatable tbody', { textContent: 'MOCK-NVR-01127.0.0.2AA:BB:CC:00:00:029301http' });
    await expectState(page, '#datatable_info', { textContent: 'Showing 1 to 1 of 1 entries (filtered from 2 total entries)' });

    await page.locator('#datatable_search').fill('');
    await page.locator('#datatable_search').dispatchEvent('input');

    const header = '#datatable thead th:first-child';
    await page.locator(header).click();
    await expectState(page, '#datatable tbody', { textContent: 'MOCK-NVR-01127.0.0.2AA:BB:CC:00:00:029301httpMOCK-CAM-01127.0.0.1AA:BB:CC:00:00:019301http' });
    await page.locator(header).click();
    await expectState(page, '#datatable tbody', { textContent: 'MOCK-CAM-01127.0.0.1AA:BB:CC:00:00:019301httpMOCK-NVR-01127.0.0.2AA:BB:CC:00:00:029301http' });
  });

  test('TC-5: Star Topology view renders', async ({ page }) => {
    await page.selectOption('#discovery_view_type', 'topology');
    await page.waitForTimeout(300);

    // The grouping and search matrix is docs/star-topology/TC.md's job.
    await expect(page.locator('#datatable_topology .vis-network')).toBeVisible();

    await page.selectOption('#discovery_view_type', 'table');
  });

  test('TC-6: selecting a discovered row fills the connection card (docs/control-panel-data-binding.md §1)', async ({ page }) => {
    await page.locator('#datatable tbody tr').first().click();

    await expectState(page, '#hostname', { value: '127.0.0.1' });
    // SRS.md FR-4.10: outside the extension #port follows the page's own scheme,
    // not the device's advertised port.
    expect(await page.locator('#port').inputValue()).toBe('80');
    await expectState(page, '#https_radio', { checked: false });
    await expectState(page, '#http_radio', { checked: true });
    await expectState(page, '#use_native_tls_proxy_checkbox', { checked: false });
    await expectState(page, '#web', { disabled: false });
    await expectState(page, '#use_sunapi_client_checkbox', { checked: false });
  });
});

// FR-2.11 is src/shared-v2/-only, so this drives the new page alone.
test.describe('FR-2.11 Export CSV (new page only)', () => {
  async function exportCsv(page: Page): Promise<{ name: string; text: string }> {
    const waiting = page.waitForEvent('download');
    await page.locator('#discovery_export_csv').click();
    const download = await waiting;
    return { name: download.suggestedFilename(), text: readFileSync(await download.path(), 'utf8') };
  }

  test('TC-111: exports the visible rows, in the shown order, in both views', async ({ page }) => {
    await openPage(page);
    const button = page.locator('#discovery_export_csv');
    await expect(button).toBeDisabled();
    await startDiscovery(page);
    await expect(button).toBeEnabled();

    // Any device on the network picks its own name.
    await page.evaluate(() => window.dispatchEvent(new CustomEvent('discover', {
      detail: { data: { DeviceName: '=HYPERLINK("x"),정문', IPAddress: '10.0.0.9', MACAddress: 'AA:BB:CC:00:00:09', Port: 80, URL: '', Protocol: 'http' } },
    })));
    const header = '\uFEFFName,IP Address,MAC Address,Port,Http URL,Protocol';

    const all = await exportCsv(page);
    expect(all.name).toMatch(/^wisenet-discovery-\d{8}-\d{6}\.csv$/);
    const lines = all.text.split('\r\n');
    expect(lines[0]).toBe(header);
    expect(lines).toHaveLength(5); // header, three devices, final line end
    expect(all.text).toContain(`"'=HYPERLINK(""x""),정문",10.0.0.9,AA:BB:CC:00:00:09,80,,http\r\n`);
    const shown = await page.locator('#datatable tbody tr td:nth-child(2)').allTextContents();
    expect(lines.slice(1, 4).map((line) => line.match(/\d+\.\d+\.\d+\.\d+/)![0])).toEqual(shown);

    await page.locator('#datatable_search').fill('nvr');
    await page.locator('#discovery_view_type').selectOption('topology');
    const filtered = await exportCsv(page);
    expect(filtered.text.split('\r\n')).toHaveLength(3);
    expect(filtered.text).toContain('MOCK-NVR-01');

    // Phone width, with the topology-only Group by selector showing.
    await page.setViewportSize({ width: 390, height: 800 });
    const box = (await button.boundingBox())!;
    expect(box.x + box.width).toBeLessThanOrEqual(390);

    await page.locator('#datatable_search').fill('no such device');
    await expect(button).toBeDisabled();
  });
});

test.describe('FR-2.14 Installation report', () => {
  test('TC-119: saves the visible rows as a printable page', async ({ page, context }) => {
    await page.addInitScript(() => {
      localStorage.setItem('wisenet-saved-devices', JSON.stringify({ kind: 'wisenet-saved-devices', version: 1, devices: [
        { name: 'GATE', ip: '10.0.0.8', mac: '', port: '80', url: '', protocol: 'http', site: 'North', note: 'Pole <b>3</b>' },
      ] }));
    });
    await openPage(page);
    const button = page.locator('#discovery_report');
    await page.evaluate(() => window.dispatchEvent(new CustomEvent('discover', {
      detail: { data: { DeviceName: '<img src=x>정문', IPAddress: '192.168.1.100', MACAddress: 'AA:BB:CC:00:00:09', Port: 443, URL: '', Protocol: 'https' } },
    })));

    const save = async (): Promise<{ name: string; report: Page }> => {
      const waiting = page.waitForEvent('download');
      await button.click();
      const download = await waiting;
      const report = await context.newPage();
      await report.setContent(readFileSync(await download.path(), 'utf8'));
      return { name: download.suggestedFilename(), report };
    };

    const { name, report } = await save();
    expect(name).toMatch(/^wisenet-report-\d{8}-\d{6}\.html$/);
    await expect(report.locator('h1')).toHaveText('Installation report');
    const rows = report.locator('tbody tr');
    await expect(rows).toHaveCount(2);
    await expect(report.locator('img, b')).toHaveCount(0);
    const found = rows.filter({ hasText: '192.168.1.100' });
    await expect(found.locator('td').nth(1)).toHaveText('<img src=x>정문');
    await expect(found.locator('td').nth(9)).toHaveText('Default IP');
    const saved = rows.filter({ hasText: '10.0.0.8' });
    await expect(saved.locator('td').nth(8)).toHaveText('North');
    await expect(saved.locator('td').nth(9)).toHaveText('Not found');
    await expect(saved.locator('td').nth(10)).toHaveText('Pole <b>3</b>');
    await expect(report.locator('.attention')).toHaveText('Needs attention: 2');

    await page.locator('#datatable_search').fill('north');
    const filtered = await save();
    await expect(filtered.report.locator('tbody tr')).toHaveCount(1);

    await page.locator('#datatable_search').fill('no such device');
    await expect(button).toBeDisabled();

    await page.setViewportSize({ width: 390, height: 800 });
    const box = (await button.boundingBox())!;
    expect(box.x + box.width).toBeLessThanOrEqual(390);
  });
});

test.describe('FR-2.12 Discovery list checks (new page only)', () => {
  test('TC-112: new, conflicting, default-IP and missing devices are marked', async ({ page }) => {
    await page.addInitScript(() => {
      localStorage.setItem('wisenet-discovery-devices', JSON.stringify([
        { name: 'KNOWN', ip: '10.0.0.1', mac: 'AA:BB:CC:00:00:11' },
        { name: 'GONE', ip: '10.0.0.2', mac: 'AA:BB:CC:00:00:12' },
      ]));
    });
    await page.clock.install();
    await page.goto(NEW_URL);
    const discover = (name: string, ip: string, mac: string) => page.evaluate((data) => {
      window.dispatchEvent(new CustomEvent('discover', { detail: { data } }));
    }, { DeviceName: name, IPAddress: ip, MACAddress: mac, Port: 80, URL: '', Protocol: 'http' });
    const row = (ip: string) => page.locator('#datatable tbody tr', { hasText: ip });

    await discover('KNOWN', '10.0.0.1', 'AA:BB:CC:00:00:11');
    await discover('ADDED', '10.0.0.3', 'AA:BB:CC:00:00:13');
    await discover('FRESH', '192.168.1.100', 'AA:BB:CC:00:00:14');
    await expect(row('10.0.0.1').locator('.discovery-flag')).toHaveCount(0);
    await expect(row('10.0.0.3').locator('.discovery-flag-new')).toHaveCount(1);
    await expect(row('192.168.1.100').locator('.discovery-flag-default-ip')).toHaveCount(1);

    // A second MAC on a listed IP: flagged in place, the selection stays.
    await row('10.0.0.1').click();
    await discover('TWIN', '10.0.0.1', 'AA:BB:CC:00:00:15');
    await expect(row('10.0.0.1').locator('.discovery-flag-conflict')).toHaveAttribute('title', /AA:BB:CC:00:00:15 \(TWIN\)/);
    await expect(row('10.0.0.1')).toHaveClass(/selected/);
    await expect(row('10.0.0.1').locator('td').first()).toHaveText('KNOWN');

    // Missing devices only after the round had time to finish.
    const missing = page.locator('#discovery_missing');
    await expect(missing).toBeHidden();
    await page.clock.runFor(11000);
    await expect(missing).toHaveText('Not answering since last time (1): GONE (10.0.0.2)');
    const stored = await page.evaluate(() => localStorage.getItem('wisenet-discovery-devices'));
    expect(stored).toContain('ADDED');
    expect(stored).not.toContain('GONE');
    await discover('GONE', '10.0.0.2', 'AA:BB:CC:00:00:12');
    await expect(missing).toBeHidden();
  });
});

test.describe('FR-2.3 Star Topology clicks (new page only)', () => {
  test('TC-115: clicking a device node selects the device', async ({ page }) => {
    await page.goto(NEW_URL);
    await page.evaluate(() => {
      window.dispatchEvent(new CustomEvent('discover', {
        detail: { data: { DeviceName: 'NODE', IPAddress: '10.1.2.3', MACAddress: 'AA:BB:CC:00:00:21', Port: 80, URL: '', Protocol: 'http' } },
      }));
    });
    await page.selectOption('#discovery_view_type', 'topology');
    const canvas = page.locator('#datatable_topology canvas');
    await expect(canvas).toBeVisible();
    await page.waitForTimeout(1500); // the layout settles, then a 300 ms fit animation
    // The canvas has no elements to locate: find the device node by its fill
    // color (hub nodes are darker, TOPOLOGY_GROUP_COLORS[0]).
    const spot = await canvas.evaluate((el: HTMLCanvasElement) => {
      const { data, width, height } = el.getContext('2d')!.getImageData(0, 0, el.width, el.height);
      let n = 0, sx = 0, sy = 0;
      for (let y = 0; y < height; y++) {
        for (let x = 0; x < width; x++) {
          const i = (y * width + x) * 4;
          if (data[i] === 0xf0 && data[i + 1] === 0xa3 && data[i + 2] === 0xa3) { n++; sx += x; sy += y; }
        }
      }
      return { n, x: (sx / n) * (el.clientWidth / width), y: (sy / n) * (el.clientHeight / height) };
    });
    expect(spot.n).toBeGreaterThan(20);
    await canvas.click({ position: { x: spot.x, y: spot.y } });
    await expect(page.locator('#hostname')).toHaveValue('10.1.2.3');
  });
});

test.describe('FR-2.12/FR-2.13 Other subnet and saved devices (new page only)', () => {
  const discover = (page: Page, data: object) => page.evaluate((detail) => {
    window.dispatchEvent(new CustomEvent('discover', { detail: { data: { Port: 80, URL: '', Protocol: 'http', ...detail } } }));
  }, data);
  const row = (page: Page, text: string) => page.locator('#datatable tbody tr', { hasText: text });

  test('TC-116: a device outside the PC\'s subnets is marked, through the /discover socket too', async ({ page }) => {
    await page.goto(NEW_URL);
    await page.evaluate(() => (window as any).socket.onDevice({
      chDeviceName: 'FAR', chIP: '10.9.9.9', chMac: 'AA:BB:CC:00:00:31', httpType: 0, nHttpPort: 80, outsideSubnet: true,
    }));
    await expect(row(page, '10.9.9.9').locator('.discovery-flag-outside')).toHaveAttribute('data-label', 'Other subnet');
    await discover(page, { DeviceName: 'NEAR', IPAddress: '10.9.9.8', MACAddress: 'AA:BB:CC:00:00:32' });
    await expect(row(page, '10.9.9.8').locator('.discovery-flag')).toHaveCount(0);
  });

  test('TC-122: a device without a password is marked, and the report lists what the device told', async ({ page }) => {
    await page.goto(NEW_URL);
    const answer = (over: object) => page.evaluate((data) => (window as any).socket.onDevice(data), {
      chDeviceName: 'FRESH', chIP: '10.9.9.7', chMac: 'AA:BB:CC:00:00:33', url: 'http://10.9.9.7', nPort: 80, nHttpPort: 80, nHttpsPort: 443, ...over,
    });
    const badge = row(page, '10.9.9.7').locator('.discovery-flag-no-password');
    await answer({ httpType: 0, noPassword: 1 });
    await expect(badge).toHaveAttribute('data-label', 'No password');
    // A base reply tells nothing about it, so the warning stays.
    await answer({});
    await expect(badge).toHaveCount(1);
    // Another device that only sends base replies: nothing is claimed.
    await answer({ chDeviceName: 'SILENT', chIP: '10.9.9.6', chMac: 'AA:BB:CC:00:00:34', url: 'http://10.9.9.6' });

    const save = async (): Promise<string> => {
      const waiting = page.waitForEvent('download');
      await page.locator('#discovery_report').click();
      return readFileSync(await (await waiting).path(), 'utf8');
    };
    const report = await save();
    expect(report).toContain('<td class="issue">No password, Unencrypted web access (HTTP)</td>');
    expect(report).toContain('Needs attention: 1');
    expect(report).toContain('not that the device is secure');

    await answer({ httpType: 1, noPassword: 0 });
    await expect(badge).toHaveCount(0);
    expect(await save()).not.toContain('class="issue"');
  });

  test('TC-117: save with a site, filter, keep after reload, follow the device, export and import', async ({ page }) => {
    await page.goto(NEW_URL);
    await expect(page.locator('#discovery_site_wrap')).toBeHidden();
    await discover(page, { DeviceName: 'LOBBY', IPAddress: '10.0.0.1', MACAddress: 'AA:BB:CC:00:00:41' });
    await discover(page, { DeviceName: 'OTHER', IPAddress: '10.0.0.2', MACAddress: 'AA:BB:CC:00:00:42' });
    await row(page, 'LOBBY').locator('.row-save').click();
    await expect(page.locator('#saved_device_ip')).toHaveValue('10.0.0.1');
    await expect(row(page, 'LOBBY')).not.toHaveClass(/selected/);
    await page.locator('#saved_device_site').fill('HQ');
    await page.locator('#saved_device_note').fill('east door');
    await page.locator('#saved_device_save').click();
    await expect(page.locator('#saved_device_modal')).toBeHidden();
    await expect(row(page, 'LOBBY').locator('.discovery-flag-site')).toHaveAttribute('data-label', 'HQ');

    // By hand, for a device discovery can't reach.
    await page.locator('#discovery_add_device').click();
    await page.locator('#saved_device_ip').fill('300.1.1.1');
    await page.locator('#saved_device_save').click();
    await expect(page.locator('#saved_device_message')).toHaveText('Enter a valid IP address');
    await page.locator('#saved_device_ip').fill('10.8.0.1');
    await page.locator('#saved_device_name').fill('REMOTE');
    await page.keyboard.press('Enter');
    await expect(row(page, 'REMOTE').locator('.discovery-flag-not-found')).toHaveCount(1);

    await page.locator('#discovery_site').selectOption('site:HQ');
    await expect(page.locator('#datatable tbody tr')).toHaveCount(1);
    await page.locator('#discovery_site').selectOption('saved');
    await expect(page.locator('#datatable tbody tr')).toHaveCount(2);
    await page.locator('#datatable_search').fill('east door');
    await expect(page.locator('#datatable tbody tr')).toHaveCount(1);

    await page.reload();
    await expect(page.locator('#datatable tbody tr')).toHaveCount(2);
    // It answers from a new address: one row, no longer "Not found".
    await discover(page, { DeviceName: 'LOBBY', IPAddress: '10.0.0.77', MACAddress: 'AA:BB:CC:00:00:41' });
    await expect(row(page, 'LOBBY')).toHaveCount(1);
    await expect(row(page, 'LOBBY').locator('td').nth(1)).toHaveText('10.0.0.77');
    await expect(row(page, 'LOBBY').locator('.discovery-flag-not-found')).toHaveCount(0);
    await expect(row(page, 'LOBBY').locator('.discovery-flag-site')).toHaveCount(1);

    await page.locator('#discovery_add_device').click();
    const waiting = page.waitForEvent('download');
    await page.locator('#saved_device_export').click();
    const file = await (await waiting).path();
    await page.keyboard.press('Escape');
    await row(page, 'REMOTE').locator('.row-save').click();
    await page.locator('#saved_device_remove').click();
    await expect(row(page, 'REMOTE')).toHaveCount(0);
    await page.locator('#discovery_add_device').click();
    await page.locator('#saved_device_file').setInputFiles({ name: 'x.json', mimeType: 'application/json', buffer: Buffer.from('{}') });
    await expect(page.locator('#saved_device_message')).toHaveText('This file is not a saved device list');
    await page.locator('#saved_device_file').setInputFiles({ name: 'devices.json', mimeType: 'application/json', buffer: readFileSync(file) });
    await expect(page.locator('#saved_device_message')).toHaveText('2 devices imported');
    await expect(row(page, 'REMOTE')).toHaveCount(1);
  });
});
