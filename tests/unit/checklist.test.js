'use strict';

// docs/window-ui/TC.md TC-155 (src/shared-v2/modules/checklist.ts).

const test = require('node:test');
const assert = require('node:assert');
const path = require('path');
const esbuild = require('esbuild');

const { outputFiles } = esbuild.buildSync({
  entryPoints: [path.join(__dirname, '..', '..', 'src', 'shared-v2', 'modules', 'checklist.ts')], bundle: true, write: false, format: 'cjs', target: 'es2020',
});
const mod = { exports: {} };
new Function('module', 'exports', outputFiles[0].text)(mod, mod.exports);
const { emptyChecklist, filled, isUsed, lastMark, marked, marksOfCheck, noted, parseChecklists, serializeChecklists, stateOf } = mod.exports;

const readings = (changes = {}) => ({ state: 'ok', readings: {
  model: 'X', firmware: '1', serial: 'S',
  storage: { state: 'ok', value: [{ type: 'DAS', status: 'Active', used: 20 }] },
  recording: { state: 'ok', value: [{ channels: [1], normal: 'Full', event: 'None' }] },
  clock: { state: 'ok', value: { offsetSeconds: 2, sync: 'NTP' } },
  ...changes,
} });

test('TC-155: what a device check tells', () => {
  assert.deepEqual(marksOfCheck(readings()), { network: 'ok', time: 'ok', recording: 'ok' });
  assert.deepEqual(marksOfCheck({ state: 'unreachable', detail: '' }), { network: 'problem' });
  for (const result of [undefined, { state: 'login' }, { state: 'failed', code: 500 }]) assert.deepEqual(marksOfCheck(result), {});
  assert.equal(marksOfCheck(readings({ clock: { state: 'ok', value: { offsetSeconds: -3600, sync: '' } } })).time, 'problem');
  assert.equal(marksOfCheck(readings({ storage: { state: 'ok', value: [{ type: 'DAS', status: 'Error' }] } })).recording, 'problem');
  // No card, or no recording set: perhaps a recorder does it. Nobody can tell from here.
  assert.equal(marksOfCheck(readings({ storage: { state: 'ok', value: [] } })).recording, undefined);
  assert.equal(marksOfCheck(readings({ recording: { state: 'ok', value: [{ channels: [1], normal: 'None', event: 'None' }] } })).recording, undefined);
  assert.equal(marksOfCheck(readings({ recording: { state: 'unavailable' } })).recording, undefined);
});

test('TC-155: a mark that somebody made stays', () => {
  let list = filled(emptyChecklist(), readings(), 100);
  assert.deepEqual(list.marks.time, { state: 'ok', at: 100, by: '', auto: true });
  assert.equal(isUsed(list), false);
  assert.equal(filled(list, readings(), 200), list);
  list = marked(list, 'network', 'ok', ' Kim ', 300);
  list = filled(list, { state: 'unreachable', detail: '' }, 400);
  assert.deepEqual(list.marks.network, { state: 'ok', at: 300, by: 'Kim' });
  list = filled(list, readings({ clock: { state: 'ok', value: { offsetSeconds: 900, sync: '' } } }), 500);
  assert.equal(list.marks.time.state, 'problem');
  assert.equal(stateOf(list), 'problem');
  list = marked(list, 'time', 'ok', 'Lee', 600);
  assert.equal(stateOf(list), 'open');
  list = marked(marked(list, 'view', 'ok', 'Lee', 700), 'focus', 'ok', 'Lee', 650);
  assert.equal(stateOf(list), 'done');
  assert.equal(lastMark(list).at, 700);
  assert.equal(isUsed(list), true);
  assert.equal(stateOf(marked(list, 'view', null, 'Lee', 800)), 'open');
});

test('TC-155: stored and read again', () => {
  const list = noted(marked(emptyChecklist(), 'view', 'problem', 'Kim', 5), ' Ladder ');
  const lists = new Map([['AA', list], ['BB', emptyChecklist()]]);
  assert.deepEqual([...parseChecklists(serializeChecklists(lists))], [['AA', list]]);
  for (const text of [null, '', 'x', '[]', '{"devices":5}', '{"devices":{"AA":null,"BB":{"marks":{"view":{"state":"good","at":1},"time":{"state":"ok"}}}}}']) assert.equal(parseChecklists(text).size, 0);
});
