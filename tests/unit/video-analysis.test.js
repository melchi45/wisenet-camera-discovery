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
const { fitInput, toInput, toDetections, partsOf, mergeParts, countByClass, INPUT_SIZE, CLASS_NAMES } = load('detections.ts');
const { parseSettings, waitAfter, gridFor, runsOf } = load('analysisSettings.ts');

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
  assert.deepStrictEqual(defaults, { classes: ['person', 'bicycle', 'car', 'motorcycle', 'bus', 'truck'], minConfidence: 0.5, boxes: true, model: 'nano', device: 'auto', detail: 'auto', people: false, keepDays: 0, unusual: false });
  for (const damaged of ['{', '5', '[]', '{"classes":"person","minConfidence":2,"boxes":"no"}']) assert.deepStrictEqual(parseSettings(damaged), defaults, damaged);
  assert.deepStrictEqual(parseSettings('{"classes":["dog","tiger"],"minConfidence":0.7,"boxes":false}'), { classes: ['dog'], minConfidence: 0.7, boxes: false, model: 'nano', device: 'auto', detail: 'auto', people: false, keepDays: 0, unusual: false });
  assert.deepStrictEqual(parseSettings('{"classes":[]}').classes, []);
  assert.strictEqual(waitAfter(50), 150); // 5 a second
  assert.strictEqual(waitAfter(400), 400); // half of the time
});

const { Tracker, seenIn } = load('tracker.ts');
const { brightnessOf, StillParts } = load('stillParts.ts');
const rules = load('rules.ts');

const ZONE = [{ x: 0.4, y: 0.4 }, { x: 0.8, y: 0.4 }, { x: 0.8, y: 0.9 }, { x: 0.4, y: 0.9 }];
const box = (footX, footY, className = 'person') => ({ className, confidence: 0.9, x: footX - 0.05, y: footY - 0.3, width: 0.1, height: 0.3 });
const rule = (kind, values = {}) => ({ id: kind, name: kind, kind, object: 'any', limit: 1, points: ZONE, ...values });
/** `boxesAt(i)`: the boxes of picture i, 5 a second. Returns [kind, second] of each event. */
function play(list, count, boxesAt, chosen = ['person', 'car']) {
  const tracker = new Tracker();
  const watch = new rules.RuleWatch(list);
  return Array.from({ length: count }, (_, i) => watch.update(tracker.update(boxesAt(i), 100 + i / 5), 100 + i / 5, chosen).map((event) => [event.rule.kind, i / 5])).flat();
}

test('VA-5: an object keeps its id', () => {
  const tracker = new Tracker();
  const ids = (detections, time) => tracker.update(detections, time).filter(({ isSeen }) => isSeen).map(({ id }) => id).sort();
  assert.deepStrictEqual(ids([box(0.2, 0.5), box(0.6, 0.5)], 0), [1, 2]);
  assert.deepStrictEqual(ids([box(0.63, 0.5), box(0.22, 0.5)], 0.2), [1, 2]);
  assert.deepStrictEqual(ids([box(0.24, 0.5)], 0.4), [1]); // 2 is hidden
  assert.deepStrictEqual(ids([box(0.26, 0.5), box(0.68, 0.5)], 1.4), [1, 2]);
  assert.deepStrictEqual(ids([box(0.28, 0.5, 'car')], 1.6), [3]); // a car is no person
  assert.deepStrictEqual(ids([box(0.3, 0.5, 'truck')], 1.8), [3]); // but maybe a truck
  assert.deepStrictEqual(ids([box(0.28, 0.5)], 9), [4]); // too long ago
});

test('VA-6: enters a zone, once', () => {
  const walk = (i) => [box(Math.min(0.6, 0.1 + i * 0.02), 0.7)];
  assert.deepStrictEqual(play([rule('enter')], 100, walk).map(([kind]) => kind), ['enter']);
  // There from the start: did not enter. Seen first inside later on: did.
  assert.deepStrictEqual(play([rule('enter')], 50, () => [box(0.6, 0.7)]), []);
  assert.strictEqual(play([rule('enter')], 50, (i) => (i < 20 ? [] : [box(0.6, 0.7)])).length, 1);
  // The feet count: a head that only looks into the zone does not.
  assert.deepStrictEqual(play([rule('enter')], 50, (i) => (i < 20 ? [] : [box(0.6, 0.95)])), []);
  // One wrong box; an object at the edge; another class; the class of the rule only.
  assert.deepStrictEqual(play([rule('enter')], 50, (i) => (i === 20 ? [box(0.6, 0.7)] : [])), []);
  assert.strictEqual(play([rule('enter')], 45, (i) => [box(i % 4 < 2 ? 0.39 : 0.41, 0.7)]).length, 0 + 1);
  assert.deepStrictEqual(play([rule('enter', { object: 'vehicle' })], 100, walk), []);
  assert.deepStrictEqual(play([rule('enter')], 100, walk, ['car']), []);
  assert.strictEqual(play([rule('enter', { object: 'person' })], 100, walk, ['car']).length, 1);
});

test('VA-6: stays, and too many', () => {
  const [[, second], ...more] = play([rule('stay', { limit: 5 })], 200, (i) => (i < 20 ? [] : [box(0.6, 0.7)]));
  assert.ok(second >= 9 && second < 9.5 && more.length === 0, String(second));
  assert.deepStrictEqual(play([rule('stay', { limit: 5 })], 40, (i) => (i < 20 ? [] : [box(0.6, 0.7)])), []);
  const two = [box(0.5, 0.7), box(0.7, 0.7)];
  assert.strictEqual(play([rule('count', { limit: 1 })], 60, (i) => (i < 10 ? two.slice(1) : two)).length, 1);
  assert.deepStrictEqual(play([rule('count', { limit: 2 })], 60, () => two), []);
  assert.deepStrictEqual(play([rule('count', { limit: 1 })], 60, (i) => (i % 10 < 3 ? two : two.slice(1))).length <= 1, true);
});

test('VA-6: crosses a line, with its direction', () => {
  const line = { points: [{ x: 0.5, y: 0.2 }, { x: 0.5, y: 0.8 }] }; // from top to bottom: the arrow points left
  const right = (i) => [box(0.3 + i * 0.02, 0.6)];
  const left = (i) => [box(0.7 - i * 0.02, 0.6)];
  const kinds = [rule('cross', line), rule('crossWith', line), rule('crossAgainst', line)];
  assert.deepStrictEqual(play(kinds, 20, right).map(([kind]) => kind), ['cross', 'crossAgainst']);
  assert.deepStrictEqual(play(kinds, 20, left).map(([kind]) => kind), ['cross', 'crossWith']);
  assert.deepStrictEqual(play(kinds, 20, (i) => [box(0.3 + i * 0.02, 0.95)]), []); // below its end
});

test('VA-7: points and stored rules', () => {
  assert.deepStrictEqual(rules.parsePoints(' 10,20 50.5,20  50,80 ', false), [{ x: 0.1, y: 0.2 }, { x: 0.505, y: 0.2 }, { x: 0.5, y: 0.8 }]);
  assert.strictEqual(rules.formatPoints(rules.parsePoints('10,20 50.5,20 50,80', false)), '10,20 50.5,20 50,80');
  for (const [text, line] of [['', false], ['10,20 30,40', false], ['10,20 30,40 5,5', true], ['10,20 101,40', true], ['10 20', true], ['a,b c,d', true]]) assert.strictEqual(rules.parsePoints(text, line), null, text);
  assert.strictEqual(rules.parsePoints(Array(13).fill('1,1').join(' '), false), null);
  const good = rule('stay', { limit: 7, name: 'Gate' });
  assert.deepStrictEqual(rules.parseRules(JSON.stringify({ 'cam/1': [good, { ...good, kind: 'fly' }, { ...good, points: [] }, null, { ...good, object: 'tiger' }], bad: 5 })), { 'cam/1': [good] });
  for (const damaged of [null, '{', '[]', '5']) assert.deepStrictEqual(rules.parseRules(damaged), {});
  assert.deepStrictEqual([rules.clampLimit('stay', 0), rules.clampLimit('count', 0), rules.clampLimit('stay', 'x'), rules.clampLimit('stay', 1e9)], [1, 0, 1, 3600]);
  assert.deepStrictEqual(rules.classesToFind(['dog'], [rule('enter', { object: 'vehicle' })]), ['car', 'motorcycle', 'bus', 'truck', 'dog'].sort((a, b) => CLASS_NAMES.indexOf(a) - CLASS_NAMES.indexOf(b)));
});

test('VA-10: parts cover the picture, and a box is told once', () => {
  assert.deepStrictEqual(partsOf(1, 1), []);
  const parts = partsOf(3, 2);
  assert.strictEqual(parts.length, 6);
  near(parts[2].x + parts[2].width, 1);
  near(parts[5].y + parts[5].height, 1);
  assert.ok(parts[0].x + parts[0].width > parts[1].x); // they share a strip
  const box = (x, y, width, height, className = 'person', confidence = 0.9) => ({ className, confidence, x, y, width, height });
  const [left, right] = partsOf(2, 2);
  /** A box of the picture as a part has it. */
  const within = (part, { x, y, width, height, ...rest }) => ({ ...rest, x: (x - part.x) / part.width, y: (y - part.y) / part.height, width: width / part.width, height: height / part.height });

  const small = box(0.48, 0.1, 0.02, 0.05); // in the strip: both parts have it
  let merged = mergeParts([], [{ part: left, found: [within(left, small)] }, { part: right, found: [within(right, { ...small, confidence: 0.8 })] }]);
  assert.strictEqual(merged.length, 1);
  near(merged[0].x, 0.48);
  near(merged[0].height, 0.05);
  // Cut by the border of a part: only the whole one counts.
  const bus = box(0.3, 0.1, 0.6, 0.3, 'bus', 0.6);
  merged = mergeParts([bus], [{ part: left, found: [{ ...box(0.6, 0.2, 0.4, 0.5, 'bus', 0.95) }] }]);
  assert.deepStrictEqual(merged, [bus]);
  // At the border of the picture nothing is cut.
  assert.strictEqual(mergeParts([], [{ part: left, found: [box(0, 0.2, 0.1, 0.2)] }]).length, 1);
  // A piece of the same object goes, another object in front stays.
  assert.strictEqual(mergeParts([box(0.1, 0.1, 0.2, 0.2, 'car')], [{ part: left, found: [within(left, box(0.12, 0.12, 0.08, 0.08, 'truck', 0.7))] }]).length, 1);
  assert.strictEqual(mergeParts([box(0.1, 0.1, 0.2, 0.2, 'car')], [{ part: left, found: [within(left, box(0.12, 0.12, 0.08, 0.08, 'person', 0.7))] }]).length, 2);
});

test('VA-11: in how many parts, and which settings', () => {
  const grid = (...given) => { const { columns, rows } = gridFor(...given); return `${columns}x${rows}`; };
  assert.strictEqual(grid('auto', 1920, 1080, 0), '1x1'); // not measured yet
  assert.strictEqual(grid('auto', 1920, 1080, 10), '3x2');
  assert.strictEqual(grid('auto', 1080, 1920, 10), '2x3');
  assert.strictEqual(grid('auto', 1920, 1080, 38), '2x2');
  assert.strictEqual(grid('auto', 1920, 1080, 90), '1x1');
  assert.strictEqual(grid('auto', 1920, 1080, 10, 4), '2x2'); // four cameras share
  assert.strictEqual(grid('auto', 1920, 1080, 45, 1, { columns: 2, rows: 2 }), '2x2'); // does not change all the time
  assert.strictEqual(grid('auto', 640, 360, 1), '2x2');
  assert.strictEqual(grid('auto', 480, 270, 1), '1x1'); // hardly made smaller
  assert.strictEqual(grid('auto', 1280, 720, 1, 1, undefined, 640), '2x2');
  assert.strictEqual(grid('whole', 3840, 2160, 1), '1x1');
  assert.strictEqual(grid('3x2', 640, 360, 500), '3x2');
  assert.deepStrictEqual([[1, 1], [2, 2], [3, 2]].map(([columns, rows]) => runsOf({ columns, rows })), [1, 5, 7]);
  assert.strictEqual(waitAfter(10, true), 90);
  const { model, device, detail } = parseSettings('{"model":"x","device":"cuda","detail":"3x2"}');
  assert.deepStrictEqual([model, device, detail], ['nano', 'auto', '3x2']);
});

test('VA-13: what stands still is not looked at again', () => {
  const [width, height] = [416, 234];
  /** Grey with a noise of a few steps, and a person of 10x24 pixels at `x`. */
  const picture = (x, noise = 3, base = 100) => {
    const rgba = new Uint8ClampedArray(width * height * 4);
    for (let i = 0; i < width * height; i++) {
      const isPerson = x !== null && i % width >= x && i % width < x + 10 && Math.floor(i / width) >= 100 && Math.floor(i / width) < 124;
      rgba.fill(isPerson ? base + 45 : base + ((i * 7919) % (2 * noise + 1)) - noise, i * 4, i * 4 + 3);
    }
    return brightnessOf(rgba, width, height);
  };
  assert.strictEqual(picture(null).length, 52 * 30);
  const still = new StillParts();
  still.use('a');
  assert.strictEqual(still.resultOf(0, picture(200), 0), null);
  still.keep(0, picture(200), 0, 'found');
  assert.strictEqual(still.resultOf(0, picture(200, 5), 1000), 'found'); // only noise
  assert.strictEqual(still.resultOf(1, picture(200), 1000), null); // another part
  assert.strictEqual(still.resultOf(0, picture(205), 1000), null); // half a step
  assert.strictEqual(still.resultOf(0, picture(null), 1000), null); // gone
  assert.strictEqual(still.resultOf(0, picture(200), 6000), null); // looked at again from time to time
  // A slow change adds up, as it is compared with what the model saw.
  assert.strictEqual(still.resultOf(0, picture(200, 3, 104), 1000), 'found');
  assert.strictEqual(still.resultOf(0, picture(200, 3, 109), 1000), null);
  still.use('a');
  assert.strictEqual(still.resultOf(0, picture(200), 1000), 'found');
  still.use('b'); // other classes, another size
  assert.strictEqual(still.resultOf(0, picture(200), 1000), null);
});

test('VA-14: a weak box goes on with a known object, and begins none', () => {
  const tracker = new Tracker();
  const at = (footX, confidence = 0.9) => ({ ...box(footX, 0.8), confidence });
  assert.deepStrictEqual(seenIn(tracker.update([], 0, 3, [at(0.5, 0.35)])), []); // none begins
  tracker.update([at(0.5)], 0.2, 3);
  const [{ id }] = tracker.update([at(0.51)], 0.4, 3);
  for (let i = 0; i < 30; i++) { // longer than an object is kept without a box
    const tracks = tracker.update([], 0.6 + i / 5, 3, [at(0.51 + i / 1000, 0.35)]);
    assert.deepStrictEqual(tracks.map((track) => [track.id, track.isSeen]), [[id, true]]);
  }
  // Not one far away, and not a second box of someone who was found.
  assert.deepStrictEqual(seenIn(tracker.update([], 7, 3, [at(0.9, 0.35)])), []);
  const two = new Tracker();
  two.update([at(0.5), at(0.56)], 0);
  two.update([at(0.5), at(0.56)], 0.2);
  assert.strictEqual(seenIn(two.update([at(0.5)], 0.4, 3, [at(0.505, 0.35)])).length, 1);
  assert.strictEqual(seenIn(two.update([at(0.5)], 0.6, 3, [at(0.56, 0.35)])).length, 2); // half behind another
});

test('VA-15: who can be compared, and who looks alike on another camera', () => {
  const { People, comparable, KEPT_MS } = load('people.ts');
  const track = (x, y, width, height, more = {}) => ({ id: 0, isSeen: true, isSure: true, detection: { className: 'person', confidence: 0.9, x, y, width, height }, ...more });
  const good = track(0.2, 0.2, 0.05, 0.3);
  const left = [good,
    track(0.4, 0.2, 0.05, 0.05), // 54 pixels high
    track(0, 0.2, 0.05, 0.3), track(0.6, 0.71, 0.05, 0.29), // cut by the border
    track(0.7, 0.2, 0.3, 0.3), // wider than high
    track(0.5, 0.2, 0.05, 0.3, { isSeen: false }), track(0.5, 0.6, 0.05, 0.3, { isSure: false })];
  assert.deepStrictEqual(comparable(left, 1920, 1080), [good]);
  const behind = track(0.22, 0.25, 0.05, 0.3);
  assert.deepStrictEqual(comparable([good, behind], 1920, 1080), []);
  assert.deepStrictEqual(comparable([good, { ...behind, detection: { ...behind.detection, className: 'car' } }], 1920, 1080), [good]);

  const people = new People();
  const at = new Date(0);
  const add = (who, camera, vector, now = 0, area = 1) => people.add(who, { camera, name: camera, at }, Float32Array.from(vector), `picture ${area}`, area, now);
  const [red, redToo, blue, sameCamera] = [track(0, 0, 0.1, 0.3), track(0, 0, 0.1, 0.3), track(0, 0, 0.1, 0.3), track(0, 0, 0.1, 0.3)];
  add(red, 'a/1', [1, 0, 0]);
  add(redToo, 'b/1', [0.8, 0.6, 0]);
  add(blue, 'b/1', [0, 0, 1]);
  add(sameCamera, 'a/1', [1, 0, 0]);
  const similar = people.similar(1);
  assert.deepStrictEqual(similar.map(({ seen }) => seen.id), [2]); // not on its own camera, and not who is different
  near(similar[0].likeness, 0.8);
  // More pictures of one person count together, and the largest is shown.
  add(redToo, 'b/1', [0.8, -0.6, 0], 0, 5);
  near(people.similar(1)[0].likeness, 1);
  const [known] = people.list().filter(({ id }) => id === 2);
  assert.deepStrictEqual([known.pictures, known.picture], [2, 'picture 5']);

  // Whose picture is next: who has the fewest; not one just asked for; five are enough.
  const fresh = track(0, 0, 0.1, 0.2);
  assert.strictEqual(people.next([red, redToo, fresh], 0), fresh);
  people.ask(fresh, 0);
  assert.strictEqual(people.next([red, redToo, fresh], 500), red);
  assert.strictEqual(people.next([fresh], 1000), fresh);
  for (let i = 0; i < 4; i++) add(red, 'a/1', [1, 0, 0]);
  assert.strictEqual(people.next([red], 9e9), null);

  // An hour after someone was last seen nothing is left.
  people.stay([red], new Date(5000), 5000);
  people.forgetOld(KEPT_MS);
  assert.deepStrictEqual(people.list().map(({ id, last }) => [id, last.getTime()]), [[1, 5000]]);
  people.forgetOld(KEPT_MS + 5000);
  assert.deepStrictEqual(people.list(), []);
  add(red, 'a/1', [1, 0, 0]);
  people.forgetAll();
  assert.strictEqual(people.list().length, 0);
});

// ---- When something was seen (FR-11) ----
test('VA-17: one entry for each visit', () => {
  const { SeenLog } = load('seenLog.ts');
  const log = new SeenLog();
  const T0 = new Date(2027, 0, 1, 14, 0).getTime();
  const saved = new Map();
  const note = (camera, names, second) => log.note(camera, names, T0 + second * 1000).forEach((entry) => saved.set(entry.id, entry));
  const list = () => [...saved.values()].map(({ camera, className, from, to, most, rules }) => [camera, className, (from - T0) / 1000, (to - T0) / 1000, most, rules.join()]);
  note('a/1', ['person'], 0);
  assert.strictEqual(saved.size, 0); // once can be a mistake
  note('a/1', ['person', 'car', 'person'], 1);
  assert.deepStrictEqual(list(), [['a/1', 'person', 0, 1, 2, '']]);
  log.rule('a/1', 'person', 'Gate');
  log.rule('a/1', 'person', 'Gate');
  log.rule('a/1', 'dog', 'Gate');
  for (let second = 2; second < 30; second++) note('a/1', second === 5 ? [] : ['person'], second);
  note('b/1', [], 40); // another camera's turn
  assert.deepStrictEqual(list(), [['a/1', 'person', 0, 21, 2, 'Gate']]); // every 10 s
  note('b/1', [], 60);
  assert.deepStrictEqual(list(), [['a/1', 'person', 0, 29, 2, 'Gate']]); // and at its end; the car was seen once only
  note('a/1', ['person'], 61);
  note('a/1', ['person'], 62);
  note('a/1', ['person'], 63);
  log.flush(T0 + 64000).forEach((entry) => saved.set(entry.id, entry));
  assert.deepStrictEqual(list()[1], ['a/1', 'person', 61, 63, 1, '']);
  assert.deepStrictEqual(log.flush(T0 + 65000), []);
});

test('VA-17: searching by camera, class and time of day', () => {
  const { searched } = load('seenLog.ts');
  const at = (day, hour, minute) => new Date(2027, 0, day, hour, minute).getTime();
  const entry = (id, from, to, more = {}) => ({ id, camera: 'a/1', className: 'person', from, to, most: 1, rules: [], ...more });
  const list = [entry('noon', at(1, 12, 0), at(1, 12, 5)), entry('evening', at(1, 17, 50), at(1, 18, 10)), entry('night', at(1, 23, 50), at(2, 0, 30)), entry('car', at(2, 9, 0), at(2, 9, 1), { className: 'car', camera: 'b/2' })];
  const find = (search) => searched(list, { camera: '', className: '', after: '', before: '', ...search }).map(({ id }) => id);
  assert.deepStrictEqual(find({}), ['car', 'night', 'evening', 'noon']);
  assert.deepStrictEqual(find({ camera: 'a/1', className: 'person', after: '12:00', before: '18:00' }), ['evening', 'noon']);
  assert.deepStrictEqual(find({ after: '18:00', before: '18:30' }), ['evening']); // it was still there
  assert.deepStrictEqual(find({ after: '22:00', before: '06:00' }), ['night']);
  assert.deepStrictEqual(find({ after: '00:10', before: '00:20' }), ['night']);
  assert.deepStrictEqual(find({ after: '18:10', before: '' }), ['night', 'evening']);
  assert.deepStrictEqual(find({ camera: 'c/1' }), []);
});

test('VA-17: the recording of that moment', () => {
  const { sorted, recordingAt } = load('../recording/recordedFiles.ts');
  const at = (hour, minute, second = 0) => new Date(2027, 0, 1, hour, minute, second).getTime();
  const file = (id, time, changed, isMade = true) => ({ id, name: `10.0.0.1_ch1_20270101-${time}.mp4`, folder: '/r', isFolder: false, size: 1, changed, hasEvidence: false, isMade });
  const list = sorted([file('1', '100000', at(10, 10)), file('2', '101000', at(10, 15)), file('part', '100500', at(18, 0), false)]);
  const find = (...time) => { const found = recordingAt(list, '10.0.0.1/1', at(...time)); return found && [found.recording.id, found.second]; };
  assert.deepStrictEqual(find(10, 6, 30), ['1', 390]); // not the part that was cut out later
  assert.deepStrictEqual(find(10, 10), ['2', 0]);
  assert.strictEqual(find(9, 59), null);
  assert.deepStrictEqual(find(12, 0), ['part', 6900]); // the dialog sees that it is shorter
  assert.strictEqual(recordingAt(list, '10.0.0.2/1', at(10, 6)), null);
});

const { CountLog, hourOf, isWeekend, judge, UsualTimes } = load('usual.ts');
const object = (className, isSure = true) => ({ isSure, detection: { className } });

test('VA-20: each object counts once, in the hour that was watched', () => {
  const start = new Date(2027, 0, 4, 9, 59, 0).getTime();
  const log = new CountLog('a');
  const [person, car, wrong] = [object('person'), object('car'), object('person', false)];
  const look = (seconds, tracks, classes = ['person', 'car']) => log.note('c/1', tracks, classes, start + seconds * 1000);
  look(0, [person, wrong]);
  look(1, [person, car, object('bicycle')]);
  look(31, [person, car]); // nobody looked for 30 s
  look(32, [person, car]);
  const { written } = look(42, [person, car]); // written every 10 s
  assert.deepStrictEqual(written.map(({ group, from, watched, count }) => [group, from, watched, count]), [['person', hourOf(start), 12000, 1], ['vehicle', hourOf(start), 12000, 1]]);
  assert.deepStrictEqual(look(43, [person]).written, []);
  const next = look(61, [person, object('person')]);
  assert.deepStrictEqual(next.ended.map(({ group, count }) => [group, count]), [['person', 1], ['vehicle', 1]]);
  assert.deepStrictEqual(log.now('c/1').map(({ group, from, count }) => [group, from, count]), [['person', start + 60000, 1], ['vehicle', start + 60000, 0]]);
  // What is not looked for was not watched.
  const other = new CountLog('b');
  other.note('c/1', [car], ['person'], start);
  assert.deepStrictEqual(other.all().map(({ group, count }) => [group, count]), [['person', 0]]);
});

/** Eight weeks: 10 people at 8 on working days, one in between, nobody at night. */
function weeks(change = () => undefined) {
  const tallies = [];
  for (let day = 0; day < 56; day++) {
    for (let hour = 0; hour < 24; hour++) {
      const from = new Date(2027, 0, 4 + day, hour).getTime(); // a Monday
      const usual = hour < 6 ? 0 : isWeekend(from) ? 1 : hour === 8 ? 10 : 2;
      tallies.push({ id: String(from), camera: 'c/1', group: 'person', from, watched: 3600000, count: usual, ...change(day, hour) });
    }
  }
  return tallies;
}

test('VA-20: what is usual, by kind of day, and from how many days', () => {
  const times = new UsualTimes(weeks());
  assert.ok(Math.abs(times.at('c/1', 'person', false, 8).rate - 8.1) < 0.5); // the hours beside it count a little
  assert.strictEqual(times.at('c/1', 'person', false, 8).days, 40);
  assert.ok(Math.abs(times.at('c/1', 'person', true, 8).rate - 1) < 0.1);
  assert.ok(times.at('c/1', 'person', false, 3).rate < 0.02);
  assert.deepStrictEqual([times.at('c/1', 'vehicle', false, 8), times.at('c/2', 'person', false, 8)], [null, null]);
  const few = new UsualTimes(weeks().slice(0, 4 * 24));
  assert.strictEqual(few.at('c/1', 'person', false, 8).days, 4);
  assert.strictEqual(few.at('c/1', 'person', false, 8, new Date(2027, 0, 4, 8).getTime()), null); // without itself only 3
  assert.strictEqual(new UsualTimes(weeks(() => ({ watched: 600000 }))).at('c/1', 'person', false, 8), null);
});

test('VA-20: what is unusual', () => {
  assert.deepStrictEqual([judge(10, 10, 1, true), judge(18, 10, 1, true), judge(40, 10, 1, true), judge(0, 20, 1, true), judge(0, 2, 1, true)], [null, null, 'more', 'fewer', null]);
  assert.deepStrictEqual([judge(0, 20, 0.5, false), judge(0, 20, 0.2, true)], [null, null]); // not over, or hardly watched
  assert.deepStrictEqual([judge(1, 0.01, 0.1, false), judge(1, 0.14, 1, false), judge(1, 0.5, 1, false), judge(0, 0.01, 1, true)], ['more', null, null, null]);
  const last = new Date(2027, 0, 4 + 56).getTime();
  const times = new UsualTimes(weeks((day, hour) => (day === 53 && hour === 3 ? { count: 1 } : day === 52 && hour === 8 ? { count: 60 } : undefined)));
  const found = times.unusual('c/1', last - 7 * 86400000, last);
  assert.deepStrictEqual(found.map(({ hour, verdict }) => [new Date(hour.from).getDate(), new Date(hour.from).getHours(), hour.count, verdict]), [[26, 3, 1, 'more'], [25, 8, 60, 'more']]);
  assert.deepStrictEqual(times.unusual('c/1', last - 7 * 86400000, new Date(2027, 1, 25, 8).getTime()), []);
});
