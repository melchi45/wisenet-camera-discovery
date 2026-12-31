'use strict';

// SRS FR-2.21, TC-138 (src/shared-v2/modules/siteStatus.ts).

const test = require('node:test');
const assert = require('node:assert');
const path = require('node:path');
const esbuild = require('esbuild');

const { outputFiles } = esbuild.buildSync({ entryPoints: [path.join(__dirname, '..', '..', 'src', 'shared-v2', 'modules', 'siteStatus.ts')], bundle: true, write: false, format: 'cjs', target: 'es2020' });
const mod = { exports: {} };
new Function('module', 'exports', 'require', outputFiles[0].text)(mod, mod.exports, require);
const { conditionOf, readSite, SiteStatus } = mod.exports;

const ok = (value) => ({ state: 'ok', value });
const readings = (status = 'Active', offsetSeconds = 0) => ({ state: 'ok', readings: {
  model: 'M', firmware: '1', serial: 'S', storage: ok([{ type: 'SD', status }]), recording: { state: 'unavailable' }, clock: ok({ offsetSeconds, sync: 'NTP' }),
} });
const target = (n) => ({ name: `CAM-${n}`, ip: `10.0.0.${n}`, mac: `M${n}`, port: '80', protocol: 'http' });

test('TC-138: what counts as a problem', () => {
  assert.deepStrictEqual(conditionOf(readings()), { level: 'ok', problems: [] });
  assert.strictEqual(conditionOf(readings('normal', 60)).level, 'ok');
  assert.deepStrictEqual(conditionOf(readings('Error', -61)), { level: 'attention', problems: [{ kind: 'storage', type: 'SD', status: 'Error' }, { kind: 'clock', offsetSeconds: -61 }] });
  assert.strictEqual(conditionOf({ state: 'unreachable', detail: '' }).level, 'down');
  const none = readings();
  none.readings.storage = { state: 'noAnswer' }; // not read is no fault of the storage
  assert.strictEqual(conditionOf(none).level, 'ok');
});

test('TC-138: since when, the last answer, and the order', () => {
  const site = new SiteStatus();
  const add = (n, result, now) => site.update(`M${n}`, target(n), result, now);
  add(1, readings(), 100);
  add(2, readings('Active', 90), 100);
  add(3, { state: 'unreachable', detail: '' }, 100);
  add(2, readings('Active', 95), 200); // the same problem
  add(1, { state: 'running' }, 200);
  add(3, { state: 'stopped' }, 200);
  const all = ['M1', 'M2', 'M3', 'M4'];
  const shown = () => site.sorted(all).map(({ target: { mac }, since, answeredAt }) => [mac, since, answeredAt]);
  assert.deepStrictEqual(shown(), [['M3', 100, null], ['M2', 100, 200], ['M1', 100, 100]]);
  add(1, { state: 'unreachable', detail: '' }, 300);
  add(3, readings(), 300);
  assert.deepStrictEqual(shown(), [['M1', 300, 100], ['M2', 100, 200], ['M3', 300, 300]]);
  site.keep(['M2']);
  assert.deepStrictEqual([site.devices.size, site.count('attention'), site.count('down')], [1, 1, 0]);
});

test('TC-138: one login per device, and an end after five refusals in a row', async () => {
  const targets = new Map(Array.from({ length: 12 }, (_, i) => [target(i + 1), { username: 'u', password: 'p' }]));
  const asked = [];
  const refused = [];
  const left = await readSite(targets, async ({ mac }) => { asked.push(mac); return { status: 401, body: '' }; }, new AbortController().signal, ({ mac }) => refused.push(mac), () => {});
  assert.strictEqual(new Set(asked).size, asked.length);
  assert.deepStrictEqual(refused, asked);
  assert.ok(asked.length >= 5 && asked.length <= 8, String(asked.length));
  assert.strictEqual(left, 12 - asked.length);
});
