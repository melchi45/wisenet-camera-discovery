'use strict';

// ROADMAP F37, MCP-1: POST /mcp on the local discovery server
// (src/chrome-extension/native-host/mcpHttp.ts). First the real host with a UDP
// socket on loopback as the camera, then the transport alone with short rounds.

require('./temp-home');
const test = require('node:test');
const assert = require('node:assert');
const dgram = require('node:dgram');
const http = require('node:http');
const path = require('node:path');
const { spawn } = require('node:child_process');

const HOST_DIR = path.join(__dirname, '..', '..', 'build', 'node', 'chrome-extension', 'native-host');
const { UdpRequest } = require(path.join(HOST_DIR, '..', '..', 'sunapi', 'request.js'));
const { createMcpHttp, HostDevices } = require(path.join(HOST_DIR, 'mcpHttp.js'));

const TOKEN = 'unit-test-token';
const ORIGIN = 'https://melchi45.github.io';
const META = 'io.modelcontextprotocol/';
const MODERN = '2026-07-28';
const modern = (params = {}, version = MODERN) => ({ ...params, _meta: { [META + 'protocolVersion']: version, [META + 'clientCapabilities']: {} } });
const modernHeaders = (method, name) => ({ 'MCP-Protocol-Version': MODERN, 'Mcp-Method': method, ...(name === undefined ? {} : { 'Mcp-Name': name }) });

/** http.request instead of fetch(), which does not let a test set Host. */
function request(port, { method = 'POST', url = '/mcp', headers = {}, body = '' } = {}) {
  return new Promise((resolve, reject) => {
    const req = http.request({
      host: '127.0.0.1', port, method, path: url, agent: false,
      headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream', Authorization: `Bearer ${TOKEN}`, ...headers },
    }, (res) => {
      let text = '';
      res.on('data', (chunk) => { text += chunk; });
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, text, json: /json/.test(res.headers['content-type']) ? JSON.parse(text) : null }));
    });
    req.on('error', reject);
    req.end(typeof body === 'string' ? body : JSON.stringify(body));
  });
}

const rpc = (port, method, params, headers = {}, id = 1) => request(port, { headers, body: { jsonrpc: '2.0', id, method, params } });

/** The native host as the browser starts it, with the local server on. */
async function startHost(t, { token = TOKEN } = {}) {
  const camera = dgram.createSocket('udp4');
  const state = { requests: 0 };
  camera.on('message', (_message, rinfo) => {
    state.requests += 1;
    camera.send(new UdpRequest({
      nMode: UdpRequest.NMODE.DEF_RES_SCAN_EXT, chMAC: '00:09:18:AA:BB:CC', chIP: '192.168.123.45', chPassword: 'secret-pw', chDeviceName: 'GATE', nHttpPort: 80,
    }).toBuffer(), rinfo.port, rinfo.address);
  });
  await new Promise((resolve) => camera.bind(0, '127.0.0.1', resolve));
  t.after(() => camera.close());
  const probe = dgram.createSocket('udp4');
  await new Promise((resolve) => probe.bind(0, '127.0.0.1', resolve));
  const receivePort = probe.address().port;
  await new Promise((resolve) => probe.close(resolve));

  const host = spawn(process.execPath, [path.join(HOST_DIR, 'wisenet-udp-host.js')]);
  t.after(() => host.kill());
  let output = '';
  host.stdout.on('data', (chunk) => { output += chunk.toString('latin1'); });
  const send = (message) => {
    const body = Buffer.from(JSON.stringify(message));
    const header = Buffer.alloc(4);
    header.writeUInt32LE(body.length, 0);
    host.stdin.write(Buffer.concat([header, body]));
  };
  /** Waits for a new message of the host. */
  const next = async (pattern) => {
    for (let i = 0; i < 500; i++) {
      const match = pattern.exec(output);
      if (match) {
        output = output.slice(match.index + match[0].length);
        return match;
      }
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    throw new Error(`the host did not say ${pattern}: ${output}`);
  };
  const serve = async (port, newToken) => {
    send({ command: 'discoveryServerStart', port, allowedOrigins: [ORIGIN], token: newToken });
    return Number((await next(/"discoveryServerStarted","port":(\d+),"mcp":\{[^}]*"path":"\/mcp"/))[1]);
  };
  send({ command: 'start', receivePort, sendPort: camera.address().port, broadcastAddress: '127.0.0.1' });
  await next(/"type":"device"/);
  return { port: await serve(0, token), camera: state, serve, send, next };
}

test('who may ask: Host, Origin and always the token, only in the header', async (t) => {
  const { port } = await startHost(t);
  const ask = async (headers, url) => (await request(port, { url, headers, body: { jsonrpc: '2.0', id: 1, method: 'ping' } })).status;
  assert.strictEqual(await ask({}), 200);
  assert.strictEqual(await ask({ Host: `localhost:${port}` }), 200);
  assert.strictEqual(await ask({ Host: `attacker.example:${port}` }), 403);
  assert.strictEqual(await ask({ Origin: 'https://evil.example' }), 403);
  assert.strictEqual(await ask({ Origin: ORIGIN }), 200);
  assert.strictEqual(await ask({ Origin: ORIGIN, Authorization: '' }), 401); // unlike /discover
  assert.strictEqual(await ask({ Authorization: 'Bearer wrong' }), 401);
  assert.strictEqual(await ask({ Authorization: '' }, `/mcp?token=${TOKEN}`), 401);
  assert.strictEqual(await ask({}, '/other'), 404);
  assert.strictEqual(await ask({}, '/discover'), 426);
});

test('an empty configured token refuses everybody', async (t) => {
  const { port } = await startHost(t, { token: '' });
  assert.strictEqual((await request(port, { headers: { Authorization: 'Bearer ' } })).status, 401);
});

test('the extension\'s devices, without a password; a new search goes through the host', async (t) => {
  const { port, camera } = await startHost(t);
  const list = await rpc(port, 'tools/call', { name: 'list_devices' });
  assert.strictEqual(list.status, 200);
  assert.strictEqual(list.json.result.structuredContent.source, 'browser extension');
  assert.strictEqual(list.json.result.structuredContent.devices[0].name, 'GATE');
  assert.doesNotMatch(list.text, /secret-pw/);
  assert.strictEqual(camera.requests, 1);
  // At the same time: one broadcast for both.
  const both = await Promise.all([1, 2].map(() => rpc(port, 'tools/call', { name: 'discover_devices' })));
  assert.deepStrictEqual(both.map((one) => one.json.result.structuredContent.total), [1, 1]);
  assert.strictEqual(camera.requests, 2);
});

test('a new token ends open connections, also of an app that waits for an answer', async (t) => {
  const { port, serve, send, next } = await startHost(t);
  const waiting = assert.rejects(rpc(port, 'tools/call', { name: 'discover_devices' }));
  await new Promise((resolve) => setTimeout(resolve, 200));
  assert.strictEqual(await serve(port, 'second'), port);
  await waiting;
  assert.strictEqual((await rpc(port, 'ping')).status, 401);
  assert.strictEqual((await rpc(port, 'ping', {}, { Authorization: 'Bearer second' })).status, 200);
  send({ command: 'discoveryServerStop' });
  await next(/discoveryServerStopped/);
  await assert.rejects(rpc(port, 'ping'), /ECONNREFUSED/);
});

/** The transport alone. */
async function startTransport(t, discovery = {}) {
  const listeners = new Set();
  const device = { chIP: '10.0.0.5', chMac: '00:09:18:AA:BB:CC', chDeviceName: 'GATE', url: 'http://10.0.0.5', nHttpPort: 80 };
  const mcp = createMcpHttp({
    known: () => [device],
    broadcast: () => { setImmediate(() => listeners.forEach((listener) => listener(device))); return 'sent'; },
    onDevice: (listener) => { listeners.add(listener); return () => { listeners.delete(listener); }; },
    ...discovery,
  }, '1.2.3', 20);
  const server = http.createServer((req, res) => { void mcp.handle(req, res); });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => { mcp.stop(); server.closeAllConnections(); server.close(); });
  return { port: server.address().port, server };
}

test('earlier versions: handshake without a session, 202 for notifications, no GET or DELETE', async (t) => {
  const { port } = await startTransport(t);
  const hello = await rpc(port, 'initialize', { protocolVersion: '2025-11-25', capabilities: {}, clientInfo: { name: 'a', version: '1' } });
  assert.strictEqual(hello.json.result.protocolVersion, '2025-11-25');
  assert.strictEqual(hello.json.result.serverInfo.version, '1.2.3');
  assert.strictEqual(hello.headers['mcp-session-id'], undefined);
  const ready = await request(port, { body: { jsonrpc: '2.0', method: 'notifications/initialized' } });
  assert.deepStrictEqual([ready.status, ready.text], [202, '']);
  const version = { 'MCP-Protocol-Version': '2025-11-25' };
  assert.strictEqual((await rpc(port, 'tools/list', {}, version)).json.result.tools.length, 9);
  const unknown = await rpc(port, 'nothing', {}, version);
  assert.deepStrictEqual([unknown.status, unknown.json.error.code], [200, -32601]);
  assert.strictEqual((await rpc(port, 'tools/list', {}, { 'MCP-Protocol-Version': '1999-01-01' })).status, 400);
  for (const method of ['GET', 'DELETE', 'OPTIONS']) {
    const refused = await request(port, { method });
    assert.deepStrictEqual([refused.status, refused.headers.allow], [405, 'POST']);
  }
});

test('2026-07-28: the headers have to repeat the body', async (t) => {
  const { port } = await startTransport(t);
  const call = modern({ name: 'list_devices', arguments: {} });
  const ask = async (method, params, headers) => {
    const { status, json } = await rpc(port, method, params, headers);
    return [status, json.error?.code];
  };
  assert.deepStrictEqual(await ask('server/discover', modern(), modernHeaders('server/discover')), [200, undefined]);
  assert.deepStrictEqual(await ask('tools/call', call, modernHeaders('tools/call', 'list_devices')), [200, undefined]);
  assert.deepStrictEqual(await ask('tools/call', call, modernHeaders('tools/call', `=?base64?${Buffer.from('list_devices').toString('base64')}?=`)), [200, undefined]);
  assert.deepStrictEqual(await ask('tools/call', call, modernHeaders('tools/call', 'get_device')), [400, -32020]);
  assert.deepStrictEqual(await ask('tools/call', call, modernHeaders('tools/call')), [400, -32020]);
  assert.deepStrictEqual(await ask('tools/list', modern(), modernHeaders('ping')), [400, -32020]);
  assert.deepStrictEqual(await ask('tools/list', modern(), {}), [400, -32020]);
  assert.deepStrictEqual(await ask('tools/list', {}, modernHeaders('tools/list')), [400, -32020]);
  assert.deepStrictEqual(await ask('tools/list', modern({}, '2099-01-01'), { ...modernHeaders('tools/list'), 'MCP-Protocol-Version': '2099-01-01' }), [400, -32022]);
  assert.deepStrictEqual(await ask('nothing', modern(), modernHeaders('nothing')), [404, -32601]);
  assert.deepStrictEqual(await ask('tools/list', { _meta: { [META + 'protocolVersion']: MODERN } }, modernHeaders('tools/list')), [400, -32602]);
});

test('broken requests', async (t) => {
  const { port } = await startTransport(t);
  const ask = async (options) => (await request(port, options)).status;
  assert.strictEqual(await ask({ body: '{' }), 400);
  assert.strictEqual(await ask({ body: '' }), 400);
  assert.strictEqual(await ask({ body: 'null' }), 400);
  assert.strictEqual(await ask({ body: '[]' }), 400);
  assert.strictEqual(await ask({ body: { jsonrpc: '2.0', id: 1, result: {} } }), 400);
  assert.strictEqual(await ask({ headers: { 'Content-Type': 'text/plain' }, body: { jsonrpc: '2.0', id: 1, method: 'ping' } }), 415);
  assert.strictEqual(await ask({ body: `"${'x'.repeat(70000)}"` }), 413);
});

test('discovery that is off, or was asked just before', async (t) => {
  const off = await startTransport(t, { known: () => [], broadcast: () => 'off' });
  const { result } = (await rpc(off.port, 'tools/call', { name: 'list_devices' })).json;
  assert.strictEqual(result.isError, true);
  assert.match(result.content[0].text, /not running/);
  const limited = await startTransport(t, { broadcast: () => 'limited' });
  assert.strictEqual((await rpc(limited.port, 'tools/call', { name: 'discover_devices' })).json.result.structuredContent.total, 1);
  assert.match((await rpc(limited.port, 'tools/call', { name: 'list_changes' })).json.result.structuredContent.note, /learns/);
});

test('a search whose broadcast was refused is repeated, and only its own answers count', async () => {
  const listeners = new Set();
  const host = (results) => ({
    known: () => [],
    broadcast: () => {
      const result = results.length > 1 ? results.shift() : results[0];
      setImmediate(() => listeners.forEach((listener) => listener({ chIP: '10.0.0.5', result })));
      return result;
    },
    onDevice: (listener) => { listeners.add(listener); return () => { listeners.delete(listener); }; },
  });
  const scan = (...results) => new HostDevices(host(results), 20, 5).scan();
  assert.deepStrictEqual(await scan('limited', 'limited', 'sent'), [{ chIP: '10.0.0.5', result: 'sent' }]);
  await assert.rejects(scan('limited'), /just before/);
  await assert.rejects(scan('off', 'sent'), /not running/);
});

test('two devices with one IP address: both in a new search, and a problem', async (t) => {
  const listeners = new Set();
  const answers = ['AA', 'BB'].map((end) => ({ chIP: '10.0.0.5', chMac: `00:09:18:00:00:${end}`, chDeviceName: end, url: 'http://10.0.0.5', noPassword: 0 }));
  const { port } = await startTransport(t, {
    known: () => [answers[1]], // the host keeps one per IP address
    broadcast: () => { setImmediate(() => answers.forEach((answer) => listeners.forEach((listener) => listener(answer)))); return 'sent'; },
    onDevice: (listener) => { listeners.add(listener); return () => { listeners.delete(listener); }; },
  });
  const call = async (name) => (await rpc(port, 'tools/call', { name })).json.result.structuredContent;
  assert.strictEqual((await call('discover_devices')).total, 2);
  const { answered, counts } = await call('find_problems');
  assert.deepStrictEqual([answered, counts], [2, { ipConflict: 1, otherSubnet: 0, defaultIp: 0, noPassword: 0 }]);
});

test('an event subscription is a stream that ends with its connection', async (t) => {
  const { port, server } = await startTransport(t);
  const body = JSON.stringify({ jsonrpc: '2.0', id: 'sub', method: 'events/stream', params: modern({ name: 'device.change' }) });
  const open = () => new Promise((resolve, reject) => {
    const req = http.request({
      host: '127.0.0.1', port, method: 'POST', path: '/mcp', agent: false,
      headers: { 'Content-Type': 'application/json', ...modernHeaders('events/stream') },
    }, (res) => res.once('data', (chunk) => resolve({ req, res, first: chunk.toString() })));
    req.on('error', reject);
    req.end(body);
  });
  // The same id in two apps.
  const [one, two] = await Promise.all([open(), open()]);
  assert.match(one.res.headers['content-type'], /text\/event-stream/);
  assert.strictEqual(JSON.parse(one.first.replace(/^data: /, '')).method, 'notifications/events/active');
  one.req.on('error', () => {});
  two.req.on('error', () => {});
  one.req.destroy();
  two.req.destroy();
  for (let i = 0; i < 100 && await new Promise((resolve) => server.getConnections((_error, count) => resolve(count))) > 0; i++) {
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  // All 32 places are free again: 32 more can be opened, and not 33.
  const many = await Promise.all(Array.from({ length: 32 }, open));
  assert.strictEqual((await rpc(port, 'ping')).status, 503);
  many.forEach(({ req }) => { req.on('error', () => {}); req.destroy(); });
});
