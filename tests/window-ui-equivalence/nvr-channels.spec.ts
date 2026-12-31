// docs/window-ui/TC.md TC-141 (FR-2.23). The recorder is a set of routed
// answers; no real one was available. The player's video is a stand-in.

import { test, expect, Page } from '@playwright/test';
import { openPage } from './support';

const RECORDER = '10.0.0.1';
const REFUSING = '10.0.0.2';

test.afterEach(async ({ page }) => { await page.unrouteAll({ behavior: 'ignoreErrors' }); });

async function open(page: Page): Promise<{ asked: string[] }> {
  const asked: string[] = [];
  const list = [0, 1, 2, 3];
  const answers: Record<string, unknown> = {
    'attributes.cgi': { Initialized: true, IsAndroid: false, MaxChannel: 4 },
    videosource: { VideoSources: list.map((Channel) => ({ Channel, Name: ['Gate', '', '<b>Yard</b>', '4'][Channel] })) },
    videoprofilepolicy: { VideoProfilePolicies: list.map((Channel) => ({ Channel, DefaultProfile: 1 })) },
    videoprofile: { VideoProfiles: list.map((Channel) => ({ Channel, Profiles: [{ Profile: 1, Name: 'H.264', EncodingType: 'H264', Resolution: '1920x1080', FrameRate: 30, Bitrate: 4096 }] })) },
  };
  await page.route(/^http:\/\/10\.0\.0\.\d+(:80)?\/stw-cgi\//, async (route) => {
    const url = new URL(route.request().url());
    if (url.pathname.endsWith('attributes.cgi')) asked.push(url.hostname);
    const headers = { 'Access-Control-Allow-Origin': '*' };
    if (url.hostname === REFUSING) await route.fulfill({ status: 401, body: '', headers });
    else await route.fulfill({ json: answers[url.pathname.split('/')[2]] ?? answers[url.searchParams.get('msubmenu') ?? ''] ?? { TimeZones: [{ TimeZone: '(GMT+09:00) Seoul' }], TimeZoneIndex: 0 }, headers });
  });
  await page.addInitScript(() => {
    localStorage.setItem('wisenet-saved-devices', JSON.stringify({ kind: 'wisenet-saved-devices', version: 1, devices: ['XRN-1610S', 'PRN-3210B4', 'XNV-8080R'].map((name, i) => ({
      name, ip: `10.0.0.${i + 1}`, mac: `AA:BB:CC:00:00:0${i + 1}`, port: '80', url: '', protocol: 'http', site: '', note: '',
    })) }));
  });
  await openPage(page);
  await page.addStyleTag({ content: '#myModal { display: none !important; }' });
  await page.evaluate(() => {
    const w = window as any;
    w.played = [];
    const proto = customElements.get('rtsp-over-websocket')!.prototype as any;
    proto.play = function () { w.played.push([this.device, this.hostname, Number(this.channel)]); };
  });
  return { asked };
}

const row = (page: Page, name: string) => page.locator('#datatable tbody tr:not(.channel-row)', { hasText: name });
const played = (page: Page) => page.evaluate(() => (window as any).played);

test('TC-141: a recorder opens to its channels, and one of them plays', async ({ page }) => {
  const { asked } = await open(page);
  await expect(page.locator('.row-channels')).toHaveCount(2); // not at the camera
  const button = row(page, 'XRN-1610S').locator('.row-channels');
  const line = page.locator('.channel-row');

  // Without a password nothing is asked.
  await button.click();
  await expect(line).toHaveText('No account: enter user and password in the connection card');
  await button.click();
  await expect(line).toHaveCount(0);
  expect(asked).toEqual([]);

  await page.locator('#password').fill('admin1234');
  await page.locator('#password').dispatchEvent('change');
  await button.click();
  await expect(line.locator('button')).toHaveText(['1 Gate', '2', '3 <b>Yard</b>', '4']);
  await expect(button).toHaveAttribute('aria-expanded', 'true');
  expect(asked).toEqual([RECORDER]);

  await line.locator('button').nth(2).click();
  await expect.poll(() => played(page)).toEqual([['nvr', RECORDER, 3]]);
  await expect(page.locator('#device_type')).toHaveValue('nvr');
  await expect(page.locator('#channel')).toHaveValue('3');
  await expect(row(page, 'XRN-1610S')).toHaveClass(/selected/);
  await line.locator('button').first().click(); // another channel of the same one
  await expect.poll(() => played(page)).toEqual([['nvr', RECORDER, 3], ['nvr', RECORDER, 1]]);

  // Sorting builds the table anew.
  await page.locator('#datatable thead th[data-column="1"]').click();
  await expect(line.locator('button')).toHaveCount(4);
  await expect(page.locator('#datatable tbody tr').nth(await row(page, 'XRN-1610S').evaluate((tr: HTMLTableRowElement) => tr.sectionRowIndex + 1))).toHaveClass(/channel-row/);

  // The next camera is a camera again, on its first channel.
  await line.locator('button').nth(3).click();
  await expect.poll(async () => (await played(page)).length).toBe(3);
  await row(page, 'XNV-8080R').locator('.row-connect').click();
  await expect.poll(async () => (await played(page))[3]).toEqual(['camera', '10.0.0.3', 1]);
  await expect(page.locator('#device_type')).toHaveValue('camera');
});

test('TC-141: a refused login, and a device type that the user chose', async ({ page }) => {
  const { asked } = await open(page);
  await page.locator('#password').fill('wrong');
  await page.locator('#password').dispatchEvent('change');
  await row(page, 'PRN-3210B4').locator('.row-channels').click();
  await expect(page.locator('.channel-row')).toHaveText('Login refused. It is not tried again.');
  expect(asked.length).toBeLessThanOrEqual(2); // challenge and answer
  await page.locator('#device_type').selectOption('nvr');
  await row(page, 'XNV-8080R').locator('td').nth(1).click();
  await expect(page.locator('#device_type')).toHaveValue('nvr');
});

test('TC-141: recordings of a recorder do not play, and the page says so', async ({ page }) => {
  await open(page);
  await page.locator('#device_type').selectOption('nvr');
  const play = (type: string) => page.evaluate((name) => {
    const player = document.querySelector('rtsp-over-websocket') as any;
    player.playType = (window as any).RTSPOverWebSocketPlayType[name];
    const button = document.getElementById('play_button') as HTMLButtonElement;
    button.disabled = false;
    button.click();
  }, type);
  await play('PLAYBACK');
  await expect(page.locator('#myModal')).toContainText("Recordings of a recorder can't be played here yet.");
  expect(await played(page)).toEqual([]);
  await play('LIVE');
  expect((await played(page)).length).toBe(1);
});

test('TC-141: a recorder is known by the type that it tells, whatever its name', async ({ page }) => {
  await open(page);
  await page.evaluate(() => [['Shop', 3], ['Door', 0], ['Speaker', 5], ['Old', undefined]].forEach(([chDeviceName, modelType], i) => (window as any).socket.displayResult({
    chDeviceName, modelType, chIP: `10.0.0.${i + 20}`, chMac: `AA:BB:CC:00:01:0${i}`, httpType: 0, nHttpPort: 80, nHttpsPort: 443, DDNSURL: '',
  })));
  await expect(row(page, 'Shop').locator('.row-channels')).toBeVisible();
  await expect(page.locator('.row-channels')).toHaveCount(3); // and the two by name
  await row(page, 'Shop').locator('td').nth(1).click();
  await expect(page.locator('#device_type')).toHaveValue('nvr');
  await row(page, 'Door').locator('td').nth(1).click();
  await expect(page.locator('#device_type')).toHaveValue('camera');
});
