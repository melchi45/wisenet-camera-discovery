'use strict';

// docs/window-ui/TC.md TC-157 (src/shared-v2/modules/pixelDensity.ts).

const test = require('node:test');
const assert = require('node:assert');
const path = require('path');
const esbuild = require('esbuild');

const { outputFiles } = esbuild.buildSync({
  entryPoints: [path.join(__dirname, '..', '..', 'src', 'shared-v2', 'modules', 'pixelDensity.ts')], bundle: true, write: false, format: 'cjs', target: 'es2020',
});
const mod = { exports: {} };
new Function('module', 'exports', outputFiles[0].text)(mod, mod.exports);
const { DENSITY_LEVELS, parseLength, pixelDensity } = mod.exports;

test('TC-157: pixels per meter, along and across the picture', () => {
  const at = (x, y) => ({ x, y });
  assert.equal(pixelDensity(at(0.25, 0.5), at(0.5, 0.5), 1920, 1080, 2), 240);
  assert.equal(pixelDensity(at(0.5, 0.75), at(0.5, 0.25), 1920, 1080, 1.8), 300);
  assert.equal(pixelDensity(at(0, 0), at(300 / 1920, 400 / 1080), 1920, 1080, 1), 500);
  assert.equal(pixelDensity(at(0.5, 0.5), at(0.505, 0.5), 1920, 1080, 1), null);
});

test('TC-157: lengths as people write them', () => {
  assert.equal(parseLength('0.9'), 0.9);
  assert.equal(parseLength(' 1,75 '), 1.75);
  for (const text of ['', '0', '-1', '1.2.3', '1e3', 'two', '51', '0.01', '1,5 m']) assert.equal(parseLength(text), null, text);
});

test('TC-157: the levels go up', () => {
  const needed = DENSITY_LEVELS.map((level) => level.needed);
  assert.deepEqual(needed, [...needed].sort((a, b) => a - b));
});
