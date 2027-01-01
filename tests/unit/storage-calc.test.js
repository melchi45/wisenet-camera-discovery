'use strict';

// docs/window-ui/TC.md TC-146 (src/shared-v2/modules/storageCalc.ts).

const test = require('node:test');
const assert = require('node:assert');
const path = require('path');
const esbuild = require('esbuild');

const { outputFiles } = esbuild.buildSync({
  entryPoints: [path.join(__dirname, '..', '..', 'src', 'shared-v2', 'modules', 'storageCalc.ts')], bundle: true, write: false, format: 'cjs', target: 'es2020',
});
const mod = { exports: {} };
new Function('module', 'exports', outputFiles[0].text)(mod, mod.exports);
const { streamsOf, gbPerDay, daysOn, readPlan } = mod.exports;

test('TC-146: the amount', () => {
  assert.strictEqual(gbPerDay(8000, 24), 86.4); // 1 MB a second
  assert.strictEqual(gbPerDay(8000, 12), 43.2);
  assert.strictEqual(daysOn(1, 86.4), 11); // 11.57
});

test('TC-146: one stream per channel', () => {
  const profile = (channel, name, Bitrate) => ({ channel, profile: 1, name, Bitrate });
  const profiles = [profile(1, 'H.264', '4096'), profile(0, 'MJPEG', '6144'), profile(0, 'H.264', '2048'), profile(2, 'Main', '')];
  const rates = (name) => streamsOf(profiles, name).map(({ channel, rate }) => [channel, rate]);
  assert.deepStrictEqual(rates(''), [[0, 6144], [1, 4096], [2, null]]);
  assert.deepStrictEqual(rates('h.264'), [[0, 2048], [1, 4096]]);
  assert.deepStrictEqual(rates('none'), []);
});

test('TC-146: typed numbers', () => {
  const typed = { hours: '24', days: '30', disk: '', others: '', othersRate: '' };
  assert.deepStrictEqual(readPlan(typed), { hours: 24, days: 30, disk: null, others: 0, othersRate: 0 });
  assert.deepStrictEqual(readPlan({ hours: '7,5', days: '', disk: ' 1.5 ', others: '3', othersRate: '2000' }), { hours: 7.5, days: null, disk: 1.5, others: 3, othersRate: 2000 });
  for (const wrong of [{ hours: '' }, { hours: '25' }, { hours: '0' }, { days: '0' }, { days: '1.5' }, { days: 'x' }, { disk: '0' }, { disk: '-1' }, { others: '1.5' }, { others: '2', othersRate: '' }]) {
    assert.strictEqual(readPlan({ ...typed, ...wrong }), null, JSON.stringify(wrong));
  }
});
