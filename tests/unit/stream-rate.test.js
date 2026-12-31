'use strict';

// SRS FR-2.22, TC-140 (src/shared-v2/modules/streamRate.ts).

const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const esbuild = require('esbuild');

const file = path.join(__dirname, '..', '..', 'src', 'shared-v2', 'modules', 'streamRate.ts');
const mod = { exports: {} };
new Function('module', 'exports', esbuild.transformSync(fs.readFileSync(file, 'utf8'), { loader: 'ts', format: 'cjs', target: 'es2020' }).code)(mod, mod.exports);
const { rateText, StreamRate } = mod.exports;

test('TC-140: the mean of the last ten seconds, of received data only', () => {
  const rate = new StreamRate();
  assert.strictEqual(rate.value, null);
  assert.strictEqual(rate.add({ type: 'fps', fps: 25 }), false);
  assert.strictEqual(rate.add({ type: 'recv' }), false);
  assert.strictEqual(rate.add(undefined), false);
  [9e6, ...Array(9).fill(1e6)].forEach((bits) => assert.strictEqual(rate.add({ type: 'recv', bits }), true));
  assert.strictEqual(rate.value, 1.8e6);
  rate.add({ type: 'recv', bits: 0 }); // the large one is gone
  assert.strictEqual(rate.value, 0.9e6);
  rate.reset();
  assert.strictEqual(rate.value, null);
});

test('TC-140: texts', () => {
  assert.deepStrictEqual([null, 0, 499, 85400, 999499, 999500, 4.04e6, 123.45e6].map(rateText), ['', '0 kbps', '0 kbps', '85 kbps', '999 kbps', '1.0 Mbps', '4.0 Mbps', '123.5 Mbps']);
});
