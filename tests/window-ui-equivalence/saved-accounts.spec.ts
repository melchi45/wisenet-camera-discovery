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
              if (m.password !== `pw-${hostname.at(-1)}`) reply({ type: 'httpResponse', status: 401, headers: {}, body: '' });
              else reply({ type: 'httpResponse', status: 200, headers: {}, body: JSON.stringify(search.includes('deviceinfo') ? { Model: `XNV-${hostname}` } : { Initialized: true, MaxChannel: 1 }) });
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

const saved = (page: Page) => page.evaluate(() => Object.fromEntries(Object.entries((window as any).stored.savedAccounts as Record<string, { data: string }>)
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
  expect(await saved(page)).toEqual({ 2: 'pw-2' }); // off

  await page.locator('#remember_account_checkbox').check();
  await type('wrong');
  await connect(page, 1);
  await expect(page.locator('#connection_status_text')).toContainText('401');
  expect(await saved(page)).toEqual({ 2: 'pw-2' });

  await type('pw-1');
  await connect(page, 1);
  await expect(message).toHaveText('An account is saved for this device');
  expect(await saved(page)).toEqual({ 1: 'pw-1', 2: 'pw-2' });

  // Another device's own account goes first, and the typed one is not saved for it.
  await connect(page, 2);
  await expect.poll(() => usersAt(page, 2)).toEqual(['user2/pw-2']);
  await expect(message).toBeEmpty();

  // Without a MAC address, neither in the list nor from the device.
  await page.locator('#datatable tbody tr', { hasText: 'CAM-3' }).locator('td').first().click();
  await type('pw-3');
  await connect(page, 3);
  await expect(message).toHaveText('Accounts not saved: 1 (without a MAC address no account is saved)');
  expect(await saved(page)).toEqual({ 1: 'pw-1', 2: 'pw-2' });
});
