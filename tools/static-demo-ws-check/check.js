#!/usr/bin/env node
// window-ui TC-107 / docs/local-ws-discovery-server TC-LDS-16: end-to-end check of FR-1.7 --
// the GitHub Pages static demo (no extension in this browser) falls back to the native host's
// local WebSocket discovery server and lists what a (fake) camera answers.
//
// Not part of `npm run test:unit` or the Playwright suite: it needs the static-demo build.
//   WISENET_STATIC_DEMO=1 npm run build
//   node tools/static-demo-ws-check/check.js
// It serves dist/nodejs/examples/public/ on http://localhost:8099, spawns the real compiled host
// (build/node/.../wisenet-udp-host.js) with a WS server on 39788 allowing that origin, answers its
// UDP request from 127.0.0.1 with a real DEF_RES_SCAN_EXT packet, and drives the page with
// Playwright's Chromium. Ports are deliberately outside 44620-48715: Windows can reserve a
// 4096-port block there (seen in practice), and 47711 then fails with EADDRINUSE.
const W = require('path').resolve(__dirname, '..', '..');
const { chromium } = require(W + '/node_modules/playwright');
const http = require('http'); const fs = require('fs'); const path = require('path');
const dgram = require('dgram'); const assert = require('assert'); const { spawn } = require('child_process');
const { UdpRequest } = require(W + '/build/node/sunapi/request.js');
const { UdpResponse } = require(W + '/build/node/sunapi/response.js');
const PUBLIC = W + '/dist/nodejs/examples/public';
const PAGE_PORT = 8099, WS_PORT = 39788, ORIGIN = `http://localhost:${PAGE_PORT}`;
const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.map': 'application/json', '.png': 'image/png', '.svg': 'image/svg+xml', '.wasm': 'application/wasm' };
const srv = http.createServer((req, res) => {
  const p = path.join(PUBLIC, decodeURIComponent(new URL(req.url, ORIGIN).pathname));
  fs.readFile(p, (err, data) => { if (err) { res.writeHead(404); res.end(); return; } res.writeHead(200, { 'Content-Type': types[path.extname(p)] || 'application/octet-stream' }); res.end(data); });
});
function send(child, obj) { const b = Buffer.from(JSON.stringify(obj)); const h = Buffer.alloc(4); h.writeUInt32LE(b.length); child.stdin.write(Buffer.concat([h, b])); }
(async () => {
  await new Promise(r => srv.listen(PAGE_PORT, '127.0.0.1', r));
  const cam = dgram.createSocket('udp4'); let requests = 0;
  cam.on('message', (d, rinfo) => { requests++; cam.send(new UdpRequest({ nMode: UdpResponse.NMODE.DEF_RES_SCAN_EXT, chIP: '192.168.77.10', chMAC: '00:09:18:AA:BB:CC', chDeviceName: 'XNV-PAGES-TEST', nHttpMode: 0, nHttpPort: 80 }).toBuffer(), rinfo.port, '127.0.0.1'); });
  await new Promise(r => cam.bind(0, '127.0.0.1', r));
  const recv = await new Promise(r => { const s = dgram.createSocket('udp4'); s.bind(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => r(p)); }); });
  // A user folder of its own: the host writes the port and token of its server there.
  const home = fs.mkdtempSync(path.join(require('os').tmpdir(), 'wisenet-home-'));
  process.on('exit', () => fs.rmSync(home, { recursive: true, force: true }));
  const host = spawn(process.execPath, [W + '/build/node/chrome-extension/native-host/wisenet-udp-host.js'],
    { env: { ...process.env, XDG_DATA_HOME: home, LOCALAPPDATA: home, HOME: home } });
  let hostOut = ''; host.stdout.on('data', d => hostOut += d.toString('latin1'));
  send(host, { command: 'start', receivePort: recv, sendPort: cam.address().port, broadcastAddress: '127.0.0.1' });
  send(host, { command: 'discoveryServerStart', port: WS_PORT, allowedOrigins: [ORIGIN], token: 't' });
  await new Promise(r => setTimeout(r, 800));
  await new Promise(r => setTimeout(r, 1500));
  assert.ok(hostOut.includes('"discoveryServerStarted"'), 'host did not start the WS server: ' + hostOut.slice(0, 300));

  const browser = await chromium.launch();
  const page = await browser.newPage();
  const banner = () => page.locator('#static_demo_banner').getAttribute('data-state');
  const waitBanner = (state) => page.waitForFunction((s) => document.getElementById('static_demo_banner')?.dataset.state === s, state, { timeout: 10000 });

  // (a) auto: no extension in this browser -> falls back to the local WS; devices reach table and #result
  await page.goto(`${ORIGIN}/window.html?wsport=${WS_PORT}`);
  await waitBanner('connected-ws');
  await page.waitForFunction(() => document.querySelector('#datatable tbody')?.textContent.includes('192.168.77.10'), null, { timeout: 10000 });
  assert.ok(await page.locator('#init').isDisabled(), '(a) #init should be disabled');
  assert.ok(await page.locator('#disconnect').isEnabled(), '(a) #disconnect should be enabled');
  assert.ok((await page.locator('#result').inputValue()).includes('192.168.77.10'), '(a) #result should have the device');
  console.log('ok (a) auto -> connected-ws, row + #result');

  // (b) Stop -> disconnected; Start -> reconnects and its start-discovery reaches the camera
  await page.click('#disconnect');
  assert.strictEqual(await banner(), 'disconnected', '(b) banner after Stop');
  const before = requests;
  await page.click('#init');
  await waitBanner('connected-ws');
  await page.waitForTimeout(1000);
  assert.strictEqual(requests - before, 1, '(b) Start should send exactly one re-broadcast');
  console.log('ok (b) Stop/Start');

  // (c) forced extension transport -> no fallback
  await page.goto(`${ORIGIN}/window.html?wsport=${WS_PORT}&transport=extension`);
  await page.waitForTimeout(1500);
  assert.strictEqual(await banner(), 'unavailable', '(c) transport=extension');
  assert.strictEqual(await page.locator('#datatable tbody tr').count(), 0, '(c) no rows');
  console.log('ok (c) transport=extension -> unavailable');

  // (d) no server on that port -> unavailable
  await page.goto(`${ORIGIN}/window.html?wsport=${WS_PORT - 1}`);
  await page.waitForTimeout(2000);
  assert.strictEqual(await banner(), 'unavailable', '(d) no server');
  console.log('ok (d) no server -> unavailable');

  // (e) origin not allowed -> the server refuses the upgrade -> unavailable
  send(host, { command: 'discoveryServerStart', port: WS_PORT, allowedOrigins: ['https://other.example'], token: 't' });
  await page.waitForTimeout(500);
  await page.goto(`${ORIGIN}/window.html?wsport=${WS_PORT}`);
  await page.waitForTimeout(2000);
  assert.strictEqual(await banner(), 'unavailable', '(e) origin not allowed');
  console.log('ok (e) origin not allowed -> unavailable');

  await browser.close(); host.stdin.end(); cam.close(); srv.close();
})().catch(e => { console.error('FAIL', e.message); process.exit(1); });
