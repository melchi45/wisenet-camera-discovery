'use strict';

// SRS FR-2.13 (src/shared-v2/modules/savedDevices.ts) and the subnet check
// behind FR-2.12's "Other subnet" badge (src/sunapi/localSubnet.ts).

const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const esbuild = require('esbuild');

const ROOT = path.join(__dirname, '..', '..');
const file = path.join(ROOT, 'src', 'shared-v2', 'modules', 'savedDevices.ts');
const { code } = esbuild.transformSync(fs.readFileSync(file, 'utf8'), { loader: 'ts', format: 'cjs', target: 'es2020' });
const mod = { exports: {} };
new Function('module', 'exports', 'require', code)(mod, mod.exports, require);
const { findSaved, parseSaved, removeSaved, serializeSaved, sitesOf, upsertSaved } = mod.exports;
const { isOutsideLocalSubnets } = require(path.join(ROOT, 'dist', 'nodejs', 'sunapi', 'localSubnet.js'));

const device = (over) => ({ name: 'CAM', ip: '10.0.0.1', mac: 'AA:BB:CC:00:00:01', port: '80', url: '', protocol: 'http', site: '', note: '', ...over });

test('a device is its MAC, or its IP when a MAC is unknown', () => {
  let list = upsertSaved([], device({ site: 'A' }));
  list = upsertSaved(list, device({ ip: '10.0.0.9', site: 'B' }));
  assert.strictEqual(list.length, 1, 'same MAC on another IP');
  assert.strictEqual(list[0].ip, '10.0.0.9');
  list = upsertSaved(list, device({ ip: '10.0.0.9', mac: 'AA:BB:CC:00:00:02' }));
  assert.strictEqual(list.length, 2, 'two MACs on one IP are two devices');
  assert.strictEqual(findSaved(list, { ip: '10.0.0.9', mac: '' }).site, 'B');
  assert.strictEqual(removeSaved(list, { ip: '1.1.1.1', mac: 'aa:bb:cc:00:00:02' }).length, 1);
  assert.deepStrictEqual(sitesOf(upsertSaved(list, device({ ip: '10.0.0.3', mac: '', site: 'A' }))), ['A', 'B']);
});

test('a list file round-trips; other files and unusable entries are refused', () => {
  const list = [device({ site: '본사 "1층"', note: 'x' })];
  assert.deepStrictEqual(parseSaved(serializeSaved(list)), list);
  for (const text of [null, '', '{', '[]', '{"kind":"other","devices":[]}']) assert.strictEqual(parseSaved(text), null);
  const file = JSON.stringify({ kind: 'wisenet-saved-devices', devices: [null, { ip: 'x' }, { ip: '10.0.0.300' },
    { ip: '10.0.0.4', port: 99999, protocol: 'ftp', url: 'javascript:alert(1)', name: 5, password: 'secret' }] });
  assert.deepStrictEqual(parseSaved(file), [device({ name: '5', ip: '10.0.0.4', mac: '', port: '' })]);
});

test('other subnet: compared with every IPv4 network of the PC', () => {
  const nic = (address, netmask, over) => ({ address, netmask, family: 'IPv4', internal: false, ...over });
  const pc = { lo: [nic('127.0.0.1', '255.0.0.0', { internal: true })], a: [nic('192.168.0.10', '255.255.255.0')], b: [nic('172.16.5.1', '255.255.0.0')] };
  assert.strictEqual(isOutsideLocalSubnets('192.168.0.200', pc), false);
  assert.strictEqual(isOutsideLocalSubnets('172.16.200.1', pc), false);
  assert.strictEqual(isOutsideLocalSubnets('192.168.1.100', pc), true);
  assert.strictEqual(isOutsideLocalSubnets('127.0.0.5', pc), true, 'loopback is no network');
  assert.strictEqual(isOutsideLocalSubnets('not an ip', pc), undefined);
  assert.strictEqual(isOutsideLocalSubnets('192.168.0.1', { lo: pc.lo }), undefined, 'offline PC');
});
