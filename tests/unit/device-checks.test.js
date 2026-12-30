'use strict';

// docs/mcp-server.md MCP-3: src/nodejs/deviceChecks.ts and the tool list_device_checks.

require('./temp-home');
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const DIST = path.join(__dirname, '..', '..', 'dist', 'nodejs');
const { readDeviceChecks, saveDeviceChecks, clearDeviceChecks } = require(path.join(DIST, 'deviceChecks.js'));
const { createMcpHandler } = require(path.join(DIST, 'mcpServer.js'));
const { McpWatch } = require(path.join(DIST, 'mcpWatch.js'));

const ok = (value) => ({ state: 'ok', value });
const minutesAgo = (n) => new Date(Date.now() - n * 60000).toISOString();
const check = (n, more = {}, readings = {}) => ({
  name: `CAM-${n}`, ip: `10.0.0.${n}`, mac: `00:09:18:00:00:0${n}`, checkedAt: minutesAgo(n), ...more,
  readings: { model: `XNV-${n}`, firmware: '1.0', serial: `S${n}`, storage: { state: 'unavailable' }, recording: { state: 'noAnswer' }, clock: ok({ offsetSeconds: -3, sync: 'NTP' }), ...readings },
});

test('only the intended fields are kept, whatever was sent', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wisenet-checks-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'sub', 'checks.json');
  assert.strictEqual(readDeviceChecks(file), null);
  const sent = check(1, { password: 'secret', name: 'A\nB' + 'x'.repeat(300) }, {
    snapshot: ok('data:image/jpeg;base64,secret'), username: 'secret',
    storage: ok([{ type: 'NAS', status: 'Active', used: 40, NASPassword: 'secret' }, { type: 'SD', status: 'Error' }]),
    recording: ok([{ channels: [1, 'x', 2], normal: 'Full', event: 'Off', account: 'secret' }]),
  });
  assert.strictEqual(saveDeviceChecks([sent, null, {}, check(2, { checkedAt: 'never' }), check(3, {}, { model: '' })], file), 1);
  const [one, ...others] = readDeviceChecks(file);
  assert.deepStrictEqual(others, []);
  assert.doesNotMatch(fs.readFileSync(file, 'utf8'), /secret/);
  assert.strictEqual(one.name.length, 200);
  assert.ok(one.name.startsWith('A B'));
  assert.deepStrictEqual(one.storage, [{ type: 'NAS', status: 'Active', usedPercent: 40 }, { type: 'SD', status: 'Error', usedPercent: null }]);
  assert.deepStrictEqual(one.recording, [{ channels: [1, 2], normal: 'Full', event: 'Off' }]);
  assert.deepStrictEqual(one.clock, { offsetSeconds: -3, sync: 'NTP' });
  if (process.platform !== 'win32') assert.strictEqual(fs.statSync(file).mode & 0o777, 0o600);

  // The newest of a device, by MAC address; without one by IP address.
  saveDeviceChecks([check(1, { ip: '10.0.0.77', mac: '00-09-18-00-00-01', checkedAt: minutesAgo(0) }), check(5, { mac: '' }), check(5, { mac: '', checkedAt: minutesAgo(1) }, { firmware: '2.0' })], file);
  assert.deepStrictEqual(readDeviceChecks(file).map(({ ip, firmware }) => `${ip} ${firmware}`), ['10.0.0.77 1.0', '10.0.0.5 2.0']);
  assert.strictEqual(readDeviceChecks(file)[1].storage, 'not available');
  assert.strictEqual(readDeviceChecks(file)[1].recording, 'no answer');

  saveDeviceChecks([check(6, { checkedAt: minutesAgo(31 * 24 * 60) })], file);
  assert.strictEqual(readDeviceChecks(file).length, 2); // too old
  fs.writeFileSync(file, '{');
  assert.deepStrictEqual(readDeviceChecks(file), []);
  clearDeviceChecks(file);
  clearDeviceChecks(file);
  assert.strictEqual(readDeviceChecks(file), null);
});

test('list_device_checks', async () => {
  let reply;
  const handle = createMcpHandler({}, new McpWatch(async () => [], () => null), '1', (message) => { reply = message; });
  const call = async (args) => {
    await handle(JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'list_device_checks', arguments: args } }));
    return reply.result;
  };
  assert.match((await call()).structuredContent.note, /No results are shared/);
  saveDeviceChecks([check(1), check(2)]);
  const { note, total, checks } = (await call()).structuredContent;
  assert.deepStrictEqual([note, total, checks.map(({ model }) => model)], [undefined, 2, ['XNV-1', 'XNV-2']]);
  assert.strictEqual((await call({ search: 'xnv-2' })).structuredContent.total, 1);
  assert.strictEqual((await call({ search: 5 })).isError, true);
  clearDeviceChecks();
});
