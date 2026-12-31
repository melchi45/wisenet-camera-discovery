'use strict';

// SRS FR-2.18 and FR-5.5 (src/shared-v2/modules/multiView.ts).

const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const esbuild = require('esbuild');

const file = path.join(__dirname, '..', '..', 'src', 'shared-v2', 'modules', 'multiView.ts');
const { code } = esbuild.transformSync(fs.readFileSync(file, 'utf8'), { loader: 'ts', format: 'cjs', target: 'es2020' });
const mod = { exports: {} };
new Function('module', 'exports', 'require', code)(mod, mod.exports, require);
const { pickTileProfile, pickFullProfile, LoginTurns, pageStart, isLoginRefused, channelCount } = mod.exports;

const picked = (...profiles) => pickTileProfile(profiles.map(([Name, EncodingType, Resolution], i) => ({ Profile: i + 1, Name, EncodingType, Resolution })))?.Name;

test('a tile takes the largest picture that is not wider than itself', () => {
  assert.strictEqual(picked(['A', 'H264', '2560x1920'], ['B', 'H264', '320x240'], ['C', 'H264', '640x480']), 'C');
  assert.strictEqual(picked(['A', 'H265', '3840x2160'], ['B', 'H264', '320x240']), 'B');
});

test('without a small picture it takes the smallest', () => {
  assert.strictEqual(picked(['A', 'H265', '1920x1080'], ['B', 'H264', '1280x720']), 'B');
});

test('H.264, then H.265, then MJPEG for the same size', () => {
  assert.strictEqual(picked(['A', 'MJPEG', '640x480'], ['B', 'H265', '640x480'], ['C', 'H264', '640x480']), 'C');
  assert.strictEqual(picked(['A', 'MJPEG', '640x480'], ['B', 'H.265', '640x480']), 'B');
});

test('unknown sizes and empty lists', () => {
  assert.strictEqual(picked(['A', 'H264', ''], ['B', 'H264', '640x480']), 'B');
  assert.strictEqual(picked(['A', 'H264', '']), 'A');
  assert.strictEqual(picked(), undefined);
});

test('a refused login, from SUNAPI and from the player', () => {
  for (const code of [401, 490, '401', 0x0206, 0x020b]) assert.strictEqual(isLoginRefused(code), true, String(code));
  for (const code of [0, 404, undefined, 0x0203]) assert.strictEqual(isLoginRefused(code), false, String(code));
});

test('the number of channels, from attributes.cgi in any form, else from the video sources', () => {
  assert.strictEqual(channelCount({ MaxChannel: '4' }, 1), 4);
  assert.strictEqual(channelCount({ MaxChannel: 1 }, 4), 1);
  assert.strictEqual(channelCount('<category name="Limit"><attribute name="MaxChannel" type="int" value="2" accesslevel="guest"/></category>', 0), 2);
  assert.strictEqual(channelCount('<attribute value="8" name="MaxChannel"/>', 0), 8);
  assert.strictEqual(channelCount('<attribute name="MaxHDMIOut" value="8"/>', 3), 3);
  for (const attributes of [undefined, null, {}, { MaxChannel: '' }, { MaxChannel: 'x' }, { MaxChannel: -1 }]) {
    assert.strictEqual(channelCount(attributes, 2), 2, JSON.stringify(attributes));
  }
  assert.strictEqual(channelCount({ MaxChannel: 100000 }, 1), 64);
});

test('one channel alone: the chosen profile, else the largest picture', () => {
  const profiles = [['A', 'MJPEG', '3840x2160'], ['B', 'H264', '3840x2160'], ['C', 'H264', '640x480']]
    .map(([Name, EncodingType, Resolution], i) => ({ Profile: i + 1, Name, EncodingType, Resolution }));
  assert.strictEqual(pickFullProfile(profiles, 'C').Name, 'C');
  assert.strictEqual(pickFullProfile(profiles, 'other').Name, 'B');
  assert.strictEqual(pickFullProfile([{ Name: 'X' }], '').Name, 'X');
  assert.strictEqual(pickFullProfile([], 'C'), undefined);
});

test('logins take turns, and stop after a refusal', async () => {
  const turns = new LoginTurns();
  const order = [];
  const login = (name, errorCode) => async () => {
    order.push(`${name} starts`);
    await new Promise((resolve) => setTimeout(resolve, 5));
    order.push(`${name} ends`);
    if (errorCode) throw Object.assign(new Error(name), { errorCode });
    return name;
  };
  const always = () => true;
  const results = await Promise.allSettled([
    turns.run(always, login('a')),
    turns.run(always, login('b', 408)), // no answer is not a refusal
    turns.run(() => false, login('not wanted')),
    turns.run(always, login('c', 401)),
    turns.run(always, login('d')),
  ]);
  assert.deepStrictEqual(order, ['a starts', 'a ends', 'b starts', 'b ends', 'c starts', 'c ends']);
  assert.deepStrictEqual(results.map((one) => one.value ?? one.reason?.errorCode), ['a', 408, undefined, 401, 401]);
  assert.strictEqual(turns.refused, true);
});

test('the page that has a camera on it, after a change of layout', () => {
  assert.deepStrictEqual([0, 3, 4, 9, 18].map((index) => pageStart(index, 4)), [0, 0, 4, 8, 16]);
  assert.deepStrictEqual([0, 4, 8, 9, 12].map((index) => pageStart(index, 9)), [0, 0, 0, 9, 9]);
});

test('chosen cameras', () => {
  const { chosenCameras, rememberChoice } = mod.exports;
  const key = (camera) => camera;
  assert.deepStrictEqual(chosenCameras(['a', 'b', 'c'], new Set(['c', 'a', 'x']), key), ['a', 'c']);
  assert.deepStrictEqual(chosenCameras(['a', 'b'], new Set(['x']), key), ['a', 'b']); // none of these: all
  assert.deepStrictEqual(rememberChoice(['a', 'b', 'c'], ['b'], new Set(['a', 'x'])), ['x', 'b']); // x is not listed now
  assert.deepStrictEqual(rememberChoice(['a', 'b'], ['a', 'b'], new Set(['a', 'x'])), ['x']); // all is no choice
});

test('layouts of the channel grid', () => {
  const { gridLayouts, gridShape, GRID_LAYOUTS } = mod.exports;
  const ids = (channels, narrow) => gridLayouts(channels, narrow).map(({ id }) => id).join(' ');
  assert.deepStrictEqual([ids(2, false), ids(4, false), ids(5, false), ids(5, true)], ['1 1x2 2x1 4', '1 1x2 2x1 4 1+3', '1 1x2 2x1 4 1+3 1+5 9', '1 1x2 2x1 4']);
  const shape = (id, tiles) => Object.values(gridShape(GRID_LAYOUTS.find((layout) => layout.id === id), tiles)).join('x');
  assert.deepStrictEqual([shape('9', 9), shape('9', 5), shape('9', 2), shape('4', 3), shape('4', 2), shape('1x2', 2), shape('2x1', 2), shape('2x1', 1)], ['3x3', '3x2', '2x1', '2x2', '2x1', '2x1', '1x2', '1x1']);
  assert.deepStrictEqual([shape('1+3', 4), shape('1+3', 2), shape('1+5', 6), shape('1+5', 1)], ['4x3', '4x3', '3x3', '1x1']);
});
