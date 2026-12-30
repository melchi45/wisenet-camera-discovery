'use strict';

// ROADMAP F39: changes of the discovered devices, as the MCP tool list_changes
// and as MCP events (SEP-3415). src/nodejs/deviceChanges.ts, mcpWatch.ts,
// mcpEvents.ts.

require('./temp-home');
const fs = require('node:fs');
const os = require('node:os');
const test = require('node:test');
const assert = require('node:assert');
const path = require('node:path');

const DIST = path.join(__dirname, '..', '..', 'dist', 'nodejs');
const { createMcpHandler } = require(path.join(DIST, 'mcpServer.js'));
const { McpWatch } = require(path.join(DIST, 'mcpWatch.js'));
const { forModel } = require(path.join(DIST, 'mcpDevices.js'));
const { lastDevicesFile } = require(path.join(DIST, 'lastDevices.js'));
const { DeviceChanges } = require(path.join(DIST, 'deviceChanges.js'));

const META = 'io.modelcontextprotocol/';
const SUBSCRIPTION = META + 'subscriptionId';
const modern = { _meta: { [META + 'protocolVersion']: '2026-07-28', [META + 'clientCapabilities']: { extensions: { [META + 'events']: {} } } } };

/** As parsed from an extended answer; `plain` from one without the details. */
const device = (n, more = {}) => {
  const all = { chDeviceName: `CAM-${n}`, chIP: `10.0.0.${n}`, chMac: `00:09:18:00:00:0${n}`, chSubnetMask: '255.255.255.0', chGateway: '10.0.0.254',
    chPassword: 'secret-pw', nHttpPort: 80, nHttpsPort: 443, noPassword: 0, ...more };
  return { ...all, url: `http://${all.chIP}:${all.nHttpPort}` };
};
const plain = (n, more = {}) => ({ ...device(n, more), chDeviceName: 'Network Camera', nHttpsPort: undefined, noPassword: undefined });

function watchChanges() {
  const changes = [];
  const watch = new DeviceChanges((change) => changes.push(change), undefined, forModel);
  const round = (...devices) => { devices.forEach((one) => watch.seen(one)); watch.roundFinished(); return changes.splice(0); };
  for (let i = 0; i < 3; i++) round(device(1));
  return round;
}

test('settings that changed, with the old and the new value', () => {
  const round = watchChanges();
  const [change, ...others] = round(device(1, { chDeviceName: 'GATE', nHttpPort: 8080, noPassword: 1 }));
  assert.deepStrictEqual(others, []);
  assert.strictEqual(change.type, 'device.changed');
  assert.deepStrictEqual(change.changes, [
    { field: 'name', from: 'CAM-1', to: 'GATE' }, { field: 'httpPort', from: 80, to: 8080 }, { field: 'passwordSet', from: true, to: false },
  ]);
  assert.doesNotMatch(JSON.stringify(change), /secret-pw/);
  assert.deepStrictEqual(round(device(1, { chDeviceName: 'GATE', nHttpPort: 8080, noPassword: 1 })), []);
});

test('another address and gateway at once are one change', () => {
  const round = watchChanges();
  const changes = round(device(1, { chIP: '10.0.1.7', chGateway: '10.0.1.254' }));
  assert.strictEqual(changes.length, 1);
  assert.strictEqual(changes[0].type, 'device.addressChanged');
  assert.strictEqual(changes[0].previousIp, '10.0.0.1');
  assert.deepStrictEqual(changes[0].changes, [{ field: 'gateway', from: '10.0.0.254', to: '10.0.1.254' }]);
});

test('a plain answer after an extended one is no change, and keeps the details', () => {
  const round = watchChanges();
  assert.deepStrictEqual(round(plain(1)), []);
  assert.deepStrictEqual(round(device(1)), []);
  const [moved] = round(plain(1, { chIP: '10.0.0.77' }));
  assert.strictEqual(moved.device.name, 'CAM-1');
  assert.strictEqual(moved.device.httpsPort, 443);
  assert.strictEqual(moved.device.url, 'http://10.0.0.77:80');
  assert.strictEqual(moved.changes, undefined);
});

/** A server whose network is `net.devices`; an Error there fails the round. */
async function setup({ maxKept, store } = {}) {
  const net = { devices: [device(1), device(2)], rounds: 0 };
  const watch = new McpWatch(async () => {
    net.rounds += 1;
    if (net.devices instanceof Error) throw net.devices;
    return net.devices;
  }, forModel, { intervalMs: 3600000, freshMs: -1, maxKept, store });
  const sent = [];
  const handle = createMcpHandler({ list: async () => ({}), discover: async () => ({}) }, watch, '1', (message) => sent.push(message));
  let id = 100;
  const ask = async (method, params = {}, wanted = ++id) => {
    await handle(JSON.stringify({ jsonrpc: '2.0', id: wanted, method, params: { ...modern, ...params } }));
    const index = sent.findIndex((message) => message.id === wanted);
    return index === -1 ? undefined : sent.splice(index, 1)[0];
  };
  const changes = async (args) => (await ask('tools/call', { name: 'list_changes', arguments: args })).result;
  /** What it takes until additions are reported. */
  const learn = async () => {
    watch.start();
    for (let i = 0; i < 100 && watch.status.learning; i++) await new Promise((resolve) => setTimeout(resolve, 2));
    assert.strictEqual(watch.status.learning, false);
  };
  const look = async (...devices) => { net.devices = devices; await watch.refresh(); };
  /** A regular round, without waiting for its time. */
  const round = async (...devices) => { net.devices = devices; await watch.look(true); };
  return { net, watch, sent, handle, ask, changes, learn, look, round };
}

test('list_changes: starts watching, looks again, and filters', async () => {
  const { net, changes, learn, watch } = await setup();
  assert.strictEqual(net.rounds, 0); // nothing is sent before somebody asks
  const first = (await changes()).structuredContent;
  assert.match(first.note, /just begun/);
  assert.strictEqual(first.total, 0);
  await learn();
  assert.strictEqual(net.rounds, 3);

  net.devices = [device(1, { chIP: '10.0.0.99' }), device(2), device(3)];
  const second = (await changes()).structuredContent;
  assert.strictEqual(net.rounds, 4);
  assert.strictEqual(second.note, undefined);
  assert.deepStrictEqual(second.changes.map(({ type, device: { ip } }) => `${type} ${ip}`), ['device.addressChanged 10.0.0.99', 'device.added 10.0.0.3']);
  assert.strictEqual(second.changes[0].id, undefined);
  assert.strictEqual((await changes({ types: ['device.added'] })).structuredContent.total, 1);
  assert.strictEqual((await changes({ since: new Date(Date.now() + 1000).toISOString() })).structuredContent.total, 0);
  assert.strictEqual((await changes({ since: 'yesterday' })).isError, true);
  assert.strictEqual((await changes({ types: ['device.stolen'] })).isError, true);

  // A round that failed says nothing about the devices.
  net.devices = new Error('no network');
  for (let i = 0; i < 4; i++) await watch.refresh();
  const failed = (await changes()).structuredContent;
  assert.match(failed.note, /no network/);
  assert.strictEqual(failed.total, 2);
});

test('asking often does not make a device gone (#146)', async () => {
  const { net, watch, changes, learn, look, round } = await setup();
  await learn();
  const told = async () => (await changes()).structuredContent.changes.map(({ type, device: { name } }) => `${type} ${name}`);
  for (let i = 0; i < 5; i++) await look(device(1));
  assert.deepStrictEqual(await told(), []);
  await round(device(1));
  await round(device(1));
  await look(device(1), device(2)); // an answer to any round counts
  await round(device(1));
  await round(device(1));
  assert.deepStrictEqual(await told(), []);

  // The regular round joins one that somebody asked for: it counts once.
  net.devices = [device(1)];
  await Promise.all([watch.refresh(), watch.look(true)]);
  assert.deepStrictEqual(await told(), ['device.gone CAM-2']);
  await look(device(1), device(2));
  assert.deepStrictEqual(await told(), ['device.gone CAM-2', 'device.added CAM-2']);
});

test('events: offered to clients of the new protocol only', async () => {
  const { ask, handle, sent } = await setup();
  assert.deepStrictEqual((await ask('server/discover')).result.capabilities.extensions, { [META + 'events']: {} });
  const { result } = await ask('events/list');
  assert.strictEqual(result.resultType, 'complete');
  assert.deepStrictEqual(result.events.map(({ name, delivery }) => [name, delivery]), [['device.change', ['push', 'poll']]]);
  await handle('{"jsonrpc":"2.0","id":1,"method":"events/list"}');
  assert.strictEqual(sent.pop().error.code, -32601);
});

test('events: refused requests', async () => {
  const { ask, net } = await setup();
  const code = async (method, params) => (await ask(method, params)).error.code;
  const name = 'device.change';
  assert.strictEqual(await code('events/poll', { name: 'nothing' }), -32023);
  assert.strictEqual(await code('events/stream', { name: 'nothing' }), -32023);
  assert.strictEqual(await code('events/subscribe', { name }), -32026);
  for (const wrong of [{ arguments: { ip: '1' } }, { arguments: { types: ['x'] } }, { arguments: { mac: '12' } }, { cursor: 5 }, { maxAgeMs: -1 }]) {
    assert.strictEqual(await code('events/poll', { name, ...wrong }), -32602, JSON.stringify(wrong));
    assert.strictEqual(await code('events/stream', { name, ...wrong }), -32602, JSON.stringify(wrong));
  }
  assert.strictEqual(await code('events/poll', { name, maxEvents: 0 }), -32602);
  assert.strictEqual(await code('events/stream', { name, heartbeatMs: 0 }), -32602);
  assert.strictEqual(net.rounds, 0);
});

test('events/stream: confirmed, told, filtered, cancelled', async () => {
  const { ask, handle, sent, learn, look, round } = await setup();
  const name = 'device.change';
  assert.strictEqual(await ask('events/stream', { name, heartbeatMs: 1 }, 'all'), undefined); // stays open
  await ask('events/stream', { name, arguments: { types: ['device.gone'] } }, 'gone');
  await ask('events/stream', { name, arguments: { mac: '00-09-18-00-00-03' } }, 'three');
  assert.deepStrictEqual(sent.map(({ method, params }) => [method, params._meta[SUBSCRIPTION], params.truncated, params.heartbeatMs]), [
    ['notifications/events/active', 'all', false, 5000], ['notifications/events/active', 'gone', false, 30000], ['notifications/events/active', 'three', false, 30000],
  ]);
  sent.length = 0;
  await learn();
  assert.deepStrictEqual(sent, []);

  const told = () => sent.splice(0).map(({ method, params }) => `${params._meta[SUBSCRIPTION]}: ${method.split('/').pop()} ${params.data.type} ${params.data.device.name}`);
  await look(device(1), device(2, { chDeviceName: 'YARD' }), device(3));
  assert.strictEqual(sent[0].params.name, name);
  assert.strictEqual(sent[0].params.eventId, sent[0].params.cursor);
  assert.ok(Date.parse(sent[0].params.timestamp) > 0);
  assert.strictEqual(sent[0].params.data.time, undefined);
  assert.deepStrictEqual(told(), ['all: event device.changed YARD', 'all: event device.added CAM-3', 'three: event device.added CAM-3']);

  await handle(JSON.stringify({ jsonrpc: '2.0', method: 'notifications/cancelled', params: { requestId: 'all' } }));
  for (let i = 0; i < 3; i++) await round(device(1), device(3));
  assert.deepStrictEqual(told(), ['gone: event device.gone YARD']);
  assert.strictEqual((await ask('events/stream', { name }, 'gone')).error.code, -32600); // the id is in use
  for (const requestId of ['gone', 'three']) await handle(JSON.stringify({ jsonrpc: '2.0', method: 'notifications/cancelled', params: { requestId } }));
});

test('events: continuing from a cursor', async () => {
  const { ask, handle, sent, learn, look } = await setup({ maxKept: 3 });
  const name = 'device.change';
  const poll = async (params) => (await ask('events/poll', { name, ...params })).result;
  const names = ({ events }) => events.map(({ data }) => data.device.name);
  await learn();
  const start = await poll({ cursor: null });
  assert.deepStrictEqual([start.events, start.truncated, start.hasMore], [[], false, false]);

  await look(device(1), device(2), device(3), device(4));
  const first = await poll({ cursor: start.cursor, maxEvents: 1 });
  assert.deepStrictEqual([names(first), first.hasMore, first.truncated], [['CAM-3'], true, false]);
  const second = await poll({ cursor: first.cursor });
  assert.deepStrictEqual([names(second), second.hasMore], [['CAM-4'], false]);
  assert.deepStrictEqual(names(await poll({ cursor: second.cursor })), []);

  await ask('events/stream', { name, cursor: first.cursor }, 's');
  assert.deepStrictEqual(sent.map(({ params }) => params.cursor), [first.cursor, second.cursor]);
  await handle('{"jsonrpc":"2.0","method":"notifications/cancelled","params":{"requestId":"s"}}');

  // Older than what is kept, or from an earlier run of the program.
  await look(device(1), device(2), device(3), device(4), device(5), device(6));
  for (const cursor of [start.cursor, 'deadbeef-1', 'nonsense']) {
    const late = await poll({ cursor });
    assert.deepStrictEqual([names(late), late.truncated], [['CAM-4', 'CAM-5', 'CAM-6'], true], cursor);
  }
  await new Promise((resolve) => setTimeout(resolve, 5));
  const recent = await poll({ cursor: second.cursor, maxAgeMs: 0 });
  assert.deepStrictEqual([recent.events, recent.truncated], [[], true]);
});

/** One run of the server after another, with the same file. */
function runs(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wisenet-last-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'sub', 'last-devices.json');
  const run = async (...devices) => {
    const { net, changes, watch } = await setup({ store: lastDevicesFile(file) });
    net.devices = devices;
    const first = (await changes()).structuredContent;
    for (let i = 0; i < 100 && watch.status.settling; i++) await new Promise((resolve) => setTimeout(resolve, 2));
    watch.stop();
    const all = (await changes()).structuredContent;
    return { first, all, told: all.changes.map(({ type, device: { name } }) => `${type} ${name}`).sort() };
  };
  return { file, run };
}

test('changes from while no server ran', async (t) => {
  const { file, run } = runs(t);
  const one = await run(device(1), device(2), device(3));
  assert.deepStrictEqual([one.told, one.all.comparedWith], [[], undefined]);
  assert.doesNotMatch(fs.readFileSync(file, 'utf8'), /secret-pw/);
  if (process.platform !== 'win32') assert.strictEqual(fs.statSync(file).mode & 0o777, 0o600);
  const { savedAt } = JSON.parse(fs.readFileSync(file, 'utf8'));

  // The new one answers first: it is told as soon as an old one answers.
  const two = await run(device(4), device(1, { chIP: '10.0.0.91' }), device(2, { nHttpPort: 8080 }));
  assert.strictEqual(two.first.comparedWith, savedAt);
  assert.strictEqual(two.first.total, 3); // at the first call, without waiting for the other rounds
  assert.match(two.first.note, /gone are not told/);
  assert.deepStrictEqual(two.told, ['device.added CAM-4', 'device.addressChanged CAM-1', 'device.changed CAM-2', 'device.gone CAM-3']);
  assert.strictEqual(two.all.note, undefined);
  two.all.changes.forEach(({ after, time }) => { assert.strictEqual(after, savedAt); assert.ok(after <= time); });

  assert.deepStrictEqual((await run(device(4), device(1, { chIP: '10.0.0.91' }), device(2, { nHttpPort: 8080 }))).told, []);
});

test('another network than in the last run: nothing is told as added or gone', async (t) => {
  const { run } = runs(t);
  await run(device(1), device(2));
  assert.deepStrictEqual((await run(device(5), device(6))).told, []);
  assert.deepStrictEqual((await run(device(5))).told, ['device.gone CAM-6']);
});

test('no answer at all, an old list or a damaged one', async (t) => {
  const { file, run } = runs(t);
  await run(device(1));
  const good = fs.readFileSync(file, 'utf8');
  assert.deepStrictEqual((await run()).told, []);
  assert.strictEqual(fs.readFileSync(file, 'utf8'), good); // kept for the next time
  for (const text of ['{', '{}', JSON.stringify({ ...JSON.parse(good), savedAt: '2020-01-01T00:00:00Z' }), good.replace('"key"', '"kay"')]) {
    fs.writeFileSync(file, text);
    const { told, all } = await run(device(1, { chIP: '10.0.0.50' }), device(2));
    assert.deepStrictEqual([told, all.comparedWith], [[], undefined], text);
  }
});

test('after the first rounds a change has no "after"', async (t) => {
  const { file, run } = runs(t);
  await run(device(1));
  const { net, watch, look, changes } = await setup({ store: lastDevicesFile(file) });
  net.devices = [device(1)];
  watch.start();
  for (let i = 0; i < 100 && watch.status.settling; i++) await new Promise((resolve) => setTimeout(resolve, 2));
  await look(device(1, { chIP: '10.0.0.60' }), device(2));
  const { structuredContent } = await changes();
  assert.deepStrictEqual(structuredContent.changes.map(({ type, after }) => [type, after]), [['device.addressChanged', undefined], ['device.added', undefined]]);
});
