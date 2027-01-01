// docs/saved-accounts/TC.md TC-SA-3..5. The page as in the extension, with a
// stand-in `chrome`: its host "encrypts" by turning the text round. Each camera
// takes the password `pw-<last digit of its IP>`.

import * as fs from 'node:fs';
import { test, expect, Page } from '@playwright/test';
import { openPage } from './support';

const login = (page: Page) => page.evaluate(() => (window as any).hostRequests as { url: string; username: string; password: string }[]);

/** `saved`: cameras with a saved account; `stale`: those whose password was changed since. */
async function open(page: Page, saved: number[], stale: number[] = []): Promise<void> {
  await page.addInitScript(([ids, old]) => {
    localStorage.setItem('wisenet-saved-devices', JSON.stringify({ kind: 'wisenet-saved-devices', version: 1, devices: [1, 2, 3].map((n) => ({
      name: `CAM-${n}`, ip: `10.0.0.${n}`, mac: n === 3 ? '' : `AA:BB:CC:00:00:0${n}`, port: '80', url: '', protocol: 'http', site: '', note: '',
    })) }));
    const w = window as any;
    w.hostRequests = [];
    const turn = (text: string) => [...text].reverse().join('');
    const mac = (n: number) => `AA:BB:CC:00:00:0${n}`;
    w.stored = { savedAccounts: Object.fromEntries(ids.map((n) => [mac(n), { data: turn(mac(n) + JSON.stringify({ username: `user${n}`, password: old.includes(n) ? 'old' : `pw-${n}` })) }])) };
    const event = () => ({ addListener() {}, removeListener() {} });
    const area = {
      get: (_keys: unknown, done?: (items: object) => void) => { const items = JSON.parse(JSON.stringify(w.stored)); return done ? done(items) : Promise.resolve(items); },
      set: (items: object, done?: () => void) => { Object.assign(w.stored, items); return done ? done() : Promise.resolve(); },
    };
    w.chrome = {
      storage: { local: area, sync: area, session: area, onChanged: event() },
      runtime: {
        id: 'test', onMessage: event(), onConnect: event(), sendMessage: (_m: unknown, done?: (reply: unknown) => void) => done?.({}),
        getURL: (name: string) => name, getManifest: () => ({ version: '0' }),
        connect: () => ({ onMessage: event(), onDisconnect: event(), postMessage() {}, disconnect() {} }),
        connectNative: () => {
          let listener: (message: unknown) => void = () => {};
          return {
            onMessage: { addListener: (fn: typeof listener) => { listener = fn; } }, onDisconnect: event(), disconnect() {},
            postMessage(m: any) {
              const reply = (message: object) => setTimeout(() => listener({ requestId: m.requestId, ...message }), 5);
              if (m.command === 'accountEncrypt') reply({ type: 'accountEncrypted', data: turn(m.mac + JSON.stringify({ username: m.username, password: m.password })) });
              if (m.command === 'accountDecrypt') {
                const text = turn(m.data);
                if (text.startsWith(m.mac)) reply({ type: 'accountDecrypted', ...JSON.parse(text.slice(m.mac.length)) });
                else reply({ type: 'accountError', message: 'another device' });
              }
              if (m.command !== 'httpRequest') return;
              w.hostRequests.push({ url: m.url, username: m.username, password: m.password });
              const { hostname, search } = new URL(m.url);
              if (hostname === w.silent) return;
              if (m.responseType === 'base64' && w.pictures !== undefined) reply({ type: 'httpResponse', status: w.pictures[hostname] === undefined ? 404 : 200, headers: {}, body: w.pictures[hostname] ?? '', bodyEncoding: 'base64' });
              else if (m.password !== `pw-${hostname.at(-1)}`) reply({ type: 'httpResponse', status: 401, headers: {}, body: '' });
              else reply({ type: 'httpResponse', status: 200, headers: {}, body: JSON.stringify(w.readings?.[hostname]?.(search) ?? (search.includes('deviceinfo') ? { Model: `XNV-${hostname}` } : { Initialized: true, MaxChannel: 1 })) });
            },
          };
        },
      },
    };
  }, [saved, stale]);
  await openPage(page);
  // These cameras have no date information, and the page says so over everything.
  await page.addStyleTag({ content: '#myModal { display: none !important; }' });
}

const row = (page: Page, n: number) => page.locator('#device_check_table tbody tr', { hasText: `CAM-${n}` });
const connect = (page: Page, n: number) => page.locator('#datatable tbody tr', { hasText: `CAM-${n}` }).locator('.row-action').first().click();
/** Users of the logins to one camera, without repeats. */
const usersAt = async (page: Page, n: number) => [...new Set((await login(page)).filter(({ url }) => url.includes(`10.0.0.${n}`)).map((one) => `${one.username}/${one.password}`))];

test('TC-SA-3: the check uses each device\'s own account; without one it is not asked', async ({ page }) => {
  await open(page, [1]);
  await page.locator('#discovery_check').click();
  await expect(page.locator('.account-key:visible')).toHaveCount(1);
  await row(page, 2).locator('input').check();
  await expect(page.locator('#device_check_password')).toHaveAttribute('required', '');
  await page.locator('#device_check_all').check();
  await page.locator('#device_check_snapshot').check(); // with the same account
  await page.locator('#device_check_start').click();
  await expect(row(page, 1).locator('td').nth(4)).toHaveText('XNV-10.0.0.1');
  await expect(row(page, 2).locator('td').nth(3)).toHaveText('No saved account');
  expect((await login(page)).some(({ url }) => url.includes('msubmenu=snapshot'))).toBe(true);
  expect(await usersAt(page, 1)).toEqual(['user1/pw-1']);
  expect(await usersAt(page, 2)).toEqual([]);

  // They stay selected for a password. It is saved where the login worked, and
  // the device without a MAC address is told.
  await expect(row(page, 1).locator('input')).not.toBeChecked();
  await expect(row(page, 2).locator('input')).toBeChecked();
  await row(page, 3).locator('input').uncheck();
  await page.locator('#device_check_password').fill('pw-2');
  await page.locator('#device_check_remember').check();
  await page.locator('#device_check_start').click();
  await expect(page.locator('#device_check_account_count')).toHaveText('Saved accounts: 2');
  await row(page, 3).locator('input').check();
  await page.locator('#device_check_password').fill('pw-3');
  await page.locator('#device_check_start').click();
  await expect(page.locator('#device_check_message')).toHaveText('Accounts not saved: 1 (without a MAC address no account is saved)');

  await row(page, 1).locator('input').check();
  await page.locator('#device_check_forget').click();
  await expect(page.locator('#device_check_account_count')).toHaveText('Saved accounts: 1');
  await expect(row(page, 1).locator('.account-key')).toBeHidden();
});

test('TC-SA-4: Connect uses the saved account for that device only', async ({ page }) => {
  await open(page, [1, 2]);
  const password = page.locator('#password');
  await password.fill('typed');
  await password.dispatchEvent('change');
  await connect(page, 1);
  await expect.poll(() => usersAt(page, 1)).toEqual(['user1/pw-1']);

  // The next device has its own, and one without gets back what was typed.
  await connect(page, 2);
  await expect.poll(() => usersAt(page, 2)).toEqual(['user2/pw-2']);
  await page.locator('#datatable tbody tr', { hasText: 'CAM-3' }).locator('td').first().click();
  await expect(password).toHaveValue('typed');
  await expect(page.locator('#username')).toHaveValue('admin');
  await connect(page, 3);
  await expect.poll(() => usersAt(page, 3)).toEqual(['admin/typed']);

  // Another address typed by hand does not get the last device's account.
  await connect(page, 1);
  await expect(password).toHaveValue('pw-1');
  await page.locator('#hostname').fill('10.0.0.9');
  await page.locator('#hostname').dispatchEvent('change');
  await expect(password).toHaveValue('typed');
  expect((await login(page)).filter(({ url, password: sent }) => url.includes('10.0.0.9') && sent === 'pw-1')).toEqual([]);
});

test('TC-SA-5: a refused saved account is not used again; Connect works without a password', async ({ page }) => {
  await open(page, [1, 2], [2]);
  await page.locator('#datatable tbody tr', { hasText: 'CAM-1' }).locator('td').first().click();
  await page.locator('#camera_connect').click();
  await expect.poll(() => usersAt(page, 1)).toEqual(['user1/pw-1']);

  await connect(page, 2);
  await expect.poll(() => usersAt(page, 2)).toEqual(['user2/old']);
  await expect.poll(() => page.evaluate(() => (window as any).stored.savedAccounts['AA:BB:CC:00:00:02'].refused)).toBe(true);
  const before = (await login(page)).length;
  await page.locator('#discovery_check').click();
  await row(page, 1).locator('input').check();
  await row(page, 2).locator('input').check();
  await page.locator('#device_check_start').click();
  await expect(row(page, 1).locator('td').nth(4)).toHaveText('XNV-10.0.0.1');
  await expect(row(page, 2).locator('td').nth(3)).toHaveText('No saved account');
  expect((await login(page)).slice(before).filter(({ url }) => url.includes('10.0.0.2'))).toEqual([]);
});

test('TC-SA-6: nothing that leaves the page has a password', async ({ page }) => {
  await open(page, [1]);
  const log: string[] = [];
  page.on('console', (message) => log.push(message.text()));
  await page.locator('#discovery_check').click();
  await row(page, 1).locator('input').check();
  await page.locator('#device_check_start').click();
  await expect(row(page, 1).locator('td').nth(4)).toHaveText('XNV-10.0.0.1');
  const [download] = await Promise.all([page.waitForEvent('download'), page.locator('#device_check_export').click()]);
  const csv = fs.readFileSync(await download.path(), 'utf8');
  expect(csv).toContain('XNV-10.0.0.1');
  const kept = await page.evaluate(() => JSON.stringify({ ...localStorage }) + JSON.stringify({ ...sessionStorage })
    + [...document.querySelectorAll('textarea')].map((one) => one.value).join('\n'));
  expect(csv + kept + log.join('\n')).not.toContain('pw-1');
});

test('TC-SA-7: the 2x2 view signs in to each camera with its own account', async ({ page }) => {
  await open(page, [1, 2]);
  await page.locator('#discovery_multi').click();
  await expect.poll(() => usersAt(page, 1)).toEqual(['user1/pw-1']);
  await expect.poll(() => usersAt(page, 2)).toEqual(['user2/pw-2']);
  await expect(page.locator('#multi_view_modal')).toContainText('No account: enter user and password'); // CAM-3, and nothing typed
  expect(await usersAt(page, 3)).toEqual([]);
});

const savedPasswords = (page: Page) => page.evaluate(() => Object.fromEntries(Object.entries((window as any).stored.savedAccounts as Record<string, { data: string }>)
  .map(([mac, { data }]) => [mac.at(-1), JSON.parse([...data].reverse().join('').slice(mac.length)).password])));

test('TC-SA-8: "Remember the account" stays as it was left, the same in the card and the dialog', async ({ page }) => {
  await open(page, []);
  const card = page.locator('#remember_account_checkbox');
  const dialog = page.locator('#device_check_remember');
  await expect(card).not.toBeChecked();
  await page.locator('#discovery_check').click();
  await dialog.check();
  await expect(page.locator('#device_check_hint')).toContainText('saves it encrypted');
  await page.keyboard.press('Escape');
  await expect(card).toBeChecked();
  await page.reload();
  await expect(card).toBeChecked();
  await page.locator('#discovery_check').click();
  await expect(dialog).toBeChecked();
  await expect(page.locator('#device_check_hint')).toContainText('saves it encrypted');
  await page.keyboard.press('Escape');
  await card.uncheck();
  await page.locator('#discovery_check').click();
  await expect(dialog).not.toBeChecked();
});

test('TC-SA-9: Connect saves the typed account after a login, only when asked', async ({ page }) => {
  await open(page, [2]);
  const message = page.locator('#remember_account_message');
  const type = async (password: string) => {
    await page.locator('#password').fill(password);
    await page.locator('#password').dispatchEvent('change');
  };
  await type('pw-1');
  await connect(page, 1);
  await expect(page.locator('#device_summary')).toContainText('XNV-10.0.0.1');
  expect(await savedPasswords(page)).toEqual({ 2: 'pw-2' }); // off

  await page.locator('#remember_account_checkbox').check();
  await type('wrong');
  await connect(page, 1);
  await expect(page.locator('#connection_status_text')).toContainText('401');
  expect(await savedPasswords(page)).toEqual({ 2: 'pw-2' });

  await type('pw-1');
  await connect(page, 1);
  await expect(message).toHaveText('An account is saved for this device');
  expect(await savedPasswords(page)).toEqual({ 1: 'pw-1', 2: 'pw-2' });

  // Another device's own account goes first, and the typed one is not saved for it.
  await connect(page, 2);
  await expect.poll(() => usersAt(page, 2)).toEqual(['user2/pw-2']);
  await expect(message).toBeEmpty();

  // Without a MAC address, neither in the list nor from the device.
  await page.locator('#datatable tbody tr', { hasText: 'CAM-3' }).locator('td').first().click();
  await type('pw-3');
  await connect(page, 3);
  await expect(message).toHaveText('Accounts not saved: 1 (without a MAC address no account is saved)');
  expect(await savedPasswords(page)).toEqual({ 1: 'pw-1', 2: 'pw-2' });
});

test('TC-SA-14: a warning before an account is saved for a device without HTTPS', async ({ page }) => {
  await open(page, []);
  const text = 'Without HTTPS the login is not encrypted: others on the network can record it and try to guess the password.';
  const card = page.locator('#remember_account_warning');
  await expect(card).toBeHidden();
  await page.locator('#remember_account_checkbox').check();
  await expect(card).toHaveText(text);
  await expect(card).toBeVisible();
  await page.locator('label[for="https_radio"]').click();
  await expect(card).toBeHidden();
  // Selecting an HTTP device in the list sets the protocol without an event.
  await page.locator('#datatable tbody tr', { hasText: 'CAM-1' }).locator('td').first().click();
  await expect(card).toBeVisible();

  await page.evaluate(() => window.dispatchEvent(new CustomEvent('discover', { detail: { data: {
    DeviceName: 'CAM-4', IPAddress: '10.0.0.4', MACAddress: 'AA:BB:CC:00:00:04', Port: '443', URL: '', Protocol: 'https',
  } } })));
  await expect(page.locator('#datatable tbody tr', { hasText: 'CAM-4' })).toBeVisible();
  await page.locator('#discovery_check').click();
  const dialog = page.locator('#device_check_warning');
  await page.locator('#device_check_all').check();
  await expect(dialog).toBeEmpty(); // nothing typed, so nothing would be saved
  await page.locator('#device_check_password').fill('pw-1');
  await expect(dialog).toHaveText(`Without HTTPS: 3 · ${text}`);
  await page.locator('#device_check_remember').uncheck();
  await expect(dialog).toBeEmpty();
  await page.locator('#device_check_remember').check();
  for (const n of [2, 3]) await row(page, n).locator('input').uncheck();
  await expect(dialog).toHaveText(`Without HTTPS: 1 · ${text}`);
  await row(page, 1).locator('input').uncheck();
  await expect(row(page, 4).locator('input')).toBeChecked();
  await expect(dialog).toBeEmpty();

  // It only warns: the account is saved.
  await row(page, 4).locator('input').uncheck();
  await row(page, 1).locator('input').check();
  await page.locator('#device_check_start').click();
  await expect(page.locator('#device_check_account_count')).toHaveText('Saved accounts: 1');
  await page.keyboard.press('Escape');
  await page.locator('#discovery_check').click();
  await expect(dialog).toBeEmpty();
});

/** The page with the check at the start turned on, `found` answering the discovery. */
async function openAtStart(page: Page, saved: number[], stale: number[], found: number[]): Promise<void> {
  await page.clock.install();
  await page.addInitScript(() => localStorage.setItem('wisenet-check-accounts-at-start', '1'));
  await open(page, saved, stale);
  await page.evaluate((ids) => ids.forEach((n) => window.dispatchEvent(new CustomEvent('discover', { detail: { data: {
    DeviceName: `CAM-${n}`, IPAddress: `10.0.0.${n}`, MACAddress: `AA:BB:CC:00:00:0${n}`, Port: '80', URL: '', Protocol: 'http',
  } } }))), found);
}

test('TC-SA-10: the check at the start tells which logins no longer work, and leads to a new password', async ({ page }) => {
  await openAtStart(page, [1, 2, 3, 4], [2], [1, 2, 5]);
  const status = page.locator('#account_check_text');
  await page.clock.fastForward(14000);
  expect(await login(page)).toEqual([]);
  await page.clock.fastForward(2000);
  // CAM-3 is only a saved device: another one can have its address now.
  await expect(status).toHaveText('Saved accounts OK: 1 · Login refused: 1 · Not in the list: 2');
  await expect(status).toHaveAttribute('title', 'CAM-2 (10.0.0.2): Authentication failed (401)');
  expect((await login(page)).map(({ url, username }) => `${new URL(url).hostname} ${username}`).sort()).toEqual(['10.0.0.1 user1', '10.0.0.2 user2']);

  await page.locator('#datatable_search').fill('CAM-1'); // hides the one to fix
  await page.locator('#account_check_fix').click();
  await expect(page.locator('#account_check_status')).toBeHidden();
  await expect(page.locator('#device_check_password')).toBeFocused();
  await expect(row(page, 2).locator('input')).toBeChecked();
  await expect(page.locator('#device_check_table tbody input:checked')).toHaveCount(1);
  await page.locator('#device_check_remember').check();
  await page.locator('#device_check_password').fill('pw-2');
  await page.locator('#device_check_start').click();
  await expect(row(page, 2).locator('.account-key')).toBeVisible();
  expect(await savedPasswords(page)).toMatchObject({ 2: 'pw-2' });
});

test('TC-SA-11: the check at the start: off at first, once in a session, and ended by the dialog', async ({ page, context }) => {
  await page.clock.install();
  await open(page, [1]);
  await page.locator('#settings_button').click();
  const setting = page.locator('#settings_account_check_enabled');
  await expect(setting).not.toBeChecked();
  await setting.check();
  expect(await page.evaluate(() => localStorage.getItem('wisenet-check-accounts-at-start'))).toBe('1');

  const second = await context.newPage();
  await openAtStart(second, [1], [], [1]);
  await second.evaluate(() => { (window as any).stored.accountCheckDone = true; });
  await second.clock.fastForward(20000);
  await second.waitForTimeout(300);
  expect(await login(second)).toEqual([]);
  await expect(second.locator('#account_check_status')).toBeHidden();

  // No answer from CAM-9, so it waits for the second try.
  const third = await context.newPage();
  await openAtStart(third, [1, 9], [], [1, 9]);
  await third.evaluate(() => { (window as any).silent = '10.0.0.9'; });
  await third.clock.fastForward(16000);
  await expect(third.locator('#account_check_text')).toHaveText(/^Checking saved accounts: \d of 2$/);
  await expect.poll(async () => (await login(third)).length).toBe(2);
  await third.locator('#discovery_check').click();
  await expect(third.locator('#account_check_status')).toBeHidden();
  await third.clock.fastForward(60000);
  await third.waitForTimeout(300);
  expect((await login(third)).length).toBe(2);
});

// docs/window-ui/TC.md TC-139 (FR-2.21).
test('TC-139: the device status shows problems first, reads again, and leaves refused accounts alone', async ({ page }) => {
  await page.clock.install();
  await open(page, [1, 2]);
  const answer = (storage: string, offset: number) => page.evaluate(([status, seconds]) => {
    const w = window as any;
    w.readings = Object.fromEntries(['10.0.0.1', '10.0.0.2'].map((ip) => [ip, (search: string) => {
      if (search.includes('storageinfo')) return { Storages: [{ Type: 'SD', Enable: true, Status: ip === '10.0.0.2' ? status : 'Active', TotalSpace: '200', UsedSpace: '50' }] };
      if (search.includes('general')) return { RecordSetup: [{ Channel: 0, NormalMode: 'Full', EventMode: 'None' }] };
      if (search.includes('msubmenu=date')) return { UTCTime: new Date(Date.now() - (seconds as number) * 1000).toISOString().slice(0, 19).replace('T', ' '), SyncType: 'NTP' };
      return undefined;
    }]));
  }, [storage, offset] as const);
  const rows = page.locator('#site_status_table tbody tr');
  const message = page.locator('#site_status_message');
  const cell = (row: number, column: number) => rows.nth(row).locator('td').nth(column);

  await answer('Error', 0);
  await page.locator('#discovery_status').click();
  await expect(message).toContainText('OK: 1, attention: 1, not readable: 0 · Without a saved account, not asked: 1 · Last read:');
  await expect(cell(0, 0)).toHaveText('CAM-2');
  await expect(cell(0, 2)).toHaveText('Storage: SD Error');
  await expect(cell(1, 2)).toHaveText('OK');
  await expect(cell(1, 5)).toHaveText('Full / None');
  const since = await cell(0, 3).innerText();
  expect((await login(page)).filter(({ url }) => url.includes('deviceinfo')).map(({ username }) => username).sort()).toEqual(['user1', 'user2']);

  // Read again by itself; the same problem goes on since then.
  await page.clock.fastForward('05:01');
  await expect.poll(async () => (await login(page)).filter(({ url }) => url.includes('deviceinfo')).length).toBe(4);
  await expect(message).toContainText('Last read:');
  await expect(cell(0, 3)).toHaveText(since);

  // A camera that is off comes first, with its last answer; a clock that is wrong is told.
  await answer('Active', 120);
  await page.evaluate(() => { (window as any).silent = '10.0.0.1'; });
  await page.locator('#site_status_now').click();
  await expect(cell(0, 0)).toHaveText('CAM-2');
  await expect(cell(0, 2)).toContainText('Clock differs by -0:0');
  await page.clock.fastForward('00:15');
  await expect(cell(0, 0)).toHaveText('CAM-1');
  await expect(cell(0, 2)).toHaveText('No answer');
  await expect(cell(0, 7)).not.toHaveText('');
  await expect(message).toContainText('OK: 0, attention: 1, not readable: 1');

  // Closed: nothing more is asked.
  await page.keyboard.press('Escape');
  const asked = (await login(page)).length;
  await page.clock.fastForward('10:00');
  expect(await login(page)).toHaveLength(asked);
});

test('TC-139: a refused account is asked once', async ({ page }) => {
  await page.clock.install();
  await open(page, [1, 2], [2]);
  await page.locator('#discovery_status').click();
  await expect(page.locator('#site_status_table tbody tr').first()).toContainText('Authentication failed (401)');
  await expect(page.locator('#site_status_message')).toContainText('not readable: 1');
  await page.locator('#site_status_now').click();
  await expect(page.locator('#site_status_message')).toContainText('Last read:');
  expect((await login(page)).filter(({ url }) => url.includes('10.0.0.2'))).toHaveLength(1);
  await expect(page.locator('#site_status_table tbody tr').first()).toContainText('Authentication failed (401)');
});

// docs/window-ui/TC.md TC-150 (FR-2.30).
test('TC-150: pictures with a problem, and references', async ({ page }) => {
  await page.clock.install();
  await open(page, [1, 2]);
  /** A made-up street; `shift` in parts of the width, `seed` for the noise. */
  const show = (pictures: Record<string, { shift?: number; blur?: number; light?: number; seed?: number } | null>) => page.evaluate((wanted) => {
    (window as any).pictures = Object.fromEntries(Object.entries(wanted).filter(([, one]) => one !== null).map(([ip, one]) => {
      const canvas = document.createElement('canvas');
      [canvas.width, canvas.height] = [1280, 720];
      const context = canvas.getContext('2d')!;
      const { shift = 0, blur = 0, light = 1, seed = 1 } = one!;
      let state = 7; // the same street each time
      const random = () => (state = state * 16807 % 2147483647) / 2147483647;
      context.fillStyle = '#8a9';
      context.fillRect(0, 0, 1280, 720);
      for (let i = 0; i < 90; i++) {
        context.fillStyle = `hsl(${random() * 360} 40% ${20 + random() * 60}%)`;
        context.fillRect(random() * 2000 - 360 - shift * 1280, random() * 720, 20 + random() * 200, 20 + random() * 200);
      }
      if (blur > 0 || light !== 1) { // once for the whole picture: for each part of it, it took seconds
        const sharp = document.createElement('canvas');
        [sharp.width, sharp.height] = [1280, 720];
        sharp.getContext('2d')!.drawImage(canvas, 0, 0);
        context.filter = `blur(${blur}px) brightness(${light})`;
        context.drawImage(sharp, 0, 0);
        context.filter = 'none';
      }
      state = seed * 1000 + 1;
      for (let i = 0; i < 300; i++) { // little is left of the noise of a sensor in a picture that was made small
        context.fillStyle = `rgba(${random() > 0.5 ? '255,255,255' : '0,0,0'},0.04)`;
        context.fillRect(random() * 1280, random() * 720, 3, 3);
      }
      return [ip, canvas.toDataURL('image/jpeg', 0.85).split(',')[1]];
    }));
  }, pictures);
  const line = (n: number) => page.locator('#site_status_table tbody tr', { hasText: `CAM-${n}` });
  const state = (n: number) => line(n).locator('td').nth(2);
  const picture = (n: number) => line(n).locator('td').nth(8);
  const message = page.locator('#site_status_message');
  const readNow = async () => {
    await page.clock.fastForward('00:40');
    await page.locator('#site_status_now').click();
    await expect(page.locator('#site_status_now')).toBeEnabled();
  };

  // Off at first: no picture is taken.
  await show({ '10.0.0.1': {}, '10.0.0.2': null });
  await page.locator('#discovery_status').click();
  await expect(message).toContainText('Last read:');
  await expect(page.locator('#site_status_picture_column')).toBeHidden();
  expect((await login(page)).some(({ url }) => url.includes('snapshot'))).toBe(false);

  await page.locator('#site_status_pictures').check();
  await expect(picture(1)).toContainText('No reference');
  await expect(picture(2)).toHaveText('Not available');
  await expect(state(2)).toHaveText('OK'); // not read is no problem by itself
  await show({ '10.0.0.1': { seed: 5 }, '10.0.0.2': {} });
  await readNow();
  await expect(state(1)).toHaveText('OK');
  await page.locator('#site_status_accept').click();
  await expect(picture(2)).toContainText('Reference: ');
  await expect(page.locator('#site_status_accept')).toBeDisabled();

  // Darker, and another noise: nothing is wrong. The same picture again: frozen.
  await show({ '10.0.0.1': { light: 0.5, seed: 2 }, '10.0.0.2': {} });
  await readNow();
  await expect(state(1)).toHaveText('OK');
  await expect(state(2)).toHaveText('Picture: frozen');
  await expect(message).toContainText('attention: 1');

  await show({ '10.0.0.1': { shift: 0.15, seed: 3 }, '10.0.0.2': { blur: 8, seed: 3 } });
  await readNow();
  await expect(state(1)).toHaveText('Picture: another view than the reference');
  await expect(state(2)).toHaveText('Picture: blurred');
  await page.screenshot({ path: test.info().outputPath('pictures.png') });

  // Turned on purpose: its own button takes the new view.
  const accept = line(1).getByRole('button');
  await accept.click();
  await expect(state(1)).toHaveText('OK');
  await expect(accept).toBeFocused();

  await show({ '10.0.0.1': { light: 0, seed: 6 }, '10.0.0.2': { seed: 6 } });
  await readNow();
  await expect(state(1)).toHaveText('Picture: black');
  await expect(state(2)).toHaveText('OK');

  // References stay, pictures don't.
  const kept = await page.evaluate(() => JSON.stringify({ ...localStorage }));
  expect(kept).not.toContain('data:image');
  expect(Object.keys(JSON.parse(JSON.parse(kept)['wisenet-picture-references']))).toHaveLength(2);
  await page.keyboard.press('Escape');
  await show({ '10.0.0.1': { shift: 0.15, seed: 4 }, '10.0.0.2': { shift: 0.3, seed: 4 } });
  await page.locator('#discovery_status').click();
  await expect(state(1)).toHaveText('OK');
  await expect(state(2)).toHaveText('Picture: another view than the reference');
  await page.locator('#site_status_pictures').uncheck();
  await expect(state(2)).toHaveText('OK');
});

// docs/window-ui/TC.md TC-154 (FR-2.32).
test('TC-154: cameras on a floor plan', async ({ page }) => {
  await open(page, [1, 2], [2]); // 2: the saved password is an old one
  const picture = page.locator('#plan_picture');
  const marker = (n: number) => page.locator('.plan-camera', { hasText: `CAM-${n}` });
  const message = page.locator('#plan_message');
  const openPlan = () => page.locator('#discovery_plan').click();
  const middle = async (n: number) => { // in parts of the picture
    const [box, one] = [(await picture.boundingBox())!, (await marker(n).boundingBox())!];
    return [(one.x + one.width / 2 - box.x) / box.width, (one.y + one.height / 2 - box.y) / box.height].map((part) => Math.round(part * 100) / 100);
  };
  const clickAt = async (x: number, y: number) => {
    const { width, height } = (await picture.boundingBox())!;
    await picture.click({ position: { x: x * width, y: y * height } });
  };

  await openPlan();
  await expect(page.locator('#plan_empty')).toBeVisible();
  await page.locator('#plan_picture_file').setInputFiles({ name: 'x.png', mimeType: 'image/png', buffer: Buffer.from('no picture') });
  await expect(message).toHaveText('This file is no picture that can be shown');
  const drawing = `<svg xmlns="http://www.w3.org/2000/svg" width="1000" height="500"><rect x="20" y="20" width="960" height="460" fill="none" stroke="#333" stroke-width="8"/>
    <path d="M400 20v300M400 320h300M700 320v160" stroke="#333" stroke-width="8" fill="none"/><text x="150" y="200" font-size="36">Hall</text><text x="520" y="200" font-size="36">Office</text></svg>`;
  await page.locator('#plan_picture_file').setInputFiles({ name: 'Floor 1.svg', mimeType: 'image/svg+xml', buffer: Buffer.from(drawing) });
  await expect(picture).toBeVisible();
  await expect(page.locator('#plan_name')).toHaveValue('Floor 1');
  await expect(page.locator('#plan_image')).toHaveAttribute('src', /^data:image\/webp;base64,/);

  // Arranging is on for a new plan. After the first the next camera is ready.
  await expect(page.locator('#plan_edit')).toBeChecked();
  await page.locator('#plan_camera').selectOption({ label: 'CAM-1 (10.0.0.1)' });
  await clickAt(0.2, 0.5);
  await expect(page.locator('#plan_camera')).toHaveValue('AA:BB:CC:00:00:02');
  await clickAt(0.6, 0.3);
  await clickAt(0.8, 0.8);
  await expect(page.locator('.plan-camera')).toHaveCount(3);
  expect(await middle(1)).toEqual([0.2, 0.5]);
  // By mouse, and by keyboard.
  const box = (await picture.boundingBox())!;
  const from = (await marker(1).boundingBox())!;
  await page.mouse.move(from.x + 13, from.y + 13);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width * 0.25, box.y + box.height * 0.6, { steps: 5 });
  await page.mouse.move(box.x + box.width * 0.3, box.y + box.height * 0.7, { steps: 5 });
  await page.mouse.up();
  expect(await middle(1)).toEqual([0.3, 0.7]);
  await marker(1).focus();
  await page.keyboard.press('ArrowLeft');
  await page.keyboard.press('ArrowLeft');
  await expect(marker(1)).toBeFocused();
  expect(await middle(1)).toEqual([0.28, 0.7]);
  await marker(3).click();
  await page.locator('#plan_remove').click();
  await expect(marker(3)).toHaveCount(0);
  expect(await page.locator('#outage_modal').isVisible()).toBe(false);

  // The state, as in Device status, also in words.
  await expect(marker(1)).toHaveAttribute('data-level', 'ok');
  await expect(marker(1)).toHaveAttribute('aria-label', 'CAM-1 (10.0.0.1) – OK');
  await expect(marker(2)).toHaveAttribute('data-level', /down|attention/);
  await page.screenshot({ path: test.info().outputPath('plan.png') });

  // Kept in this browser; nothing is asked any more once it is closed.
  await page.locator('#plan_name').fill('Ground floor');
  await page.locator('#plan_name').press('Enter');
  await page.keyboard.press('Escape');
  await expect(page.locator('#plan_modal')).toBeHidden();
  await openPlan();
  await expect(page.locator('#plan_edit')).not.toBeChecked();
  await expect(page.locator('#plan_select option')).toHaveText(['Ground floor']);
  await expect(page.locator('.plan-camera')).toHaveCount(2);

  // Out and in again: the same plan, not a second one.
  const [download] = await Promise.all([page.waitForEvent('download'), page.locator('#plan_export').click()]);
  const file = await download.path();
  await page.locator('#plan_import_file').setInputFiles(file);
  await expect(message).toHaveText('1 plans imported');
  await expect(page.locator('#plan_select option')).toHaveCount(1);

  // A click plays it, with its saved account.
  await marker(1).click();
  await expect(page.locator('#plan_modal')).toBeHidden();
  await expect(page.locator('#hostname')).toHaveValue('10.0.0.1');
  await expect(page.locator('#username')).toHaveValue('user1');

  await page.locator('#datatable_search').fill('CAM-2');
  await openPlan();
  await marker(1).click();
  await expect(message).toHaveText('CAM-1 is not in the list now. Check the search and the site filter.');
  page.once('dialog', (ask) => void ask.accept());
  await page.locator('#plan_edit').check();
  await page.locator('#plan_delete').click();
  await expect(page.locator('#plan_empty')).toBeVisible();
});
