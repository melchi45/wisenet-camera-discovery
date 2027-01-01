'use strict';

// docs/window-ui/TC.md TC-149 (src/shared-v2/modules/pictureCheck.ts).

const test = require('node:test');
const assert = require('node:assert');
const path = require('path');
const esbuild = require('esbuild');

const { outputFiles } = esbuild.buildSync({
  entryPoints: [path.join(__dirname, '..', '..', 'src', 'shared-v2', 'modules', 'pictureCheck.ts')], bundle: true, write: false, format: 'cjs', target: 'es2020',
});
const mod = { exports: {} };
new Function('module', 'exports', outputFiles[0].text)(mod, mod.exports);
const { featuresOf, pictureProblems, referenceOf, readReferences, writeReferences } = mod.exports;

const [W, H] = [320, 180];
const randoms = (seed) => () => (seed = seed * 16807 % 2147483647) / 2147483647;
/** Boxes of different brightness on a wall wider than the picture. */
function scene({ shift = 0, gain = 1, add = 0, noise = 3, seed = 5, people = 0, street = 7 } = {}) {
  const random = randoms(street);
  const values = new Float32Array(W * H).fill(130);
  const box = (x, y, w, h, value) => { for (let j = Math.max(0, y); j < Math.min(H, y + h); j++) for (let i = Math.max(0, x); i < Math.min(W, x + w); i++) values[j * W + i] = value; };
  const whole = (n) => Math.floor(random() * n);
  for (let n = 0; n < 90; n++) box(whole(500) - 90 - Math.round(shift * W), whole(H), 5 + whole(50), 5 + whole(50), 40 + whole(180));
  const other = randoms(seed);
  for (let n = 0; n < people; n++) box(Math.floor(other() * W), Math.floor(other() * H), 12, 36, other() * 255);
  return { width: W, height: H, data: Uint8Array.from(values, (value) => Math.max(0, Math.min(255, value * gain + add + (other() + other() - 1) * 2 * noise))) };
}
function blurred(gray, size) {
  const data = gray.data.map((_, i) => {
    let [sum, count] = [0, 0];
    for (let y = Math.max(0, Math.floor(i / W) - size); y <= Math.min(H - 1, Math.floor(i / W) + size); y++) for (let x = Math.max(0, i % W - size); x <= Math.min(W - 1, i % W + size); x++) { sum += gray.data[y * W + x]; count++; }
    return sum / count;
  });
  return { ...gray, data };
}
const reference = referenceOf(featuresOf(scene()), 1);
const problems = (gray, before = null, good = reference) => pictureProblems(featuresOf(gray), good, before && featuresOf(before));

test('TC-149: a camera that is as it should be', () => {
  for (const options of [{ seed: 9 }, { gain: 0.3, seed: 9 }, { gain: 0.15, noise: 2, seed: 9 }, { gain: 1.3, seed: 9 }, { people: 8, seed: 9 }, { shift: 0.02, seed: 9 }]) {
    assert.deepStrictEqual(problems(scene(options), scene({ ...options, seed: 10 })), [], JSON.stringify(options));
  }
});

test('TC-149: each problem', () => {
  for (const shift of [0.08, 0.15, 0.4]) assert.deepStrictEqual(problems(scene({ shift, seed: 9 })), ['moved'], String(shift));
  assert.deepStrictEqual(problems(scene({ street: 99 })), ['moved']);
  assert.deepStrictEqual(problems(blurred(scene(), 2)), ['blurred']);
  assert.deepStrictEqual(problems(blurred(scene(), 6), null, null), ['blurred']); // a strong one without a reference too
  assert.deepStrictEqual(problems(scene({ gain: 0, add: 3 })), ['dark']);
  assert.deepStrictEqual(problems(scene({ gain: 0, add: 90 })), ['uniform']);
  const withTime = scene({ gain: 0, add: 3 });
  for (let y = 4; y < 12; y++) for (let x = 4; x < 90; x++) withTime.data[y * W + x] = (x + y) % 3 ? 0 : 255;
  assert.deepStrictEqual(problems(withTime, withTime), ['dark']);
  assert.deepStrictEqual(problems(scene(), scene()), ['frozen']);
  assert.deepStrictEqual(problems(scene({ shift: 0.2 }), scene({ shift: 0.2 })), ['frozen', 'moved']);
  // Without a reference nothing is said about the view; of another shape it is another view.
  assert.deepStrictEqual(problems(scene({ shift: 0.4 }), null, null), []);
  assert.deepStrictEqual(problems({ width: 180, height: 320, data: scene().data }), ['moved']);
});

test('TC-149: kept references', () => {
  const text = writeReferences(new Map([['M1', reference]]));
  assert.ok(text.length < 6000, String(text.length));
  assert.deepStrictEqual(readReferences(text).get('M1'), reference);
  for (const wrong of [null, '{', '[]', '{"M1":null}', '{"M1":{"width":80,"height":45,"sharpness":1,"at":1,"edges":"AAAA"}}', '{"M1":{"edges":"%"}}']) assert.strictEqual(readReferences(wrong).size, 0, wrong);
  const many = new Map(Array.from({ length: 600 }, (_, i) => [`M${i}`, { ...reference, at: i }]));
  const read = readReferences(writeReferences(many));
  assert.deepStrictEqual([read.size, read.has('M599'), read.has('M0')], [500, true, false]);
});
