'use strict';

// docs/video-analysis/TC.md VA-1, VA-2 (src/shared-v2/modules/analysis/).

const test = require('node:test');
const assert = require('node:assert');
const path = require('node:path');
const esbuild = require('esbuild');

const load = (name) => {
  const { outputFiles } = esbuild.buildSync({
    entryPoints: [path.join(__dirname, '..', '..', 'src', 'shared-v2', 'modules', 'analysis', name)], bundle: true, write: false, format: 'cjs', target: 'es2020',
  });
  const mod = { exports: {} };
  new Function('module', 'exports', 'require', outputFiles[0].text)(mod, mod.exports, require);
  return mod.exports;
};
const { fitInput, toInput, toDetections, countByClass, INPUT_SIZE, CLASS_NAMES } = load('detections.ts');
const { parseSettings, waitAfter } = load('analysisSettings.ts');

const VALUES = 85;
const CELLS = (52 * 52 + 26 * 26 + 13 * 13);
/** Boxes in input pixels, each written at the grid cell of its center, stride 8. */
function output(...boxes) {
  const data = new Float32Array(CELLS * VALUES);
  boxes.forEach(({ x, y, width, height, coco, objectness = 1, score = 1, shift = 0 }) => {
    const [centerX, centerY] = [x + width / 2, y + height / 2];
    const [column, row] = [Math.floor(centerX / 8) + shift, Math.floor(centerY / 8)];
    const at = (row * 52 + column) * VALUES;
    data.set([centerX / 8 - column, centerY / 8 - row, Math.log(width / 8), Math.log(height / 8), objectness], at);
    data[at + 5 + coco] = score;
  });
  return data;
}
const near = (actual, expected) => assert.ok(Math.abs(actual - expected) < 1e-5, `${actual} ${expected}`);

test('VA-1: a picture keeps its shape in the input', () => {
  assert.deepStrictEqual(fitInput(1920, 1080), { width: 416, height: 234 });
  assert.deepStrictEqual(fitInput(1080, 1920), { width: 234, height: 416 });
  assert.deepStrictEqual(fitInput(5000, 1), { width: 416, height: 1 });
  const input = toInput(new Uint8ClampedArray([10, 20, 30, 255, 40, 50, 60, 255]), 2, 1);
  const plane = INPUT_SIZE * INPUT_SIZE;
  assert.strictEqual(input.length, 3 * plane);
  assert.deepStrictEqual([input[0], input[1], input[2]], [30, 60, 114]); // blue first, then grey
  assert.deepStrictEqual([input[plane], input[2 * plane]], [20, 10]);
  assert.strictEqual(input[INPUT_SIZE], 114);
});

test('VA-1: boxes are parts of the picture', () => {
  const [found, ...rest] = toDetections(output({ x: 104, y: 78, width: 52, height: 117, coco: 0, objectness: 0.9, score: 0.8 }), 416, 234, CLASS_NAMES, 0.5);
  assert.strictEqual(rest.length, 0);
  assert.strictEqual(found.className, 'person');
  near(found.confidence, 0.72);
  [[found.x, 0.25], [found.y, 78 / 234], [found.width, 0.125], [found.height, 0.5]].forEach(([a, b]) => near(a, b));
  // Cut at the edges, and nothing in the grey part.
  const [cut] = toDetections(output({ x: -20, y: 200, width: 60, height: 60, coco: 2 }), 416, 234, CLASS_NAMES, 0.5);
  assert.strictEqual(cut.x, 0);
  near(cut.y + cut.height, 1);
  assert.deepStrictEqual(toDetections(output({ x: 100, y: 300, width: 50, height: 50, coco: 0 }), 416, 234, CLASS_NAMES, 0.5), []);
});

test('VA-1: only wanted classes above the confidence, one box per object', () => {
  const person = { x: 100, y: 50, width: 40, height: 100, coco: 0 };
  assert.strictEqual(toDetections(output({ ...person, score: 0.45 }), 416, 234, CLASS_NAMES, 0.5).length, 0);
  assert.strictEqual(toDetections(output({ ...person, score: 0.45 }), 416, 234, CLASS_NAMES, 0.3).length, 1);
  assert.strictEqual(toDetections(output(person), 416, 234, ['car'], 0.3).length, 0);
  assert.strictEqual(toDetections(output({ ...person, coco: 60 }), 416, 234, CLASS_NAMES, 0.3).length, 0); // a table
  // The same person found twice, the better one stays; a person beside it too.
  const twice = toDetections(output({ ...person, score: 0.7 }, { ...person, x: 104, score: 0.9, shift: 1 }, { ...person, x: 200 }), 416, 234, CLASS_NAMES, 0.5);
  assert.deepStrictEqual(twice.map(({ confidence }) => Math.round(confidence * 10)), [10, 9]);
  // A van as a car and as a truck is one; a person in front of a car is not.
  const van = { x: 100, y: 50, width: 100, height: 60, coco: 2 };
  assert.deepStrictEqual(countByClass(toDetections(output({ ...van, score: 0.8 }, { ...van, coco: 7, score: 0.6, shift: 1 }), 416, 234, CLASS_NAMES, 0.5)), [['car', 1]]);
  assert.deepStrictEqual(countByClass(toDetections(output(van, { ...person, x: 130, y: 50, height: 60, shift: 1 }), 416, 234, CLASS_NAMES, 0.5)), [['person', 1], ['car', 1]]);
  assert.deepStrictEqual(toDetections(new Float32Array(CELLS * VALUES).fill(NaN), 416, 234, CLASS_NAMES, 0.5), []);
});

test('VA-2: settings and pace', () => {
  const defaults = parseSettings(null);
  assert.deepStrictEqual(defaults, { classes: ['person', 'bicycle', 'car', 'motorcycle', 'bus', 'truck'], minConfidence: 0.5, boxes: true });
  for (const damaged of ['{', '5', '[]', '{"classes":"person","minConfidence":2,"boxes":"no"}']) assert.deepStrictEqual(parseSettings(damaged), defaults, damaged);
  assert.deepStrictEqual(parseSettings('{"classes":["dog","tiger"],"minConfidence":0.7,"boxes":false}'), { classes: ['dog'], minConfidence: 0.7, boxes: false });
  assert.deepStrictEqual(parseSettings('{"classes":[]}').classes, []);
  assert.strictEqual(waitAfter(50), 150); // 5 a second
  assert.strictEqual(waitAfter(400), 400); // half of the time
});
