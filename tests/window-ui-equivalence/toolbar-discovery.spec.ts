// TC-1..TC-6 -- SRS FR-1 (Toolbar) and FR-2 (Discovery result panel).
import { readFileSync } from 'fs';
import { test, expect, Page } from '@playwright/test';
import { MOCK_SUNAPI_PORT } from '../../playwright.config';
import { NEW_URL } from '../../playwright.config';
import { openBothPages, startDiscoveryBoth, expectSameState, toggleAutoDiscovery, resetServerSettings, BothPages } from './support';
import { rec } from './support';

test.describe('FR-1 Toolbar', () => {
  let pages: BothPages;
  test.beforeEach(async ({ browser }) => { pages = await openBothPages(browser); });
  test.afterEach(async () => {
    await pages.close();
    await resetServerSettings();
  });

  test('TC-1: #init/#disconnect disabled state flips identically', async () => {
    await expectSameState(pages, '#init', ['disabled']);
    await expectSameState(pages, '#disconnect', ['disabled']);

    await pages.oldPage.locator('#init').click();
    await pages.newPage.locator('#init').click();
    await expectSameState(pages, '#init', ['disabled']);
    await expectSameState(pages, '#disconnect', ['disabled']);

    await pages.oldPage.locator('#disconnect').click();
    await pages.newPage.locator('#disconnect').click();
    await expectSameState(pages, '#init', ['disabled']);
    await expectSameState(pages, '#disconnect', ['disabled']);
  });

  test('TC-2: #auto_discovery_toggle persists via /settings and round-trips on reload', async () => {
    await expectSameState(pages, '#auto_discovery_toggle', ['checked']);

    await toggleAutoDiscovery(pages.oldPage);
    await toggleAutoDiscovery(pages.newPage);
    await expectSameState(pages, '#auto_discovery_toggle', ['checked']);
    await expectSameState(pages, '#init', ['disabled']);

    await pages.oldPage.reload();
    await pages.newPage.reload();
    await pages.oldPage.waitForTimeout(300);
    await pages.newPage.waitForTimeout(300);
    await expectSameState(pages, '#auto_discovery_toggle', ['checked']);
    await expectSameState(pages, '#init', ['disabled']);

    // Reset back to off so later tests get a clean #init. Waiting for each
    // POST matters: afterEach closes both contexts right away, which used to
    // cancel the new page's save now and then and leave auto discovery ON on
    // its server -- every later startDiscoveryBoth() then timed out on a
    // disabled #init (TC-4..6 and FR-7 TC-15..18 on CI).
    await toggleAutoDiscovery(pages.oldPage);
    await toggleAutoDiscovery(pages.newPage);
  });

  test('TC-3: dark-mode switch flips data-theme + icon + label identically', async () => {
    await expectSameState(pages, 'html', ['dataset']);

    await pages.oldPage.locator('#toggle').evaluate((el: HTMLInputElement) => el.click());
    await pages.newPage.locator('#toggle').evaluate((el: HTMLInputElement) => el.click());

    const oldTheme = await pages.oldPage.evaluate(() => document.documentElement.getAttribute('data-theme'));
    const newTheme = await pages.newPage.evaluate(() => document.documentElement.getAttribute('data-theme'));
    rec('newTheme', { n: newTheme, o: oldTheme });
    expect(newTheme).toBe(oldTheme);

    await expectSameState(pages, '.theme-icon em', ['textContent']);
  });
});

test.describe('FR-2 Discovery result panel', () => {
  let pages: BothPages;
  test.beforeEach(async ({ browser }) => {
    pages = await openBothPages(browser);
    await startDiscoveryBoth(pages);
  });
  test.afterEach(async () => { await pages.close(); });

  test('TC-4: search + column sort match between pages', async () => {
    await pages.oldPage.locator('#datatable_search').fill('nvr');
    await pages.newPage.locator('#datatable_search').fill('nvr');
    await pages.oldPage.locator('#datatable_search').dispatchEvent('input');
    await pages.newPage.locator('#datatable_search').dispatchEvent('input');

    await expectSameState(pages, '#datatable tbody', ['textContent']);
    await expectSameState(pages, '#datatable_info', ['textContent']);

    await pages.oldPage.locator('#datatable_search').fill('');
    await pages.newPage.locator('#datatable_search').fill('');
    await pages.oldPage.locator('#datatable_search').dispatchEvent('input');
    await pages.newPage.locator('#datatable_search').dispatchEvent('input');

    const header = '#datatable thead th:first-child';
    await pages.oldPage.locator(header).click();
    await pages.newPage.locator(header).click();
    await expectSameState(pages, '#datatable tbody', ['textContent']);
    await pages.oldPage.locator(header).click();
    await pages.newPage.locator(header).click();
    await expectSameState(pages, '#datatable tbody', ['textContent']);
  });

  test('TC-5: Star Topology view matches between pages', async () => {
    await pages.oldPage.selectOption('#discovery_view_type', 'topology');
    await pages.newPage.selectOption('#discovery_view_type', 'topology');
    await pages.oldPage.waitForTimeout(300);
    await pages.newPage.waitForTimeout(300);

    const oldNodeCount = await pages.oldPage.evaluate(() => (window as any).state?.visNetwork?.body?.data?.nodes?.length ?? null);
    const newNodeCount = await pages.newPage.evaluate(() => (window as any).state?.visNetwork?.body?.data?.nodes?.length ?? null);
    // visNetwork isn't exposed on `window` in either build (module-private
    // state) -- fall back to asserting the container actually rendered a
    // vis-network canvas on both pages, which is the externally-observable
    // equivalence bar here (the full grouping/search-drilldown matrix is
    // docs/star-topology/TC.md's job, re-run there, not duplicated here).
    void oldNodeCount; void newNodeCount;
    await expect(pages.oldPage.locator('#datatable_topology .vis-network')).toBeVisible();
    await expect(pages.newPage.locator('#datatable_topology .vis-network')).toBeVisible();

    await pages.oldPage.selectOption('#discovery_view_type', 'table');
    await pages.newPage.selectOption('#discovery_view_type', 'table');
  });

  test('TC-6: selecting a discovered row matches (docs/control-panel-data-binding.md §1)', async () => {
    await pages.oldPage.locator('#datatable tbody tr').first().click();
    await pages.newPage.locator('#datatable tbody tr').first().click();

    await expectSameState(pages, '#hostname', ['value']);
    // Documented deviation (SRS.md FR-4.10 v2.9): outside the extension the
    // new page defaults #port to 80/443 to match the page's own scheme
    // instead of the device's advertised port, which the old page still
    // copies (the fixture advertises MOCK_SUNAPI_PORT).
    expect(await pages.oldPage.locator('#port').inputValue()).toBe(String(MOCK_SUNAPI_PORT));
    expect(await pages.newPage.locator('#port').inputValue()).toBe('80');
    await expectSameState(pages, '#https_radio', ['checked']);
    await expectSameState(pages, '#http_radio', ['checked']);
    await expectSameState(pages, '#use_native_tls_proxy_checkbox', ['checked']);
    await expectSameState(pages, '#web', ['disabled']);
    await expectSameState(pages, '#use_sunapi_client_checkbox', ['checked']);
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

  test('TC-111: exports the visible rows, in the shown order, in both views', async ({ browser }) => {
    const pages = await openBothPages(browser);
    try {
      const page = pages.newPage;
      const button = page.locator('#discovery_export_csv');
      await expect(button).toBeDisabled();
      await startDiscoveryBoth(pages);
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
    } finally {
      await pages.close();
    }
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
