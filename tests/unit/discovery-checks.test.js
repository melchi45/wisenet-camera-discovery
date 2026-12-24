'use strict';

// SRS FR-2.12 (docs/window-ui/SRS.md) -- the DOM-free rules of
// src/shared-v2/modules/discoveryChecks.ts, transpiled in memory like
// fisheye-dewarp.test.js.

const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const esbuild = require('esbuild');

const file = path.join(__dirname, '..', '..', 'src', 'shared-v2', 'modules', 'discoveryChecks.ts');
const { code } = esbuild.transformSync(fs.readFileSync(file, 'utf8'), { loader: 'ts', format: 'cjs', target: 'es2020' });
const mod = { exports: {} };
new Function('module', 'exports', 'require', code)(mod, mod.exports, require);
const { DiscoveryChecks, parseRememberedDevices } = mod.exports;

const device = (name, ip, last) => ({ name, ip, mac: `AA:BB:CC:00:00:${last}` });
const A = device('A', '10.0.0.1', '01');
const B = device('B', '10.0.0.2', '02');

test('without a previous list nothing is new or missing', () => {
  const checks = new DiscoveryChecks([]);
  checks.report(A);
  assert.deepStrictEqual(checks.flags(A), { isNew: false, conflictsWith: [], isDefaultIp: false });
  assert.deepStrictEqual(checks.missing(), []);
});

test('new and missing devices, by MAC and per subnet', () => {
  const elsewhere = device('Other site', '172.16.0.9', '09');
  const checks = new DiscoveryChecks([A, B, elsewhere]);
  const moved = { ...A, ip: '10.0.0.77', mac: 'aa-bb-cc-00-00-01' };
  const added = device('C', '10.0.0.3', '03');
  const firstInSubnet = device('D', '192.168.5.5', '04');
  for (const reported of [moved, added, firstInSubnet]) checks.report(reported);

  assert.strictEqual(checks.flags(moved).isNew, false, 'a new IP is not a new device');
  assert.strictEqual(checks.flags(added).isNew, true);
  assert.strictEqual(checks.flags(firstInSubnet).isNew, false, 'nothing to compare with in that subnet');
  assert.deepStrictEqual(checks.missing().map((d) => d.name), ['B'], 'a subnet that did not answer is not missing');
  assert.deepStrictEqual(checks.toRemember().map((d) => d.name).sort(), ['A', 'C', 'D', 'Other site']);
});

test('IP conflict: two MACs answering close together, and only then', () => {
  let now = 0;
  const checks = new DiscoveryChecks([], () => now);
  const twin = { ...B, ip: A.ip };
  checks.report(A);
  checks.report(A);
  assert.deepStrictEqual(checks.flags(A).conflictsWith, []);
  now = 1000;
  checks.report(twin);
  assert.deepStrictEqual(checks.flags(A).conflictsWith, ['AA:BB:CC:00:00:02 (B)']);
  now = 120000;
  checks.report(twin);
  assert.deepStrictEqual(checks.flags(twin).conflictsWith, [], 'the address moved to another device');
});

test('unusable MACs never make a conflict; the default IP is flagged', () => {
  const checks = new DiscoveryChecks([]);
  checks.report({ name: 'X', ip: '192.168.1.100', mac: '00:00:00:00:00:00' });
  checks.report({ name: 'Y', ip: '192.168.1.100', mac: '' });
  assert.deepStrictEqual(checks.flags({ name: 'X', ip: '192.168.1.100', mac: '' }), { isNew: false, conflictsWith: [], isDefaultIp: true });
});

test('a stored list that cannot be read counts as none', () => {
  for (const text of [null, '', '{', '{}', '[null, 1, {"ip": 5}]']) assert.deepStrictEqual(parseRememberedDevices(text), []);
  assert.deepStrictEqual(parseRememberedDevices(JSON.stringify([A])), [A]);
});
