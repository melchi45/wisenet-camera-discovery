// docs/window-ui/TC.md TC-121 (FR-2.15). The page runs as in the extension:
// `chrome` is a stand-in whose native host answers for four devices.
// tests/extension/ has the same with the real host.

import { test, expect, Page } from '@playwright/test';
import { readFileSync } from 'fs';
import { openPage } from './support';

const DEVICES = ['10.0.0.1', '10.0.0.2', '10.0.0.3', '10.0.0.4'];

async function openAsExtension(page: Page): Promise<void> {
  await page.addInitScript((ips) => {
    localStorage.setItem('wisenet-saved-devices', JSON.stringify({ kind: 'wisenet-saved-devices', version: 1, devices: ips.map((ip, i) => ({
      name: i === 0 ? '<img src=x>GATE' : `CAM-${i + 1}`, ip, mac: `AA:BB:CC:00:00:0${i + 1}`, port: '80', url: '', protocol: 'http', site: '', note: '',
    })) }));
    const w = window as any;
    w.hostRequests = [];
    w.openPorts = 0;
    const event = () => ({ addListener() {}, removeListener() {} });
    const area = { get: (_keys: unknown, done?: (items: object) => void) => (done ? done({}) : Promise.resolve({})), set: (_items: unknown, done?: () => void) => (done ? done() : Promise.resolve()) };
    const utc = (host: string) => new Date(Date.now() - (w.behind?.[host] ?? 0) * 1000).toISOString().slice(0, 19).replace('T', ' ');
    const answer = (url: string, password: string): [number, unknown] | null => {
      const { hostname, search } = new URL(url);
      if (hostname === '10.0.0.4') return null; // never answers
      if (hostname === '10.0.0.3') return [490, ''];
      if (hostname === '10.0.0.2' && password !== 'second') return [401, ''];
      if (search.includes('deviceinfo')) return [200, { Model: 'XNV-' + hostname, FirmwareVersion: '1.2.3', SerialNumber: 'SN' + hostname }];
      if (search.includes('storageinfo')) {
        return [200, { Storages: [{ Type: 'DAS', Enable: true, Status: 'Active', TotalSpace: '200', UsedSpace: '50', NASConfig: { NASUserID: 'nas-user' } }] }];
      }
      if (search.includes('msubmenu=videoprofile')) {
        const profile = (Profile: number, Name: string) => ({ Profile, Name, EncodingType: 'H264', Resolution: '1920x1080', FrameRate: 30, Bitrate: 4096 });
        w.profiles ??= {
          '10.0.0.1': [{ Channel: 0, Profiles: [profile(1, '<b>MJPEG'), profile(2, 'H.264')] }, { Channel: 1, Profiles: [profile(5, 'H.264')] }],
          '10.0.0.2': [{ Channel: 0, Profiles: [profile(1, 'Main')] }],
        };
        const set = new URLSearchParams(search);
        if (set.get('action') === 'update') {
          const found = w.profiles[hostname][Number(set.get('Channel'))].Profiles.find((one: any) => one.Profile === Number(set.get('Profile')));
          // The second channel says OK and keeps its frame rate; a new codec brings another bitrate.
          for (const [key, value] of set) if (key in found && key !== 'Profile' && !(key === 'FrameRate' && set.get('Channel') === '1')) found[key] = value;
          if (set.has('EncodingType')) found.Bitrate = 3000;
          return [200, { Response: 'Success' }];
        }
        return [200, { VideoProfiles: w.profiles[hostname] }];
      }
      if (search.includes('general')) return [200, { RecordSetup: [{ Channel: 0, NormalMode: 'Full', EventMode: 'None' }] }];
      const clock = (w.clocks ??= {})[hostname] ??= { SyncType: 'NTP', NTPURLList: 'old.example' };
      if (search.includes('action=set')) {
        if (w.refuse?.includes(hostname)) return [400, ''];
        const set = new URLSearchParams(search);
        clock.SyncType = set.get('SyncType');
        if (set.has('NTPURLList')) clock.NTPURLList = set.get('NTPURLList');
        if (set.has('Year')) w.behind[hostname] = 0;
        return [200, { Response: 'Success' }];
      }
      const local = new Date(Date.parse(utc(hostname).replace(' ', 'T') + 'Z') + 9 * 3600000).toISOString().slice(0, 19).replace('T', ' ');
      return [200, { LocalTime: local, UTCTime: utc(hostname), ...clock }];
    };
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
            onMessage: { addListener: (fn: typeof listener) => { listener = fn; } },
            onDisconnect: event(),
            disconnect() { w.openPorts--; },
            postMessage(message: any) {
              if (message.command === 'agentCheck') { // docs/ai-requests/, asked when the page opens
                setTimeout(() => listener({ type: 'agentFound', requestId: message.requestId, found: false, folder: '' }), 0);
                return;
              }
              if (message.command === 'outagesRead' || message.command === 'outagesClear') { // TC-152
                if (message.command === 'outagesClear') w.outages = { version: 1, periods: [], devices: {} };
                setTimeout(() => listener(w.outages === undefined ? { type: 'error', message: 'unknown command: outagesRead' } : { type: 'outages', requestId: message.requestId, log: w.outages }), 0);
                return;
              }
              if (message.command === 'tcpProbe') {
                const reply = w.oldHost ? { type: 'error', message: 'unknown command: tcpProbe' } : {
                  type: 'tcpProbeResult', requestId: message.requestId,
                  ports: message.ports.map((port: number) => (message.host === '10.0.0.4' ? { port, state: 'noAnswer' }
                    : port === 443 ? { port, state: 'closed' } : { port, state: 'open', ms: 2.6 })),
                };
                setTimeout(() => listener(reply), 5);
                return;
              }
              if (message.command !== 'httpRequest') return;
              w.hostRequests.push({ url: message.url, username: message.username, password: message.password });
              if (message.url.includes('msubmenu=snapshot')) {
                if (w.oldHost) {
                  setTimeout(() => listener({ type: 'httpResponse', requestId: message.requestId, status: 200, body: '\ufffd\ufffd' }), 5);
                  return;
                }
                const picture = w.testPicture as string;
                const good = message.url.includes('10.0.0.1') && message.responseType === 'base64';
                if (good) listener({ type: 'httpResponsePart', requestId: message.requestId, data: picture.slice(0, 400) });
                listener({ type: 'httpResponse', requestId: message.requestId, status: good ? 200 : 404, body: good ? picture.slice(400) : '', bodyEncoding: 'base64' });
                return;
              }
              const reply = answer(message.url, message.password);
              if (reply === null) return;
              const body = typeof reply[1] === 'string' ? reply[1] : JSON.stringify(reply[1]);
              setTimeout(() => listener({ type: 'httpResponse', requestId: message.requestId, status: reply[0], body }), 5);
            },
          };
        },
      },
    };
  }, DEVICES);
  await openPage(page);
}

const row = (page: Page, ip: string) => page.locator('#device_check_table tbody tr', { hasText: ip });

test('TC-121: checks the selected devices and keeps refused ones for another password', async ({ page }) => {
  const logged: string[] = [];
  page.on('console', (message) => logged.push(message.text()));
  await openAsExtension(page);
  await page.locator('#discovery_check').click();
  const start = page.locator('#device_check_start');
  await expect(page.locator('#device_check_table tbody tr')).toHaveCount(4);
  await expect(page.locator('#device_check_table img')).toHaveCount(0);
  await expect(start).toBeDisabled(); // nothing is selected at first
  await page.locator('#device_check_all').check();
  await row(page, '10.0.0.4').locator('input').uncheck();

  await page.locator('#device_check_password').fill('first');
  await start.click();
  await expect(page.locator('#device_check_message')).toHaveText(
    'Devices that refused the login: 1. They are still selected; enter another password and check again.');
  await expect(row(page, '10.0.0.1').locator('td').nth(3)).toHaveText('OK');
  await expect(row(page, '10.0.0.1').locator('td').nth(4)).toHaveText('XNV-10.0.0.1');
  await expect(row(page, '10.0.0.1').locator('td').nth(7)).toHaveText('DAS 25% Active');
  await expect(row(page, '10.0.0.1').locator('td').nth(8)).toHaveText('Full / None');
  await expect(row(page, '10.0.0.1').locator('td').nth(9)).toHaveText(/^[+-]?0:00:0\d \(NTP\)$/);
  await expect(row(page, '10.0.0.2').locator('td').nth(3)).toHaveText('Authentication failed (401)');
  await expect(row(page, '10.0.0.3').locator('td').nth(3)).toHaveText('Account locked (490)');

  // One login per device, and none to the device that was not selected.
  const requests = await page.evaluate(() => (window as any).hostRequests as { url: string }[]);
  const count = (ip: string) => requests.filter(({ url }) => url.startsWith(`http://${ip}:80/`)).length;
  expect(DEVICES.map(count)).toEqual([4, 1, 1, 0]);

  // Only the refused one is asked again; a locked account is left alone.
  await expect(page.locator('#device_check_password')).toHaveValue('');
  await expect(page.locator('#device_check_table tbody input:checked')).toHaveCount(1);
  await page.locator('#device_check_password').fill('second');
  await page.locator('#device_check_password').press('Enter');
  await expect(row(page, '10.0.0.2').locator('td').nth(4)).toHaveText('XNV-10.0.0.2');
  expect(await page.evaluate(() => (window as any).hostRequests.length)).toBe(10);
  expect(await page.evaluate(() => (window as any).openPorts)).toBe(0);

  const waiting = page.waitForEvent('download');
  await page.locator('#device_check_export').click();
  const download = await waiting;
  expect(download.suggestedFilename()).toMatch(/^wisenet-device-check-\d{8}-\d{6}\.csv$/);
  const csv = readFileSync(await download.path(), 'utf8');
  expect(csv.trim().split('\r\n')).toHaveLength(4); // the header and the three checked devices
  expect(csv).toContain('CAM-2,10.0.0.2,AA:BB:CC:00:00:02,OK,XNV-10.0.0.2,1.2.3,SN10.0.0.2,DAS 25% Active,Full / None,');

  // Closing forgets the password; the installation report has the details.
  await page.locator('#device_check_password').fill('second');
  await page.keyboard.press('Escape');
  await expect(page.locator('#device_check_modal')).toBeHidden();
  await expect(page.locator('#device_check_password')).toHaveValue('');
  const reportWaiting = page.waitForEvent('download');
  await page.locator('#discovery_report').click();
  const report = readFileSync(await (await reportWaiting).path(), 'utf8');
  expect(report).toContain('XNV-10.0.0.2');
  expect(report).toContain('SN10.0.0.1');

  const stored = await page.evaluate(() => JSON.stringify({ ...localStorage }) + JSON.stringify({ ...sessionStorage }));
  for (const text of [stored, csv, report, logged.join('\n')]) {
    expect(text).not.toContain('second');
    expect(text).not.toContain('nas-user');
  }
});

test('TC-121: Stop and closing end a running check', async ({ page }) => {
  await openAsExtension(page);
  await page.locator('#discovery_check').click();
  await row(page, '10.0.0.4').locator('input').check();
  await page.locator('#device_check_password').fill('first');
  await page.locator('#device_check_start').click();
  await expect(row(page, '10.0.0.4').locator('td').nth(3)).toHaveText('Checking…');
  await expect(page.locator('#device_check_message')).toHaveText('0 of 1 devices checked');
  await expect(page.locator('#device_check_start')).toBeDisabled();
  await page.locator('#device_check_stop').click();
  await expect(row(page, '10.0.0.4').locator('td').nth(3)).toHaveText('Stopped');

  await row(page, '10.0.0.4').locator('input').check();
  await page.locator('#device_check_start').click();
  await expect(row(page, '10.0.0.4').locator('td').nth(3)).toHaveText('Checking…');
  await page.keyboard.press('Escape');
  await expect.poll(() => page.evaluate(() => (window as any).openPorts)).toBe(0);

  // Opened again: a fresh list that can be used at once, on a phone too.
  await page.setViewportSize({ width: 390, height: 800 });
  await page.locator('#discovery_check').click();
  await expect(row(page, '10.0.0.4').locator('td').nth(3)).toHaveText('');
  await expect(page.locator('#device_check_all')).toBeEnabled();
  const box = (await page.locator('#device_check_modal .modal-content-popup').boundingBox())!;
  expect(box.x + box.width).toBeLessThanOrEqual(390);
});

test('TC-123: network test without a login; the devices stay selected', async ({ page }) => {
  await openAsExtension(page);
  await page.locator('#discovery_check').click();
  const button = page.locator('#device_check_network');
  await expect(button).toBeDisabled();
  await row(page, '10.0.0.1').locator('input').check();
  await row(page, '10.0.0.4').locator('input').check();
  await button.click(); // no password was typed
  await expect(row(page, '10.0.0.1').locator('td').nth(10)).toHaveText('HTTP 80: 3 ms · HTTPS 443: Closed · RTSP 554: 3 ms');
  await expect(row(page, '10.0.0.4').locator('td').nth(10)).toHaveText('No answer');
  await expect(row(page, '10.0.0.2').locator('td').nth(10)).toHaveText('');
  await expect(page.locator('#device_check_table tbody input:checked')).toHaveCount(2);
  await expect(button).toBeEnabled();
  expect(await page.evaluate(() => (window as any).hostRequests.length)).toBe(0);
  expect(await page.evaluate(() => (window as any).openPorts)).toBe(0);

  const waiting = page.waitForEvent('download');
  await page.locator('#device_check_export').click();
  const lines = readFileSync(await (await waiting).path(), 'utf8').trim().split('\r\n');
  expect(lines).toHaveLength(3);
  expect(lines[0]).toMatch(/,Network$/);
  expect(lines[1]).toMatch(/,HTTP 80: 3 ms · HTTPS 443: Closed · RTSP 554: 3 ms$/);

  await page.evaluate(() => { (window as any).oldHost = true; });
  await button.click();
  await expect(row(page, '10.0.0.1').locator('td').nth(10)).toContainText('Run install-host');
});

test('TC-121: not offered on a web page, which has no native host', async ({ page }) => {
  await openPage(page);
  await expect(page.locator('#discovery_report')).toBeVisible();
  await expect(page.locator('#discovery_check')).toBeHidden();
});

test('TC-128: snapshots are taken when asked for, made small, and shown in the report', async ({ page, context }) => {
  await openAsExtension(page);
  await page.evaluate(() => {
    const canvas = document.createElement('canvas');
    canvas.width = 1920;
    canvas.height = 1080;
    canvas.getContext('2d')!.fillRect(0, 0, 1920, 1080);
    (window as any).testPicture = canvas.toDataURL('image/jpeg').split(',')[1];
  });
  await page.locator('#discovery_check').click();
  const asked = () => page.evaluate(() => (window as any).hostRequests.filter(({ url }: { url: string }) => url.includes('snapshot')).length);
  const run = async () => {
    await row(page, '10.0.0.1').locator('input').check();
    await row(page, '10.0.0.2').locator('input').check();
    await page.locator('#device_check_password').fill('second');
    await page.locator('#device_check_start').click();
    await expect(page.locator('#device_check_all')).toBeEnabled();
  };

  await run();
  await expect(row(page, '10.0.0.1').locator('td').nth(3)).toHaveText('OK');
  expect(await asked()).toBe(0); // off at first

  await page.locator('#device_check_snapshot').check();
  await run();
  const picture = row(page, '10.0.0.1').locator('td').nth(11).locator('img');
  await expect(picture).toBeVisible();
  expect(await picture.evaluate((img: HTMLImageElement) => [img.naturalWidth, img.naturalHeight])).toEqual([480, 270]);
  await expect(row(page, '10.0.0.2').locator('td').nth(3)).toHaveText('OK');
  await expect(row(page, '10.0.0.2').locator('td').nth(11)).toHaveText('Not available');
  expect(await asked()).toBe(2);

  const csvWaiting = page.waitForEvent('download');
  await page.locator('#device_check_export').click();
  expect(readFileSync(await (await csvWaiting).path(), 'utf8').split('\r\n')[0]).toMatch(/,Network$/);

  await page.evaluate(() => { (window as any).oldHost = true; });
  await run();
  await expect(row(page, '10.0.0.1').locator('td').nth(11)).toContainText('Run install-host');

  // The picture taken before is still in the report, also under its CSP.
  await page.keyboard.press('Escape');
  const reportWaiting = page.waitForEvent('download');
  await page.locator('#discovery_report').click();
  const file = await (await reportWaiting).path();
  const report = await context.newPage();
  await report.setContent(readFileSync(file, 'utf8'));
  await expect(report.locator('thead th').last()).toHaveText('Snapshot');
  await expect(report.locator('tbody img')).toHaveCount(1);
  expect(await report.locator('tbody img').evaluate((img: HTMLImageElement) => img.naturalWidth)).toBe(480);
  const stored = await page.evaluate(() => JSON.stringify({ ...localStorage }) + JSON.stringify({ ...sessionStorage }));
  expect(stored).not.toContain('data:image');
});

test('TC-130: a heading sorts the table; devices without a value stay last', async ({ page }) => {
  await openAsExtension(page);
  await page.evaluate(() => { (window as any).behind = { '10.0.0.1': 20, '10.0.0.2': 36000 }; });
  await page.locator('#discovery_check').click();
  const order = () => page.locator('#device_check_table tbody tr').evaluateAll((rows) => rows.map((tr) => Number((tr as HTMLTableRowElement).cells[2].textContent!.split('.').pop())));
  const heading = (name: string) => page.locator('#device_check_table thead').getByRole('button', { name, exact: true });
  const sort = (index: number) => page.locator('#device_check_table thead th').nth(index).getAttribute('aria-sort');
  const atFirst = await order();

  await heading('IP Address').click();
  expect(await order()).toEqual([1, 2, 3, 4]);
  expect(await sort(2)).toBe('ascending');
  await heading('IP Address').press('Enter');
  expect(await order()).toEqual([4, 3, 2, 1]);
  expect(await sort(2)).toBe('descending');

  await page.locator('#device_check_all').check();
  await row(page, '10.0.0.4').locator('input').uncheck();
  await page.locator('#device_check_password').fill('second');
  await page.locator('#device_check_start').click();
  await expect(page.locator('#device_check_all')).toBeEnabled();
  expect(await order()).toEqual([4, 3, 2, 1]); // results do not move the rows

  // By the time itself: as text "-0:00:20" would come before "-10:00:00".
  await heading('Clock difference from this PC').click();
  expect((await order()).slice(0, 2)).toEqual([2, 1]);
  expect(await sort(2)).toBeNull();
  await heading('Clock difference from this PC').click();
  expect((await order()).slice(0, 2)).toEqual([1, 2]);
  await heading('Result').click();
  expect(await order()).toEqual([3, 1, 2, 4]); // Account locked, OK, OK, not checked

  const waiting = page.waitForEvent('download');
  await page.locator('#device_check_export').click();
  const csv = readFileSync(await (await waiting).path(), 'utf8').trim().split('\r\n');
  expect(csv[0]).toMatch(/Name,IP Address,MAC Address,Result,.*,Network$/);
  expect(csv.slice(1).map((line) => /10\.0\.0\.(\d)/.exec(line)![1])).toEqual(['3', '1', '2']);

  await page.keyboard.press('Escape');
  await page.locator('#discovery_check').click();
  expect(await order()).toEqual(atFirst);
  expect(await sort(3)).toBeNull();
});

test('TC-142: sets the time only after the changes were shown and confirmed', async ({ page }) => {
  await openAsExtension(page);
  await page.evaluate(() => { (window as any).behind = { '10.0.0.1': 3600 }; (window as any).refuse = ['10.0.0.2']; });
  await page.locator('#discovery_check').click();
  const open = page.locator('#device_check_time');
  await row(page, '10.0.0.1').locator('input').check();
  await expect(open).toBeDisabled(); // no login yet
  await row(page, '10.0.0.2').locator('input').check();
  await page.locator('#device_check_password').fill('second');
  await page.locator('#device_check_start').click();
  await expect(row(page, '10.0.0.2').locator('td').nth(3)).toHaveText('OK');
  await expect(open).toBeDisabled(); // nothing is selected
  await page.locator('#device_check_all').check();
  await open.click();

  const time = page.locator('#time_setting_modal');
  const lines = page.locator('#time_setting_table tbody tr');
  const apply = page.locator('#time_setting_apply');
  const confirm = page.locator('#time_setting_confirm');
  await expect(lines).toHaveCount(2); // not the ones without a login
  await expect(lines.nth(0)).toContainText('<img src=x>GATE');
  await expect(apply).toHaveText('Change devices: 0');
  await expect(confirm).toBeDisabled(); // no server yet
  await page.locator('#time_setting_servers').fill('a&b');
  await expect(page.locator('#time_setting_message')).toHaveText('Enter up to 5 server names or IP addresses, separated by commas.');
  await page.locator('#time_setting_servers').fill('10.0.0.9, pool.ntp.org');
  await expect(lines.nth(1).locator('td').nth(3)).toHaveText('NTP (10.0.0.9, pool.ntp.org)');
  await expect(apply).toHaveText('Change devices: 2');
  await expect(apply).toBeDisabled();
  await confirm.check();
  await expect(apply).toBeEnabled();
  await page.locator('#time_setting_pc').check(); // another change needs another yes
  await expect(confirm).not.toBeChecked();
  await expect(apply).toBeDisabled();
  await expect(lines.nth(0).locator('td').nth(2)).toHaveText(/^-1:00:0\d \(NTP\)$|^-0:59:5\d \(NTP\)$/);
  await expect(lines.nth(0).locator('td').nth(3)).toHaveText('Manual, time of this PC');
  await page.locator('#time_setting_pc').press('Enter');
  const sets = () => page.evaluate(() => (window as any).hostRequests.filter(({ url }: { url: string }) => url.includes('action=set')));
  expect(await sets()).toEqual([]);

  await confirm.check();
  await apply.click();
  await expect(lines.nth(0).locator('td').nth(4)).toHaveText('Changed');
  await expect(lines.nth(1).locator('td').nth(4)).toHaveText('Failed (400)');
  await expect(apply).toBeDisabled();
  const sent = await sets();
  expect(sent.map(({ url }: { url: string }) => new URL(url).hostname)).toEqual(['10.0.0.1', '10.0.0.2']); // no second try
  const set = new URL(sent[0].url).searchParams;
  expect(set.get('SyncType')).toBe('Manual');
  const [year, month, day, hour, minute, second] = ['Year', 'Month', 'Day', 'Hour', 'Minute', 'Second'].map((name) => Number(set.get(name)));
  expect(Math.abs(Date.UTC(year, month - 1, day, hour - 9, minute, second) - Date.now())).toBeLessThan(20000);

  // Escape closes the dialog on top only; the check shows the new clock.
  await page.keyboard.press('Escape');
  await expect(time).toBeHidden();
  await expect(page.locator('#device_check_modal')).toBeVisible();
  await expect(row(page, '10.0.0.1').locator('td').nth(9)).toHaveText(/^[+-]?0:00:0\d \(Manual\)$/);

  // The other device, NTP. On a phone too.
  await page.evaluate(() => { (window as any).refuse = []; });
  await page.setViewportSize({ width: 390, height: 800 });
  await row(page, '10.0.0.1').locator('input').uncheck();
  await open.click();
  await expect(lines).toHaveCount(1);
  await expect(confirm).not.toBeChecked();
  const box = (await time.locator('.modal-content-popup').boundingBox())!;
  expect(box.x + box.width).toBeLessThanOrEqual(390);
  await page.locator('#time_setting_ntp').check();
  await confirm.check();
  await apply.click();
  await expect(lines.nth(0).locator('td').nth(4)).toHaveText('Changed');
  expect(new URL((await sets())[2].url).search).toBe('?msubmenu=date&action=set&SyncType=NTP&NTPURLList=10.0.0.9,pool.ntp.org');
});

test('TC-143: changes a video profile by its name, on every channel that has it', async ({ page }) => {
  await openAsExtension(page);
  await page.locator('#discovery_check').click();
  await row(page, '10.0.0.1').locator('input').check();
  await row(page, '10.0.0.2').locator('input').check();
  await page.locator('#device_check_password').fill('second');
  await page.locator('#device_check_start').click();
  await expect(row(page, '10.0.0.2').locator('td').nth(3)).toHaveText('OK');
  await expect(page.locator('#device_check_video')).toBeDisabled();
  await page.locator('#device_check_all').check();
  await page.locator('#device_check_video').click();

  const select = page.locator('#video_setting_profile');
  const lines = page.locator('#video_setting_table tbody tr');
  const confirm = page.locator('#video_setting_confirm');
  const apply = page.locator('#video_setting_apply');
  const updates = () => page.evaluate(() => (window as any).hostRequests.filter(({ url }: { url: string }) => url.includes('action=update')).map(({ url }: { url: string }) => url));
  await expect(select.locator('option')).toHaveText(['Choose a profile', '<b>MJPEG (1)', 'H.264 (1)', 'Main (1)']);
  await expect(lines).toHaveCount(2);
  await page.locator('#video_setting_fps').fill('15');
  await expect(confirm).toBeDisabled(); // no profile yet
  await select.selectOption('h.264');
  await expect(lines).toHaveCount(3);
  await expect(lines.nth(1).locator('td')).toHaveText(['<img src=x>GATE', '10.0.0.1', '2', 'H264 · 1920x1080 · 30 fps · 4096 kbps', 'H264 · 1920x1080 · 15 fps · 4096 kbps', '']);
  await expect(lines.nth(2).locator('td')).toHaveText(['CAM-2', '10.0.0.2', '', 'No such profile', '', '']);
  await expect(apply).toHaveText('Change devices: 1');
  await confirm.check();
  await page.locator('#video_setting_fps').fill('500');
  await expect(page.locator('#video_setting_message')).toContainText('up to 120 frames per second');
  await expect(confirm).toBeDisabled();
  await page.locator('#video_setting_fps').fill('15');
  await page.locator('#video_setting_codec').selectOption('H265');
  await expect(confirm).not.toBeChecked();
  await confirm.check();
  expect(await updates()).toEqual([]);

  await apply.click();
  await expect(lines.nth(0).locator('td').nth(5)).toHaveText('Changed: H265 · 1920x1080 · 15 fps · 3000 kbps');
  await expect(lines.nth(1).locator('td').nth(5)).toHaveText('The device still tells another setting: H265 · 1920x1080 · 30 fps · 3000 kbps', { timeout: 15000 });
  await expect(lines.nth(2).locator('td').nth(5)).toHaveText('');
  const uri = 'http://10.0.0.1/stw-cgi/media.cgi?msubmenu=videoprofile&action=update';
  expect((await updates()).map((url: string) => url.replace(':80/', '/'))).toEqual([
    `${uri}&Channel=0&Profile=2&EncodingType=H265&FrameRate=15`, `${uri}&Channel=1&Profile=5&EncodingType=H265&FrameRate=15`]);

  // Opened again: read again, and nothing chosen. On a phone too.
  await page.keyboard.press('Escape');
  await expect(page.locator('#video_setting_modal')).toBeHidden();
  await expect(page.locator('#device_check_modal')).toBeVisible();
  await page.setViewportSize({ width: 390, height: 800 });
  await page.locator('#device_check_video').click();
  await expect(select).toHaveValue('');
  await select.selectOption('h.264');
  await expect(lines.nth(0).locator('td').nth(3)).toHaveText('H265 · 1920x1080 · 15 fps · 3000 kbps');
  await expect(page.locator('#video_setting_fps')).toHaveValue('');
  const box = (await page.locator('#video_setting_modal .modal-content-popup').boundingBox())!;
  expect(box.x + box.width).toBeLessThanOrEqual(390);
});

test('TC-144: saves settings to a file, and sets back what differs from it', async ({ page }) => {
  await openAsExtension(page);
  await page.locator('#discovery_check').click();
  await row(page, '10.0.0.1').locator('input').check();
  await row(page, '10.0.0.2').locator('input').check();
  await page.locator('#device_check_password').fill('second');
  await page.locator('#device_check_start').click();
  await expect(row(page, '10.0.0.2').locator('td').nth(3)).toHaveText('OK');
  await page.locator('#device_check_all').check();
  const open = page.locator('#device_check_backup');
  await open.click();

  const lines = page.locator('#backup_setting_table tbody tr');
  const message = page.locator('#backup_setting_message');
  const confirm = page.locator('#backup_setting_confirm');
  const apply = page.locator('#backup_setting_apply');
  const changes = () => page.evaluate(() => (window as any).hostRequests.map(({ url }: { url: string }) => url).filter((url: string) => /action=(set|update)/.test(url)).map((url: string) => new URL(url).hostname + new URL(url).search));
  await expect(message).toHaveText('Read: 2 of 2 devices');
  await expect(lines).toHaveCount(2);
  const [download] = await Promise.all([page.waitForEvent('download'), page.locator('#backup_setting_save').click()]);
  expect(download.suggestedFilename()).toMatch(/^wisenet-settings-\d{8}-\d{6}\.json$/);
  const content = readFileSync(await download.path(), 'utf8');
  expect(content).not.toMatch(/second|admin|password/);
  expect(JSON.parse(content).devices.map(({ mac, time, profiles }: any) => [mac, time.servers, profiles.length])).toEqual([['AA:BB:CC:00:00:01', ['old.example'], 3], ['AA:BB:CC:00:00:02', ['old.example'], 1]]);

  const choose = (name: string, text: string) => page.locator('#backup_setting_file').setInputFiles({ name, mimeType: 'application/json', buffer: Buffer.from(text) });
  await choose('mine.json', content);
  await expect(lines.nth(0).locator('td').nth(3)).toHaveText('No difference');
  await expect(message).toHaveText('Read: 2 of 2 devices · mine.json');
  await expect(confirm).toBeDisabled();
  await choose('other.json', '{}');
  await expect(message).toHaveText('Read: 2 of 2 devices · This is not a settings backup.');
  await page.keyboard.press('Escape');

  // Something was changed; and the second camera was replaced.
  await page.evaluate(() => {
    const w = window as any;
    w.clocks['10.0.0.1'] = { SyncType: 'Manual', NTPURLList: '' };
    w.profiles['10.0.0.1'][0].Profiles[1].FrameRate = 5;
    w.profiles['10.0.0.2'][0].Profiles[0].Name = 'Renamed';
  });
  const replaced = JSON.parse(content);
  replaced.devices[1].mac = 'AA:BB:CC:00:00:99';
  await open.click();
  await expect(message).toHaveText('Read: 2 of 2 devices');
  await choose('mine.json', JSON.stringify(replaced));
  await expect(message).toHaveText('Read: 2 of 2 devices · mine.json · matched by address and model: 1');
  await expect(lines).toHaveCount(3);
  await expect(lines.nth(0).locator('td')).toHaveText(['<img src=x>GATE', '10.0.0.1', 'Time', 'Manual', 'NTP (old.example)', '']);
  await expect(lines.nth(1).locator('td').nth(2)).toHaveText('Profile H.264 (Channel 1)');
  await expect(lines.nth(2).locator('td').nth(5)).toHaveText('No such profile');
  await expect(apply).toHaveText('Change devices: 1');
  expect(await changes()).toEqual([]);
  await confirm.check();
  await choose('mine.json', JSON.stringify(replaced)); // a file again needs another yes
  await expect(lines).toHaveCount(3);
  await expect(confirm).not.toBeChecked();
  await confirm.check();
  await apply.click();
  await expect(page.locator('#backup_setting_load')).toBeDisabled();
  await expect(lines.nth(0).locator('td').nth(5)).toHaveText('Changed');
  await expect(lines.nth(1).locator('td').nth(5)).toHaveText('Changed');
  expect(await changes()).toEqual(['10.0.0.1?msubmenu=date&action=set&SyncType=NTP&NTPURLList=old.example', '10.0.0.1?msubmenu=videoprofile&action=update&Channel=0&Profile=2&FrameRate=30']);

  // Compared again, without reading again: it knows what it changed. On a phone too.
  await page.setViewportSize({ width: 390, height: 800 });
  await choose('mine.json', content);
  await expect(lines.nth(0).locator('td').nth(3)).toHaveText('No difference');
  const box = (await page.locator('#backup_setting_modal .modal-content-popup').boundingBox())!;
  expect(box.x + box.width).toBeLessThanOrEqual(390);
});

test('TC-146: storage calculator', async ({ page }) => {
  await openAsExtension(page);
  await page.locator('#discovery_check').click();
  const result = page.locator('#storage_calc_result');
  // Without a login: typed cameras only.
  await page.locator('#device_check_storage').click();
  await expect(result).toContainText('or type a number of other cameras');
  await expect(page.locator('#storage_calc_others')).toBeFocused();
  await page.locator('#storage_calc_others').fill('2');
  await page.locator('#storage_calc_othersRate').fill('4000');
  await expect(result).toHaveText('2 streams, 8 Mbps: 86.4 GB per day. 30 days need 2.59 TB.');
  await page.locator('#storage_calc_others').fill('');
  await page.keyboard.press('Escape');

  await row(page, '10.0.0.1').locator('input').check();
  await row(page, '10.0.0.2').locator('input').check();
  await page.locator('#device_check_password').fill('second');
  await page.locator('#device_check_start').click();
  await expect(row(page, '10.0.0.2').locator('td').nth(3)).toHaveText('OK');
  await page.locator('#device_check_all').check();
  await page.locator('#device_check_storage').click();
  const lines = page.locator('#storage_calc_table tbody tr');
  await expect(lines).toHaveCount(3);
  await expect(lines.nth(0).locator('td')).toHaveText(['<img src=x>GATE', '10.0.0.1', '1', '<b>MJPEG: H264 · 1920x1080 · 30 fps · 4096 kbps', '44.2']);
  await expect(result).toHaveText('3 streams, 12.3 Mbps: 133 GB per day. 30 days need 3.98 TB.');
  await page.locator('#storage_calc_disk').fill('2');
  await page.locator('#storage_calc_hours').fill('12');
  await expect(result).toHaveText('3 streams, 12.3 Mbps: 66.4 GB per day. 30 days need 1.99 TB. 30 days fit on 2 TB.');
  await page.locator('#storage_calc_profile').selectOption('h.264');
  await expect(lines.nth(2).locator('td').nth(3)).toHaveText('No such profile');
  await expect(result).toContainText('1 without a known bitrate are not counted.');
  await page.locator('#storage_calc_hours').fill('30');
  await expect(result).toContainText('Check the numbers');
  expect(await page.evaluate(() => (window as any).hostRequests.filter(({ url }: { url: string }) => /action=(set|update)/.test(url)).length)).toBe(0);
  await page.locator('#storage_calc_hours').fill('12');
  await page.screenshot({ path: test.info().outputPath('storage.png') });
});

test('TC-147: compatibility check', async ({ page }) => {
  await openAsExtension(page);
  await page.evaluate(() => { (window as any).testPicture = '/9j/' + 'A'.repeat(2000); });
  await page.locator('#discovery_check').click();
  const button = page.locator('#device_check_compat');
  await expect(button).toBeDisabled();
  await row(page, '10.0.0.1').locator('input').check();
  await row(page, '10.0.0.2').locator('input').check();
  await page.locator('#device_check_password').fill('second');
  await page.locator('#device_check_start').click();
  await expect(row(page, '10.0.0.2').locator('td').nth(3)).toHaveText('OK');
  await page.locator('#device_check_all').check();
  await expect(button).toBeDisabled(); // two
  await page.locator('#device_check_all').uncheck();
  await row(page, '10.0.0.1').locator('input').check();
  const before = await page.evaluate(() => (window as any).hostRequests.length);
  await button.click();
  const lines = page.locator('#compat_table tbody tr');
  await expect(lines).toHaveCount(9);
  await expect(page.locator('#compat_message')).toHaveText('XNV-10.0.0.1: 7 of 8 work.');
  await expect(lines.nth(4).locator('td')).toHaveText(['Video profiles', 'OK', '']);
  await expect(lines.nth(6).locator('td').nth(1)).toHaveText('Answered in an unknown form');
  const report = page.locator('#compat_report');
  await expect(report).toContainText('"kind": "wisenet-compatibility"');
  await expect(report).not.toContainText('SN10.0.0.1');
  await expect(report).not.toContainText('nas-user');
  await expect(report).not.toContainText('GATE');
  const urls: string[] = await page.evaluate((from) => (window as any).hostRequests.slice(from).map(({ url }: { url: string }) => url), before);
  expect(urls).toHaveLength(9);
  expect(urls.every((url) => url.startsWith('http://10.0.0.1') && !/action=(set|update)/.test(url))).toBe(true);
  const waiting = page.waitForEvent('download');
  await page.locator('#compat_save').click();
  const saved = readFileSync(await (await waiting).path(), 'utf8');
  expect(saved.replace(/^\ufeff/, '')).toBe(await report.textContent());
  await page.screenshot({ path: test.info().outputPath('compat.png') });
  await page.keyboard.press('Escape');
  await expect(page.locator('#compat_modal')).toBeHidden();
  await expect(page.locator('#device_check_modal')).toBeVisible();
});

test('TC-148: standard settings', async ({ page }) => {
  await openAsExtension(page);
  await page.locator('#discovery_check').click();
  await row(page, '10.0.0.1').locator('input').check();
  await row(page, '10.0.0.2').locator('input').check();
  await page.locator('#device_check_password').fill('second');
  await page.locator('#device_check_start').click();
  await expect(row(page, '10.0.0.2').locator('td').nth(3)).toHaveText('OK');
  await expect(page.locator('#device_check_standard')).toBeDisabled();
  await page.locator('#device_check_all').check();
  const open = page.locator('#device_check_standard');
  await open.click();

  const lines = page.locator('#standard_table tbody tr');
  const message = page.locator('#standard_message');
  const confirm = page.locator('#standard_confirm');
  const apply = page.locator('#standard_apply');
  const changes = () => page.evaluate(() => (window as any).hostRequests.map(({ url }: { url: string }) => url).filter((url: string) => /action=(set|update)/.test(url)).map((url: string) => new URL(url).hostname + new URL(url).search));
  await expect(message).toHaveText('Type NTP servers or a profile with its name, or take them from a device.');
  await expect(confirm).toBeDisabled();

  // From a device: that one has no difference, the other has no such profile.
  await page.locator('#standard_from').selectOption({ label: '<img src=x>GATE (10.0.0.1)' });
  await expect(page.locator('#standard_servers')).toHaveValue('old.example');
  await expect(page.locator('#standard_0_name')).toHaveValue('<b>MJPEG');
  await expect(page.locator('#standard_1_name')).toHaveValue('H.264');
  await expect(lines).toHaveCount(3);
  await expect(lines.nth(0).locator('td').nth(3)).toHaveText('No difference');
  await expect(lines.nth(1).locator('td')).toHaveText(['CAM-2', '10.0.0.2', 'Profile <b>MJPEG', '', 'H264 · 1920x1080 · 30 fps · 4096 kbps', 'No such profile']);
  await expect(message).toHaveText('Read: 2 of 2 devices · 1 of 2 devices differ');
  await expect(confirm).toBeDisabled();

  // Another standard.
  for (const field of ['name', 'Resolution', 'FrameRate', 'Bitrate']) await page.locator(`#standard_0_${field}`).fill('');
  await page.locator('#standard_0_EncodingType').selectOption('');
  await page.locator('#standard_servers').fill('time.example');
  for (const field of ['Resolution', 'FrameRate', 'Bitrate']) await page.locator(`#standard_1_${field}`).fill('');
  await page.locator('#standard_1_EncodingType').selectOption('');
  await expect(message).toContainText('Profile 2: enter a name and at least one value');
  await expect(confirm).toBeDisabled();
  await page.locator('#standard_1_FrameRate').fill('10');
  await expect(lines).toHaveCount(5); // the time and two channels; the time and a missing profile
  await expect(apply).toHaveText('Change devices: 2');
  await confirm.check();
  await page.locator('#standard_1_FrameRate').fill('12');
  await expect(confirm).not.toBeChecked(); // it was for the other value
  await confirm.check();
  expect(await changes()).toEqual([]);
  await apply.click();
  await expect(page.locator('#standard_servers')).toBeDisabled();
  await expect(lines.nth(0).locator('td').nth(5)).toHaveText('Changed');
  await expect(apply).toBeDisabled();
  await expect.poll(async () => (await changes()).length, { timeout: 20000 }).toBe(4);
  expect(await changes()).toEqual([
    '10.0.0.1?msubmenu=date&action=set&SyncType=NTP&NTPURLList=time.example', '10.0.0.1?msubmenu=videoprofile&action=update&Channel=0&Profile=2&FrameRate=12',
    '10.0.0.1?msubmenu=videoprofile&action=update&Channel=1&Profile=5&FrameRate=12', '10.0.0.2?msubmenu=date&action=set&SyncType=NTP&NTPURLList=time.example']);
  await page.screenshot({ path: test.info().outputPath('standard.png') });
  await expect(page.locator('#standard_stop')).toBeDisabled({ timeout: 20000 });
  await page.keyboard.press('Escape');

  // Kept, compared again.
  await open.click();
  await expect(page.locator('#standard_servers')).toHaveValue('time.example');
  await expect(message).toHaveText('Read: 2 of 2 devices · 2 of 2 devices differ'); // one that does not do it, and the missing profile
  await page.setViewportSize({ width: 390, height: 800 });
  const box = (await page.locator('#standard_modal .modal-content-popup').boundingBox())!;
  expect(box.x + box.width).toBeLessThanOrEqual(390);
});

test('TC-152: outage history and its report', async ({ page }) => {
  await openAsExtension(page);
  const open = page.locator('#discovery_outages');
  const message = page.locator('#outage_message');
  await open.click();
  await expect(message).toContainText('native host is older');
  await expect(page.locator('#outage_report')).toBeDisabled();
  await page.keyboard.press('Escape');

  await page.evaluate(() => {
    const [now, hour] = [Date.now(), 3600_000];
    const device = (name: string, ip: string, outages: object[], addresses: object[] = []) => ({ name, ip, network: 1, firstSeen: now - 200 * hour, lastSeen: now, outages, addresses });
    (window as any).outages = { version: 1, periods: [[now - 100 * hour, now - 50 * hour, 1], [now - 20 * hour, now, 1]], devices: {
      a: device('GOOD', '10.0.0.1', []),
      b: device('<img src=x>GATE', '10.0.0.2', [{ from: now - 90 * hour, to: now - 88 * hour }, { from: now - hour, to: null }]),
      c: device('YARD', '10.0.0.3', [{ from: now - 51 * hour, to: now - 50 * hour, isOpenEnd: true }], [{ at: now - 10 * hour, from: '10.0.0.9', to: '10.0.0.3' }]),
    } };
  });
  await open.click();
  const rows = page.locator('#outage_table tbody tr');
  await expect(message).toHaveText('Watched 70 h 0 min of 168 h 0 min. Cameras: 3, with outages: 2.');
  await expect(rows.nth(0).locator('td')).toHaveText(['<img src=x>GATE', '10.0.0.2', /^95\.71\d%$/, '2', '3 h 0 min', '2 h 0 min', 'No answer now']);
  await expect(rows.nth(2).locator('td')).toHaveText(['GOOD', '10.0.0.1', '100%', '0', '', '', 'No outage']);
  const list = page.locator('#outage_list tbody tr');
  await expect(list).toHaveCount(4);
  await expect(list.nth(0).locator('td').nth(3)).toHaveText('goes on');
  await expect(list.nth(1).locator('td').nth(3)).toHaveText('Address: 10.0.0.9 → 10.0.0.3');
  await expect(list.nth(2).locator('td').nth(3)).toContainText('(or later)');
  await page.screenshot({ path: test.info().outputPath('outages.png') });

  await page.locator('#outage_time').selectOption('1');
  await expect(message).toHaveText('Watched 20 h 0 min of 24 h 0 min. Cameras: 3, with outages: 1.');
  const save = async (id: string) => {
    const [download] = await Promise.all([page.waitForEvent('download'), page.locator(id).click()]);
    return { name: download.suggestedFilename(), text: readFileSync(await download.path(), 'utf8') };
  };
  const report = await save('#outage_report');
  expect(report.name).toMatch(/^wisenet-outages-.*\.html$/);
  expect(report.text).toContain('Outage report');
  expect(report.text).not.toContain('<img');
  const csv = await save('#outage_csv');
  expect(csv.text.trim().split('\r\n')).toHaveLength(3);

  page.once('dialog', (ask) => void ask.accept());
  await page.locator('#outage_clear').click();
  await expect(message).toHaveText('Nothing was watched in this time yet.');
  await expect(rows).toHaveCount(0);
});

test('TC-156: installation checklist', async ({ page }) => {
  await openAsExtension(page);
  const line = (ip: string) => page.locator('#checklist_table tbody tr', { hasText: ip });
  const item = (ip: string, name: string) => line(ip).locator(`select[data-item="${name}"]`);
  const message = page.locator('#checklist_message');
  const report = async () => {
    const [download] = await Promise.all([page.waitForEvent('download'), page.locator('#discovery_report').click()]);
    return readFileSync(await download.path(), 'utf8');
  };
  expect(await report()).not.toContain('Checklist');

  // What the device check read is filled in; that alone puts nothing into the report.
  await page.locator('#discovery_check').click();
  await row(page, '10.0.0.1').locator('input').check();
  await page.locator('#device_check_password').fill('first');
  await page.locator('#device_check_start').click();
  await expect(row(page, '10.0.0.1').locator('td').nth(3)).toHaveText('OK');
  await page.keyboard.press('Escape');
  await page.locator('#discovery_checklist').click();
  await expect(message).toHaveText('Complete: 0 of 4, with a problem: 0');
  for (const name of ['recording', 'time', 'network']) await expect(item('10.0.0.1', name)).toHaveValue('ok');
  await expect(item('10.0.0.1', 'time')).toHaveAttribute('title', /^Check devices, /);
  await expect(item('10.0.0.1', 'view')).toHaveValue('');
  await expect(item('10.0.0.2', 'network')).toHaveValue('');
  await page.keyboard.press('Escape');
  expect(await report()).not.toContain('Checklist');

  await page.locator('#discovery_checklist').click();
  await page.locator('#checklist_by').fill('Kim <b>');
  await item('10.0.0.1', 'view').selectOption('ok');
  await item('10.0.0.1', 'focus').selectOption('ok');
  await item('10.0.0.2', 'view').selectOption('problem');
  await line('10.0.0.2').locator('input').fill('Needs a <longer> arm');
  await line('10.0.0.2').locator('input').blur();
  await expect(message).toHaveText('Complete: 1 of 4, with a problem: 1');
  await expect(line('10.0.0.1').locator('.checklist-by')).toContainText('Kim <b>, ');
  await expect(line('10.0.0.1')).toHaveAttribute('data-state', 'done');
  await page.screenshot({ path: test.info().outputPath('checklist.png') });
  await page.keyboard.press('Escape');
  const text = await report();
  expect(text).toContain('Checklist – Complete: 1 of 4, with a problem: 1');
  expect(text).toContain('<td class="nowrap">View: OK<br>Focus: OK<br>Recording: OK<br>Time: OK<br>Network: OK<br>Kim &#60;b&#62;, ');
  expect(text).toContain('<td class="nowrap issue">View: Problem<br>Focus: –');
  expect(text).toContain('Needs a &#60;longer&#62; arm');

  // Kept for the next time.
  await page.reload();
  await page.locator('#discovery_checklist').click();
  await expect(message).toHaveText('Complete: 1 of 4, with a problem: 1');
  await expect(page.locator('#checklist_by')).toHaveValue('Kim <b>');
  await expect(line('10.0.0.2').locator('input')).toHaveValue('Needs a <longer> arm');
  page.once('dialog', (ask) => void ask.accept());
  await page.locator('#checklist_clear').click();
  await expect(message).toHaveText('Complete: 0 of 4, with a problem: 0');
});
