// docs/window-ui/TC.md "Extension target". The tests share one browser and run
// in order; each leaves discovery running.

import { test, expect, Page, Worker } from '@playwright/test';
import { execFileSync, spawn } from 'child_process';
import crypto from 'crypto';
import dgram from 'dgram';
import fs from 'fs';
import http from 'http';
import https from 'https';
import { AddressInfo } from 'net';
import path from 'path';
import WebSocket, { WebSocketServer } from 'ws';
import { EXTENSION_ID, ExtensionBrowser, FakeCamera } from './support';

const ROOT = path.join(__dirname, '..', '..');
const DEMO_URL = 'https://melchi45.github.io/wisenet-camera-discovery/window.html';
// Not the default 47711, which an installed extension may be using here.
const WS_PORT = 39789;

// The native host is registered with install-host.sh in a throwaway profile.
test.skip(process.platform !== 'linux', 'Linux only: elsewhere it would touch the real registration');

const browser = new ExtensionBrowser();
const camera = new FakeCamera();

test.beforeAll(async () => {
  await camera.start();
  browser.installHost();
  await browser.launch();
});

test.afterAll(async () => {
  await browser.close();
  camera.stop();
  browser.remove();
});

/** Whether the service worker holds a native host connection. */
function hostConnected(worker: Worker): Promise<boolean> {
  return worker.evaluate(() => (globalThis as any).socket.hostPort !== null);
}

async function openSettings(page: Page): Promise<void> {
  await page.locator('#settings_button').click();
  await expect(page.locator('#settings_modal')).toBeVisible();
}

test('TC-EXT-1: discovery runs without a window, and a new window catches up', async () => {
  expect(browser.worker.url()).toBe(`chrome-extension://${EXTENSION_ID}/background.js`);
  // Through the native host: the request reached the camera before any page.
  await expect.poll(() => camera.requests).toBeGreaterThan(0);
  await expect
    .poll(() => browser.worker.evaluate(() => Object.keys((globalThis as any).socket.knownDevices)))
    .toContain('192.168.77.10');

  const page = await browser.openWindow();
  await expect(page.locator('#datatable tbody')).toContainText('192.168.77.10');

  // A device found while the window is open reaches it too.
  camera.ip = '192.168.77.11';
  camera.announce();
  await expect(page.locator('#datatable tbody')).toContainText('192.168.77.11');
  await page.close();
});

test('TC-EXT-2: the automatic discovery switch stops and starts the native host', async () => {
  const page = await browser.openWindow();
  const toggle = page.locator('#auto_discovery_toggle');
  await expect(toggle).toBeChecked();
  expect(await hostConnected(browser.worker)).toBe(true);

  await toggle.evaluate((el: HTMLInputElement) => el.click());
  await expect.poll(() => hostConnected(browser.worker)).toBe(false);

  const before = camera.requests;
  await toggle.evaluate((el: HTMLInputElement) => el.click());
  await expect.poll(() => hostConnected(browser.worker)).toBe(true);
  await expect.poll(() => camera.requests).toBeGreaterThan(before);
  await page.close();
});

test('TC-EXT-3: the web demo gets the device list from the extension; other pages do not', async () => {
  // The page as GitHub Pages serves it: this build's files, with window.js
  // compiled the way pages.yml does.
  const outDir = path.join(ROOT, 'build', 'static-demo-test');
  execFileSync('npx', ['vite', 'build', '--config', path.join('src', 'shared-v2', 'vite.config.ts'), '--outDir', outDir], {
    cwd: ROOT,
    env: { ...process.env, WISENET_STATIC_DEMO: '1' },
    stdio: 'pipe',
  });
  const page = await browser.context.newPage();
  await page.route('https://melchi45.github.io/**', (route) => {
    const name = new URL(route.request().url()).pathname.replace('/wisenet-camera-discovery/', '');
    const file = name === 'window.js' ? path.join(outDir, name) : path.join(ROOT, 'dist', 'shared-v2-preview', name);
    return fs.existsSync(file) ? route.fulfill({ path: file }) : route.fulfill({ status: 404 });
  });
  await page.goto(`${DEMO_URL}?transport=extension`);
  await expect(page.locator('#static_demo_banner')).toHaveAttribute('data-state', 'connected');
  await expect(page.locator('#datatable tbody')).toContainText('192.168.77.10');

  camera.ip = '192.168.77.12';
  camera.announce();
  await expect(page.locator('#datatable tbody')).toContainText('192.168.77.12');
  await page.close();

  // In the manifest's list, but refused by background.ts's own origin check.
  const refused = await browser.context.newPage();
  await refused.route('http://my.localhost/**', (route) => route.fulfill({ contentType: 'text/html', body: '<p>page</p>' }));
  await refused.goto('http://my.localhost/');
  const result = await refused.evaluate((id) => new Promise((resolve) => {
    const port = (window as any).chrome.runtime.connect(id);
    port.onMessage.addListener(() => resolve('message'));
    port.onDisconnect.addListener(() => resolve('disconnected'));
  }), EXTENSION_ID);
  expect(result).toBe('disconnected');

  // Not in the list: the page has no way to reach the extension at all.
  await refused.route('https://example.com/**', (route) => route.fulfill({ contentType: 'text/html', body: '<p>page</p>' }));
  await refused.goto('https://example.com/');
  expect(await refused.evaluate(() => typeof (window as any).chrome?.runtime?.connect)).toBe('undefined');
  await refused.close();
});

/** Opens the local discovery socket; resolves with the first device or the refusal. */
function askLocalServer(query: string, headers: Record<string, string> = {}): Promise<string> {
  return new Promise((resolve) => {
    const ws = new WebSocket(`ws://127.0.0.1:${WS_PORT}/discover${query}`, { headers });
    ws.on('message', (data) => {
      resolve(JSON.parse(data.toString()).device.chDeviceName);
      ws.close();
    });
    ws.on('unexpected-response', (_req, res) => {
      resolve(`HTTP ${res.statusCode}`);
      ws.terminate();
    });
    ws.on('error', (error: NodeJS.ErrnoException) => resolve(error.code || error.message));
  });
}

/** Starts an MCP server from the copied settings, as an AI app does. */
function askMcpServer(settings: string): Promise<any> {
  const { command, args, env } = JSON.parse(settings).mcpServers.wisenet;
  const child = spawn(command, args, { env: { ...process.env, XDG_DATA_HOME: browser.dataHome, ...env } });
  return new Promise((resolve, reject) => {
    child.on('error', reject);
    child.on('exit', (code) => reject(new Error(`exited with ${code}`)));
    child.stdout.on('data', (line) => resolve(JSON.parse(line.toString()).result.structuredContent));
    child.stdin.write('{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"list_devices"}}\n');
  }).finally(() => child.kill());
}

/** Asks the MCP server at the address in the copied settings. */
async function askMcpAddress(settings: string): Promise<any> {
  const { type, url, headers } = JSON.parse(settings).mcpServers.wisenet;
  expect(type).toBe('http');
  const response = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream', ...headers },
    body: '{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"list_devices"}}',
  });
  return (await response.json()).result.structuredContent;
}

test('TC-EXT-4: the local WebSocket server follows its setting', async () => {
  expect(await askLocalServer('')).toBe('ECONNREFUSED'); // off by default

  const page = await browser.openWindow();
  await openSettings(page);
  const mcp = page.locator('#settings_lds_mcp_copy');
  await expect(mcp).toBeDisabled();
  await expect(page.locator('#settings_lds_mcp_hint')).toContainText('Turn the server on first');
  await page.locator('#settings_lds_port').fill(String(WS_PORT));
  await page.locator('#settings_lds_port').dispatchEvent('change');
  await page.locator('#settings_lds_enabled').check();
  const status = page.locator('#settings_lds_status');
  await expect(status).toContainText(String(WS_PORT));
  await expect(status).toContainText('Running');

  const token = await page.locator('#settings_lds_token').inputValue();
  expect(token).toMatch(/^[0-9a-f]{48}$/);
  expect(await askLocalServer(`?token=${token}`)).toBe('XNV-TEST');
  expect(await askLocalServer('')).toBe('HTTP 401');
  expect(await askLocalServer(`?token=${token}`, { Origin: 'https://example.com' })).toBe('HTTP 403');

  // The page's own clipboard call, without the browser's permission question.
  await page.evaluate(() => {
    Object.defineProperty(navigator, 'clipboard', { value: { writeText: async (text: string) => { (window as any).copied = text; } } });
  });
  await mcp.click();
  await expect(page.locator('#settings_lds_mcp_hint')).toContainText('Copied. Paste it into the MCP settings');
  const copied = await page.evaluate(() => (window as any).copied);
  expect(copied).not.toContain(token); // it finds the server by itself
  const answer = await askMcpServer(copied);
  expect(answer.source).toBe('browser extension');
  expect(answer.devices[0].name).toBe('XNV-TEST');
  await page.locator('#settings_lds_mcp_claude_copy').click();
  await expect(page.locator('#settings_lds_mcp_claude_hint')).toContainText('Run it in a terminal');
  expect(await page.evaluate(() => (window as any).copied)).toMatch(/^claude mcp add wisenet --scope user "--" .*wisenet-udp-host(\.js)?"? --mcp$/);
  const mcpHttp = page.locator('#settings_lds_mcp_http_copy');
  await mcpHttp.click();
  await expect(page.locator('#settings_lds_mcp_http_hint')).toContainText('It contains the token');
  const overHttp = await askMcpAddress(await page.evaluate(() => (window as any).copied));
  expect(overHttp.source).toBe('browser extension');
  expect(overHttp.devices[0].name).toBe('XNV-TEST');

  await page.locator('#settings_lds_enabled').uncheck();
  await expect(mcp).toBeDisabled();
  await expect(mcpHttp).toBeDisabled();
  await expect.poll(() => askLocalServer('')).toBe('ECONNREFUSED');
  await page.close();
});

test('TC-EXT-5: "Bypass Untrusted Certificate" reaches a camera the browser refuses', async ({}, testInfo) => {
  const key = testInfo.outputPath('key.pem');
  const cert = testInfo.outputPath('cert.pem');
  execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '1', '-subj', '/CN=camera', '-keyout', key, '-out', cert], { stdio: 'pipe' });
  const requests: string[] = [];
  const log: string[] = [];
  const server = https.createServer({ key: fs.readFileSync(key), cert: fs.readFileSync(cert) }, (req, res) => {
    log.push(`camera: ${req.method} ${req.url} ${req.headers.authorization ? 'with' : 'without'} authorization`);
    // Digest, as the devices do; the host has to answer the challenge.
    if (!/^Digest username="admin"/.test(req.headers.authorization || '')) {
      res.writeHead(401, { 'WWW-Authenticate': 'Digest realm="camera", nonce="abc", qop="auth"' });
      res.end();
      return;
    }
    requests.push(req.url!);
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ Initialized: true, MaxChannel: 1 }));
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = String((server.address() as AddressInfo).port);

  try {
    const page = await browser.openWindow();
    page.on('console', (message) => log.push(`page: ${message.text()}`));
    page.on('pageerror', (error) => log.push(`page error: ${error.message}`));
    await page.locator('input[name="http_type"][value="https"]').evaluate((el: HTMLInputElement) => el.click());
    for (const [id, value] of [['hostname', '127.0.0.1'], ['port', port], ['username', 'admin'], ['password', 'test-password']]) {
      await page.locator(`#${id}`).fill(value);
      await page.locator(`#${id}`).dispatchEvent('change');
    }
    // The browser itself refuses this certificate, extension page or not.
    expect(await page.evaluate((url) => fetch(url).then(() => 'ok', () => 'refused'), `https://127.0.0.1:${port}/`)).toBe('refused');
    expect(requests).toEqual([]);

    await page.locator('#use_native_tls_proxy_checkbox').check();
    await page.locator('#camera_connect').click();
    try {
      await expect.poll(() => requests[0]).toBe('/stw-cgi/attributes.cgi');
    } catch (error) {
      // The real player package is only installed in CI, so say what happened.
      console.log([await page.locator('#connection_status').innerText(), await page.locator('#connection_hint').innerText(), ...log].join('\n'));
      throw error;
    }
    await page.close();
  } finally {
    server.close();
    server.closeAllConnections();
  }
});

test('TC-EXT-7: a discovered camera on another HTTPS port stays on HTTPS', async () => {
  const page = await browser.openWindow();
  camera.ip = '192.168.77.13';
  camera.httpsPort = 8443;
  camera.announce();
  const target = () => page.evaluate(() => {
    const player = document.querySelector('rtsp-over-websocket') as any;
    return [
      (document.getElementById('https_radio') as HTMLInputElement).checked,
      (document.getElementById('port') as HTMLInputElement).value,
      player.https,
      String(player.port),
    ];
  });
  await page.locator('#datatable tbody tr', { hasText: '192.168.77.13' }).locator('td').nth(1).click();
  await expect.poll(target).toEqual([true, '8443', true, '8443']);

  // The standard ports still pick the scheme, another one keeps it.
  for (const [port, https] of [['80', false], ['8080', false], ['443', true], ['8443', true]] as const) {
    await page.locator('#port').fill(port);
    await page.locator('#port').dispatchEvent('change');
    await expect.poll(target).toEqual([https, port, https, port]);
  }
  camera.httpsPort = 0;
  await page.close();
});

test('TC-EXT-8: "Check devices" reads several devices through the native host', async () => {
  const logins: string[] = [];
  const server = http.createServer((req, res) => {
    const authorization = req.headers.authorization || '';
    if (authorization === '') {
      res.writeHead(401, { 'WWW-Authenticate': 'Digest realm="camera", nonce="abc", qop="auth"' });
      res.end();
      return;
    }
    logins.push(req.url!);
    if (req.url!.includes('msubmenu=snapshot')) {
      res.writeHead(200, { 'Content-Type': 'image/png' });
      res.end(Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64'));
      return;
    }
    res.writeHead(200, { 'Content-Type': 'application/json' });
    if (req.url!.includes('deviceinfo')) res.end(JSON.stringify({ Model: 'XNV-CHECK', FirmwareVersion: '1.2.3', SerialNumber: 'SN1' }));
    else if (req.url!.includes('storageinfo')) res.end(JSON.stringify({ Storages: [{ Type: 'NAS', Enable: true, Status: 'Active', NASConfig: { NASUserID: 'nas-user' } }] }));
    else res.end('{}');
  });
  const refusing = http.createServer((req, res) => {
    if (req.headers.authorization) logins.push('refused');
    res.writeHead(401, { 'WWW-Authenticate': 'Digest realm="camera", nonce="abc", qop="auth"' });
    res.end();
  });
  // Two loopback addresses: the list has one row per IP.
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  await new Promise<void>((resolve) => refusing.listen(0, '127.0.0.2', resolve));

  try {
    const page = await browser.openWindow();
    const log: string[] = [];
    page.on('console', (message) => log.push(message.text()));
    await page.evaluate((ports) => {
      localStorage.setItem('wisenet-saved-devices', JSON.stringify({ kind: 'wisenet-saved-devices', version: 1, devices: ports.map((port, i) => ({
        name: `CHECK-${i + 1}`, ip: `127.0.0.${i + 1}`, mac: '', port: String(port), url: '', protocol: 'http', site: '', note: '',
      })) }));
    }, [server, refusing].map((s) => (s.address() as AddressInfo).port));
    await page.reload();
    await page.locator('#discovery_check').click();
    const row = (name: string) => page.locator('#device_check_table tbody tr', { hasText: name });
    await row('CHECK-1').locator('input').check();
    await row('CHECK-2').locator('input').check();
    await page.locator('#device_check_password').fill('test-password');
    await page.locator('#device_check_snapshot').check();
    await page.locator('#device_check_start').click();
    await expect(row('CHECK-1')).toContainText('XNV-CHECK');
    await expect(row('CHECK-1')).toContainText('NAS Active');
    await expect(row('CHECK-1').locator('td').nth(8)).toHaveText('Not available');
    await expect(row('CHECK-2').locator('td').nth(3)).toHaveText('Authentication failed (401)');
    await expect(row('CHECK-1').locator('td').nth(11).locator('img')).toBeVisible();
    expect(logins).toHaveLength(6);
    expect(logins.filter((url) => url === 'refused')).toHaveLength(1); // one attempt: devices lock the account
    expect(log.join('\n')).not.toMatch(/nas-user|test-password/);

    // FR-12.15: for AI apps only when allowed. An installed Chrome can have a home of its own.
    const file = path.join(process.env.WISENET_TEST_DATA_HOME || browser.dataHome, 'WisenetIPInstaller', 'device-checks.json');
    expect(fs.existsSync(file)).toBe(false);
    await page.keyboard.press('Escape');
    await openSettings(page);
    await page.locator('#settings_share_checks_enabled').check();
    await page.reload();
    await page.locator('#discovery_check').click();
    await row('CHECK-1').locator('input').check();
    await page.locator('#device_check_password').fill('test-password');
    await page.locator('#device_check_snapshot').check();
    await page.locator('#device_check_start').click();
    await expect.poll(() => fs.existsSync(file)).toBe(true);
    const shared = fs.readFileSync(file, 'utf8');
    expect(JSON.parse(shared).checks).toMatchObject([{ name: 'CHECK-1', ip: '127.0.0.1', model: 'XNV-CHECK', firmware: '1.2.3', storage: [{ type: 'NAS', status: 'Active' }], recording: 'not available' }]);
    expect(shared).not.toMatch(/nas-user|test-password|admin|base64/);
    await page.keyboard.press('Escape');
    await openSettings(page);
    await expect(page.locator('#settings_share_checks_enabled')).toBeChecked();
    await page.locator('#settings_share_checks_enabled').uncheck();
    await expect.poll(() => fs.existsSync(file)).toBe(false);

    // FR-12.16: pictures need their own setting, and a tick for each check.
    const folder = path.join(path.dirname(file), 'snapshots');
    const pictures = (): string[] => (fs.existsSync(folder) ? fs.readdirSync(folder) : []);
    const forAi = page.locator('#device_check_snapshot_ai');
    const checkOne = async (share: boolean): Promise<void> => {
      await page.reload();
      await page.locator('#discovery_check').click();
      await row('CHECK-1').locator('input').check();
      await page.locator('#device_check_password').fill('test-password');
      await page.locator('#device_check_snapshot').check();
      if (share) await forAi.check();
      await page.locator('#device_check_start').click();
      await expect(row('CHECK-1').locator('td').nth(11).locator('img')).toBeVisible();
      await expect(page.locator('#device_check_stop')).toBeDisabled(); // the run is over, with what it shares
    };
    expect(pictures()).toEqual([]);
    await checkOne(false);
    await expect(forAi).toBeHidden();
    await page.keyboard.press('Escape');
    await openSettings(page);
    await page.locator('#settings_share_snapshots_enabled').check();
    await checkOne(false);
    await expect(forAi).toBeVisible();
    await expect(forAi).not.toBeChecked();
    expect(pictures()).toEqual([]);
    await checkOne(true);
    await expect(page.locator('#device_check_message')).toHaveText('');
    expect(pictures()).toHaveLength(1);
    const picture = fs.readFileSync(path.join(folder, pictures()[0]), 'utf8');
    expect(Object.keys(JSON.parse(picture)).sort()).toEqual(['ip', 'jpeg', 'mac', 'name', 'takenAt']);
    expect(picture).not.toMatch(/test-password|admin/);
    expect(fs.existsSync(file)).toBe(false); // the results have a setting of their own
    if (process.env.SHOT) await page.screenshot({ path: process.env.SHOT + '-dialog.png' });
    await page.keyboard.press('Escape');
    await page.locator('#discovery_check').click();
    await expect(forAi).not.toBeChecked();
    await page.keyboard.press('Escape');
    await openSettings(page);
    if (process.env.SHOT) { await page.locator('#settings_share_checks').scrollIntoViewIfNeeded(); await page.locator('#settings_share_checks').screenshot({ path: process.env.SHOT + '-settings.png' }); }
    await page.locator('#settings_share_snapshots_enabled').uncheck();
    await expect.poll(() => fs.existsSync(folder)).toBe(false);
    await page.evaluate(() => localStorage.removeItem('wisenet-saved-devices'));
    await page.close();
  } finally {
    [server, refusing].forEach((s) => { s.close(); s.closeAllConnections(); });
  }
});

test('TC-EXT-6: "open at browser startup" opens the window in the next session', async () => {
  const windowUrl = `chrome-extension://${EXTENSION_ID}/window.html`;
  const page = await browser.openWindow();
  await openSettings(page);
  await page.locator('#settings_startup_window_enabled').check();
  await expect
    .poll(() => browser.worker.evaluate(async () => (await (globalThis as any).chrome.storage.local.get('openWindowOnStartup')).openWindowOnStartup?.enabled))
    .toBe(true);
  await page.close();

  await browser.close();
  await browser.launch();
  await expect.poll(() => browser.context.pages().map((p) => p.url()), { timeout: 15000 }).toContain(windowUrl);
});

test('TC-EXT-9: "Test network" asks the native host, without a login', async () => {
  let requests = 0;
  const server = http.createServer((_req, res) => { requests++; res.end(); });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.3', resolve));
  const { port } = server.address() as AddressInfo;
  try {
    const page = await browser.openWindow();
    await page.evaluate((listed) => {
      localStorage.setItem('wisenet-saved-devices', JSON.stringify({ kind: 'wisenet-saved-devices', version: 1, devices: [
        { name: 'NET-1', ip: '127.0.0.3', mac: '', port: String(listed), url: '', protocol: 'http', site: '', note: '' },
      ] }));
    }, port);
    await page.reload();
    await page.locator('#discovery_check').click();
    const row = page.locator('#device_check_table tbody tr', { hasText: 'NET-1' });
    await row.locator('input').check();
    await page.locator('#device_check_network').click();
    await expect(row.locator('td').nth(10)).toHaveText(new RegExp(`HTTP ${port}: <?\\d+ ms`));
    expect(requests).toBe(0);
    await page.evaluate(() => localStorage.removeItem('wisenet-saved-devices'));
    await page.close();
  } finally {
    server.close();
    server.closeAllConnections();
  }
});

test('TC-EXT-10: the browser gets the translated description and menu text', async () => {
  const texts = await browser.worker.evaluate(() => {
    const { chrome } = globalThis as any;
    return { description: chrome.runtime.getManifest().description, menu: chrome.i18n.getMessage('openWindow') };
  });
  expect(texts.description).toMatch(/Wisenet/);
  expect(texts.description).not.toContain('__MSG_');
  expect(texts.menu).toContain('Wisenet IP Installer');
});

test('TC-EXT-11: "Remember the account" saves it encrypted and uses it again', async () => {
  const MAC = '00:09:18:11:22:33';
  const attempts: string[] = [];
  let refusing = false;
  const server = http.createServer((req, res) => {
    if (!req.headers.authorization || refusing) {
      if (req.headers.authorization) attempts.push('refused');
      res.writeHead(401, { 'WWW-Authenticate': 'Digest realm="camera", nonce="abc", qop="auth"' });
      res.end();
      return;
    }
    attempts.push(/username="([^"]*)"/.exec(req.headers.authorization)![1]);
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify(req.url!.includes('deviceinfo') ? { Model: 'XNV-SAVED', FirmwareVersion: '1', SerialNumber: 'S' } : {}));
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  try {
    const page = await browser.openWindow();
    const log: string[] = [];
    page.on('console', (message) => log.push(message.text()));
    await page.evaluate(([port, mac]) => {
      localStorage.setItem('wisenet-saved-devices', JSON.stringify({ kind: 'wisenet-saved-devices', version: 1, devices: [
        { name: 'SAVED-1', ip: '127.0.0.1', mac, port, url: '', protocol: 'http', site: '', note: '' },
      ] }));
    }, [String((server.address() as AddressInfo).port), MAC]);
    await page.reload();
    const row = page.locator('#device_check_table tbody tr', { hasText: 'SAVED-1' });
    const check = async () => {
      await page.locator('#discovery_check').click();
      await row.locator('input').check();
    };
    await check();
    await page.locator('#device_check_user').fill('installer');
    await page.locator('#device_check_password').fill('secret-of-camera');
    await page.locator('#device_check_remember').check();
    await expect(page.locator('#device_check_hint')).toContainText('saves it encrypted');
    await page.locator('#device_check_start').click();
    await expect(row).toContainText('XNV-SAVED');
    await expect(page.locator('#device_check_account_count')).toHaveText('Saved accounts: 1');
    await expect(row.locator('.account-key')).toBeVisible();

    // The browser has the encrypted text, this computer the key.
    const stored = await browser.worker.evaluate(async () => JSON.stringify(await chrome.storage.local.get(null)));
    expect(stored).toContain(MAC);
    expect(stored).not.toMatch(/secret-of-camera|installer/);
    // An installed Chrome (WISENET_TEST_CHANNEL) can have a launcher with a home of its own.
    if (!process.env.WISENET_TEST_CHANNEL) expect(fs.statSync(browser.accountKeyFile).size).toBe(32);

    // Another session of the page: no password typed.
    await page.reload();
    attempts.length = 0;
    await check();
    await page.locator('#device_check_start').click();
    await expect(row).toContainText('XNV-SAVED');
    expect(new Set(attempts)).toEqual(new Set(['installer']));
    await page.keyboard.press('Escape');

    // Refused once, and then not tried again.
    refusing = true;
    attempts.length = 0;
    await check();
    await page.locator('#device_check_start').click();
    await expect(row.locator('td').nth(3)).toHaveText('Authentication failed (401)');
    await expect(row.locator('.account-key')).toBeHidden();
    expect(attempts).toEqual(['refused']);
    await page.keyboard.press('Escape');

    await page.locator('#discovery_check').click();
    await page.locator('#device_check_forget_all').click();
    await expect(page.locator('#device_check_accounts')).toBeHidden();
    expect(await browser.worker.evaluate(async () => (await chrome.storage.local.get('savedAccounts')).savedAccounts)).toEqual({});
    expect(log.join('\n')).not.toContain('secret-of-camera');
    await page.evaluate(() => ['wisenet-saved-devices', 'wisenet-remember-account'].forEach((key) => localStorage.removeItem(key)));
    await page.close();
  } finally {
    server.close();
    server.closeAllConnections();
  }
});

test('TC-EXT-20: "Set time" changes a device through the native host', async () => {
  const urls: string[] = [];
  let clock: Record<string, string> = { SyncType: 'Manual', NTPURLList: '' };
  const server = http.createServer((req, res) => {
    if (!req.headers.authorization) {
      res.writeHead(401, { 'WWW-Authenticate': 'Digest realm="camera", nonce="abc", qop="auth"' });
      res.end();
      return;
    }
    const { searchParams } = new URL(req.url!, 'http://camera');
    if (searchParams.get('action') === 'set') {
      urls.push(req.url!);
      clock = { SyncType: searchParams.get('SyncType')!, NTPURLList: searchParams.get('NTPURLList')! };
    }
    const now = new Date().toISOString().slice(0, 19).replace('T', ' ');
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify(req.url!.includes('deviceinfo') ? { Model: 'XNV-TIME', FirmwareVersion: '1', SerialNumber: 'S' }
      : req.url!.includes('msubmenu=date') ? { LocalTime: now, UTCTime: now, ...clock } : {}));
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  try {
    const page = await browser.openWindow();
    await page.evaluate((port) => {
      localStorage.setItem('wisenet-saved-devices', JSON.stringify({ kind: 'wisenet-saved-devices', version: 1, devices: [
        { name: 'TIME-1', ip: '127.0.0.1', mac: '00:09:18:11:22:44', port, url: '', protocol: 'http', site: '', note: '' },
      ] }));
    }, String((server.address() as AddressInfo).port));
    await page.reload();
    await page.locator('#discovery_check').click();
    const row = page.locator('#device_check_table tbody tr', { hasText: 'TIME-1' });
    await row.locator('input').check();
    await page.locator('#device_check_password').fill('secret-of-camera');
    await page.locator('#device_check_start').click();
    await expect(row).toContainText('(Manual)');
    await row.locator('input').check();
    await page.locator('#device_check_time').click();
    await page.locator('#time_setting_servers').fill('127.0.0.1,time.example');
    await page.locator('#time_setting_confirm').check();
    expect(urls).toEqual([]);
    await page.locator('#time_setting_apply').click();
    await expect(page.locator('#time_setting_table tbody tr')).toContainText('Changed');
    expect(urls).toEqual(['/stw-cgi/system.cgi?msubmenu=date&action=set&SyncType=NTP&NTPURLList=127.0.0.1,time.example']);
    await page.keyboard.press('Escape');
    await expect(row).toContainText('(NTP)');
    await page.evaluate(() => localStorage.removeItem('wisenet-saved-devices'));
    await page.close();
  } finally {
    server.close();
    server.closeAllConnections();
  }
});

test('TC-EXT-12: a desktop notification about a camera with a new address', async () => {
  test.setTimeout(90000);
  const { ip, mac } = camera;
  const setting = (enabled: boolean) => browser.worker.evaluate((value) => (globalThis as any).chrome.storage.local.set({ notifyDeviceChanges: value }), enabled);
  const shown = () => browser.worker.evaluate(() => (globalThis as any).shown.splice(0));
  await browser.worker.evaluate(() => {
    const self = globalThis as any;
    self.shown = [];
    const create = self.chrome.notifications.create.bind(self.chrome.notifications);
    self.chrome.notifications.create = (options: any) => { self.shown.push(options); return create(options); };
  });
  try {
    camera.mac = '00:09:18:12:12:12';
    const page = await browser.openWindow();
    await openSettings(page);
    await expect(page.locator('#settings_notify_changes_enabled')).not.toBeChecked();
    const before = camera.requests;
    await page.locator('#settings_notify_changes_enabled').check();
    // Three searches learn what is there, about 15 seconds.
    await expect.poll(() => camera.requests, { timeout: 40000 }).toBeGreaterThanOrEqual(before + 3);
    await page.waitForTimeout(6000);
    expect(await shown()).toEqual([]);

    // Off, another address, on again: told by the first search.
    await setting(false);
    await expect(page.locator('#settings_notify_changes_enabled')).not.toBeChecked();
    camera.ip = '192.168.77.99';
    await setting(true);
    await expect.poll(() => browser.worker.evaluate(() => (globalThis as any).shown.length), { timeout: 20000 }).toBe(1);
    const [{ title, message }] = await shown();
    expect(title).toBe(await browser.worker.evaluate(() => (globalThis as any).chrome.i18n.getMessage('notifyTitle')));
    expect(message).toContain(`XNV-TEST, ${ip} → 192.168.77.99`);
    expect(Object.keys(await browser.worker.evaluate(() => (globalThis as any).chrome.notifications.getAll()))).toHaveLength(1);
    await page.close();
  } finally {
    await setting(false);
    Object.assign(camera, { ip, mac });
  }
});

test('TC-EXT-19: events of a chosen camera as desktop notifications, without a window', async () => {
  test.setTimeout(90000);
  const MAC = '00:09:18:19:19:19';
  let status = 'Channel.0.MotionDetection=False\r\nAlarmInput.1=False\r\n';
  let asked = 0;
  let refused = 0;
  let isRefusing = false;
  const server = http.createServer((req, res) => {
    const { authorization } = req.headers;
    if (!authorization || isRefusing) {
      if (authorization) refused++;
      res.writeHead(401, { 'WWW-Authenticate': 'Digest realm="camera", nonce="abc", qop="auth"' });
      res.end();
      return;
    }
    asked++;
    res.writeHead(200, { 'Content-Type': 'text/plain' });
    res.end(req.url!.includes('eventstatus.cgi') ? status : '{}');
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.19', resolve));
  const before = { ip: camera.ip, mac: camera.mac, httpPort: camera.httpPort };
  const shown = () => browser.worker.evaluate(() => (globalThis as any).shownEvents.splice(0));
  const next = async (count: number) => { const from = asked; await expect.poll(() => asked, { timeout: 15000 }).toBeGreaterThanOrEqual(from + count); };
  await browser.worker.evaluate(() => {
    const self = globalThis as any;
    self.shownEvents = [];
    const create = self.chrome.notifications.create.bind(self.chrome.notifications);
    self.chrome.notifications.create = (id: any, options: any) => { if (typeof id === 'string') self.shownEvents.push({ id, ...options }); return create(id, options); };
  });
  try {
    Object.assign(camera, { ip: '127.0.0.19', mac: MAC, httpPort: (server.address() as AddressInfo).port });
    const page = await browser.openWindow();
    camera.announce();
    await expect(page.locator('#datatable tbody tr', { hasText: '127.0.0.19' })).toBeVisible();
    await openSettings(page);
    await expect(page.locator('#settings_alerts_cameras')).toHaveText('Cameras with a saved account appear here.');
    // The account, encrypted by the native host as the page has it done.
    const data = await page.evaluate((mac) => new Promise<string>((resolve) => {
      const port = (globalThis as any).chrome.runtime.connectNative('com.wisenet.ipinstaller');
      port.onMessage.addListener((message: any) => { if (message.type === 'accountEncrypted') { resolve(message.data); port.disconnect(); } });
      port.postMessage({ command: 'accountEncrypt', requestId: '1', mac, username: 'viewer', password: 'secret' });
    }), MAC);
    await browser.worker.evaluate(([mac, text]) => (globalThis as any).chrome.storage.local.set({ savedAccounts: { [mac]: { data: text } } }), [MAC, data]);
    const row = page.locator('#settings_alerts_cameras .sd-settings-row', { hasText: 'XNV-TEST (127.0.0.19)' });
    await row.locator('input').check();
    expect(asked).toBe(0); // chosen, but not on
    await page.locator('#settings_alerts_enabled').check();
    await expect(row).toContainText('Watching');
    await page.close();

    await next(1);
    status = 'Channel.0.MotionDetection=True\r\nAlarmInput.1=True\r\n';
    await expect.poll(() => browser.worker.evaluate(() => (globalThis as any).shownEvents.length), { timeout: 15000 }).toBe(1);
    const [{ id, title, message }] = await shown();
    const texts = await browser.worker.evaluate(() => { const { i18n } = (globalThis as any).chrome; return [i18n.getMessage('eventMotion'), i18n.getMessage('eventAlarmInput', ['1'])]; });
    expect([id, title]).toEqual([`event-${MAC}`, 'XNV-TEST (127.0.0.19)']);
    expect(message).toContain(`${texts[0]} (CH 1)`);
    expect(message).toContain(texts[1]);

    // Off and on again within a minute: not shown again.
    status = 'Channel.0.MotionDetection=False\r\n';
    await next(2);
    status = 'Channel.0.MotionDetection=True\r\n';
    await next(2);
    expect(await shown()).toEqual([]);

    // The password was changed: one attempt with a new challenge, then never again.
    isRefusing = true;
    const account = () => browser.worker.evaluate(async (mac) => (await (globalThis as any).chrome.storage.local.get('savedAccounts')).savedAccounts[mac], MAC);
    await expect.poll(async () => (await account()).refused, { timeout: 15000 }).toBe(true);
    const attempts = refused;
    expect(attempts).toBeLessThanOrEqual(2);
    await new Promise((resolve) => setTimeout(resolve, 7000));
    expect(refused).toBe(attempts);
  } finally {
    await browser.worker.evaluate(() => (globalThis as any).chrome.storage.local.remove(['eventAlerts', 'savedAccounts']));
    Object.assign(camera, before);
    // Later tests get the list of this service worker.
    await browser.worker.evaluate(() => { delete (globalThis as any).socket.knownDevices['127.0.0.19']; });
    server.close();
    server.closeAllConnections();
  }
});

test('TC-EXT-32: changed devices and camera events as messages to another program', async () => {
  test.setTimeout(120000);
  const MAC = '00:09:18:31:31:31';
  const SECRET = '/hook/secret-of-receiver';
  let status = 'Channel.0.MotionDetection=False\r\n';
  let asked = 0;
  const device = http.createServer((req, res) => {
    if (!req.headers.authorization) {
      res.writeHead(401, { 'WWW-Authenticate': 'Digest realm="camera", nonce="abc", qop="auth"' });
      res.end();
      return;
    }
    if (req.url!.includes('eventstatus.cgi')) asked++;
    res.writeHead(200, { 'Content-Type': 'text/plain' });
    res.end(req.url!.includes('eventstatus.cgi') ? status : '{}');
  });
  const got: any[] = [];
  let answer = 200;
  const receiver = http.createServer((req, res) => {
    let body = '';
    req.on('data', (chunk) => { body += chunk; });
    req.on('end', () => {
      if (req.method === 'POST' && req.url === SECRET) got.push(JSON.parse(body));
      res.writeHead(answer);
      res.end();
    });
  });
  await new Promise<void>((resolve) => device.listen(0, '127.0.0.31', resolve));
  await new Promise<void>((resolve) => receiver.listen(0, '127.0.0.1', resolve));
  const url = `http://127.0.0.1:${(receiver.address() as AddressInfo).port}${SECRET}`;
  const before = { ip: camera.ip, mac: camera.mac, httpPort: camera.httpPort };
  const ofCamera = (type: string) => got.filter((message) => message.type === type && message.device.mac.toUpperCase() === MAC);
  await browser.worker.evaluate(() => {
    const self = globalThis as any;
    self.shownNow = 0;
    const create = self.chrome.notifications.create.bind(self.chrome.notifications);
    self.chrome.notifications.create = (...args: any[]) => { self.shownNow++; return create(...args); };
  });
  try {
    Object.assign(camera, { ip: '127.0.0.31', mac: MAC, httpPort: (device.address() as AddressInfo).port });
    const page = await browser.openWindow();
    camera.announce();
    await expect(page.locator('#datatable tbody tr', { hasText: '127.0.0.31' })).toBeVisible();
    await openSettings(page);
    const address = page.locator('#settings_webhook_url');
    const line = page.locator('#settings_webhook_status');
    await expect(page.locator('#settings_webhook_enabled')).toBeDisabled();
    for (const wrong of ['ftp://127.0.0.1/', 'http://user:pw@127.0.0.1/', 'nonsense']) {
      await address.fill(wrong);
      await address.blur();
      await expect(line).toContainText('Not an address that can be used.');
      await expect(page.locator('#settings_webhook_test')).toBeDisabled();
    }
    expect(await browser.worker.evaluate(async () => (await (globalThis as any).chrome.storage.local.get('webhook')).webhook)).toBeUndefined();

    await address.fill(url);
    await address.blur();
    await page.locator('#settings_webhook_test').click();
    await expect(line).toContainText('The last message arrived at');
    expect(got.map(({ type }) => type)).toEqual(['test']);
    answer = 404;
    await page.locator('#settings_webhook_test').click();
    await expect(line).toContainText('did not arrive');
    await expect(line).toContainText('HTTP 404');
    answer = 200;
    got.length = 0;

    // The camera is chosen, and its notifications stay off.
    const data = await page.evaluate((mac) => new Promise<string>((resolve) => {
      const port = (globalThis as any).chrome.runtime.connectNative('com.wisenet.ipinstaller');
      port.onMessage.addListener((message: any) => { if (message.type === 'accountEncrypted') { resolve(message.data); port.disconnect(); } });
      port.postMessage({ command: 'accountEncrypt', requestId: '1', mac, username: 'viewer', password: 'secret' });
    }), MAC);
    await browser.worker.evaluate(([mac, text]) => (globalThis as any).chrome.storage.local.set({ savedAccounts: { [mac]: { data: text } } }), [MAC, data]);
    const row = page.locator('#settings_alerts_cameras .sd-settings-row', { hasText: '127.0.0.31' });
    await row.locator('input').check();
    await page.waitForTimeout(1000);
    expect(asked).toBe(0);
    const searches = camera.requests;
    await page.locator('#settings_webhook_enabled').check();
    await expect(row).toContainText('Watching');
    await page.close();

    status = 'Channel.0.MotionDetection=True\r\n';
    await expect.poll(() => ofCamera('camera.event').length, { timeout: 15000 }).toBe(1);
    const [event] = ofCamera('camera.event');
    expect(event).toEqual({ type: 'camera.event', time: expect.any(String), device: { name: 'XNV-TEST', ip: '127.0.0.31', mac: MAC }, event: { name: 'MotionDetection', channel: 1 } });

    // Known after the first searches, then at another address.
    await expect.poll(() => camera.requests, { timeout: 40000 }).toBeGreaterThanOrEqual(searches + 3);
    await new Promise((resolve) => setTimeout(resolve, 6000));
    const set = (webhook: any) => browser.worker.evaluate((value) => (globalThis as any).chrome.storage.local.set({ webhook: value }), webhook);
    await set({ enabled: false, url });
    camera.ip = '127.0.0.32';
    await set({ enabled: true, url });
    await expect.poll(() => ofCamera('device.addressChanged').length, { timeout: 20000 }).toBe(1);
    expect(ofCamera('device.addressChanged')[0]).toMatchObject({ previousIp: '127.0.0.31', device: { ip: '127.0.0.32' } });
    expect(JSON.stringify(got)).not.toContain('secret');
    expect(await browser.worker.evaluate(() => (globalThis as any).shownNow)).toBe(0);
  } finally {
    await browser.worker.evaluate(() => (globalThis as any).chrome.storage.local.remove(['webhook', 'eventAlerts', 'savedAccounts']));
    Object.assign(camera, before);
    await browser.worker.evaluate(() => { for (const ip of ['127.0.0.31', '127.0.0.32']) delete (globalThis as any).socket.knownDevices[ip]; });
    for (const server of [device, receiver]) {
      server.close();
      server.closeAllConnections();
    }
  }
});

/** The native host processes that run now, oldest first. */
function hostProcesses(): number[] {
  return fs.readdirSync('/proc').filter((name) => /^\d+$/.test(name)).map(Number).filter((pid) => {
    try {
      const [program, ...args] = fs.readFileSync(`/proc/${pid}/cmdline`, 'utf8').split('\0');
      // CI registers the host as one executable (build:native-host-exe).
      return path.basename(program) === 'wisenet-udp-host'
        || (path.basename(program) === 'node' && args.some((arg) => path.basename(arg) === 'wisenet-udp-host.js'));
    } catch {
      return false; // ended meanwhile
    }
  }).sort((a, b) => a - b);
}

test('TC-EXT-13: several HTTPS cameras share two native host processes', async ({}, testInfo) => {
  test.setTimeout(90000);
  const CAMERAS = ['127.0.0.1', '127.0.0.2', '127.0.0.3', '127.0.0.4'];
  const key = testInfo.outputPath('key.pem');
  const cert = testInfo.outputPath('cert.pem');
  execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '1', '-subj', '/CN=camera', '-keyout', key, '-out', cert], { stdio: 'pipe' });
  const log: string[] = [];
  /** Streams that reached PLAY, by camera address. */
  const playing = new Map<string, number>();
  const server = https.createServer({ key: fs.readFileSync(key), cert: fs.readFileSync(cert) }, (req, res) => {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify(req.url!.includes('attributes.cgi') ? { Initialized: true, MaxChannel: 1 } : {}));
  });
  // As much RTSP as the player needs to get to PLAY; there is no picture.
  const wss = new WebSocketServer({ server });
  wss.on('connection', (ws, req) => {
    const ip = req.socket.localAddress!.replace('::ffff:', '');
    ws.on('close', () => log.push(`${ip} stream closed`));
    ws.on('message', (data) => {
      const text = data.toString('latin1');
      const [, method] = /^([A-Z_]+) /.exec(text) ?? [];
      if (method === undefined) return;
      log.push(`${ip} ${method}`);
      const sdp = ['v=0', `o=- 1 1 IN IP4 ${ip}`, 's=Media', 'c=IN IP4 0.0.0.0', 't=0 0', 'a=control:*', 'm=video 0 RTP/AVP 96', 'a=rtpmap:96 H264/90000',
        'a=fmtp:96 packetization-mode=1;profile-level-id=42001f;sprop-parameter-sets=Z0IAH5WoFAFuQA==,aM48gA==', 'a=control:trackID=v', ''].join('\r\n');
      const headers = [`CSeq: ${/CSeq: *(\d+)/i.exec(text)![1]}`];
      if (method === 'OPTIONS') headers.push('Public: OPTIONS, DESCRIBE, SETUP, PLAY, TEARDOWN, GET_PARAMETER');
      if (method === 'DESCRIBE') headers.push('Content-Type: application/sdp', `Content-Base: rtsp://${ip}/`, `Content-Length: ${sdp.length}`);
      else headers.push('Session: 1234;timeout=60');
      if (method === 'SETUP') headers.push('Transport: RTP/AVP/TCP;unicast;interleaved=0-1');
      ws.send(Buffer.from(`RTSP/1.0 200 OK\r\n${headers.join('\r\n')}\r\n\r\n${method === 'DESCRIBE' ? sdp : ''}`));
      if (method === 'PLAY') playing.set(ip, (playing.get(ip) ?? 0) + 1);
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '0.0.0.0', resolve));
  const port = String((server.address() as AddressInfo).port);

  try {
    const page = await browser.openWindow();
    page.on('console', (message) => log.push(`page: ${message.text()}`));
    await page.evaluate(([ips, https]) => {
      localStorage.setItem('wisenet-saved-devices', JSON.stringify({ kind: 'wisenet-saved-devices', version: 1, devices: (ips as string[]).map((ip) => (
        { name: `TILE-${ip}`, ip, mac: '', port: https, url: '', protocol: 'https', site: '', note: '' })) }));
    }, [CAMERAS, port]);
    await page.reload();
    await page.locator('#username').fill('admin');
    await page.locator('#username').dispatchEvent('change');
    await page.locator('#password').fill('test-password');
    await page.locator('#password').dispatchEvent('change');
    await page.locator('#datatable_search').fill('TILE-');
    const before = hostProcesses(); // discovery, held by the service worker
    const own = () => hostProcesses().filter((pid) => !before.includes(pid));

    await page.locator('#discovery_multi').click();
    const played = (times: number) => expect.poll(() => CAMERAS.map((ip) => (playing.get(ip) ?? 0) >= times), { timeout: 20000 }).toEqual([true, true, true, true]);
    await played(1);
    expect(own()).toHaveLength(2);
    // FR-2.22: counted by the real player; these cameras send no picture.
    await expect(page.locator('.stream-rate', { hasText: /^\d+ kbps$/ })).toHaveCount(4);
    await expect(page.locator('#multi_view_rate')).toHaveText(/^Together: \d+ kbps$/);
    const [logins, streams] = own();

    // Without the streams' process all four connect again, through one new one.
    process.kill(streams, 'SIGKILL');
    await played(2);
    expect(own()).toHaveLength(2);
    expect(own()).toContain(logins);

    // Closing the view ends both.
    await page.keyboard.press('Escape');
    await expect.poll(() => own().length, { timeout: 10000 }).toBe(0);
    expect(hostProcesses()).toEqual(before);
    await page.evaluate(() => localStorage.removeItem('wisenet-saved-devices'));
    await page.close();
  } catch (error) {
    console.log(log.slice(0, 200).join('\n'));
    throw error;
  } finally {
    wss.clients.forEach((ws) => ws.terminate());
    server.close();
    server.closeAllConnections();
  }
});

test('TC-EXT-14: cameras of other vendors over ONVIF, only with the setting on', async () => {
  let questions = 0;
  const device = dgram.createSocket({ type: 'udp4', reuseAddr: true });
  device.on('message', (data, from) => {
    const id = /uuid:([\w-]+)</.exec(data.toString())?.[1];
    if (id === undefined) return;
    questions++;
    device.send(`<e:Envelope><e:Header><a:RelatesTo>uuid:${id}</a:RelatesTo></e:Header><e:Body><d:ProbeMatches><d:ProbeMatch>
      <d:Types>dn:NetworkVideoTransmitter</d:Types><d:Scopes>onvif://www.onvif.org/name/Other%20%3Cb%3Ecam onvif://www.onvif.org/hardware/OV-1</d:Scopes>
      <d:XAddrs>http://${from.address}:8081/onvif/device_service</d:XAddrs></d:ProbeMatch></d:ProbeMatches></e:Body></e:Envelope>`, from.port, from.address);
  });
  // The real multicast address: the question goes out on this PC's networks and comes back.
  await new Promise<void>((resolve) => device.bind(3702, () => { device.addMembership('239.255.255.250'); resolve(); }));
  try {
    let page = await browser.openWindow();
    await expect(page.locator('#onvif_devices_status')).toBeHidden();
    await openSettings(page);
    await expect(page.locator('#settings_onvif_enabled')).not.toBeChecked();
    expect(questions).toBe(0);

    await page.locator('#settings_onvif_enabled').check();
    await page.keyboard.press('Escape');
    const cells = page.locator('#datatable tr.row-onvif td');
    await expect(cells.nth(0)).toHaveText('Other <b>cam');
    const ip = (await cells.nth(1).innerText()).trim();
    await expect(cells.nth(4)).toHaveText(`http://${ip}:8081/`);
    await expect(page.locator('#onvif_devices_status')).toHaveText('Other ONVIF devices · Devices found: 1');
    // Not among the cameras that the web demo gets.
    expect(await browser.worker.evaluate((address) => address in (globalThis as any).socket.knownDevices, ip)).toBe(false);

    // A window that opens later has it too.
    await page.close();
    page = await browser.openWindow();
    await expect(page.locator('#datatable tr.row-onvif')).toHaveCount(1);

    // A Wisenet camera answers both searches: it is listed once, as a Wisenet camera.
    camera.ip = ip;
    camera.mac = '00:09:18:AA:BB:14'; // the one made from the address is invalid when it ends in 100 or more
    camera.announce();
    await expect(page.locator('#datatable tr.row-onvif')).toHaveCount(0);
    await expect(page.locator('#datatable tbody tr', { hasText: ip })).toHaveCount(1);
    await expect(page.locator('#onvif_devices_status')).toHaveText('Other ONVIF devices · Devices found: 0');

    // A native host from before this version says so.
    await browser.worker.evaluate(() => (globalThis as any).socket.onHostMessage({ type: 'error', message: 'unknown command: onvifStart' }));
    await expect(page.locator('#onvif_devices_status')).toContainText('older than this extension');

    await openSettings(page);
    await page.locator('#settings_onvif_enabled').uncheck();
    await expect(page.locator('#onvif_devices_status')).toBeHidden();
    expect(await browser.worker.evaluate(() => Object.keys((globalThis as any).socket.knownOnvif.devices))).toEqual([]);
    await page.close();
  } finally {
    camera.ip = '192.168.77.10';
    camera.mac = '';
    device.close();
  }
});

test('TC-EXT-15: video analysis runs the real model in the extension', async () => {
  const page = await browser.openWindow();
  const requests: string[] = [];
  page.on('request', (request) => requests.push(request.url()));
  await page.locator('#control_tab_tools_button').click();
  const stateLine = page.locator('#analysis_state');
  await expect(page.locator('#analysis_control')).toBeVisible();
  expect(page.workers()).toHaveLength(0); // off costs nothing
  await page.locator('#analysis_enabled').check();
  await expect(stateLine).toHaveText('Waiting for video', { timeout: 20000 });

  // A picture that changes, as the selected player's video.
  await page.evaluate((picture) => {
    const player = document.querySelector('rtsp-over-websocket') as any;
    Object.defineProperty(player, 'readyState', { configurable: true, get: () => (window as any).stopped ? 0 : 1 });
    const canvas = document.createElement('canvas');
    [canvas.width, canvas.height] = [768, 576];
    const context = canvas.getContext('2d')!;
    const image = new Image();
    if (picture !== '') image.src = 'data:image/png;base64,' + picture;
    let n = 0;
    setInterval(() => {
      context.fillStyle = '#567';
      context.fillRect(0, 0, 768, 576);
      if (image.complete && image.naturalWidth > 0) context.drawImage(image, 0, 0);
      context.fillStyle = n++ % 2 === 0 ? '#567' : '#568';
      context.fillRect(0, 0, 4, 4);
    }, 50);
    const video = document.createElement('video');
    video.muted = true;
    video.autoplay = true;
    video.style.cssText = 'width:100%;height:100%;object-fit:contain';
    video.srcObject = canvas.captureStream(20);
    const wrapper = document.createElement('div');
    wrapper.style.cssText = 'position:relative;width:100%;height:100%';
    wrapper.append(video);
    player.replaceChildren(wrapper);
  }, process.env.ANALYSIS_PICTURE ? fs.readFileSync(process.env.ANALYSIS_PICTURE).toString('base64') : '');
  await expect(stateLine).toHaveText(process.env.ANALYSIS_PICTURE ? /pictures\/s · .*Person \d/ : /pictures\/s · Nothing found/, { timeout: 20000 });
  if (process.env.SHOT) { await page.waitForTimeout(3000); console.log(await stateLine.innerText()); await page.screenshot({ path: process.env.SHOT }); }
  // Everything came from the extension itself.
  expect(requests.filter((url) => url.includes('analysis') || url.includes('.onnx') || url.includes('.wasm')).every((url) => url.startsWith('chrome-extension://'))).toBe(true);

  await page.evaluate(() => { (window as any).stopped = true; });
  await expect(stateLine).toHaveText('Waiting for video');
  await expect(page.locator('.analysis-overlay')).toHaveCount(0);
  await page.locator('#analysis_enabled').uncheck();
  await expect.poll(() => page.workers().length).toBe(0);
  await expect(stateLine).toHaveText('');
  await page.close();
});

test('TC-EXT-22: video analysis with another model, on the graphics card and in parts', async ({}, testInfo) => {
  testInfo.setTimeout(180000);
  const pictureFile = process.env.ANALYSIS_CROWD; // a street, 2304x1728; without it nothing is found
  const page = await browser.openWindow();
  try {
    await page.locator('#control_tab_tools_button').click();
    await page.evaluate((picture) => {
      const player = document.querySelector('rtsp-over-websocket') as any;
      Object.defineProperty(player, 'readyState', { configurable: true, get: () => 1 });
      const canvas = document.createElement('canvas');
      [canvas.width, canvas.height] = [2304, 1728];
      const context = canvas.getContext('2d')!;
      const image = new Image();
      if (picture !== '') image.src = 'data:image/png;base64,' + picture;
      let n = 0;
      setInterval(() => {
        context.fillStyle = '#567';
        context.fillRect(0, 0, 2304, 1728);
        if (image.complete && image.naturalWidth > 0) context.drawImage(image, 0, 0);
        context.fillStyle = n++ % 2 === 0 ? '#567' : '#568';
        context.fillRect(0, 0, 4, 4);
      }, 200);
      const video = document.createElement('video');
      [video.muted, video.autoplay] = [true, true];
      video.style.cssText = 'width:100%;height:100%;object-fit:contain';
      video.srcObject = canvas.captureStream(5);
      const wrapper = document.createElement('div');
      wrapper.style.cssText = 'position:relative;width:100%;height:100%';
      wrapper.append(video);
      player.replaceChildren(wrapper);
    }, pictureFile ? fs.readFileSync(pictureFile).toString('base64') : '');

    const engine = page.locator('#analysis_engine');
    const set = (name: string, value: string) => page.locator(`#settings_analysis_${name}`).evaluate((select: HTMLSelectElement, chosen) => {
      select.value = chosen;
      select.dispatchEvent(new Event('change'));
    }, value);
    const people = async () => Number(/Person (\d+)/.exec(await page.locator('#analysis_state').innerText())?.[1] ?? 0);
    await set('device', 'cpu');
    await set('detail', 'whole');
    await page.locator('#analysis_enabled').check();
    await expect(engine).toHaveText(/^Processor · Fast · whole picture · \d+ ms$/, { timeout: 30000 });
    const whole = await people();
    // The same on the "graphics card", which is software here: it has to find the same.
    await set('device', 'gpu'); // a running analysis starts again
    await expect(engine).toHaveText(/^Graphics card \(.+\) · Fast · whole picture · \d+ ms$/, { timeout: 90000 });
    expect(Math.abs(await people() - whole)).toBeLessThanOrEqual(1);
    // "Automatic" does not take one that is software.
    await set('device', 'auto');
    await expect(engine).toHaveText(/^Processor · Fast · whole picture · \d+ ms$/, { timeout: 30000 });
    await set('detail', '2x2');
    await expect(engine).toHaveText(/^Processor · Fast · 2×2 · \d+ ms$/, { timeout: 30000 });
    if (pictureFile) expect(await people()).toBeGreaterThan(whole * 2);
    // Nothing moves here, so the model rests until it looks again after 5 s.
    // It may rest already when the first time is read, so every time that is shown counts.
    await engine.evaluate((line) => {
      const times: number[] = (window as any).engineTimes = [];
      const read = () => times.push(Number(/(\d+) ms/.exec(line.textContent ?? '')?.[1]));
      read();
      new MutationObserver(read).observe(line, { childList: true, characterData: true, subtree: true });
    });
    await expect.poll(() => page.evaluate(() => {
      const times = (window as any).engineTimes as number[];
      return Math.min(...times) / Math.max(...times);
    }), { timeout: 20000 }).toBeLessThan(1 / 3);
    if (pictureFile) expect(await people()).toBeGreaterThan(whole * 2);

    // For AI apps, with the setting on, through the real native host.
    const shared = path.join(browser.dataHome, 'WisenetIPInstaller', 'analysis-results.json');
    expect(fs.existsSync(shared)).toBe(false);
    await page.evaluate(() => { (document.querySelector('rtsp-over-websocket') as any).hostname = '10.1.2.3'; });
    const share = (on: boolean) => page.locator('#settings_share_analysis_enabled').evaluate((box: HTMLInputElement, value) => {
      box.checked = value;
      box.dispatchEvent(new Event('change'));
    }, on);
    await share(true);
    await expect.poll(() => (fs.existsSync(shared) ? JSON.parse(fs.readFileSync(shared, 'utf8')).cameras[0]?.address : ''), { timeout: 20000 }).toBe('10.1.2.3');
    const [told] = JSON.parse(fs.readFileSync(shared, 'utf8')).cameras;
    if (pictureFile) expect(told.counts.person).toBeGreaterThan(20);
    expect(Date.now() - Date.parse(told.seenAt)).toBeLessThan(15000);
    await share(false);
    await expect.poll(() => fs.existsSync(shared)).toBe(false);

    // A larger model that is not here yet, then from a file.
    const state = page.locator('#settings_analysis_state');
    await set('model', 'tiny');
    await expect(state).toHaveText('Not on this PC yet (20 MB). Until then, Fast is used.');
    await expect(engine).toHaveText(/· Fast · .* · the chosen model is not on this PC yet$/, { timeout: 30000 });
    const file = page.locator('#settings_analysis_file');
    await file.setInputFiles({ name: 'other.onnx', mimeType: 'application/octet-stream', buffer: Buffer.from('no model') });
    await expect(state).toHaveText('This is not one of these models.');
    if (process.env.ANALYSIS_MODEL_TINY) {
      await file.setInputFiles(process.env.ANALYSIS_MODEL_TINY);
      await expect(state).toHaveText('On this PC (20 MB)', { timeout: 30000 });
      await expect(engine).toHaveText(/^Processor · Balanced · 2×2 · \d+ ms$/, { timeout: 60000 });
      await page.locator('#settings_analysis_delete').evaluate((button: HTMLElement) => button.click());
      await expect(state).toHaveText(/^Not on this PC yet/);
    }
    if (process.env.ANALYSIS_DOWNLOAD) { // 20 MB from github.com
      await page.locator('#settings_analysis_download').evaluate((button: HTMLElement) => button.click());
      await expect(state).toHaveText('On this PC (20 MB)', { timeout: 60000 });
    }
  } finally {
    await page.evaluate(() => localStorage.removeItem('wisenet-analysis'));
    await page.close();
  }
});

test('TC-EXT-16: recording goes to files through the native host', async () => {
  const page = await browser.openWindow();
  const folder = path.join(fs.mkdtempSync(path.join(process.env.TMPDIR ?? '/tmp', 'wisenet-rec-')), 'cam');
  await page.locator('#control_tab_tools_button').click();
  const stateLine = page.locator('#recording_state');
  await expect(page.locator('#recording_folder')).toHaveValue(/[\\/]Videos[\\/]Wisenet$/); // offered by the host
  await expect(page.locator('#recording_audio')).not.toBeChecked();
  await page.locator('#recording_folder').fill('Recordings');
  await page.locator('#recording_start').click();
  await expect(stateLine).toContainText('Enter the full path');

  // The player's samples: three seconds, 25 pictures each.
  const init = fs.readFileSync(path.join(__dirname, 'fixtures', 'init.mp4')).toString('base64');
  const feed = (from: number, seconds: number) => page.evaluate(([base64, start, count]) => {
    const player = document.querySelector('rtsp-over-websocket') as any;
    player.mediaCallback({ type: 'init', data: Uint8Array.from(atob(base64 as string), (letter) => letter.charCodeAt(0)) });
    for (let i = 0; i < (count as number) * 25; i++) {
      player.mediaCallback({ type: 'video', timescale: 10000, decodeTime: ((start as number) * 25 + i) * 400, samples: [{ data: new Uint8Array(20000).fill(i), duration: 400, compositionTimeOffset: 0, isKeyFrame: i % 25 === 0 }] });
    }
  }, [init, from, seconds]);
  await page.evaluate(() => {
    const player = document.querySelector('rtsp-over-websocket') as any;
    Object.defineProperty(player, 'mediaCallback', { configurable: true, writable: true, value: null }); // for a player before 1.1.24
    player.hostname = '10.1.2.3';
  });
  await page.locator('#recording_folder').fill(folder);
  await page.locator('#recording_start').click();
  await expect(stateLine).toHaveText('Waiting for video…');
  // Pictures without a key frame begin no file (issue #169).
  await page.evaluate((base64) => {
    const player = document.querySelector('rtsp-over-websocket') as any;
    player.mediaCallback({ type: 'init', data: Uint8Array.from(atob(base64), (letter) => letter.charCodeAt(0)) });
    player.mediaCallback({ type: 'video', timescale: 10000, decodeTime: 0, samples: [{ data: new Uint8Array(100), duration: 400, compositionTimeOffset: 0, isKeyFrame: false }] });
  }, init);
  await expect(stateLine).toHaveText('Waiting for a key frame…');
  await feed(0, 3);
  await expect(stateLine).toHaveText(/^00:00:03 · 1\.\d MB · 10\.1\.2\.3_ch\d_\d{8}-\d{6}\.mp4$/);
  await page.locator('#recording_stop').click();
  await expect(stateLine).toHaveText('Saved files: 1 · 1.5 MB');
  expect(await page.evaluate(() => (document.querySelector('rtsp-over-websocket') as any).mediaCallback)).toBeNull();
  const [name, ...others] = fs.readdirSync(folder);
  expect(others).toEqual([]);
  const file = fs.readFileSync(path.join(folder, name));
  // An ordinary file: ftyp, one mdat with a 64-bit size, moov.
  const ftyp = file.readUInt32BE(0);
  expect(file.toString('latin1', ftyp + 4, ftyp + 8)).toBe('mdat');
  const moov = ftyp + Number(file.readBigUInt64BE(ftyp + 8));
  expect(file.toString('latin1', moov + 4, moov + 8)).toBe('moov');
  expect(moov + file.readUInt32BE(moov)).toBe(file.length);

  // MPEG-DASH: a folder of its own.
  const dash = path.join(path.dirname(folder), 'dash');
  await expect(page.locator('#recording_dash_hint')).toBeHidden();
  await page.locator('#recording_format').selectOption('dash');
  await expect(page.locator('#recording_dash_hint')).toBeVisible();
  await page.locator('#recording_folder').fill(dash);
  await page.locator('#recording_start').click();
  await feed(0, 3);
  await expect(stateLine).toHaveText(/^00:00:03 · 1\.\d MB|^00:00:03 · 0\.\d MB/);
  await expect(stateLine).toContainText('/manifest.mpd');
  await page.locator('#recording_stop').click();
  await expect(stateLine).toHaveText('Saved files: 1 · 1.5 MB');
  const [made] = fs.readdirSync(dash);
  expect(fs.readdirSync(path.join(dash, made)).sort()).toEqual(['manifest.mpd', 'video-00001.m4s', 'video-00002.m4s', 'video-init.mp4']);
  expect(fs.statSync(path.join(dash, made, 'video-00001.m4s')).size).toBeGreaterThan(50 * 20000); // more than one message
  expect(fs.readFileSync(path.join(dash, made, 'manifest.mpd'), 'utf8')).toContain('mediaPresentationDuration="PT3S"');
  await page.locator('#recording_format').selectOption('mp4');
  await page.locator('#recording_folder').fill(folder);

  // An evidence file, and its check in the page.
  const proof = path.join(path.dirname(folder), 'proof');
  await page.locator('#recording_folder').fill(proof);
  await page.locator('#recording_evidence').check();
  await page.locator('#recording_start').click();
  await feed(0, 3);
  await expect(stateLine).toContainText('00:00:03');
  await page.locator('#recording_stop').click();
  await expect(stateLine).toHaveText('Saved files: 1 · 1.5 MB');
  const pair = fs.readdirSync(proof).sort().map((one) => path.join(proof, one));
  expect(pair.map((one) => path.extname(one))).toEqual(['.mp4', '.json']);
  const checked = page.locator('#evidence_state');
  await page.locator('#evidence_files').setInputFiles(pair);
  await expect(checked).toContainText(`Unchanged: ${path.basename(pair[0])}`);
  await expect(checked).toContainText(/Signed on this PC, .* · key [0-9A-F]{4} /);
  await expect(checked).toContainText('Address: 10.1.2.3 · Channel: ');
  const video = fs.readFileSync(pair[0]);
  video[video.length - 1] ^= 1;
  fs.writeFileSync(pair[0], video);
  await page.locator('#evidence_files').setInputFiles(pair);
  await expect(checked).toContainText(`Changed since it was recorded: ${path.basename(pair[0])}`);
  await page.locator('#evidence_files').setInputFiles(pair[0]);
  await expect(checked).toHaveText('Choose the recording and its .evidence.json file together');
  await page.locator('#recording_evidence').uncheck();

  // Only at set times: nothing is saved before, and a file begins when the time comes. Settings survive a new window.
  const later = path.join(path.dirname(folder), 'later');
  await page.locator('#recording_folder').fill(later);
  await expect(page.locator('#recording_times')).toBeHidden();
  await page.locator('#recording_scheduled').check();
  await expect(page.locator('#recording_days input:checked')).toHaveCount(7);
  await expect(page.locator('#recording_days label').first()).toHaveText('Mon');
  const inTwoHours = new Date(Date.now() + 2 * 3600000);
  const clock = (time: Date) => time.toTimeString().slice(0, 5);
  await page.locator('#recording_from').fill(clock(inTwoHours));
  await page.locator('#recording_to').fill(clock(new Date(inTwoHours.getTime() + 3600000)));
  await page.locator('#recording_keep_days').fill('30');
  for (const box of await page.locator('#recording_days input').all()) await box.uncheck();
  await page.locator('#recording_start').click();
  await expect(stateLine).toHaveText('Choose at least one day');
  for (const box of await page.locator('#recording_days input').all()) await box.check();
  await page.locator('#recording_start').click();
  await expect(page.locator('#recording_keep_days')).toBeDisabled();
  await feed(0, 3);
  await expect(stateLine).toHaveText(/^Next recording: \w{3}.* \d\d:\d\d/);
  expect(fs.existsSync(later)).toBe(false);
  await page.evaluate(() => {
    const RealDate = Date;
    (window as any).Date = class extends RealDate { constructor(...args: []) { if (args.length === 0) super(RealDate.now() + 2.5 * 3600000); else super(...args); } };
    (window as any).restoreDate = () => { window.Date = RealDate; };
  });
  await feed(3, 3);
  await expect(stateLine).toContainText('00:00:03');
  await page.evaluate(() => (window as any).restoreDate());
  await expect(stateLine).toHaveText(/^Next recording/);
  await page.locator('#recording_stop').click();
  await expect(stateLine).toHaveText('Saved files: 1 · 1.5 MB');
  const kept = await page.evaluate(() => JSON.parse(localStorage.getItem('wisenet-recording')!));
  expect(kept).toMatchObject({ keepDays: 30, keepGigabytes: 0, schedule: { from: clock(inTwoHours), days: [1, 2, 3, 4, 5, 6, 0] } });
  await page.locator('#recording_scheduled').uncheck();

  // Only on events: 5 s from before a motion event, while it lasts, and the set seconds after it.
  const events = path.join(path.dirname(folder), 'events');
  await page.locator('#recording_folder').fill(events);
  await page.locator('#recording_on_event').check();
  await page.locator('#recording_event_seconds').fill('5');
  const motion = (value: string, operation = 'Changed') => page.evaluate(([state, op]) => {
    (document.querySelector('rtsp-over-websocket') as any).dispatch('meta', { xml: `<tt:MetadataStream xmlns:tt="t" xmlns:wsnt="w" xmlns:tns1="n"><tt:Event><wsnt:NotificationMessage><wsnt:Topic>tns1:VideoSource/MotionAlarm</wsnt:Topic>
      <wsnt:Message><tt:Message UtcTime="2026-12-31T00:00:00Z" PropertyOperation="${op}"><tt:Source><tt:SimpleItem Name="Source" Value="V1"/></tt:Source><tt:Data><tt:SimpleItem Name="State" Value="${state}"/></tt:Data></tt:Message></wsnt:Message>
      </wsnt:NotificationMessage></tt:Event></tt:MetadataStream>` });
  }, [value, operation]);
  await page.locator('#recording_start').click();
  await motion('true', 'Initialized');
  await feed(0, 10);
  await expect(stateLine).toHaveText('Waiting for an event…');
  expect(fs.existsSync(events)).toBe(false);
  await motion('true');
  await feed(10, 2);
  await expect(stateLine).toContainText(/^00:00:0[78] · /);
  await motion('false');
  await feed(12, 1);
  await expect(stateLine).toContainText(/^00:00:0[89] · /);
  await page.waitForTimeout(5200);
  await feed(13, 1);
  await expect(stateLine).toHaveText('Waiting for an event…');
  await page.locator('#recording_stop').click();
  await expect(stateLine).toHaveText(/^Saved files: 1 · /);
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem('wisenet-recording')!).eventSeconds)).toBe(5);
  await page.locator('#recording_on_event').uncheck();
  await page.locator('#recording_folder').fill(later);

  // Clean-up through the host: a recording that is older than the limit goes, the user's own file stays.
  const old = path.join(later, fs.readdirSync(later)[0]);
  const own = path.join(later, 'own.mp4');
  fs.writeFileSync(own, 'mine');
  const longAgo = Date.now() / 1000 - 90 * 86400;
  for (const file of [old, own]) fs.utimesSync(file, longAgo, longAgo);
  const lists = path.join(browser.dataHome, 'WisenetIPInstaller', 'recordings');
  for (const list of fs.readdirSync(lists)) { // made long ago
    const lines = fs.readFileSync(path.join(lists, list), 'utf8').trim().split('\n').map((line) => ({ ...JSON.parse(line), at: longAgo * 1000 }));
    fs.writeFileSync(path.join(lists, list), lines.map((line) => `${JSON.stringify(line)}\n`).join(''));
  }
  await page.locator('#recording_start').click();
  await expect(page.locator('#recording_cleaned')).toHaveText('Old recordings deleted: 1 · 1.5 MB');
  await page.locator('#recording_stop').click();
  expect(fs.readdirSync(later)).toEqual(['own.mp4']);
  await page.locator('#recording_keep_days').fill('');
  await page.locator('#recording_folder').fill(folder);

  // A window that closes while it records leaves a file that plays up to there.
  await page.locator('#recording_start').click();
  await feed(0, 3);
  await expect(stateLine).toContainText('00:00:03');
  await expect.poll(() => fs.readdirSync(folder).map((other) => fs.statSync(path.join(folder, other)).size).filter((size) => size > 500000).length).toBe(2);
  await page.close();
  const second = fs.readFileSync(path.join(folder, fs.readdirSync(folder).find((other) => other !== name)!));
  expect(second.toString('latin1', ftyp + 16 + 4, ftyp + 16 + 8)).toBe('moov');
  fs.rmSync(path.dirname(folder), { recursive: true });
});

test('TC-EXT-21: the offered folder does not get into one that is being typed', async () => {
  const page = await browser.openWindow();
  try {
    const folder = page.locator('#recording_folder');
    await folder.evaluate((input: HTMLInputElement) => { input.value = ''; });
    // The offer comes between choosing the field and typing, as a slow host makes it.
    await page.evaluate(() => {
      document.getElementById('control_tab_tools_button')!.click();
      document.getElementById('recording_folder')!.focus();
    });
    await page.waitForTimeout(1500);
    await page.keyboard.insertText('/my/folder');
    await expect(folder).toHaveValue('/my/folder');
    // Left empty, it is offered the next time.
    await folder.fill('');
    await folder.blur();
    await page.locator('#control_tab_tools_button').click();
    await expect(folder).toHaveValue(/[\\/]Videos[\\/]Wisenet$/);
  } finally {
    await page.close();
  }
});

test('TC-EXT-17: the multi-camera view records every camera to its own files', async () => {
  test.setTimeout(120000);
  const CAMERAS = ['127.0.0.1', '127.0.0.2', '127.0.0.3'];
  const DOWN = '127.0.0.3';
  let isDown = true;
  const profiles = [{ Profile: 1, Name: 'big', EncodingType: 'H264', Resolution: '1920x1080' }, { Profile: 2, Name: 'small', EncodingType: 'H264', Resolution: '640x360' }];
  const server = http.createServer((req, res) => {
    if (isDown && req.socket.localAddress!.endsWith(DOWN)) { req.socket.destroy(); return; }
    res.writeHead(200, { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' });
    res.end(JSON.stringify(req.url!.includes('attributes.cgi') ? { Initialized: true, MaxChannel: 1 }
      : req.url!.includes('videoprofile&') ? { VideoProfiles: [{ Channel: 0, Profiles: profiles }] } : {}));
  });
  await new Promise<void>((resolve) => server.listen(0, '0.0.0.0', resolve));
  const port = String((server.address() as AddressInfo).port);
  const root = fs.mkdtempSync(path.join(process.env.TMPDIR ?? '/tmp', 'wisenet-rec-'));
  const page = await browser.openWindow();
  try {
    await page.evaluate(([ips, at]) => {
      localStorage.setItem('wisenet-saved-devices', JSON.stringify({ kind: 'wisenet-saved-devices', version: 1, devices: (ips as string[]).map((ip) => (
        { name: `REC-${ip}`, ip, mac: '', port: at, url: '', protocol: 'http', site: '', note: '' })) }));
    }, [CAMERAS, port]);
    await page.reload();
    // Each player gives 25 pictures a second, with a key frame each second.
    const init = fs.readFileSync(path.join(__dirname, 'fixtures', 'init.mp4')).toString('base64');
    await page.evaluate((base64) => {
      const w = window as any;
      w.played = [];
      const proto = customElements.get('rtsp-over-websocket')!.prototype as any;
      Object.defineProperty(proto, 'mediaCallback', { configurable: true, get() { return this.given ?? null; }, set(value) { this.given = value; } });
      proto.play = function () {
        w.played.push([this.hostname, this.getAttribute('profile')]);
        this.dispatch('statechange', { readyState: w.RTSPOverWebSocketPlayState.PLAYING });
        this.dispatch('timestamp', {});
        let i = 0;
        const timer = setInterval(() => {
          if (!this.isConnected) { clearInterval(timer); return; }
          if (this.given === null || this.given === undefined) return;
          if (this.given !== this.told) this.given({ type: 'init', data: Uint8Array.from(atob(base64), (letter) => letter.charCodeAt(0)) });
          this.told = this.given;
          this.given({ type: 'video', timescale: 10000, decodeTime: i * 400, samples: [{ data: new Uint8Array(4000).fill(i), duration: 400, compositionTimeOffset: 0, isKeyFrame: i % 25 === 0 }] });
          i++;
        }, 40);
      };
    }, init);
    for (const [id, value] of [['username', 'admin'], ['password', 'test-password']]) {
      await page.locator(`#${id}`).fill(value);
      await page.locator(`#${id}`).dispatchEvent('change');
    }
    await page.locator('#control_tab_tools_button').click();
    await page.locator('#recording_folder').fill(path.join(root, 'small'));
    await page.locator('#datatable_search').fill('REC-');
    await page.locator('#discovery_multi').click();
    await expect(page.locator('.multi-view-tile[data-phase="playing"]')).toHaveCount(2);
    await expect(page.locator('.multi-view-tile[data-phase="failed"]')).toHaveCount(1, { timeout: 15000 });

    // Two of three; what would end their streams is locked. The third comes back by itself.
    const line = page.locator('#multi_view_record_state');
    const button = page.locator('#multi_view_record');
    await button.click();
    await expect(line).toContainText(/^Recording 2 of 3 · 00:00:0\d · /);
    await expect(page.locator('.multi-view-tile.is-recording')).toHaveCount(2);
    await expect(page.locator('#multi_view_choose')).toBeDisabled();
    await expect(page.locator('#multi_view_layout')).toBeDisabled();
    isDown = false;
    await expect(line).toContainText('Recording 3 of 3', { timeout: 45000 });
    await page.waitForTimeout(1500);
    await button.click();
    await expect(line).toHaveText(/^Saved files: 3 · \d\.\d MB$/);
    await expect(button).toHaveText('Record');
    await expect(page.locator('#multi_view_choose')).toBeEnabled();
    await expect(page.locator('.multi-view-tile[data-phase="playing"]')).toHaveCount(3); // they play on
    const names = fs.readdirSync(path.join(root, 'small')).sort();
    expect(names.map((name) => name.split('_ch1_')[0])).toEqual(CAMERAS);
    for (const name of names) {
      const file = fs.readFileSync(path.join(root, 'small', name));
      const ftyp = file.readUInt32BE(0);
      const moov = ftyp + Number(file.readBigUInt64BE(ftyp + 8));
      expect(file.toString('latin1', moov + 4, moov + 8)).toBe('moov');
    }

    // The large picture: the streams start again with it, and with the small one afterwards. Closing ends it.
    const played = () => page.evaluate(() => (window as any).played.splice(0).sort());
    await played();
    await page.locator('#multi_view_record_large').check();
    await button.click();
    await expect(line).toContainText('Recording 3 of 3');
    expect(await played()).toEqual(CAMERAS.map((ip) => [ip, 'big']));
    await button.click();
    await expect(line).toHaveText(/^Saved files: 3/);
    await expect.poll(async () => (await page.evaluate(() => (window as any).played.length))).toBe(3);
    expect(await played()).toEqual(CAMERAS.map((ip) => [ip, 'small']));
    await button.click();
    await expect(line).toContainText('Recording 3 of 3');
    await page.keyboard.press('Escape');
    await expect(page.locator('#multi_view_modal')).toBeHidden();
    await expect.poll(() => fs.readdirSync(path.join(root, 'small')).length).toBe(9);
    await expect(line).toHaveText(/^Saved files: 3/);
    await expect(button).toBeEnabled();
    await page.locator('#discovery_multi').click();
    await expect(page.locator('#multi_view_choose')).toBeEnabled();
    await expect(page.locator('.multi-view-tile.is-recording')).toHaveCount(0);
  } finally {
    await page.evaluate(() => { localStorage.removeItem('wisenet-saved-devices'); localStorage.removeItem('wisenet-recording'); });
    await page.close();
    server.close();
    server.closeAllConnections();
    fs.rmSync(root, { recursive: true });
  }
});

test('TC-EXT-18: a range of Playback is played once and saved as one recording', async () => {
  const page = await browser.openWindow();
  const root = fs.mkdtempSync(path.join(process.env.TMPDIR ?? '/tmp', 'wisenet-rec-'));
  const init = fs.readFileSync(path.join(__dirname, 'fixtures', 'init.mp4')).toString('base64');
  try {
    await page.locator('#control_tab_tools_button').click();
    await page.locator('#recording_folder').fill(root);
    await page.locator('#recording_evidence').check();
    await page.locator('#recording_minutes').fill('1');
    // These are for Live, and would leave parts out or delete the range later.
    await page.locator('#recording_on_event').check();
    await page.locator('#recording_keep_days').fill('1');
    const stateLine = page.locator('#recording_state');
    await page.locator('#recording_range').click();
    await expect(stateLine).toHaveText('First choose Playback, and a start and an end time in the timeline');

    // A player that gives 90 s of recorded video at once, and tells the time of the picture.
    await page.evaluate((base64) => {
      const w = window as any;
      const { PLAYING, STOPPED } = w.RTSPOverWebSocketPlayState;
      const player = document.querySelector('rtsp-over-websocket') as any;
      w.calls = [];
      let state = STOPPED;
      let given: any = null;
      Object.defineProperty(player, 'readyState', { configurable: true, get: () => state });
      Object.defineProperty(player, 'mediaCallback', { configurable: true, get: () => given, set: (value) => { given = value; } });
      const change = (next: unknown) => { state = next; player.dispatch('statechange', { readyState: next, elementId: player.id }); };
      player.play = () => {
        w.calls.push(['play', player.startTime, player.endTime, player.playSpeed]);
        change(PLAYING);
      };
      player.stop = () => {
        w.calls.push(['stop']);
        setTimeout(() => change(STOPPED), 20);
      };
      w.give = (from: number, seconds: number) => {
        given?.({ type: 'init', data: Uint8Array.from(atob(base64), (letter) => letter.charCodeAt(0)) });
        for (let i = from * 25; i < (from + seconds) * 25; i++) given?.({ type: 'video', timescale: 10000, decodeTime: i * 400, samples: [{ data: new Uint8Array(500).fill(i), duration: 400, compositionTimeOffset: 0, isKeyFrame: i % 25 === 0 }] });
        player.dispatch('timestamp', { mode: 'playback', timestamp: new Date(Date.parse('2026-12-30T01:00:00Z') + (from + seconds) * 1000).toISOString(), local: '2026-12-30T10:00:00' });
      };
      player.hostname = '10.1.2.3';
      player.playType = w.RTSPOverWebSocketPlayType.PLAYBACK;
      w.choose = () => {
        player.startTime = '2026-12-30T01:00:00Z';
        player.endTime = '2026-12-30T01:01:30Z';
      };
      w.choose();
      player.playSpeed = 4;
      player.play(); // it plays already
    }, init);
    const give = (from: number, seconds: number) => page.evaluate(([at, count]) => (window as any).give(at, count), [from, seconds]);
    await page.locator('#recording_range').click();
    await expect.poll(() => page.evaluate(() => (window as any).calls.slice(1))).toEqual([['stop'], ['play', '2026-12-30T01:00:00.000Z', '2026-12-30T01:01:30.000Z', 1]]);
    await give(0, 80);
    await expect(stateLine).toHaveText(/^00:01:20 \/ 00:01:30 · /);
    await page.waitForTimeout(6000); // a pause of the camera does not split it
    await give(80, 10);
    await expect(stateLine).toHaveText(/^Saved files: 1 · /);
    await expect.poll(() => page.evaluate(() => (window as any).calls.pop())).toEqual(['stop']);
    const names = fs.readdirSync(root).sort();
    expect(names).toHaveLength(2);
    expect(names[0]).toMatch(/^10\.1\.2\.3_ch\d_20261230-\d{4}00\.mp4$/); // the time of the recorded video
    const { signed } = JSON.parse(fs.readFileSync(path.join(root, names[1]), 'utf8'));
    expect(signed.details).toMatchObject({ rangeStart: '2026-12-30T01:00:00.000Z', rangeEnd: '2026-12-30T01:01:30.000Z', seconds: 90 });
    const lists = path.join(browser.dataHome, 'WisenetIPInstaller', 'recordings');
    expect(fs.readdirSync(lists).map((list) => fs.readFileSync(path.join(lists, list), 'utf8')).join('')).not.toContain(names[0]); // never deleted as an old one

    // The camera ends the stream before the end: what came is saved.
    await page.evaluate(() => (window as any).choose());
    await page.locator('#recording_range').click();
    await give(0, 20);
    await expect(stateLine).toHaveText(/^00:00:20 \/ /);
    await page.evaluate(() => (document.querySelector('rtsp-over-websocket') as any).stop());
    await expect(stateLine).toHaveText(/^Saved files: 1 · /);
    expect(fs.readdirSync(root).filter((name) => name.endsWith('-2.mp4'))).toHaveLength(1);
  } finally {
    await page.evaluate(() => localStorage.removeItem('wisenet-recording'));
    await page.close();
    fs.rmSync(root, { recursive: true });
  }
});

// With ANALYSIS_PEOPLE=<folder with a.png and b.png, the same people on two cameras, and the model>.
test('TC-EXT-23: the real model that compares people', async ({}, testInfo) => {
  const folder = process.env.ANALYSIS_PEOPLE ?? '';
  testInfo.skip(folder === '', 'needs pictures of people and a model of 29 MB');
  testInfo.setTimeout(180000);
  const page = await browser.openWindow();
  const requests: string[] = [];
  page.on('request', (request) => requests.push(request.url()));
  try {
    await page.locator('#control_tab_tools_button').click();
    await page.evaluate((pictures) => {
      const w = window as any;
      const player = document.querySelector('rtsp-over-websocket') as any;
      Object.defineProperty(player, 'readyState', { configurable: true, get: () => 1 });
      const canvas = document.createElement('canvas');
      [canvas.width, canvas.height] = [1536, 1152];
      const context = canvas.getContext('2d')!;
      const images = pictures.map((data) => Object.assign(new Image(), { src: 'data:image/png;base64,' + data }));
      w.watch = (i: number) => { [w.shown, player.hostname] = [i, `10.0.0.${i + 1}`]; };
      w.watch(0);
      let n = 0;
      setInterval(() => {
        if (images[w.shown].complete) context.drawImage(images[w.shown], 0, 0);
        context.fillStyle = n++ % 2 === 0 ? '#567' : '#568';
        context.fillRect(0, 0, 4, 4);
      }, 200);
      const video = document.createElement('video');
      [video.muted, video.autoplay] = [true, true];
      video.style.cssText = 'width:100%;height:100%;object-fit:contain';
      video.srcObject = canvas.captureStream(5);
      const wrapper = document.createElement('div');
      wrapper.style.cssText = 'position:relative;width:100%;height:100%';
      wrapper.append(video);
      player.replaceChildren(wrapper);
    }, ['a.png', 'b.png'].map((name) => fs.readFileSync(path.join(folder, name)).toString('base64')));
    await page.locator('#settings_people_enabled').evaluate((box: HTMLInputElement) => {
      box.checked = true;
      box.dispatchEvent(new Event('change'));
    });
    const state = page.locator('#settings_people_state');
    await expect(state).toHaveText(/^Not on this PC yet/);
    if (process.env.ANALYSIS_DOWNLOAD) {
      await page.locator('#settings_people_download').evaluate((button: HTMLElement) => button.click());
      expect(requests.length).toBeGreaterThan(0);
    } else await page.locator('#settings_people_file').setInputFiles(path.join(folder, 'person_reid_youtu_2021nov_int8bq.onnx'));
    await expect(state).toHaveText('On this PC (29 MB)', { timeout: 90000 });
    requests.length = 0;
    await page.locator('#analysis_enabled').check();
    await page.locator('#analysis_people').click();
    const cards = page.locator('#people_list .person-card');
    await expect.poll(() => cards.count(), { timeout: 30000 }).toBeGreaterThan(2);
    await page.waitForTimeout(12000);
    const first = await cards.count();
    await page.evaluate(() => (window as any).watch(1));
    await expect.poll(() => cards.count(), { timeout: 30000 }).toBeGreaterThan(first + 2);
    await page.waitForTimeout(12000);
    await expect(page.locator('#people_message')).toHaveText('');
    const similar = page.locator('#people_similar_list .person-card');
    for (let i = 0; i < await cards.count(); i++) {
      await cards.nth(i).click();
      await testInfo.attach(`person-${i}`, { body: await page.locator('#people_modal .modal-content-popup').screenshot({ path: path.join(testInfo.outputDir, `person-${i}.png`) }), contentType: 'image/png' });
    }
    await cards.last().click();
    await expect(similar.first()).toContainText(/\d+% alike/);
    expect(requests.filter((url) => !/^(chrome-extension|blob|data):/.test(url))).toEqual([]);
  } finally {
    await page.evaluate(() => localStorage.removeItem('wisenet-analysis'));
    await page.close();
  }
});

/** A player that shows `picture` (or a plain one) at the address 10.0.0.1. */
const showPicture = (page: Page, picture = '') => page.evaluate((data) => {
  const player = document.querySelector('rtsp-over-websocket') as any;
  Object.defineProperty(player, 'readyState', { configurable: true, get: () => 1 });
  player.hostname = '10.0.0.1';
  const canvas = document.createElement('canvas');
  [canvas.width, canvas.height] = [1024, 768];
  const context = canvas.getContext('2d')!;
  const image = new Image();
  if (data !== '') image.src = 'data:image/png;base64,' + data;
  let n = 0;
  setInterval(() => {
    context.fillStyle = n++ % 2 === 0 ? '#567' : '#568';
    context.fillRect(0, 0, 1024, 768);
    if (image.complete && image.naturalWidth > 0) context.drawImage(image, 0, 0, 1024, 764);
  }, 100);
  const video = document.createElement('video');
  [video.muted, video.autoplay] = [true, true];
  video.srcObject = canvas.captureStream(10);
  const wrapper = document.createElement('div');
  wrapper.style.cssText = 'position:relative;width:100%;height:100%';
  wrapper.append(video);
  player.replaceChildren(wrapper);
}, picture);

// With NN_MCP=<folder with nn_mcp, requests.ckpt, a .onnx and maybe tools.ckpt> and ASK_PICTURE=<png or jpg with people>: the real program.
test('TC-EXT-25: requests to NN_Analysis over MCP', async ({}, testInfo) => {
  testInfo.setTimeout(120000);
  const real = process.env.NN_MCP ?? '';
  const folder = path.join(process.env.WISENET_TEST_DATA_HOME || browser.dataHome, 'WisenetIPInstaller', 'nn-analysis');
  let page = await browser.openWindow();
  try {
    // Not installed: the panel stays closed, and tells where the program belongs.
    await page.waitForTimeout(1500);
    await expect(page.locator('#ai_panel')).toBeHidden();
    await page.locator('#ai_button').click();
    await expect(page.locator('#ai_program_state')).toContainText('nn-analysis');
    await showPicture(page);
    const ask = async (request: string) => {
      await page.locator('#ai_request').fill(request);
      await page.locator('#ai_request').press('Enter');
    };
    await expect(page.locator('#ai_cameras')).toHaveText('A: 10.0.0.1');
    await ask('Which cameras show people?');
    await expect(page.locator('.ai-problem')).toContainText('is not installed');
    await page.evaluate(() => localStorage.removeItem('wisenet-ai-panel'));
    await page.close();

    fs.mkdirSync(folder, { recursive: true });
    if (real === '') {
      fs.copyFileSync(path.join(__dirname, 'fake-nn-mcp.js'), path.join(folder, 'nn_mcp'));
      fs.chmodSync(path.join(folder, 'nn_mcp'), 0o755);
    } else for (const name of fs.readdirSync(real)) fs.copyFileSync(path.join(real, name), path.join(folder, name));

    // Installed: it shows by itself.
    page = await browser.openWindow();
    await expect(page.locator('#ai_panel')).toBeVisible();
    await showPicture(page, process.env.ASK_PICTURE ? fs.readFileSync(process.env.ASK_PICTURE).toString('base64') : '');
    await expect(page.locator('#ai_cameras')).toHaveText('A: 10.0.0.1');
    await page.waitForTimeout(500);
    await ask('Which cameras show people?');
    const answers = page.locator('.ai-answer');
    await expect(answers.first()).toContainText(/^Person: \d+ found\. 10\.0\.0\.1: \d+/, { timeout: 30000 });
    expect(await answers.first().locator('canvas').count()).toBeGreaterThan(0);
    await expect(page.locator('.analysis-overlay rect').first()).toBeVisible();
    await expect(page.locator('#ai_program_state')).toContainText('Connected to nn-analysis');

    await ask(real === '' ? 'stay' : 'Tell me if somebody stays for more than 3 seconds');
    await expect(answers.nth(1)).toContainText(/^Watching: Person that stays for more than/, { timeout: 30000 });
    await expect(answers.nth(2)).toContainText(/10\.0\.0\.1: Person · there for/, { timeout: 30000 });
    await page.locator('#event_history_button').evaluate((button: HTMLElement) => button.click());
    await expect(page.locator('#event_history_table tbody tr').first()).toContainText('AI request');
    await page.keyboard.press('Escape');
    await testInfo.attach('panel', { body: await page.screenshot({ path: path.join(testInfo.outputDir, 'panel.png') }), contentType: 'image/png' });
    await page.locator('.ai-stop').click();
    await expect(page.locator('.ai-stop')).toHaveCount(0);
    const count = await answers.count();
    await page.waitForTimeout(5000);
    expect(await answers.count()).toBe(count);

    if (real === '') { // a program that ends
      await ask('stay');
      await expect(page.locator('.ai-stop')).toBeVisible();
      await ask('crash');
      await expect(page.locator('.ai-problem').last()).toContainText(/ended \(3\)/);
      await expect(page.locator('.ai-stop')).toHaveCount(0);
      await ask('Which cameras show people?'); // and is started again
      await expect(answers.last()).toContainText('Person: 1 found');
      await ask('What is the weather like?'); // without tools.ckpt the program has no tool `ask`
      await expect(page.locator('.ai-problem').last()).toContainText('I did not understand that');
      fs.writeFileSync(path.join(folder, 'tools.ckpt'), '');
      await ask('crash');
      await expect(page.locator('.ai-problem').last()).toContainText(/ended \(3\)/);
      await ask('What is 17 times 23?');
      await expect(answers.last()).toContainText('17 times 23 is <b>391</b>.'); // as text
      await expect(answers.last().locator('.ai-by')).toHaveText('10.0.0.1 · 17*23 = 391');
      await ask('times, but too long');
      await expect(page.locator('.ai-problem').last()).toContainText('I did not understand that');
    } else if (fs.existsSync(path.join(folder, 'tools.ckpt'))) {
      await ask('What is 17 times 23?');
      await expect(answers.last()).toContainText('391');
      await ask('8 나누기 5은?'); // the model of `analyze` once took it for a search
      await expect(answers.last()).toContainText('8/5 = 1.6');
    } else {
      await ask('What is the weather like?');
      await expect(page.locator('.ai-problem')).toContainText('I did not understand that');
    }
  } finally {
    await page.evaluate(() => localStorage.removeItem('wisenet-ai-panel'));
    await page.close();
    fs.rmSync(folder, { recursive: true, force: true });
  }
});

test('TC-EXT-26: requests to another AI service', async () => {
  const seen: { headers: http.IncomingHttpHeaders; body: any }[] = [];
  const server = http.createServer((request, response) => {
    let text = '';
    request.on('data', (part) => { text += part; }).on('end', () => {
      seen.push({ headers: request.headers, body: JSON.parse(text) });
      const isRight = request.headers.authorization === 'Bearer right-key';
      response.writeHead(isRight ? 200 : 401, { 'Content-Type': 'application/json' });
      response.end(JSON.stringify(isRight ? { choices: [{ message: { content: 'Nobody on <b>camera</b> A.' } }] } : { error: { message: 'bad key' } }));
    });
  });
  await new Promise<void>((resolve) => { server.listen(0, '127.0.0.1', resolve); });
  const page = await browser.openWindow();
  try {
    await page.locator('#ai_button').click();
    await showPicture(page);
    await expect(page.locator('#ai_cameras')).toHaveText('A: 10.0.0.1');
    await page.locator('#ai_service').selectOption('claude');
    await expect(page.locator('#ai_url')).toBeHidden();
    await expect(page.locator('#ai_allow')).not.toBeChecked();
    await page.locator('#ai_service').selectOption('other');
    await page.locator('#ai_url').fill('http://10.0.0.9/v1/chat/completions');
    await page.locator('#ai_model').fill('test-model');
    const problem = page.locator('.ai-problem').last();
    const ask = async () => {
      await page.locator('#ai_request').fill('Who is there?');
      await page.locator('#ai_send').click();
    };
    await ask();
    await expect(problem).toHaveText('This is not an address that begins with https://');
    await page.locator('#ai_url').fill(`http://127.0.0.1:${(server.address() as AddressInfo).port}/v1/chat/completions`);
    await ask();
    await expect(problem).toHaveText('Allow sending pictures to 127.0.0.1 first.');
    expect(seen).toHaveLength(0); // nothing has left
    await page.locator('#ai_allow').check();
    await page.locator('#ai_key').fill('wrong-key');
    await ask();
    await expect(problem).toHaveText('127.0.0.1 did not accept the API key.');
    await page.locator('#ai_key').fill('right-key');
    await ask();
    const answer = page.locator('.ai-answer').last();
    await expect(answer).toContainText('Nobody on <b>camera</b> A.');
    await expect(answer).toContainText('127.0.0.1, from 1 pictures. An AI can be wrong.');
    expect(seen[1].body.model).toBe('test-model');
    expect(Buffer.from(seen[1].body.messages[1].content[1].image_url.url.split(',')[1], 'base64').subarray(0, 2).toString('hex')).toBe('ffd8');
    expect(await page.evaluate(() => JSON.stringify({ ...localStorage }))).not.toMatch(/right-key|wrong-key/);
    // Another window asks again for the permission.
    await page.reload();
    await page.locator('#ai_button').click();
    if (await page.locator('#ai_panel').isHidden()) await page.locator('#ai_button').click();
    await expect(page.locator('#ai_service')).toHaveValue('other');
    await expect(page.locator('#ai_allow')).not.toBeChecked();
    await expect(page.locator('#ai_key')).toHaveValue('');
  } finally {
    await page.evaluate(() => localStorage.removeItem('wisenet-ai-panel'));
    await page.close();
    server.closeAllConnections();
    server.close();
  }
});

test('TC-145: tells that there is a new version', async () => {
  const page = await browser.context.newPage();
  const download = 'https://github.com/melchi45/wisenet-camera-discovery/releases/download/v99.0.0/wisenet-99.0.0.zip';
  let asked = 0;
  let isDown = false;
  await page.route('https://api.github.com/**', (route) => {
    asked++;
    expect(route.request().headers()).not.toHaveProperty('cookie');
    return isDown ? route.abort() : route.fulfill({ json: { tag_name: 'v99.0.0', assets: [{ browser_download_url: download }] } });
  });
  try {
    await page.goto(`chrome-extension://${EXTENSION_ID}/window.html`);
    await page.evaluate(() => localStorage.removeItem('wisenet-update-check'));
    await page.reload();
    const button = page.locator('#update_button');
    await expect(button).toHaveText('New version 99.0.0', { timeout: 15000 });
    await button.click();
    await expect(page.locator('#update_text')).toHaveText(`Version 99.0.0 is out. You have ${require('../../package.json').version}.`);
    await expect(page.locator('#update_download')).toHaveAttribute('href', download);
    await page.screenshot({ path: test.info().outputPath('update.png') });
    await page.locator('#update_skip').click();
    await expect(button).toBeHidden();
    // Asked once; a skipped one is not told again, also after opening the window again.
    await page.reload();
    await page.waitForTimeout(6000);
    await expect(button).toBeHidden();
    expect(asked).toBe(1);
    // Asked for by hand.
    await page.locator('#settings_button').click();
    const status = page.locator('#settings_update_status');
    await page.locator('#settings_update_now').click();
    await expect(status).toContainText('New version 99.0.0');
    await expect(button).toBeVisible();
    isDown = true;
    await page.locator('#settings_update_now').click();
    await expect(status).toContainText('github.com could not be reached.');
    await page.locator('#settings_update_enabled').uncheck();
    await expect(button).toBeHidden();
  } finally {
    await page.evaluate(() => localStorage.removeItem('wisenet-update-check'));
    await page.close();
  }
});

test('TC-EXT-27: the native host keeps the outage history', async () => {
  test.setTimeout(90000);
  const file = path.join(process.env.WISENET_TEST_DATA_HOME || browser.dataHome, 'WisenetIPInstaller', 'outages.json');
  const now = Date.now();
  const page = await browser.openWindow();
  try {
    // From an earlier run: this camera, and one that is gone since.
    const device = (name: string, ip: string) => ({ name, ip, network: 4, firstSeen: now - 5 * 3600_000, lastSeen: now - 3600_000, outages: [], addresses: [] });
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, JSON.stringify({ version: 1, periods: [[now - 5 * 3600_000, now - 3600_000, 4]], devices: { [(camera.mac || '00:09:18:AA:BB:' + camera.ip.split('.')[3].padStart(2, '0')).toUpperCase()]: device('XNV-TEST', '192.168.77.5'), '00:09:18:00:00:77': device('GONE', '192.168.77.77') } }));
    await page.locator('#discovery_outages').click();
    await expect(page.locator('#outage_keep')).not.toBeChecked();
    await expect(page.locator('#outage_message')).toContainText('Watched 4 h 0 min');
    await page.locator('#outage_keep').check();
    const log = () => JSON.parse(fs.readFileSync(file, 'utf8'));
    await expect.poll(() => log().periods.length, { timeout: 40000 }).toBe(2);
    expect(log().periods[1][2]).toBe(4); // the same network, by the camera that answered
    const entry: any = Object.values(log().devices).find((one: any) => one.name === 'XNV-TEST');
    expect(entry.addresses).toMatchObject([{ from: '192.168.77.5', to: camera.ip }]);
    expect(fs.statSync(file).mode & 0o077).toBe(0);
    // Off: nothing is written any more.
    await page.locator('#outage_keep').uncheck();
    await page.waitForTimeout(6000);
    const { mtimeMs } = fs.statSync(file);
    await page.waitForTimeout(8000);
    expect(fs.statSync(file).mtimeMs).toBe(mtimeMs);
    page.once('dialog', (ask) => void ask.accept());
    await page.locator('#outage_clear').click();
    await expect.poll(() => fs.existsSync(file)).toBe(false);
  } finally {
    await browser.worker.evaluate(() => (globalThis as any).chrome.storage.local.set({ outageHistory: false }));
    await page.close();
    fs.rmSync(file, { force: true });
  }
});

test('TC-EXT-28: recordings are listed, played and checked', async () => {
  test.setTimeout(90000);
  const page = await browser.openWindow();
  const folder = fs.mkdtempSync(path.join(process.env.TMPDIR ?? '/tmp', 'wisenet-rec-'));
  const fixtures = path.join(__dirname, 'fixtures', 'vp9');
  const first = path.join(folder, '10.1.2.3_ch1_20270101-100000.mp4');
  fs.copyFileSync(path.join(fixtures, 'video.mp4'), first);
  const second = path.join(folder, '10.1.2.3_ch1_20270101-101000');
  fs.cpSync(fixtures, second, { recursive: true });
  fs.copyFileSync(path.join(fixtures, 'video.mp4'), path.join(folder, '10.1.2.9_ch2_20261230-090000.mp4'));
  const broken = path.join(folder, '10.1.2.8_ch1_20261229-090000.mp4');
  fs.writeFileSync(broken, 'no video');
  const old = new Date(Date.now() - 3600_000);
  for (const file of [first, broken, path.join(folder, '10.1.2.9_ch2_20261230-090000.mp4'), path.join(second, 'manifest.mpd')]) fs.utimesSync(file, old, old);
  // Signed by another PC: that is told.
  const pair = crypto.generateKeyPairSync('ec', { namedCurve: 'P-256' });
  const bytes = fs.readFileSync(first);
  const signed = { recording: path.basename(first), details: { address: '10.1.2.3' }, files: [{ name: path.basename(first), size: bytes.length, sha256: crypto.createHash('sha256').update(bytes).digest('hex') }], signedAt: old.toISOString() };
  const signature = crypto.sign('sha256', Buffer.from(JSON.stringify(signed)), { key: pair.privateKey, dsaEncoding: 'ieee-p1363' }).toString('base64');
  fs.writeFileSync(`${first}.evidence.json`, JSON.stringify({ kind: 'wisenet-recording-evidence', version: 1, signed, publicKey: pair.publicKey.export({ type: 'spki', format: 'der' }).toString('base64'), signature }));
  try {
    await page.locator('#control_tab_tools_button').click();
    await page.locator('#recording_folder').fill(folder);
    await page.locator('#recordings_open').click();
    const rows = page.locator('#recordings_table tbody tr');
    const ours = page.locator('#recordings_table tbody tr', { hasText: '10.1.2.' });
    const message = page.locator('#recordings_message');
    const video = page.locator('#recordings_video');
    const at = () => video.evaluate((one: HTMLVideoElement) => one.currentTime);
    const seek = (second: number) => video.evaluate((one: HTMLVideoElement, to) => { one.currentTime = to; }, second);
    await expect(ours.nth(3)).toBeVisible();
    await expect(ours.first()).toContainText('MPEG-DASH');
    await page.locator('#recordings_day').fill('2027-01-01');
    await expect(ours).toHaveCount(2);
    await page.locator('#recordings_day').fill('');
    await page.locator('#recordings_camera').selectOption('10.1.2.3/1');
    await expect(rows).toHaveCount(2);

    // The MP4 file: plays, can be seeked, and at its end the next one of the camera comes: MPEG-DASH.
    await video.evaluate((one: HTMLVideoElement) => { one.muted = true; });
    await rows.nth(1).getByRole('button', { name: 'Play' }).click();
    await expect.poll(at).toBeGreaterThan(0.3);
    expect(await video.evaluate((one: HTMLVideoElement) => one.duration)).toBeCloseTo(4, 1);
    await page.screenshot({ path: test.info().outputPath('recordings.png') });
    await seek(3.5);
    await expect(rows.nth(0)).toHaveClass(/playing/, { timeout: 15000 });
    await expect.poll(at).toBeGreaterThan(0.3);
    await seek(3.2);
    await expect.poll(() => video.evaluate((one: HTMLVideoElement) => one.ended), { timeout: 15000 }).toBe(true);
    await seek(1);
    await video.evaluate((one: HTMLVideoElement) => one.play());
    await expect.poll(at).toBeGreaterThan(1.2);
    await expect(message).not.toContainText("can't");

    // A part of the folder and of the file: new files, from the key frame before, which play.
    await page.locator('#recording_evidence').evaluate((one: HTMLInputElement) => { one.checked = true; });
    const save = page.locator('#recordings_save');
    for (const n of [0, 1]) {
      await rows.nth(n).getByRole('button', { name: 'Play' }).click();
      await expect.poll(at).toBeGreaterThan(0);
      await video.evaluate((one: HTMLVideoElement) => one.pause());
      await expect(save).toBeDisabled();
      for (const [second, button] of [[1.5, 'from'], [2.9, 'to']] as const) {
        await seek(second);
        await expect.poll(at).toBeCloseTo(second, 1);
        await page.locator(`#recordings_${button}`).click();
      }
      await expect(page.locator('#recordings_part_time')).toHaveText('00:00:01 – 00:00:02');
      await save.click();
      await expect(page.locator('#recordings_saved')).toContainText(/Saved: .*10\.1\.2\.3_ch1_20270101-10[01]001\.mp4 · 00:00:01 · 0\.0 MB/);
    }
    await page.screenshot({ path: test.info().outputPath('part.png') });
    const cut = path.join(folder, '10.1.2.3_ch1_20270101-100001.mp4');
    expect(JSON.parse(fs.readFileSync(`${cut}.evidence.json`, 'utf8')).signed.details).toMatchObject({ cutFrom: path.basename(first), address: '10.1.2.3' });
    await page.locator('#recordings_again').click();
    await expect(rows).toHaveCount(4);
    await rows.nth(2).getByRole('button', { name: 'Play' }).click();
    await expect.poll(at).toBeGreaterThan(0.2);
    expect(await video.evaluate((one: HTMLVideoElement) => one.duration)).toBeCloseTo(1.9, 1);
    await rows.nth(2).getByRole('button', { name: 'Check evidence file' }).click();
    await expect(message).toContainText(`Cut from: ${path.basename(first)}`);
    fs.rmSync(cut);
    fs.rmSync(path.join(folder, '10.1.2.3_ch1_20270101-101001.mp4'));
    await page.locator('#recordings_again').click();
    await expect(rows).toHaveCount(2);

    await expect(rows.nth(0).getByRole('button', { name: 'Check evidence file' })).toHaveCount(0);
    await rows.nth(1).getByRole('button', { name: 'Check evidence file' }).click();
    await expect(message).toContainText(`Unchanged: ${path.basename(first)}`);
    await expect(message).toContainText('Compare this key with the PC that recorded');
    bytes[bytes.length - 1] ^= 1;
    fs.writeFileSync(first, bytes);
    await rows.nth(1).getByRole('button', { name: 'Check evidence file' }).click();
    await expect(message).toContainText('Changed since it was recorded');

    // Shorter than the evidence file says, and read again during a check: no "missing".
    fs.writeFileSync(first, bytes.subarray(0, 100));
    await rows.nth(1).getByRole('button', { name: 'Check evidence file' }).click();
    await expect(message).toContainText('Changed since it was recorded');
    await page.evaluate(() => {
      Array.from(document.querySelectorAll<HTMLElement>('#recordings_table tbody tr')[1].querySelectorAll('button')).find(({ textContent }) => textContent === 'Check evidence file')!.click();
      document.getElementById('recordings_again')!.click();
    });
    await expect(message).toHaveText('');
    await page.waitForTimeout(500);
    await expect(message).toHaveText('');

    // What the video analysis saw leads to the place in the recording (video-analysis FR-11).
    fs.copyFileSync(path.join(fixtures, 'video.mp4'), first);
    fs.utimesSync(first, old, old);
    await page.evaluate(() => new Promise<void>((resolve) => {
      const request = indexedDB.open('wisenet-seen', 1);
      request.onupgradeneeded = () => { request.result.createObjectStore('seen', { keyPath: 'id' }).createIndex('from', 'from'); };
      request.onsuccess = () => {
        const from = new Date(2027, 0, 1, 10, 0, 4, 500).getTime();
        const change = request.result.transaction('seen', 'readwrite');
        change.objectStore('seen').put({ id: 'x', camera: '10.1.2.3/1', className: 'person', from, to: from + 9000, most: 2, rules: ['Gate'] });
        change.objectStore('seen').put({ id: 'y', camera: '10.1.2.3/1', className: 'car', from: from - 3600_000, to: from - 3600_000, most: 1, rules: [] });
        change.oncomplete = () => { request.result.close(); resolve(); };
      };
    }));
    await page.locator('#recordings_show').selectOption('any');
    await page.locator('#recordings_day').fill('2027-01-01');
    const seen = page.locator('#recordings_seen_table tbody tr');
    await expect(seen).toHaveCount(2);
    await expect(seen.nth(0)).toContainText('Person × 2 · Gate');
    await expect(seen.nth(1)).toContainText('Not recorded');
    await seen.nth(0).getByRole('button', { name: 'Play' }).click();
    await expect.poll(at).toBeGreaterThan(1.4);
    await expect(seen.nth(0)).toHaveClass(/playing/);
    await page.locator('#recordings_forget').evaluate(() => new Promise((resolve) => { const request = indexedDB.open('wisenet-seen'); request.onsuccess = () => { const change = request.result.transaction('seen', 'readwrite'); change.objectStore('seen').clear(); change.oncomplete = () => { request.result.close(); resolve(null); }; }; }));
    await page.locator('#recordings_day').fill('');
    await page.locator('#recordings_show').selectOption('recordings');

    await page.locator('#recordings_camera').selectOption('10.1.2.8/1');
    await rows.first().getByRole('button', { name: 'Play' }).click();
    await expect(message).toContainText("10.1.2.8_ch1_20261229-090000.mp4 can't be played here.");

    // Closed: the files can't be reached any more.
    const url = await video.evaluate((one: HTMLVideoElement) => one.src);
    expect(await page.evaluate((one) => fetch(one).then((answer) => answer.status, () => 0), url)).toBe(200);
    await page.keyboard.press('Escape');
    await expect.poll(() => page.evaluate((one) => fetch(one).then((answer) => answer.status, () => 0), url)).toBe(0);
  } finally {
    await page.evaluate(() => localStorage.removeItem('wisenet-recording'));
    await page.close();
    fs.rmSync(folder, { recursive: true });
  }
});

test('TC-EXT-29: a copy of a part of a recording in which areas are hidden', async () => {
  test.setTimeout(90000);
  const page = await browser.openWindow();
  const folder = fs.mkdtempSync(path.join(process.env.TMPDIR ?? '/tmp', 'wisenet-hide-'));
  const original = path.join(folder, '10.1.2.3_ch1_20270101-100000.mp4');
  fs.copyFileSync(path.join(__dirname, 'fixtures', 'vp9', 'video.mp4'), original);
  const old = new Date(Date.now() - 3600_000);
  fs.utimesSync(original, old, old);
  const before = fs.readFileSync(original);
  try {
    await page.locator('#control_tab_tools_button').click();
    await page.locator('#recording_folder').fill(folder);
    await page.locator('#recording_evidence').evaluate((one: HTMLInputElement) => { one.checked = true; });
    await page.locator('#recordings_open').click();
    const ours = page.locator('#recordings_table tbody tr', { hasText: '10.1.2.3' });
    const video = page.locator('#recordings_video');
    const saved = page.locator('#recordings_saved');
    const panel = page.locator('#hide_panel');
    const seek = async (second: number) => {
      await video.evaluate((one: HTMLVideoElement, to) => new Promise<void>((resolve) => { one.pause(); one.addEventListener('seeked', () => resolve(), { once: true }); one.currentTime = to; }), second);
    };
    /** The left and the right half of the picture, without the mark at the bottom and the middle, where both meet. */
    const halves = () => video.evaluate((one: HTMLVideoElement) => {
      const canvas = Object.assign(document.createElement('canvas'), { width: one.videoWidth, height: one.videoHeight });
      const context = canvas.getContext('2d')!;
      context.drawImage(one, 0, 0);
      return [0.05, 0.6].map((from) => Array.from(context.getImageData(Math.round(canvas.width * from), 0, Math.round(canvas.width * 0.35), Math.round(canvas.height * 0.75)).data));
    });
    const difference = (a: number[], b: number[]) => a.reduce((sum, value, at) => sum + Math.abs(value - b[at]), 0) / a.length;
    await ours.first().getByRole('button', { name: 'Play' }).click();
    await expect.poll(() => video.evaluate((one: HTMLVideoElement) => one.readyState)).toBeGreaterThan(1);
    await expect(page.locator('#recordings_hide')).toBeDisabled();
    await seek(1.5);
    await page.locator('#recordings_from').click();
    await seek(3.5);
    await page.locator('#recordings_to').click();

    // The real model finds nobody in the test picture. An area is drawn for the whole part.
    await page.locator('#recordings_hide').click();
    await expect(panel).toBeVisible({ timeout: 30000 });
    await expect(page.locator('#hide_found')).toContainText('Found: 0 people');
    await expect(page.locator('#hide_save')).toBeDisabled();
    await page.locator('#hide_checked').check();
    await page.locator('#hide_add').click();
    await page.locator('#hide_canvas').scrollIntoViewIfNeeded();
    const box = (await page.locator('#hide_canvas').boundingBox())!;
    await page.mouse.move(box.x + 1, box.y + 1);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width / 2, box.y + box.height - 1, { steps: 4 });
    await page.mouse.up();
    await expect(page.locator('#hide_undo')).toHaveText('Remove the last area (1)');
    await expect(page.locator('#hide_save')).toBeDisabled(); // after a change one has to look again
    await page.locator('#hide_checked').check();
    await page.locator('#hide_save').click();
    await expect(saved).toContainText(/Saved: .*10\.1\.2\.3_ch1_20270101-100001_hidden\.mp4 · 00:00:0[12] · /, { timeout: 30000 });
    await expect(panel).toBeHidden();

    // The recording is as it was; the copy plays, is hidden where it was drawn, and says so.
    expect(fs.readFileSync(original).equals(before)).toBe(true);
    const originals: number[][][] = [];
    for (const second of [1.5, 2.4, 3.3]) {
      await seek(second + 0.01);
      originals.push(await halves());
    }
    await page.locator('#recordings_again').click();
    await expect(ours).toHaveCount(2);
    await expect(ours.first()).toContainText('People hidden');
    await ours.first().getByRole('button', { name: 'Play' }).click();
    await expect.poll(() => video.evaluate((one: HTMLVideoElement) => one.readyState)).toBeGreaterThan(1);
    expect(await video.evaluate((one: HTMLVideoElement) => one.duration)).toBeCloseTo(2, 1);
    for (const [i, second] of [0, 0.9, 1.8].entries()) {
      await seek(second + 0.01);
      const [left, right] = await halves();
      expect(difference(left, originals[i][0])).toBeGreaterThan(12);
      expect(difference(right, originals[i][1])).toBeLessThan(6);
    }
    await ours.first().getByRole('button', { name: 'Check evidence file' }).click();
    await expect(page.locator('#recordings_message')).toContainText('Changed: People hidden');
    await expect(page.locator('#recordings_message')).toContainText(`Cut from: ${path.basename(original)}`);
  } finally {
    await page.evaluate(() => localStorage.removeItem('wisenet-recording'));
    await page.close();
    fs.rmSync(folder, { recursive: true });
  }
});

test('TC-EXT-30: a time-lapse goes on without a window, and becomes a video', async () => {
  test.setTimeout(120000);
  const MAC = '00:09:18:30:30:30';
  const folder = fs.mkdtempSync(path.join(process.env.TMPDIR ?? '/tmp', 'wisenet-lapse-'));
  const own = path.join(folder, 'timelapse_000918303030_ch2');
  const kept = () => (fs.existsSync(own) ? fs.readdirSync(own, { recursive: true }).map(String).filter((name) => name.endsWith('.jpg')) : []);
  let picture = Buffer.alloc(0);
  const asked: string[] = [];
  const server = http.createServer((req, res) => {
    if (!req.headers.authorization) {
      res.writeHead(401, { 'WWW-Authenticate': 'Digest realm="camera", nonce="abc", qop="auth"' }).end();
      return;
    }
    asked.push(req.url!);
    res.writeHead(200, { 'Content-Type': 'image/jpeg' }).end(picture);
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.30', resolve));
  const before = { ip: camera.ip, mac: camera.mac, httpPort: camera.httpPort };
  try {
    Object.assign(camera, { ip: '127.0.0.30', mac: MAC, httpPort: (server.address() as AddressInfo).port });
    let page = await browser.openWindow();
    const jpeg = async (color: string, width = 640) => Buffer.from(await page.evaluate(([fill, size]) => {
      const canvas = Object.assign(document.createElement('canvas'), { width: Number(size), height: 360 });
      const context = canvas.getContext('2d')!;
      context.fillStyle = String(fill);
      context.fillRect(0, 0, canvas.width, canvas.height);
      return canvas.toDataURL('image/jpeg').split(',')[1];
    }, [color, width] as const), 'base64');
    picture = await jpeg('rgb(0 0 255)');
    camera.announce();
    await expect(page.locator('#datatable tbody tr', { hasText: '127.0.0.30' })).toBeVisible();
    const data = await page.evaluate((mac) => new Promise<string>((resolve) => {
      const port = (globalThis as any).chrome.runtime.connectNative('com.wisenet.ipinstaller');
      port.onMessage.addListener((message: any) => { if (message.type === 'accountEncrypted') { resolve(message.data); port.disconnect(); } });
      port.postMessage({ command: 'accountEncrypt', requestId: '1', mac, username: 'viewer', password: 'secret' });
    }), MAC);
    await browser.worker.evaluate(([mac, text]) => (globalThis as any).chrome.storage.local.set({ savedAccounts: { [mac]: { data: text } } }), [MAC, data]);

    await page.locator('#control_tab_tools_button').click();
    await page.locator('#lapse_open').click();
    await page.locator('#lapse_folder').fill(folder);
    await page.locator('#lapse_folder').press('Tab');
    await expect(page.locator('#lapse_empty')).toBeVisible();
    await page.locator('#lapse_seconds').selectOption({ label: '10 seconds' });
    await expect(page.locator('#lapse_per_day')).toHaveText('About 8640 pictures a day for each camera');
    const row = page.locator('.lapse-camera', { hasText: 'XNV-TEST (127.0.0.30)' });
    await row.locator('input[type="number"]').fill('2');
    await row.locator('input[type="checkbox"]').check();
    expect(asked).toEqual([]); // chosen, but not on
    await page.locator('#lapse_enabled').check();
    await expect(row).toContainText('Last picture: ');
    await page.close();
    expect(asked[0]).toBe('/stw-cgi/video.cgi?msubmenu=snapshot&action=view&Channel=1');

    const count = kept().length;
    expect(count).toBeGreaterThan(0);
    await expect.poll(() => kept().length, { timeout: 25000 }).toBeGreaterThan(count);
    await browser.worker.evaluate(() => (globalThis as any).chrome.storage.local.remove('timeLapse'));
    await new Promise((resolve) => setTimeout(resolve, 500));

    // Pictures of two days before: red and green, one of another shape, and one that is none.
    page = await browser.openWindow();
    const old = path.join(own, '2026-12-30');
    const next = path.join(own, '2026-12-31');
    fs.mkdirSync(old);
    fs.mkdirSync(next);
    for (let i = 0; i < 20; i++) fs.writeFileSync(path.join(old, `1200${String(i).padStart(2, '0')}.jpg`), await jpeg('rgb(255 0 0)'));
    for (let i = 0; i < 20; i++) fs.writeFileSync(path.join(next, `1200${String(i).padStart(2, '0')}.jpg`), i === 3 ? 'none' : await jpeg('rgb(0 255 0)', i === 5 ? 480 : 640));
    await page.locator('#control_tab_tools_button').click();
    await page.locator('#lapse_open').click();
    await page.locator('#lapse_folder').fill(folder);
    await page.locator('#lapse_folder').press('Tab');
    await page.locator('#lapse_table').getByRole('button', { name: 'Make a video…' }).click();
    await expect.poll(() => page.locator('#lapse_picture').evaluate((one: HTMLImageElement) => one.naturalWidth)).toBe(640);
    await page.locator('#lapse_last').fill('2026-12-31');
    await page.locator('#lapse_speed').selectOption('10');
    await expect(page.locator('#lapse_length')).toHaveText('40 pictures · 00:00:04');
    await page.locator('#lapse_save').click();
    const message = page.locator('#lapse_message');
    await expect(message).toContainText(/Saved: .*127\.0\.0\.30_ch2_20261230-120000_timelapse\.mp4 · 00:00:03 · /, { timeout: 30000 });
    await expect(message).toContainText('Pictures that could not be read: 1');
    await page.keyboard.press('Escape');

    // It is among the recordings, and plays.
    await page.locator('#recording_folder').fill(folder);
    await page.locator('#recordings_open').click();
    const made = page.locator('#recordings_table tbody tr', { hasText: '127.0.0.30' });
    await expect(made).toContainText('Time-lapse');
    await made.getByRole('button', { name: 'Play' }).click();
    const video = page.locator('#recordings_video');
    await expect.poll(() => video.evaluate((one: HTMLVideoElement) => one.readyState)).toBeGreaterThan(1);
    const colorAt = (second: number) => video.evaluate((one: HTMLVideoElement, to) => new Promise<number[]>((resolve) => {
      one.pause();
      one.addEventListener('seeked', () => {
        const canvas = Object.assign(document.createElement('canvas'), { width: 1, height: 1 });
        const context = canvas.getContext('2d')!;
        context.drawImage(one, one.videoWidth / 2, one.videoHeight / 4, 1, 1, 0, 0, 1, 1);
        resolve(Array.from(context.getImageData(0, 0, 1, 1).data).slice(0, 3));
      }, { once: true });
      one.currentTime = to;
    }), second);
    const [[r1, g1], [r2, g2]] = [await colorAt(1), await colorAt(3)];
    expect([r1 > 200 && g1 < 60, r2 < 60 && g2 > 200]).toEqual([true, true]);
    expect(await video.evaluate((one: HTMLVideoElement) => one.duration)).toBeCloseTo(3.9, 1);
    await page.close();
  } finally {
    await browser.worker.evaluate(() => (globalThis as any).chrome.storage.local.remove(['timeLapse', 'savedAccounts']));
    Object.assign(camera, before);
    await browser.worker.evaluate(() => { delete (globalThis as any).socket.knownDevices['127.0.0.30']; });
    server.close();
    server.closeAllConnections();
    fs.rmSync(folder, { recursive: true, force: true });
  }
});

test('TC-EXT-31: live video of a camera of another vendor', async () => {
  const { FakeOnvifCamera } = require('./fake-onvif-camera');
  const other = await new FakeOnvifCamera({ ip: '127.0.0.31', clock: -86_400_000 }).start();
  const page = await browser.openWindow();
  try {
    await browser.worker.evaluate(() => (globalThis as any).chrome.storage.local.set({ onvifDiscovery: true }));
    const row = page.locator('.row-onvif', { hasText: '127.0.0.31' });
    await expect.poll(async () => {
      await page.evaluate(({ service }) => window.dispatchEvent(new CustomEvent('onvif-discover', { detail: { device: { name: 'Lobby', model: 'M', ip: '127.0.0.31', url: `${new URL(service).origin}/`, service } } })), { service: other.service });
      return row.count();
    }).toBe(1);
    await row.locator('.row-connect').click();
    const message = page.locator('#onvif_live_message');
    const video = page.locator('#onvif_live_video video');
    const sockets = () => other.sockets.size;
    expect(other.asked).toEqual([]);

    await page.locator('#onvif_live_username').fill(other.username);
    await page.locator('#onvif_live_password').fill('wrong');
    await page.locator('#onvif_live_login').click();
    await expect(message).toHaveText('Login refused. It is not tried again.');
    await page.waitForTimeout(1000);
    expect([other.logins, sockets()]).toEqual([1, 0]);

    // The first stream by itself; the picture is that of the camera.
    await page.locator('#onvif_live_password').fill(other.password);
    await page.locator('#onvif_live_password').press('Enter');
    await expect(message).toHaveText('Main <b> · VP9 · 320×180 · 10 fps', { timeout: 20000 });
    await expect.poll(() => video.evaluate((one: HTMLVideoElement) => one.currentTime)).toBeGreaterThan(2);
    expect(await video.evaluate((one: HTMLVideoElement) => {
      const canvas = Object.assign(document.createElement('canvas'), { width: 64, height: 36 });
      const context = canvas.getContext('2d')!;
      context.drawImage(one, 0, 0, 64, 36);
      return new Set(Array.from(new Uint32Array(context.getImageData(0, 0, 64, 36).data.buffer), (pixel) => pixel & 0x00e0e0e0)).size;
    })).toBeGreaterThan(8);
    await expect(page.locator('rtsp-over-websocket:not(#onvif_live_player) video')).toHaveCount(0); // the page's own player is left alone

    // Another stream, which the camera doesn't have. Stop ends the connection, and nothing connects again.
    await page.locator('#onvif_live_stream').selectOption({ label: 'Missing · H264 · 640×360 · 10 fps' });
    await expect(message).toHaveText('The camera does not have this stream.');
    await page.locator('#onvif_live_stream').selectOption('0');
    await expect(message).toHaveText('Main <b> · VP9 · 320×180 · 10 fps', { timeout: 20000 });
    await page.locator('#onvif_live_stop').click();
    await expect.poll(sockets).toBe(0);
    const count = other.rtsp.length;
    expect(other.rtsp[count - 1]).toMatch(/^TEARDOWN /);
    await page.waitForTimeout(3000);
    expect(other.rtsp.length).toBe(count);

    // Closing forgets the account.
    await page.locator('#onvif_live_play').click();
    await expect.poll(sockets).toBe(1);
    await page.keyboard.press('Escape');
    await expect.poll(sockets).toBe(0);
    await row.locator('.row-connect').click();
    await expect(page.locator('#onvif_live_password')).toHaveValue('');
    await expect(page.locator('#onvif_live_streams')).toBeHidden();
  } finally {
    await browser.worker.evaluate(() => (globalThis as any).chrome.storage.local.remove('onvifDiscovery'));
    await page.close();
    other.stop();
  }
});
