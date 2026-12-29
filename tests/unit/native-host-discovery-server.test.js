'use strict';

// Native messaging host -- opt-in local WebSocket discovery server
// (docs/local-ws-discovery-server/SRS.md, TC.md).
//
// Spawns the real compiled host (build/node/chrome-extension/native-host/
// wisenet-udp-host.js -- `npm run test:unit` builds it first), drives it over
// the Chrome native messaging framing, and connects to its
// ws://127.0.0.1:<port>/discover as a client would. Discovery itself runs
// against 127.0.0.1 instead of the LAN broadcast address: a test UDP socket
// plays the camera, answering the host's request with a real
// DEF_RES_SCAN_EXT packet built by src/sunapi/request.ts.

require('./temp-home');
const test = require('node:test');
const assert = require('node:assert');
const dgram = require('node:dgram');
const fs = require('node:fs');
const http = require('node:http');
const net = require('node:net');
const path = require('node:path');
const crypto = require('node:crypto');
const { spawn } = require('node:child_process');
const WebSocket = require('ws');

const BUILD = path.join(__dirname, '..', '..', 'build', 'node');
const HOST_JS = path.join(BUILD, 'chrome-extension', 'native-host', 'wisenet-udp-host.js');
const { UdpRequest } = require(path.join(BUILD, 'sunapi', 'request.js'));
const { UdpResponse } = require(path.join(BUILD, 'sunapi', 'response.js'));

const ALLOWED_ORIGIN = 'https://melchi45.github.io';
const TOKEN = 'unit-test-token-0123456789';
const { readLocalServer, localServerFile } = require(path.join(BUILD, 'nodejs', 'localServerFile.js'));

/** Spawns the host and returns helpers speaking native messaging framing. */
function startHost() {
  const child = spawn(process.execPath, [HOST_JS], { stdio: ['pipe', 'pipe', 'pipe'] });
  const messages = [];
  const waiters = [];
  let buf = Buffer.alloc(0);
  child.stdout.on('data', (chunk) => {
    buf = Buffer.concat([buf, chunk]);
    while (buf.length >= 4) {
      const len = buf.readUInt32LE(0);
      if (buf.length < 4 + len) break;
      messages.push(JSON.parse(buf.subarray(4, 4 + len).toString('utf8')));
      buf = buf.subarray(4 + len);
      waiters.slice().forEach((w) => w());
    }
  });
  const send = (obj) => {
    const body = Buffer.from(JSON.stringify(obj), 'utf8');
    const header = Buffer.alloc(4);
    header.writeUInt32LE(body.length, 0);
    child.stdin.write(Buffer.concat([header, body]));
  };
  const waitFor = (pred, ms = 5000) => waitUntil(messages, waiters, pred, ms);
  const stop = () => new Promise((resolve) => { child.once('exit', resolve); child.stdin.end(); setTimeout(() => child.kill(), 1000); });
  return { send, waitFor, stop, messages };
}

function waitUntil(list, waiters, pred, ms) {
  return new Promise((resolve, reject) => {
    const check = () => {
      const found = list.find(pred);
      if (found) { cleanup(); resolve(found); }
    };
    const timer = setTimeout(() => { cleanup(); reject(new Error('timed out; got ' + JSON.stringify(list))); }, ms);
    const cleanup = () => { clearTimeout(timer); const i = waiters.indexOf(check); if (i >= 0) waiters.splice(i, 1); };
    waiters.push(check);
    check();
  });
}

async function startServer(host, overrides = {}) {
  host.send(Object.assign({ command: 'discoveryServerStart', port: 0, allowedOrigins: [ALLOWED_ORIGIN], token: TOKEN }, overrides));
  const msg = await host.waitFor((m) => m.type === 'discoveryServerStarted' || m.type === 'discoveryServerError');
  assert.strictEqual(msg.type, 'discoveryServerStarted', JSON.stringify(msg));
  assert.ok(msg.port > 0);
  return msg.port;
}

/** A WebSocket client that records every message; resolves once open. */
function connect(url, headers) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(url, { headers });
    const messages = [];
    const waiters = [];
    ws.on('message', (data) => { messages.push(JSON.parse(data.toString())); waiters.slice().forEach((w) => w()); });
    ws.once('open', () => resolve({ ws, messages, waitFor: (pred, ms = 5000) => waitUntil(messages, waiters, pred, ms) }));
    ws.once('unexpected-response', (req, res) => reject(new Error('HTTP ' + res.statusCode)));
    ws.once('error', reject);
  });
}

/** Sends a raw upgrade request and resolves with the HTTP status the server answered. */
function upgradeStatus(port, reqPath, headers) {
  return new Promise((resolve, reject) => {
    const req = http.request({
      host: '127.0.0.1',
      port,
      path: reqPath,
      headers: Object.assign({
        Connection: 'Upgrade',
        Upgrade: 'websocket',
        'Sec-WebSocket-Version': '13',
        'Sec-WebSocket-Key': crypto.randomBytes(16).toString('base64'),
      }, headers),
    });
    req.on('upgrade', (res, socket) => { socket.destroy(); resolve(101); });
    req.on('response', (res) => { res.resume(); resolve(res.statusCode); });
    req.on('error', reject);
    req.end();
  });
}

function freeUdpPort() {
  return new Promise((resolve) => {
    const s = dgram.createSocket('udp4');
    s.bind(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => resolve(port)); });
  });
}

/** Plays a camera on 127.0.0.1:<sendPort>: answers every request with one scan reply. */
async function startFakeCamera(chIP) {
  const sock = dgram.createSocket('udp4');
  const requests = [];
  sock.on('message', (data, rinfo) => {
    requests.push(data);
    const reply = new UdpRequest({ nMode: UdpResponse.NMODE.DEF_RES_SCAN_EXT, chIP, chMAC: '00:09:18:AA:BB:CC', chDeviceName: 'XNV-TEST' }).toBuffer();
    sock.send(reply, rinfo.port, '127.0.0.1');
  });
  await new Promise((resolve) => sock.bind(0, '127.0.0.1', resolve));
  return { sock, requests, port: sock.address().port };
}

test('origin allowlist: allowed Origin connects, any other Origin is refused with 403', async () => {
  const host = startHost();
  try {
    const port = await startServer(host);
    const url = `ws://127.0.0.1:${port}/discover`;
    const client = await connect(url, { Origin: ALLOWED_ORIGIN });
    client.ws.close();
    assert.strictEqual(await upgradeStatus(port, '/discover', { Origin: 'https://evil.example' }), 403);
    // A valid token does not rescue a disallowed Origin: Origin decides for browsers.
    assert.strictEqual(await upgradeStatus(port, `/discover?token=${TOKEN}`, { Origin: 'https://evil.example' }), 403);
  } finally {
    await host.stop();
  }
});

test('no Origin (desktop/CLI client): token required, wrong or missing token is 401', async () => {
  const host = startHost();
  try {
    const port = await startServer(host);
    assert.strictEqual(await upgradeStatus(port, '/discover', {}), 401);
    assert.strictEqual(await upgradeStatus(port, '/discover?token=wrong', {}), 401);
    assert.strictEqual(await upgradeStatus(port, `/discover?token=${TOKEN}`, {}), 101);
  } finally {
    await host.stop();
  }
});

test('empty configured token fails closed for clients without Origin', async () => {
  const host = startHost();
  try {
    const port = await startServer(host, { token: '' });
    assert.strictEqual(await upgradeStatus(port, '/discover?token=', {}), 401);
  } finally {
    await host.stop();
  }
});

test('non-loopback Host header (DNS rebinding) is 403, wrong path is 404', async () => {
  const host = startHost();
  try {
    const port = await startServer(host);
    assert.strictEqual(await upgradeStatus(port, `/discover?token=${TOKEN}`, { Host: `attacker.example:${port}` }), 403);
    assert.strictEqual(await upgradeStatus(port, `/other?token=${TOKEN}`, {}), 404);
  } finally {
    await host.stop();
  }
});

test('device fan-out, catch-up replay to a late client, and rate-limited start-discovery', async () => {
  const chIP = '192.168.77.10';
  const camera = await startFakeCamera(chIP);
  const receivePort = await freeUdpPort();
  const host = startHost();
  try {
    const port = await startServer(host);
    const url = `ws://127.0.0.1:${port}/discover`;
    const early = await connect(url, { Origin: ALLOWED_ORIGIN });

    host.send({ command: 'start', receivePort, sendPort: camera.port, broadcastAddress: '127.0.0.1' });
    // The extension (stdio) and the WS client both get the same device.
    const viaStdio = await host.waitFor((m) => m.type === 'device');
    const viaWs = await early.waitFor((m) => m.type === 'device');
    assert.strictEqual(viaStdio.device.chIP, chIP);
    assert.deepStrictEqual(viaWs.device, viaStdio.device);

    // A client connecting afterwards is replayed what is already known.
    const late = await connect(url, { Origin: ALLOWED_ORIGIN });
    const replayed = await late.waitFor((m) => m.type === 'device');
    assert.strictEqual(replayed.device.chIP, chIP);

    // start-discovery re-broadcasts once; a second request inside the window is dropped.
    const before = camera.requests.length;
    late.ws.send(JSON.stringify({ type: 'start-discovery' }));
    await late.waitFor((m) => m.type === 'sent');
    late.ws.send(JSON.stringify({ type: 'start-discovery' }));
    await new Promise((r) => setTimeout(r, 400));
    assert.strictEqual(late.messages.filter((m) => m.type === 'sent').length, 1);
    assert.strictEqual(camera.requests.length, before + 1);

    late.ws.send('not json');
    await late.waitFor((m) => m.type === 'error' && m.message === 'invalid JSON');
    early.ws.close();
    late.ws.close();
  } finally {
    await host.stop();
    camera.sock.close();
  }
});

test('start-discovery before UDP discovery is started answers an error', async () => {
  const host = startHost();
  try {
    const port = await startServer(host);
    const client = await connect(`ws://127.0.0.1:${port}/discover?token=${TOKEN}`);
    client.ws.send(JSON.stringify({ type: 'start-discovery' }));
    await client.waitFor((m) => m.type === 'error' && m.message === 'discovery is not running');
    client.ws.close();
  } finally {
    await host.stop();
  }
});

test('port already in use reports discoveryServerError EADDRINUSE', async () => {
  const blocker = net.createServer();
  await new Promise((resolve) => blocker.listen(0, '127.0.0.1', resolve));
  const host = startHost();
  try {
    host.send({ command: 'discoveryServerStart', port: blocker.address().port, allowedOrigins: [], token: TOKEN });
    const msg = await host.waitFor((m) => m.type === 'discoveryServerError');
    assert.strictEqual(msg.code, 'EADDRINUSE');
  } finally {
    await host.stop();
    blocker.close();
  }
});

test('discoveryServerStop closes clients (1001) and stops listening', async () => {
  const host = startHost();
  try {
    const port = await startServer(host);
    const client = await connect(`ws://127.0.0.1:${port}/discover`, { Origin: ALLOWED_ORIGIN });
    const closed = new Promise((resolve) => client.ws.once('close', (code) => resolve(code)));
    host.send({ command: 'discoveryServerStop' });
    await host.waitFor((m) => m.type === 'discoveryServerStopped');
    assert.strictEqual(await closed, 1001);
    await assert.rejects(upgradeStatus(port, `/discover?token=${TOKEN}`, {}));
  } finally {
    await host.stop();
  }
});

test('restart on the same port with a new token: no EADDRINUSE, old token refused, new token accepted', async () => {
  const host = startHost();
  try {
    const port = await startServer(host);
    const client = await connect(`ws://127.0.0.1:${port}/discover?token=${TOKEN}`);
    const closed = new Promise((resolve) => client.ws.once('close', (code) => resolve(code)));
    const before = host.messages.length;
    host.send({ command: 'discoveryServerStart', port, allowedOrigins: [ALLOWED_ORIGIN], token: 'second-token' });
    const msg = await host.waitFor((m) => host.messages.indexOf(m) >= before && (m.type === 'discoveryServerStarted' || m.type === 'discoveryServerError'));
    assert.strictEqual(msg.type, 'discoveryServerStarted', JSON.stringify(msg));
    assert.strictEqual(msg.port, port);
    assert.strictEqual(await closed, 1001);
    assert.strictEqual(await upgradeStatus(port, `/discover?token=${TOKEN}`, {}), 401);
    assert.strictEqual(await upgradeStatus(port, '/discover?token=second-token', {}), 101);
  } finally {
    await host.stop();
  }
});

test('the file for MCP servers: there while the server listens, with its port and token', async () => {
  const host = startHost();
  try {
    const port = await startServer(host);
    assert.deepStrictEqual(readLocalServer(), { port, token: TOKEN });
    const started = () => host.messages.find((m) => m.type === 'discoveryServerStarted');
    assert.strictEqual(started().mcp.tokenFile, true);

    host.messages.length = 0;
    await startServer(host, { port, token: 'another-token' });
    assert.deepStrictEqual(readLocalServer(), { port, token: 'another-token' });

    // A second browser's host that finds the port in use leaves it alone.
    const second = startHost();
    second.send({ command: 'discoveryServerStart', port, allowedOrigins: [], token: 'second' });
    await second.waitFor((m) => m.type === 'discoveryServerError');
    await second.stop();
    assert.deepStrictEqual(readLocalServer(), { port, token: 'another-token' });

    host.send({ command: 'discoveryServerStop' });
    await host.waitFor((m) => m.type === 'discoveryServerStopped');
    assert.strictEqual(fs.existsSync(localServerFile()), false);

    // Without a token no MCP server gets in.
    host.messages.length = 0;
    await startServer(host, { token: '' });
    assert.strictEqual(fs.existsSync(localServerFile()), false);
    assert.strictEqual(started().mcp.tokenFile, false);

    host.messages.length = 0;
    await startServer(host);
    assert.ok(fs.existsSync(localServerFile()));
  } finally {
    await host.stop();
  }
  assert.strictEqual(fs.existsSync(localServerFile()), false, 'removed when the browser ends the host');
});

test('a file that cannot be written does not keep the server from starting', async () => {
  const folder = path.dirname(localServerFile());
  fs.rmSync(folder, { recursive: true, force: true });
  fs.writeFileSync(folder, 'a file in the place of the folder');
  const host = startHost();
  try {
    const port = await startServer(host);
    assert.strictEqual(await upgradeStatus(port, `/discover?token=${TOKEN}`, {}), 101);
    // Settings then copies the token.
    assert.strictEqual(host.messages.find((m) => m.type === 'discoveryServerStarted').mcp.tokenFile, false);
  } finally {
    await host.stop();
    fs.rmSync(folder);
  }
});
