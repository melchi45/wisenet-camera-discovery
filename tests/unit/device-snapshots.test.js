'use strict';

// docs/mcp-server.md MCP-7: src/nodejs/deviceSnapshots.ts and the tool get_snapshot.

require('./temp-home');
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const DIST = path.join(__dirname, '..', '..', 'dist', 'nodejs');
const { readSnapshots, saveSnapshot, clearSnapshots, findSnapshot } = require(path.join(DIST, 'deviceSnapshots.js'));
const { createMcpHandler } = require(path.join(DIST, 'mcpServer.js'));
const { McpWatch } = require(path.join(DIST, 'mcpWatch.js'));

const hoursAgo = (n) => new Date(Date.now() - n * 3600000).toISOString();
const picture = (n, more = {}) => ({
  name: `CAM-${n}`, ip: `10.0.0.${n}`, mac: `00:09:18:00:00:0${n}`, takenAt: hoursAgo(n), picture: `data:image/jpeg;base64,AAA${n}`, ...more,
});

test('one picture per device, for a day, without anything else that was sent', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wisenet-snapshots-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const folder = path.join(dir, 'snapshots');
  assert.strictEqual(readSnapshots(folder), null);
  saveSnapshot(picture(2, { password: 'secret', name: 'A\nB' }), folder);
  saveSnapshot(picture(3, { mac: '', ip: '10.0.0.3' }), folder);
  assert.deepStrictEqual(readSnapshots(folder).map(({ name, ip, jpeg }) => [name, ip, jpeg]), [['A B', '10.0.0.2', 'AAA2'], ['CAM-3', '10.0.0.3', 'AAA3']]);
  const files = fs.readdirSync(folder).map((name) => path.join(folder, name));
  assert.ok(files.every((file) => !fs.readFileSync(file, 'utf8').includes('secret')));
  if (process.platform !== 'win32') assert.ok(files.every((file) => (fs.statSync(file).mode & 0o777) === 0o600));

  // The same device with a new address replaces its picture.
  saveSnapshot(picture(1, { ip: '10.0.0.77', mac: '00-09-18-00-00-02' }), folder);
  assert.deepStrictEqual(readSnapshots(folder).map(({ ip }) => ip), ['10.0.0.77', '10.0.0.3']);
  assert.strictEqual(findSnapshot(readSnapshots(folder), '000918000002').ip, '10.0.0.77');
  assert.strictEqual(findSnapshot(readSnapshots(folder), '10.0.0.2'), undefined);

  for (const wrong of [null, {}, picture(4, { picture: 'data:image/svg+xml;base64,AAAA' }), picture(4, { picture: 'data:image/jpeg;base64,A"A' }),
    picture(4, { takenAt: 'never' }), picture(4, { ip: '' }), picture(4, { picture: 'data:image/jpeg;base64,' + 'A'.repeat(2 ** 20) })]) {
    assert.throws(() => saveSnapshot(wrong, folder), /not a snapshot/);
  }

  // Too old: deleted, not only left out.
  saveSnapshot(picture(5, { takenAt: hoursAgo(25) }), folder);
  assert.strictEqual(fs.readdirSync(folder).length, 3);
  assert.strictEqual(readSnapshots(folder).length, 2);
  assert.strictEqual(fs.readdirSync(folder).length, 2);
  clearSnapshots(folder);
  clearSnapshots(folder);
  assert.strictEqual(fs.existsSync(folder), false);
});

test('get_snapshot', async () => {
  let reply;
  const handle = createMcpHandler({}, new McpWatch(async () => [], () => null), '1', (message) => { reply = message; });
  const call = async (args) => {
    await handle(JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'get_snapshot', arguments: args } }));
    return reply.result;
  };
  assert.match((await call()).structuredContent.note, /No snapshot is shared/);
  saveSnapshot(picture(1));
  saveSnapshot(picture(2));
  const all = await call();
  assert.deepStrictEqual([all.structuredContent.note, all.structuredContent.total, all.content.length], [undefined, 2, 1]);
  assert.doesNotMatch(JSON.stringify(all), /AAA/); // the list has no picture
  const one = await call({ address: '00-09-18-00-00-02' });
  assert.deepStrictEqual(one.content[1], { type: 'image', data: 'AAA2', mimeType: 'image/jpeg' });
  assert.deepStrictEqual(Object.keys(one.structuredContent), ['name', 'ip', 'mac', 'takenAt']);
  assert.doesNotMatch(one.content[0].text, /AAA/);
  for (const address of ['10.0.0.9', '', 5]) assert.strictEqual((await call({ address })).isError, true);
  clearSnapshots();
});
