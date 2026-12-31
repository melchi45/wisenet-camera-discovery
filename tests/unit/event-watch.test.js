'use strict';

// docs/event-alerts/TC.md EA-1 to EA-4 (src/chrome-extension/native-host/eventWatch.ts).

const test = require('node:test');
const assert = require('node:assert');
const path = require('node:path');
const { EventWatch, eventsIn } = require(path.join(__dirname, '..', '..', 'build', 'node', 'chrome-extension', 'native-host', 'eventWatch.js'));

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const CAMERA = { mac: 'AA', url: 'http://10.0.0.1:80', account: 'text' };
const DIGEST = { 'www-authenticate': 'Digest realm="r", nonce="n"' };

/** A watch at 5 ms, and what the camera answers next. */
function start(answer, cameras = [CAMERA]) {
  const told = [];
  const asked = [];
  const watch = new EventWatch({
    get: async (url, headers) => { asked.push({ url, authorization: headers.Authorization }); return { headers: {}, body: '', ...(await answer(headers, asked.length)) }; },
    decrypt: (mac, account) => { if (account === 'broken') throw new Error('no'); return { username: 'u', password: 'p' }; },
    authorize: (uri, account, challenge, count) => `${challenge.nonce}/${count}`,
    parseChallenge: (header) => ({ nonce: /nonce="(.*?)"/.exec(header)[1] }),
    tell: (message) => told.push(message),
  }, 5, 20);
  watch.set(cameras);
  return { watch, told, asked, states: () => told.filter(({ state }) => state).map(({ state }) => state), events: () => told.filter(({ event }) => event).map(({ event }) => event) };
}

test('EA-1: events in the status, without outputs, system and settings', () => {
  const events = eventsIn([
    'Channel.0.MotionDetection=True', 'Channel.0.MotionDetection.Level=True', 'Channel.1.VideoAnalytics.DefinedArea.1.Entering=False', 'Channel.1.VideoAnalytics.DefinedArea.2.Entering=True',
    'Channel.0.ObjectDetection.Person=false', 'Channel.0.Name=Gate', 'AlarmInput.1=True', 'AlarmOutput.1=True', 'SystemEvent.Reboot=True', '',
  ].join('\r\n'));
  assert.deepStrictEqual([...events.values()].filter(({ isOn }) => isOn).map(({ name, channel }) => `${channel} ${name}`),
    ['1 MotionDetection', '1 MotionDetection.Level', '2 VideoAnalytics', 'null AlarmInput.1']);
  assert.strictEqual(eventsIn('NG\r\nError Code: 600'), null);
  assert.strictEqual(eventsIn('AlarmOutput.1=False').size, 0); // a status without an event
});

test('EA-2: tells what begins, not what was on before, and uses a challenge again', async () => {
  let body = 'AlarmInput.1=True\nAlarmInput.2=False';
  const { watch, asked, states, events } = start((headers) => (headers.Authorization ? { status: 200, body } : { status: 401, headers: DIGEST }));
  await wait(40);
  assert.deepStrictEqual(events(), []);
  body = 'AlarmInput.1=True\nAlarmInput.2=True';
  await wait(40);
  assert.deepStrictEqual(events(), [{ name: 'AlarmInput.2', channel: null }]);
  body = 'AlarmInput.1=False\nAlarmInput.2=False';
  await wait(40);
  body = 'AlarmInput.1=True\nAlarmInput.2=False';
  await wait(40);
  watch.stop();
  assert.deepStrictEqual(events().map(({ name }) => name), ['AlarmInput.2', 'AlarmInput.1']);
  assert.deepStrictEqual(states(), ['watching']);
  assert.deepStrictEqual(asked.slice(0, 4).map(({ authorization }) => authorization), [undefined, 'n/1', 'n/2', 'n/3']);
  const count = asked.length;
  await wait(30);
  assert.strictEqual(asked.length, count);
});

test('EA-3: a refused or locked account is not tried again, and no password goes out as Basic', async () => {
  const refused = start(() => ({ status: 401, headers: DIGEST }));
  const locked = start((headers) => (headers.Authorization ? { status: 490 } : { status: 401, headers: DIGEST }));
  const basic = start(() => ({ status: 401, headers: { 'www-authenticate': 'Basic realm="r"' } }));
  const broken = start(() => ({ status: 200 }), [{ ...CAMERA, account: 'broken' }]);
  await wait(80);
  [refused, locked, basic, broken].forEach(({ watch }) => watch.stop());
  assert.deepStrictEqual([refused.states(), refused.asked.length], [['refused'], 2]);
  assert.deepStrictEqual([locked.states(), locked.asked.length], [['locked'], 2]);
  assert.deepStrictEqual(basic.states(), ['unsupported']);
  assert.ok(basic.asked.every(({ authorization }) => authorization === undefined));
  assert.deepStrictEqual([broken.states(), broken.asked.length], [['unreadable'], 0]);
});

test('EA-4: an outage, and the list of cameras changes', async () => {
  let isDown = false;
  let body = 'AlarmInput.1=False';
  const { watch, told, asked, states, events } = start(() => { if (isDown) throw new Error('down'); return { status: 200, body }; });
  await wait(20);
  isDown = true;
  await wait(40);
  isDown = false;
  body = 'AlarmInput.1=True'; // began meanwhile
  await wait(50);
  assert.deepStrictEqual(states(), ['watching', 'noAnswer', 'watching']);
  assert.strictEqual(events().length, 1);

  watch.set([CAMERA, { ...CAMERA, mac: 'BB', url: 'http://10.0.0.2:80' }, { mac: 'CC' }]);
  await wait(30);
  assert.deepStrictEqual(told.filter(({ state }) => state).map(({ mac }) => mac), ['AA', 'AA', 'AA', 'BB']); // AA goes on
  watch.set([{ ...CAMERA, url: 'http://10.0.0.3:80' }]);
  await wait(30);
  watch.stop();
  assert.ok(asked.at(-1).url.startsWith('http://10.0.0.3:80/stw-cgi/eventstatus.cgi?'));
});
