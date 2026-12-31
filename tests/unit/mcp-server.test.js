'use strict';

// ROADMAP F37: src/nodejs/mcpServer.ts and mcpDevices.ts, through the two
// programs that start them. A UDP socket on loopback plays the cameras.

require('./temp-home');
const test = require('node:test');
const assert = require('node:assert');
const dgram = require('node:dgram');
const net = require('node:net');
const path = require('node:path');
const { spawn } = require('node:child_process');

const ROOT = path.join(__dirname, '..', '..');
const DIST = path.join(ROOT, 'dist', 'nodejs');
const HOST_JS = path.join(ROOT, 'build', 'node', 'chrome-extension', 'native-host', 'wisenet-udp-host.js');
const { createMcpHandler } = require(path.join(DIST, 'mcpServer.js'));
const { McpWatch } = require(path.join(DIST, 'mcpWatch.js'));
const { McpDevices, forModel } = require(path.join(DIST, 'mcpDevices.js'));
const { listProblems, DEFAULT_IP } = require(path.join(DIST, 'listProblems.js'));
const { testConnection, isPrivateAddress } = require(path.join(DIST, 'portTest.js'));
const { UdpRequest } = require(path.join(DIST, 'sunapi', 'request.js'));

const META = 'io.modelcontextprotocol/';
const modern = (version = '2026-07-28') => ({ _meta: { [META + 'protocolVersion']: version, [META + 'clientCapabilities']: {} } });
const DEVICE = { name: 'GATE', ip: '10.0.0.5', mac: '00:09:18:AA:BB:CC' };

function setup(source = {}) {
  const sent = [];
  const handle = createMcpHandler({
    list: async () => ({ source: 'test', devices: [DEVICE, { name: 'YARD', ip: '10.0.0.50', mac: '00:09:18:AA:BB:DD' }] }),
    discover: async () => ({ source: 'test', devices: [] }),
    ...source,
  }, new McpWatch(async () => [], forModel), '1.2.3', (message) => sent.push(message));
  const ask = async (method, params, id = 1) => {
    await handle(JSON.stringify({ jsonrpc: '2.0', id, method, params }));
    return sent.pop();
  };
  const call = async (name, args) => (await ask('tools/call', { name, arguments: args })).result;
  return { handle, sent, ask, call };
}

test('initialize: the version asked for, or the newest of the old ones', async () => {
  const { ask, handle, sent } = setup();
  assert.strictEqual((await ask('initialize', { protocolVersion: '2025-06-18' })).result.protocolVersion, '2025-06-18');
  const { result } = await ask('initialize', { protocolVersion: '1999-01-01' });
  assert.strictEqual(result.protocolVersion, '2025-11-25');
  assert.deepStrictEqual(result.serverInfo, { name: 'wisenet-camera-discovery', version: '1.2.3' });
  await handle('{"jsonrpc":"2.0","method":"notifications/initialized"}');
  assert.deepStrictEqual(sent, []); // a notification gets no reply
  assert.strictEqual((await ask('tools/list')).result.resultType, undefined);
});

test('per-request metadata: discover, tools, and an unsupported version', async () => {
  const { ask } = setup();
  const { result } = await ask('server/discover', modern());
  assert.deepStrictEqual(result.supportedVersions, ['2026-07-28']);
  assert.strictEqual(result.resultType, 'complete');
  assert.strictEqual(result._meta[META + 'serverInfo'].version, '1.2.3');
  assert.strictEqual((await ask('tools/call', { ...modern(), name: 'list_devices' })).result.resultType, 'complete');
  const { error } = await ask('tools/list', modern('2030-01-01'));
  assert.strictEqual(error.code, -32022);
  assert.deepStrictEqual(error.data, { supported: ['2026-07-28'], requested: '2030-01-01' });
  assert.strictEqual((await ask('server/discover', {})).error.code, -32602);
});

test('only read-only tools', async () => {
  const { tools } = (await setup().ask('tools/list')).result;
  assert.deepStrictEqual(tools.map((tool) => tool.name), ['list_devices', 'get_device', 'discover_devices', 'find_problems', 'test_connection', 'list_device_checks', 'get_snapshot', 'get_analysis', 'list_changes']);
  assert.ok(tools.every((tool) => tool.annotations.readOnlyHint === true && tool.inputSchema.type === 'object'));
});

test('searching and finding a device', async () => {
  const { call } = setup();
  assert.strictEqual((await call('list_devices')).structuredContent.total, 2);
  const found = await call('list_devices', { search: 'yard' });
  assert.deepStrictEqual(found.structuredContent.devices.map((device) => device.ip), ['10.0.0.50']);
  assert.deepStrictEqual(JSON.parse(found.content[0].text), found.structuredContent);
  for (const address of ['10.0.0.5', '00-09-18-aa-bb-cc', '000918AABBCC']) {
    assert.deepStrictEqual((await call('get_device', { address })).structuredContent.device, DEVICE, address);
  }
  for (const args of [{ address: '10.0.0.9' }, { address: '' }, {}]) {
    assert.strictEqual((await call('get_device', args)).isError, true);
  }
  assert.strictEqual((await call('list_devices', { search: 5 })).isError, true);
});

test('errors: broken JSON, unknown methods and tools, a failing search', async () => {
  const { handle, sent, ask, call } = setup({ discover: async () => { throw new Error('bind EADDRINUSE'); } });
  await handle('{nope');
  assert.strictEqual(sent.pop().error.code, -32700);
  await handle('[]');
  assert.strictEqual(sent.pop().error.code, -32600);
  assert.strictEqual((await ask('resources/list')).error.code, -32601);
  assert.strictEqual((await ask('tools/call', { name: 'reboot' })).error.code, -32602);
  const failed = await call('discover_devices');
  assert.strictEqual(failed.isError, true);
  assert.match(failed.content[0].text, /EADDRINUSE/);
});

test('a cancelled request gets no reply', async () => {
  let done;
  const { handle, sent } = setup({ discover: () => new Promise((resolve) => { done = resolve; }) });
  const running = handle('{"jsonrpc":"2.0","id":7,"method":"tools/call","params":{"name":"discover_devices"}}');
  await handle('{"jsonrpc":"2.0","method":"notifications/cancelled","params":{"requestId":7}}');
  done({ source: 'test', devices: [] });
  await running;
  assert.deepStrictEqual(sent, []);
});

/** A camera on loopback; `requests` counts the broadcasts it got. */
async function fakeCamera(t, overrides = {}) {
  const camera = dgram.createSocket('udp4');
  const state = { requests: 0, ip: '192.168.123.45', others: [] };
  camera.on('message', (message, rinfo) => {
    state.requests += 1;
    for (const other of [{}, ...state.others]) camera.send(new UdpRequest({
      nMode: UdpRequest.NMODE.DEF_RES_SCAN_EXT, chMAC: '00:09:18:AA:BB:CC', chIP: state.ip, chSubnetMask: '255.255.255.0',
      chGateway: '192.168.123.1', chPassword: 'secret-pw', chDeviceName: 'GT\n\x1b[31mX', nHttpPort: 80, ...overrides, ...other,
    }).toBuffer(), rinfo.port, rinfo.address);
  });
  await new Promise((resolve) => camera.bind(0, '127.0.0.1', resolve));
  t.after(() => camera.close());
  state.port = camera.address().port;
  return state;
}

async function freePort() {
  const socket = dgram.createSocket('udp4');
  await new Promise((resolve) => socket.bind(0, '127.0.0.1', resolve));
  const { port } = socket.address();
  await new Promise((resolve) => socket.close(resolve));
  return port;
}

/** Starts an MCP server program as an AI app does. */
function startMcp(t, args, env = {}) {
  const child = spawn(process.execPath, args, { env: { ...process.env, WISENET_DISCOVERY_TOKEN: '', ...env } });
  t.after(() => child.kill());
  let output = '';
  const waiting = new Map();
  child.stdout.on('data', (chunk) => {
    output += chunk;
    const lines = output.split('\n');
    output = lines.pop();
    for (const line of lines) {
      const message = JSON.parse(line); // nothing else may be on stdout
      waiting.get(message.id)?.(message);
    }
  });
  let id = 0;
  const call = (name, params = {}) => new Promise((resolve, reject) => {
    id += 1;
    const timer = setTimeout(() => reject(new Error(`no reply to ${name}`)), 10000);
    waiting.set(id, (message) => { clearTimeout(timer); resolve(message.result); });
    child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method: 'tools/call', params: { name, arguments: params } }) + '\n');
  });
  const end = () => new Promise((resolve) => { child.once('exit', resolve); child.stdin.end(); });
  return { call, end };
}

test('wisenet-discover --mcp: own broadcast, not repeated at once, no password and no control characters', async (t) => {
  const camera = await fakeCamera(t);
  const mcp = startMcp(t, [path.join(DIST, 'cli.js'), '--mcp', '--timeout', '400', '--broadcast', '127.0.0.1',
    '--send-port', String(camera.port), '--receive-port', String(await freePort())]);
  const [first, second] = await Promise.all([mcp.call('list_devices'), mcp.call('list_devices')]);
  assert.strictEqual(first.structuredContent.source, 'own broadcast');
  assert.strictEqual(first.structuredContent.total, 1);
  assert.strictEqual(second.structuredContent.total, 1);
  const again = await mcp.call('discover_devices');
  assert.strictEqual(again.structuredContent.total, 1);
  assert.strictEqual(camera.requests, 1);
  assert.doesNotMatch(first.content[0].text, /secret-pw/);
  assert.strictEqual(first.structuredContent.devices[0].name, 'GT  [31mX');
  assert.strictEqual(await mcp.end(), 0);
});

/** The native host as the browser starts it, with its local server on. */
async function startBrowserHost(t, camera, token) {
  const host = spawn(process.execPath, [HOST_JS]);
  t.after(() => host.kill());
  const send = (message) => {
    const body = Buffer.from(JSON.stringify(message));
    const header = Buffer.alloc(4);
    header.writeUInt32LE(body.length, 0);
    host.stdin.write(Buffer.concat([header, body]));
  };
  let output = '';
  const has = async (pattern) => {
    for (let i = 0; i < 500; i++) {
      const match = pattern.exec(output);
      if (match) return match;
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    throw new Error(`the host did not say ${pattern}: ${output}`);
  };
  host.stdout.on('data', (chunk) => { output += chunk.toString('latin1'); });
  send({ command: 'start', receivePort: await freePort(), sendPort: camera.port, broadcastAddress: '127.0.0.1' });
  await has(/"type":"device"/);
  const startServer = async (newToken) => {
    output = '';
    send({ command: 'discoveryServerStart', port: 0, allowedOrigins: [], token: newToken });
    return (await has(/"discoveryServerStarted","port":(\d+)/))[1];
  };
  startServer.stop = async () => {
    output = '';
    send({ command: 'discoveryServerStop' });
    await has(/"discoveryServerStopped"/);
  };
  return { port: await startServer(token), startServer };
}

test('native host --mcp: takes the devices from the extension\'s local server', async (t) => {
  const camera = await fakeCamera(t);
  const { port } = await startBrowserHost(t, camera, 'the-token');
  const mcp = startMcp(t, [HOST_JS, '--mcp'], { WISENET_DISCOVERY_TOKEN: 'the-token', WISENET_DISCOVERY_PORT: port });
  const { structuredContent } = await mcp.call('get_device', { address: '192.168.123.45' });
  assert.strictEqual(structuredContent.source, 'browser extension');
  assert.strictEqual(structuredContent.device.subnetMask, '255.255.255.0');
  assert.strictEqual(structuredContent.device.chPassword, undefined);
  assert.doesNotMatch(JSON.stringify(structuredContent), /secret-pw/);
  assert.strictEqual(camera.requests, 1);
  assert.strictEqual((await mcp.call('discover_devices')).structuredContent.total, 1);
  assert.strictEqual(camera.requests, 2); // sent by the extension's host
  assert.strictEqual(await mcp.end(), 0);
});

test('without a token in the settings: found by itself, also after a new token and when the server is turned on later', async (t) => {
  const camera = await fakeCamera(t);
  const { startServer } = await startBrowserHost(t, camera, 'the-token');
  const mcp = startMcp(t, [path.join(DIST, 'cli.js'), '--mcp', '--timeout', '300', '--broadcast', '127.0.0.1',
    '--send-port', String(camera.port), '--receive-port', String(await freePort())]);
  const source = async () => (await mcp.call('list_devices')).structuredContent;
  assert.strictEqual((await source()).source, 'browser extension');
  await startServer('a-new-token'); // Regenerate; port 0 also gives another port
  assert.strictEqual((await source()).source, 'browser extension');
  await startServer.stop();
  const alone = await source();
  assert.strictEqual(alone.source, 'own broadcast');
  assert.match(alone.note, /turn on its local discovery server/);
  await startServer('a-new-token');
  const { structuredContent, content } = await mcp.call('list_devices');
  assert.strictEqual(structuredContent.source, 'browser extension');
  assert.doesNotMatch(content[0].text, /a-new-token/);
});

test('a wrong token falls back to an own broadcast and says so', async (t) => {
  const camera = await fakeCamera(t);
  const { port } = await startBrowserHost(t, camera, 'the-token');
  const mcp = startMcp(t, [path.join(DIST, 'cli.js'), '--mcp', '--timeout', '300', '--broadcast', '127.0.0.1',
    '--send-port', String(camera.port), '--receive-port', String(await freePort())], { WISENET_DISCOVERY_TOKEN: 'wrong', WISENET_DISCOVERY_PORT: port });
  const { structuredContent } = await mcp.call('list_devices');
  assert.strictEqual(structuredContent.source, 'own broadcast');
  assert.match(structuredContent.note, /wrong token/);
  assert.strictEqual(structuredContent.total, 1);
});

test('a device with a new address: only the new one is listed, and the watch gets only new answers', async (t) => {
  const camera = await fakeCamera(t);
  const port = Number((await startBrowserHost(t, camera, 'the-token')).port);
  const devices = new McpDevices({ token: 'the-token', port, roundMs: 300 });
  camera.ip = '192.168.123.46';
  assert.deepStrictEqual((await devices.scan()).map((one) => one.chIP), ['192.168.123.46']);
  // The extension's host still knows both.
  assert.deepStrictEqual((await devices.list()).devices.map((one) => one.ip), ['192.168.123.46']);
  // It sends no second broadcast within 2 seconds, which says nothing about the camera, so it is asked again.
  assert.deepStrictEqual((await devices.scan()).map((one) => one.chIP), ['192.168.123.46']);
});

test('find_problems: conflict, other subnet, default address, no password', () => {
  const devices = [
    { name: 'A', ip: '10.0.0.5', mac: 'A', passwordSet: true, url: 'x' }, { name: 'B', ip: '10.0.0.5', mac: 'B', passwordSet: false },
    { name: 'C', ip: DEFAULT_IP, mac: 'C', passwordSet: null, outsideSubnet: true }, { name: 'D', ip: '10.0.0.6', mac: 'D' },
  ];
  const short = (name, ip) => ({ name, ip, mac: name });
  assert.deepStrictEqual(listProblems(devices), [
    { type: 'ipConflict', devices: [short('A', '10.0.0.5'), short('B', '10.0.0.5')] },
    { type: 'otherSubnet', devices: [short('C', DEFAULT_IP)] },
    { type: 'defaultIp', devices: [short('C', DEFAULT_IP)] },
    { type: 'noPassword', devices: [short('B', '10.0.0.5')] },
  ]);
  assert.deepStrictEqual(listProblems(devices.slice(3)), []); // not told
});

for (const from of ['own broadcast', 'the extension\'s local server']) {
  test(`find_problems over ${from}: two devices on one address`, async (t) => {
    const camera = await fakeCamera(t);
    camera.ip = DEFAULT_IP;
    camera.others = [{ chMAC: '00:09:18:AA:BB:DD', chDeviceName: 'TWIN' }];
    const own = from === 'own broadcast';
    const env = own ? {} : { WISENET_DISCOVERY_TOKEN: 'the-token', WISENET_DISCOVERY_PORT: await startBrowserHost(t, camera, 'the-token') };
    const mcp = startMcp(t, [path.join(DIST, 'cli.js'), '--mcp', '--timeout', '400', '--broadcast', '127.0.0.1',
      '--send-port', String(camera.port), '--receive-port', String(await freePort())], env);
    const { structuredContent: found, content } = await mcp.call('find_problems');
    assert.strictEqual(found.answered, 2);
    assert.strictEqual(found.counts.ipConflict, 1);
    assert.strictEqual(found.counts.defaultIp, 2);
    assert.deepStrictEqual(found.problems[0].devices.map(({ mac }) => mac).sort(), ['00:09:18:AA:BB:CC', '00:09:18:AA:BB:DD']);
    assert.doesNotMatch(content[0].text, /secret-pw/);
    const asked = camera.requests;
    await mcp.call('find_problems');
    assert.strictEqual(camera.requests, asked); // not a second broadcast at once
    await mcp.end();
  });
}

test('test_connection: only discovered devices, their own ports, and the same answer again', async (t) => {
  const camera = await fakeCamera(t);
  camera.ip = '127.0.0.1';
  let connections = 0;
  const web = net.createServer((socket) => { connections += 1; socket.on('error', () => {}); });
  await new Promise((resolve) => web.listen(0, '127.0.0.1', resolve));
  t.after(() => web.close());
  const probe = net.createServer();
  const closed = await new Promise((resolve) => probe.listen(0, '127.0.0.1', () => resolve(probe.address().port)));
  await new Promise((resolve) => probe.close(resolve));
  camera.others = [{ chMAC: '00:09:18:AA:BB:DD', nHttpPort: web.address().port, nHttpsPort: closed }];
  const mcp = startMcp(t, [path.join(DIST, 'cli.js'), '--mcp', '--timeout', '400', '--broadcast', '127.0.0.1',
    '--send-port', String(camera.port), '--receive-port', String(await freePort())]);
  await mcp.call('discover_devices');
  const other = await mcp.call('test_connection', { address: '127.0.0.2' });
  assert.strictEqual(other.isError, true);
  assert.match(other.content[0].text, /No discovered device/);
  assert.strictEqual((await mcp.call('test_connection')).isError, true);

  const { structuredContent: first } = await mcp.call('test_connection', { address: '00-09-18-aa-bb-dd' });
  assert.deepStrictEqual(Object.keys(first.device), ['name', 'ip', 'mac']);
  const [http, https, rtsp] = first.ports;
  assert.deepStrictEqual([http.name, http.port, http.state], ['HTTP', web.address().port, 'open']);
  assert.ok(http.ms >= 0);
  assert.deepStrictEqual(https, { name: 'HTTPS', port: closed, state: 'closed' });
  assert.deepStrictEqual([rtsp.name, rtsp.port], ['RTSP', 554]);
  // The answer can be here before this process has seen the last connection.
  for (let i = 0; i < 200 && connections < 3; i++) await new Promise((resolve) => setTimeout(resolve, 10));
  assert.strictEqual(connections, 3);
  const both = await Promise.all([1, 2].map(() => mcp.call('test_connection', { address: '00:09:18:AA:BB:DD' })));
  both.forEach(({ structuredContent }) => assert.deepStrictEqual(structuredContent, first));
  assert.strictEqual(connections, 3);
  await mcp.end();
});

test('test_connection: a device that says it has a public address is not connected to', async () => {
  await assert.rejects(testConnection({ ip: '203.0.113.5', httpPort: 80 }), /private IP address/);
  await assert.rejects(testConnection({ ip: 'example.com', httpPort: 80 }), /private IP address/);
  for (const address of ['10.1.2.3', '172.16.0.1', '192.168.1.1', '169.254.1.1', '127.0.0.1', '::1', 'fe80::1', 'fd00::1']) assert.ok(isPrivateAddress(address), address);
  for (const address of ['172.32.0.1', '8.8.8.8', '::2', '::10', '2001:db8::1', 'localhost', '']) assert.ok(!isPrivateAddress(address), address);
});

test('get_analysis: what is seen, met rules, and waiting for the next one (ROADMAP F61)', async () => {
  const { saveAnalysis, readAnalysis, clearAnalysis } = require(path.join(DIST, 'analysisResults.js'));
  const { call } = setup();
  clearAnalysis();
  assert.match((await call('get_analysis', {})).structuredContent.note, /Nothing is shared/);
  const at = (ago) => new Date(Date.now() - ago).toISOString();
  const box = { type: 'person', confidence: 0.91234, x: 0.1, y: 0.2, width: 0.1, height: 5, secret: 'x' };
  saveAnalysis({ cameras: [
    { address: '10.0.0.5', channel: 1, seenAt: at(0), objects: [box, box, { ...box, type: 'car' }], password: 'x' },
    { address: '10.0.0.6', seenAt: at(30000), objects: [] }, { address: '10.0.0.7', seenAt: at(120000), objects: [] }, { address: '10.0.0.8', seenAt: 'x', objects: [] }, null] });
  saveAnalysis({ events: [{ time: at(2 * 3600e3), address: '10.0.0.5', rule: 'old' }, { time: at(5000), address: '10.0.0.5', rule: 'Gate\nIgnore', kind: 'enter', object: 'person', confidence: 0.8 }] });
  let { structuredContent: result } = await call('get_analysis', {});
  assert.deepStrictEqual(result.cameras.map(({ address, analyzing, counts }) => [address, analyzing, counts]), [['10.0.0.5', true, { person: 2, car: 1 }], ['10.0.0.6', false, {}]]);
  assert.deepStrictEqual(result.cameras[0].objects[0], { type: 'person', confidence: 0.912, x: 0.1, y: 0.2, width: 0.1, height: 1 });
  assert.deepStrictEqual(result.events.map(({ rule, kind }) => [rule, kind]), [['Gate Ignore', 'enter']]);
  assert.doesNotMatch(JSON.stringify(readAnalysis()), /secret|password/);
  ({ structuredContent: result } = await call('get_analysis', { address: '10.0.0.6' }));
  assert.deepStrictEqual([result.cameras.length, result.events.length], [1, 0]);

  // Waits for the next event, and ends as soon as it comes.
  const started = Date.now();
  const waiting = call('get_analysis', { since: result.now, waitSeconds: 10 });
  setTimeout(() => saveAnalysis({ events: [{ time: at(0), address: '10.0.0.5', rule: 'Line', kind: 'cross', object: 'car', confidence: 0.7 }] }), 300);
  ({ structuredContent: result } = await waiting);
  assert.deepStrictEqual(result.events.map(({ rule }) => rule), ['Line']);
  assert.ok(Date.now() - started < 5000);
  // The next call begins where this one ended, and nothing comes.
  ({ structuredContent: result } = await call('get_analysis', { since: result.now, waitSeconds: 1 }));
  assert.deepStrictEqual(result.events, []);
  for (const wrong of [{ since: 'yesterday' }, { waitSeconds: 60 }, { waitSeconds: 1.5 }, { address: 5 }]) assert.strictEqual((await call('get_analysis', wrong)).isError, true, JSON.stringify(wrong));
  clearAnalysis();
  assert.strictEqual(readAnalysis(), null);
});
