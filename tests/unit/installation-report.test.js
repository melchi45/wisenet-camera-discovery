'use strict';

// SRS FR-2.14 (src/shared-v2/modules/installationReport.ts).

const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const esbuild = require('esbuild');

const file = path.join(__dirname, '..', '..', 'src', 'shared-v2', 'modules', 'installationReport.ts');
const { code } = esbuild.transformSync(fs.readFileSync(file, 'utf8'), { loader: 'ts', format: 'cjs', target: 'es2020' });
const mod = { exports: {} };
new Function('module', 'exports', 'require', code)(mod, mod.exports, require);
const { buildReportHtml, findDeviceDetails, findNewerFirmware, rememberDeviceDetails } = mod.exports;

const texts = {
  lang: 'en', title: 'Installation report', created: 'Created: now', count: 'Devices: 1', attention: 'Needs attention: 1', checksHint: 'checked', detailsHint: 'hint',
  headers: { name: 'Name', ip: 'IP', mac: 'MAC', port: 'Port', model: 'Model', firmware: 'Firmware', serial: 'Serial', site: 'Site', checks: 'Checks', note: 'Note', snapshot: 'Snapshot' },
};
const row = (over) => ({ name: 'CAM', ip: '10.0.0.1', mac: 'AA:BB:CC:00:00:01', port: '80', protocol: 'http', site: '', note: '', issues: [], ...over });

test('text from the network and from files is never markup', () => {
  const html = buildReportHtml([row({ name: '<img src=x onerror=alert(1)>', note: '"</td><script>1</script>', site: "a'b&c" })], texts);
  assert.ok(!/<img|<script/i.test(html));
  assert.ok(html.includes('&#60;img src=x onerror=alert(1)&#62;'));
  assert.ok(html.includes('a&#39;b&#38;c'));
  assert.ok(html.includes("default-src 'none'"));
});

test('the attention line is only there when a device has an issue', () => {
  assert.ok(!buildReportHtml([row()], texts).includes('Needs attention'));
  const html = buildReportHtml([row({ issues: ['IP conflict', 'Default IP'] })], texts);
  assert.ok(html.includes('Needs attention: 1'));
  assert.ok(html.includes('<td class="issue">IP conflict, Default IP</td>'));
});

test('details follow the MAC, not an address another device has now', () => {
  const details = { model: 'M1', firmware: 'F1', serial: 'S1' };
  rememberDeviceDetails('10.0.0.1', 'aa-bb-cc-00-00-01', details);
  assert.deepStrictEqual(findDeviceDetails('10.0.0.7', 'AA:BB:CC:00:00:01'), details);
  assert.strictEqual(findDeviceDetails('10.0.0.1', 'AA:BB:CC:00:00:02'), undefined);
  assert.deepStrictEqual(findDeviceDetails('10.0.0.1', ''), details, 'added by hand, MAC unknown');

  rememberDeviceDetails('10.0.0.1', 'AA:BB:CC:00:00:01', { ...details, firmware: 'F2' });
  assert.strictEqual(findDeviceDetails('10.0.0.1', 'AA:BB:CC:00:00:01').firmware, 'F2', 'after an upgrade');
  rememberDeviceDetails('10.0.0.3', '', { model: '', firmware: '', serial: '' });
  assert.strictEqual(findDeviceDetails('10.0.0.3', ''), undefined, 'connected, but nothing known yet');
});

test('older firmware is found by comparing devices of the same model', () => {
  const device = (model, firmware) => ({ model, firmware, serial: '' });
  assert.deepStrictEqual(findNewerFirmware([
    device('A', '2.9.0_20260101'), device('A', '2.10.0_20260201'), device('A', '2.10.0_20260201'),
    device('B', '1.0.0_20250101'), // the only one of its model
    undefined, // never connected
    device('A', ''), // told no version
  ]), ['2.10.0_20260201', undefined, undefined, undefined, undefined, undefined]);
});

test('snapshots: a column only when there is one, and the file loads nothing from outside', () => {
  const plain = { model: 'M', firmware: '1', serial: 'S' };
  assert.ok(!buildReportHtml([row({ details: plain })], texts).includes('Snapshot'));
  const html = buildReportHtml([row({ name: '"><b>', details: { ...plain, snapshot: 'data:image/jpeg;base64,AAAA' } }), row({ ip: '10.0.0.2' })], texts);
  assert.ok(html.includes('<th>Snapshot</th>'));
  assert.ok(html.includes('<td><img src="data:image/jpeg;base64,AAAA" alt="&#34;&#62;&#60;b&#62;"></td>'));
  assert.ok(html.includes('img-src data:"'));
  assert.strictEqual(html.match(/<td/g).length, 24, 'the row without one has an empty cell');
});

test('a snapshot stays when the same device is connected later, not for another device', () => {
  const details = { model: 'M', firmware: '1', serial: 'SNAP-1' };
  rememberDeviceDetails('10.0.9.1', '', { ...details, snapshot: 'data:1' });
  rememberDeviceDetails('10.0.9.1', '', { ...details, firmware: '2' });
  assert.deepStrictEqual(findDeviceDetails('10.0.9.1', ''), { ...details, firmware: '2', snapshot: 'data:1' });
  rememberDeviceDetails('10.0.9.1', '', { ...details, serial: 'SNAP-2' });
  assert.strictEqual(findDeviceDetails('10.0.9.1', '').snapshot, undefined);
});
