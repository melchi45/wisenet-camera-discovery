'use strict';

// SRS FR-2.15 (src/shared-v2/modules/deviceCheck.ts).

const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const esbuild = require('esbuild');

const file = path.join(__dirname, '..', '..', 'src', 'shared-v2', 'modules', 'deviceCheck.ts');
const { code } = esbuild.transformSync(fs.readFileSync(file, 'utf8'), { loader: 'ts', format: 'cjs', target: 'es2020' });
const mod = { exports: {} };
new Function('module', 'exports', 'require', code)(mod, mod.exports, require);
const {
  checkDevice, checkDevices, formatOffset, parseClock, parseRecording, parseStorage,
  DEVICE_INFO_URI, STORAGE_URI, RECORDING_URI, DATE_URI, MAX_PARALLEL,
} = mod.exports;

// Shapes as a TNM-C2712TDR answers them (2026-12-28).
const STORAGE = JSON.stringify({
  TotalSpace: '119454', UsedSpace: '94091',
  Storages: [
    { Storage: 1, Type: 'DAS', UsedSpace: '94091', TotalSpace: '119454', Enable: true, Status: 'Active' },
    { Storage: 2, Type: 'NAS', UsedSpace: '0', TotalSpace: '0', Enable: false, Status: '', NASConfig: { NASUserID: 'nas-user', NASPassword: 'nas-secret' } },
  ],
});
const RECORDING = JSON.stringify({ RecordSetup: [
  { Channel: 0, NormalMode: 'Full', EventMode: 'Full' }, { Channel: 1, NormalMode: 'Full', EventMode: 'Full' },
] });
const INFO = JSON.stringify({ Model: 'TNM-C2712TDR', FirmwareVersion: '1.0', SerialNumber: 'S1' });
const target = (ip) => ({ name: 'CAM', ip, mac: '', port: '80', protocol: 'http' });
const ok = (body) => ({ status: 200, body });
const never = () => new Promise(() => {});

test('storage: enabled ones only, and nothing of the network storage account', () => {
  assert.deepStrictEqual(parseStorage(STORAGE), [{ type: 'DAS', status: 'Active', used: 79 }]);
  const nas = JSON.parse(STORAGE);
  nas.Storages[1].Enable = true;
  const text = JSON.stringify(parseStorage(JSON.stringify(nas)));
  assert.ok(!text.includes('nas-user') && !text.includes('nas-secret'));
  assert.deepStrictEqual(JSON.parse(text)[1], { type: 'NAS', status: '' }, 'no size, no percent');
  assert.strictEqual(parseStorage('{}'), undefined);
  assert.strictEqual(parseStorage('<html>'), undefined);
});

test('recording: channels with the same setup together, counted from 1', () => {
  assert.deepStrictEqual(parseRecording(RECORDING), [{ channels: [1, 2], normal: 'Full', event: 'Full' }]);
  assert.deepStrictEqual(parseRecording(JSON.stringify({ RecordSetup: [
    { Channel: 0, NormalMode: 'Full', EventMode: 'Full' }, { Channel: 1, NormalMode: 'None', EventMode: 'Full' },
  ] })), [{ channels: [1], normal: 'Full', event: 'Full' }, { channels: [2], normal: 'None', event: 'Full' }]);
  assert.strictEqual(parseRecording('{"RecordSetup":[]}'), undefined);
});

test('clock: difference in UTC, whatever the time zones', () => {
  const pc = Date.UTC(2026, 11, 28, 12, 5, 47);
  assert.deepStrictEqual(
    parseClock('{"LocalTime":"2026-12-28 21:05:50","UTCTime":"2026-12-28 12:05:50","SyncType":"Manual"}', pc),
    { offsetSeconds: 3, sync: 'Manual' });
  assert.deepStrictEqual(parseClock('LocalTime=2026-12-28 21:05:50\r\nUTCTime=2026-12-28 12:05:46\r\nSyncType=NTP\r\n', pc),
    { offsetSeconds: -1, sync: 'NTP' }, 'text answer');
  assert.strictEqual(parseClock('{"LocalTime":"2026-12-28 21:05:50"}', pc), undefined);
  assert.deepStrictEqual([0, 3, -32400, 90061].map(formatOffset), ['0:00:00', '+0:00:03', '-9:00:00', '+25:01:01']);
});

test('a refused login is tried once, and nothing else is asked', async () => {
  for (const [status, state] of [[401, 'login'], [490, 'locked']]) {
    const asked = [];
    const result = await checkDevice(target('10.0.0.1'), async (_target, uri) => { asked.push(uri); return { status, body: '' }; });
    assert.deepStrictEqual(result, { state });
    assert.deepStrictEqual(asked, [DEVICE_INFO_URI]);
  }
});

test('items a device does not have or does not answer do not fail the rest', async () => {
  const answers = { [DEVICE_INFO_URI]: ok(INFO), [STORAGE_URI]: { status: 404, body: '' }, [RECORDING_URI]: ok(RECORDING) };
  const result = await checkDevice(target('10.0.0.1'), (_target, uri) => (uri === DATE_URI ? never() : Promise.resolve(answers[uri])), 50);
  assert.strictEqual(result.state, 'ok');
  assert.strictEqual(result.readings.model, 'TNM-C2712TDR');
  assert.deepStrictEqual(result.readings.storage, { state: 'unavailable' });
  assert.strictEqual(result.readings.recording.state, 'ok');
  assert.deepStrictEqual(result.readings.clock, { state: 'noAnswer' });
});

test('no answer, a refused connection and a page that is no device', async () => {
  assert.deepStrictEqual(await checkDevice(target('10.0.0.1'), never, 20), { state: 'unreachable', detail: '' });
  assert.deepStrictEqual(await checkDevice(target('10.0.0.1'), () => Promise.reject(new Error('ECONNREFUSED'))),
    { state: 'unreachable', detail: 'ECONNREFUSED' });
  assert.deepStrictEqual(await checkDevice(target('10.0.0.1'), async () => ok('<html></html>')), { state: 'failed', code: 200 });
  assert.deepStrictEqual(await checkDevice(target('10.0.0.1'), async () => ({ status: 302, body: '' })), { state: 'failed', code: 302 });
});

test('a few devices at a time, every one once', async () => {
  const targets = Array.from({ length: 11 }, (_, i) => target(`10.0.0.${i + 1}`));
  let active = 0;
  let most = 0;
  const asked = [];
  const results = new Map();
  await checkDevices(targets, async (device, uri) => {
    if (uri !== DEVICE_INFO_URI) return { status: 404, body: '' };
    asked.push(device.ip);
    most = Math.max(most, ++active);
    await new Promise((resolve) => setTimeout(resolve, 2));
    active--;
    return ok(INFO);
  }, new AbortController().signal, (device, result) => results.set(device.ip, result.state));
  assert.strictEqual(most, MAX_PARALLEL);
  assert.deepStrictEqual(asked, targets.map((device) => device.ip));
  assert.ok([...results.values()].every((state) => state === 'ok'));
});

test('after Stop no other device is asked', async () => {
  const targets = Array.from({ length: 8 }, (_, i) => target(`10.0.0.${i + 1}`));
  const controller = new AbortController();
  const rejects = [];
  let asked = 0;
  const results = new Map();
  const running = checkDevices(targets, () => { asked++; return new Promise((_, reject) => rejects.push(reject)); },
    controller.signal, (device, result) => results.set(device.ip, result.state));
  controller.abort();
  rejects.forEach((reject) => reject(new Error('closed')));
  await running;
  assert.strictEqual(asked, MAX_PARALLEL);
  assert.deepStrictEqual([...results.values()], Array(8).fill('stopped'));
});

test('snapshot: only when asked for, after a login that worked, and its failure fails nothing else', async () => {
  const answers = { [DEVICE_INFO_URI]: ok(INFO), [STORAGE_URI]: ok(STORAGE), [RECORDING_URI]: ok(RECORDING), [DATE_URI]: ok('{}') };
  const request = async (_target, uri) => answers[uri];
  assert.ok(!('snapshot' in (await checkDevice(target('10.0.0.1'), request)).readings));

  let taken = 0;
  const take = async () => { taken++; return { state: 'oldHost' }; };
  const result = await checkDevice(target('10.0.0.1'), request, 1000, take);
  assert.deepStrictEqual(result.readings.snapshot, { state: 'oldHost' });
  assert.strictEqual(result.readings.storage.state, 'ok');
  assert.deepStrictEqual(await checkDevice(target('10.0.0.1'), async () => ({ status: 401, body: '' }), 1000, take), { state: 'login' });
  assert.strictEqual(taken, 1, 'no second login attempt');
});
