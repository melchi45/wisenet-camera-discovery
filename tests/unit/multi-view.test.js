'use strict';

// SRS FR-2.18 (src/shared-v2/modules/multiView.ts).

const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const esbuild = require('esbuild');

const file = path.join(__dirname, '..', '..', 'src', 'shared-v2', 'modules', 'multiView.ts');
const { code } = esbuild.transformSync(fs.readFileSync(file, 'utf8'), { loader: 'ts', format: 'cjs', target: 'es2020' });
const mod = { exports: {} };
new Function('module', 'exports', 'require', code)(mod, mod.exports, require);
const { pickTileProfile, isLoginRefused, channelCount } = mod.exports;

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
