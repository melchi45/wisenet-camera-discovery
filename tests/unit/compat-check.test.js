'use strict';

// docs/window-ui/TC.md TC-147 (src/shared-v2/modules/compatCheck.ts).

const test = require('node:test');
const assert = require('node:assert');
const path = require('path');
const esbuild = require('esbuild');

const { outputFiles } = esbuild.buildSync({
  entryPoints: [path.join(__dirname, '..', '..', 'src', 'shared-v2', 'modules', 'compatCheck.ts')], bundle: true, write: false, format: 'cjs', target: 'es2020',
});
const mod = { exports: {} };
new Function('module', 'exports', outputFiles[0].text)(mod, mod.exports);
const { CHECKS, checkCompatibility, shapeOf, toReport } = mod.exports;

// Everything that must not be in a report.
const SECRETS = ['10.20.30.40', '00:09:18:AA:BB:CC', '000918AABBCC', 'ZNKX70', 'Lobby', 'operator', 'nas.example', 'hunter2', '4711', '문'];
const ANSWERS = {
  deviceinfo: JSON.stringify({ Model: 'XNV-8080R', FirmwareVersion: '1.41.02', SerialNumber: 'ZNKX70', ConnectedMACAddress: '00:09:18:AA:BB:CC', DeviceName: 'Lobby 문', Status: '10.20.30.40', Type: '000918AABBCC' }),
  date: 'LocalTime=2027-01-01 12:00:00\r\nUTCTime=2027-01-01 03:00:00\r\nSyncType=NTP\r\nNTPURLList=nas.example\r\n',
  storageinfo: JSON.stringify({ Storages: [{ Type: 'NAS', Enable: true, Status: 'Active', TotalSpace: '4711', UsedSpace: '1', NASConfig: { NASIP: '10.20.30.40', NASUserID: 'operator', NASPassword: 'hunter2' } }] }),
  general: JSON.stringify({ RecordSetup: [{ Channel: 0, NormalMode: 'Full', EventMode: 'None' }, { Channel: 1, NormalMode: 'None', EventMode: 'Full', Lobby: 1 }] }),
  videoprofile: 'Channel.0.Profile.1.Name=Lobby\r\nChannel.0.Profile.1.EncodingType=H264\r\nChannel.0.Profile.2.Name=operator\r\nChannel.0.Profile.2.EncodingType=H265\r\n',
  snapshot: '/9j/4AAQ',
  eventstatus: 'Channel.0.MotionDetection=False\r\nAlarmInput.1=True\r\n',
  'attributes.cgi': '<?xml version="1.0"?><capabilities><attribute name="SIP" type="bool" value="Lobby"/><attribute name="MaxChannel" value="4711"/></capabilities>',
};
const answerOf = (uri) => {
  const key = Object.keys(ANSWERS).find((one) => uri.includes(one));
  return key === undefined ? { status: 404, body: 'operator' } : { status: 200, body: ANSWERS[key] };
};
const never = new AbortController().signal;

test('TC-147: what works, and a report without anything personal', async () => {
  const asked = [];
  const results = await checkCompatibility(async (uri, how) => { asked.push([uri, how]); return answerOf(uri); }, never, () => {});
  assert.deepStrictEqual(results.map(({ id, state }) => [id, state]), [
    ['deviceinfo', 'ok'], ['date', 'ok'], ['storage', 'ok'], ['recording', 'ok'], ['profiles', 'partial'], ['snapshot', 'ok'], ['events', 'ok'], ['attributes', 'ok'], ['fisheye', 'refused']]);
  assert.deepStrictEqual(results[4].missing, ['Resolution', 'FrameRate', 'Bitrate']);
  assert.ok(asked.every(([uri]) => !/action=(set|update|add|remove|control)/.test(uri)));
  assert.deepStrictEqual(asked.filter(([, how]) => how !== 'json').map(([, how]) => how), ['binary', 'plain']);

  const report = toReport(results, { model: 'XNV-8080R', firmware: '1.41.02', program: '1.5.24', now: new Date('2027-01-01T03:00:00Z') });
  for (const secret of SECRETS.filter((one) => one !== 'Lobby')) assert.ok(!report.includes(secret), secret);
  assert.strictEqual(report.split('Lobby').length - 1, 1); // the name of a field, which comes from the camera's firmware
  const { model, checks } = JSON.parse(report);
  assert.strictEqual(model, 'XNV-8080R');
  assert.deepStrictEqual(checks[1].shape, { LocalTime: 'text: date and time', UTCTime: 'text: date and time', SyncType: 'NTP', NTPURLList: 'text' });
  assert.deepStrictEqual(checks[4].shape, { 'Channel.#.Profile.#.Name': 'text', 'Channel.#.Profile.#.EncodingType': 'H264 | H265' });
  assert.deepStrictEqual([checks[7].form, checks[7].shape], ['XML', { attributes: ['MaxChannel', 'SIP'] }]);
});

test('TC-147: a refused login, no answer, other forms', async () => {
  const states = (results) => results.map(({ state }) => state);
  // The account is refused in the middle: nothing more is asked.
  let count = 0;
  const locked = await checkCompatibility(async (uri) => (++count === 3 ? { status: 401, body: '' } : answerOf(uri)), never, () => {});
  assert.strictEqual(count, 3);
  assert.deepStrictEqual(states(locked), ['ok', 'ok', 'refused', ...Array(CHECKS.length - 3).fill('notAsked')]);
  // Gone: one try.
  count = 0;
  const gone = await checkCompatibility(async () => { count++; throw new Error('x'); }, never, () => {});
  assert.deepStrictEqual([count, states(gone)[0], states(gone)[1]], [1, 'noAnswer', 'notAsked']);
  // One that never answers does not hold up the rest.
  const slow = await checkCompatibility((uri) => (uri.includes('msubmenu=date') ? new Promise(() => {}) : Promise.resolve(answerOf(uri))), never, () => {}, 20);
  assert.deepStrictEqual(states(slow).slice(0, 3), ['ok', 'noAnswer', 'ok']);
  for (const body of ['', '<html>login</html>', '[]', '{"a":1}', 'x'.repeat(1000)]) {
    const odd = await checkCompatibility(async () => ({ status: 200, body }), never, () => {});
    assert.ok(odd.filter(({ id }) => id !== 'attributes').every(({ state }) => state === 'unreadable'), body);
  }
});

test('TC-147: the shape of odd values', () => {
  const deep = {}; let at = deep;
  for (let i = 0; i < 50; i++) at = at.a = {};
  assert.ok(JSON.stringify(shapeOf(deep)).length < 200);
  assert.deepStrictEqual(shapeOf({ 'my key!': 1, list: [1, 'x', null], none: [], Model: '<b>', yes: 'True' }), { '(another name)': 'number', list: ['number | text | null', '× 3'], none: [], Model: 'text', yes: 'text: boolean' });
});
