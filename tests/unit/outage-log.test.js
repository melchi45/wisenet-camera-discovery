'use strict';

// docs/window-ui/TC.md TC-151 (src/nodejs/outageLog.ts).

const test = require('node:test');
const assert = require('node:assert');
const path = require('path');
const esbuild = require('esbuild');

const { outputFiles } = esbuild.buildSync({
  entryPoints: [path.join(__dirname, '..', '..', 'src', 'nodejs', 'outageLog.ts')], bundle: true, write: false, format: 'cjs', target: 'es2020',
});
const mod = { exports: {} };
new Function('module', 'exports', outputFiles[0].text)(mod, mod.exports);
const { OutageLog, readLog, summarize } = mod.exports;

const MIN = 60_000;
const HOUR = 60 * MIN;
const T = Date.UTC(2027, 0, 1);
const one = (key, ip = `10.0.0.${key}`) => ({ key, name: `CAM-${key}`, ip });
/** One search a minute from `from` to before `to`, in minutes. */
const watch = (log, from, to, answers) => { for (let m = from; m < to; m++) log.round(answers.map((key) => (typeof key === 'string' ? one(key) : key)), T + m * MIN); };
const outagesOf = ({ log }, key) => log.devices[key].outages.map(({ from, to, ...rest }) => [(from - T) / MIN, to === null ? null : (to - T) / MIN, ...Object.keys(rest)]);

test('TC-151: an outage, from the last answer to the next', () => {
  const log = new OutageLog();
  watch(log, 0, 10, ['1', '2', '3']);
  watch(log, 10, 12, ['1', '3']); // two lost packets
  watch(log, 12, 20, ['1', '2', '3']);
  watch(log, 20, 50, ['1', '3']);
  assert.deepStrictEqual(outagesOf(log, '2'), [[19, null]]);
  watch(log, 50, 60, ['1', '2', '3']);
  assert.deepStrictEqual([outagesOf(log, '1'), outagesOf(log, '2')], [[], [[19, 50]]]);
  // Three searches within seconds, as at the start, are no outage yet.
  for (let s = 0; s < 3; s++) log.round([one('1'), one('3')], T + 60 * MIN + s * 5000);
  assert.strictEqual(outagesOf(log, '2').length, 1);
});

test('TC-151: a time in which nobody watched is no outage', () => {
  const log = new OutageLog();
  watch(log, 0, 30, ['1', '2', '3']);
  watch(log, 600, 630, ['1', '2', '3']);
  assert.deepStrictEqual(outagesOf(log, '1'), []);
  assert.deepStrictEqual(log.log.periods.map((period) => period.slice(0, 2).map((at) => (at - T) / MIN)), [[0, 29], [600, 629]]);
  // It went away meanwhile; and an outage goes on when the watch ends, also when the program is started anew.
  watch(log, 900, 930, ['1', '2']);
  assert.deepStrictEqual(outagesOf(log, '3'), [[900, null, 'isOpenStart']]);
  const next = new OutageLog(readLog(JSON.stringify(log.log)));
  assert.deepStrictEqual(outagesOf(next, '3'), [[900, 929, 'isOpenStart', 'isOpenEnd']]);
  watch(next, 1200, 1230, ['1', '2', '3']);
  assert.deepStrictEqual(outagesOf(next, '3').length, 1);
});

test('TC-151: this PC, or another network, is not the cameras', () => {
  const log = new OutageLog();
  watch(log, 0, 30, ['1', '2', '3']);
  watch(log, 30, 60, []); // the cable of the PC
  watch(log, 60, 90, ['1', '2', '3']);
  watch(log, 90, 120, ['8', '9']); // another site
  watch(log, 300, 330, ['8', '9']);
  for (const key of ['1', '2', '3', '8']) assert.deepStrictEqual(outagesOf(log, key), [], key);
  assert.strictEqual(summarize(log.log, T, T + 60 * MIN).watched, 29 * MIN);
  // The time at the other site is not counted for the cameras of this one.
  watch(log, 600, 620, ['1', '2']);
  const all = Object.fromEntries(summarize(log.log, T, T + 1000 * MIN).devices.map(({ key, watched, down }) => [key, [watched / MIN, down / MIN]]));
  assert.deepStrictEqual(all, { 1: [77, 0], 2: [77, 0], 3: [77, 19], 8: [54, 0], 9: [54, 0] });
  // A single camera can't be told from the network; it counts.
  const single = new OutageLog();
  watch(single, 0, 10, ['1']);
  watch(single, 10, 20, []);
  assert.deepStrictEqual(outagesOf(single, '1'), [[9, null]]);
  // One that was given away is not missed for ever.
  const old = new OutageLog();
  watch(old, 0, 10, ['1', '2', '3']);
  watch(old, 40 * 24 * 60, 40 * 24 * 60 + 10, ['1', '2']);
  assert.deepStrictEqual(outagesOf(old, '3'), []);
});

test('TC-151: addresses, and a clock that was set back', () => {
  const log = new OutageLog();
  watch(log, 0, 5, ['1', '2']);
  watch(log, 5, 10, ['1', one('2', '10.0.0.99')]);
  assert.deepStrictEqual(log.log.devices['2'].addresses, [{ at: T + 5 * MIN, from: '10.0.0.2', to: '10.0.0.99' }]);
  log.round([one('1'), one('2', '10.0.0.99')], T - HOUR);
  assert.strictEqual(log.log.periods.length, 2);
  assert.deepStrictEqual(outagesOf(log, '1'), []);
});

test('TC-151: the summary of a time', () => {
  const log = new OutageLog();
  watch(log, 0, 61, ['1', '2', '3']);
  watch(log, 61, 91, ['1', '3']);
  watch(log, 91, 101, ['1', '2', '3']);
  const { watched, devices } = summarize(log.log, T, T + 100 * MIN);
  assert.strictEqual(watched, 100 * MIN);
  assert.deepStrictEqual(devices.map(({ key, availability, longest, isDown }) => [key, Number(availability.toFixed(3)), longest / MIN, isDown]), [['2', 0.69, 31, false], ['1', 1, 0, false], ['3', 1, 0, false]]);
  // A part of it cuts the outage.
  const [part] = summarize(log.log, T + 70 * MIN, T + 80 * MIN).devices;
  assert.deepStrictEqual([part.availability, part.outages], [0, [{ from: T + 70 * MIN, to: T + 80 * MIN, isOpenStart: true, isOpenEnd: true }]]);
  assert.deepStrictEqual(summarize(log.log, T - HOUR, T).devices, []);
});

test('TC-151: damaged files, and limits', () => {
  for (const text of [null, '', '{', '[]', '{"version":2}', '{"version":1,"periods":5}']) assert.deepStrictEqual(readLog(text).devices, {}, String(text));
  const mixed = readLog('{"version":1,"periods":[[1,2,1],[5,3,1],"x"],"devices":{"a":{"firstSeen":"x"},"b":{"name":"B","ip":"1","network":1,"firstSeen":1,"lastSeen":2,"outages":[{"from":1,"to":null},7],"addresses":[]}}}');
  assert.deepStrictEqual([mixed.periods, Object.keys(mixed.devices), mixed.devices.b.outages.length], [[[1, 2, 1]], ['b'], 1]);
  const log = new OutageLog();
  log.round(Array.from({ length: 1100 }, (_, i) => one(String(i))), T);
  assert.strictEqual(Object.keys(log.log.devices).length, 1000);
  watch(log, 410 * 24 * 60, 410 * 24 * 60 + 2, ['5000']);
  assert.deepStrictEqual([Object.keys(log.log.devices), log.log.periods.length], [['5000'], 1]);
});
