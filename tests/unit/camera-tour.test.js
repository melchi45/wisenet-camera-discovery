'use strict';

// SRS FR-2.17 (src/shared-v2/modules/cameraTour.ts).

const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const esbuild = require('esbuild');

const file = path.join(__dirname, '..', '..', 'src', 'shared-v2', 'modules', 'cameraTour.ts');
const { code } = esbuild.transformSync(fs.readFileSync(file, 'utf8'), { loader: 'ts', format: 'cjs', target: 'es2020' });
const mod = { exports: {} };
new Function('module', 'exports', 'require', code)(mod, mod.exports, require);
const { CameraTour } = mod.exports;

function setup(devices, seconds = 10) {
  const world = { time: 0, playing: false, asked: [] };
  const tour = new CameraTour({
    connect: (device) => { world.asked.push(device); world.playing = false; },
    isPlaying: () => world.playing,
    onChange: () => {},
  }, () => world.time);
  /** Lets time pass as the page does, in ticks. */
  const pass = (ms) => { for (let i = 0; i < ms; i += 250) { world.time += 250; tour.tick(); } };
  tour.start(devices, seconds * 1000);
  return { world, tour, pass };
}

test('each camera gets its time from its first picture, and the round starts again', () => {
  const { world, tour, pass } = setup(['A', 'B']);
  pass(4000); // connecting
  assert.deepStrictEqual(world.asked, ['A']);
  world.playing = true;
  pass(9750);
  assert.deepStrictEqual(world.asked, ['A']);
  pass(750);
  assert.deepStrictEqual(world.asked, ['A', 'B']);
  assert.strictEqual(tour.position, 2);
  world.playing = true;
  pass(10500);
  assert.deepStrictEqual(world.asked, ['A', 'B', 'A']);
});

test('a camera that refuses the login is asked once', () => {
  const { world, tour, pass } = setup(['A', 'B']);
  tour.onFailure(401);
  assert.deepStrictEqual(world.asked, ['A']); // the reason can be read first
  pass(3000);
  for (let round = 0; round < 3; round++) { world.playing = true; pass(12000); }
  assert.deepStrictEqual(world.asked, ['A', 'B']); // and B, the only one left, just stays on
  assert.strictEqual(tour.refusedCount, 1);
});

test('the tour ends when every camera refused, or when the password is missing', () => {
  const all = setup(['A', 'B']);
  all.tour.onFailure(401);
  all.pass(3000);
  all.tour.onFailure(490);
  all.pass(3000);
  assert.strictEqual(all.tour.running, false);
  assert.deepStrictEqual(all.world.asked, ['A', 'B']);
  assert.strictEqual(all.tour.refusedCount, 2);

  const missing = setup(['A', 'B']);
  missing.tour.onFailure(NaN);
  assert.strictEqual(missing.tour.running, false);
  assert.deepStrictEqual(missing.world.asked, ['A']);
});

test('an unreachable or silent camera is passed over and tried again in the next round', () => {
  const { world, tour, pass } = setup(['A', 'B']);
  tour.onFailure(0);
  pass(3000);
  assert.deepStrictEqual(world.asked, ['A', 'B']);
  pass(20000); // B connects but shows no picture
  assert.deepStrictEqual(world.asked, ['A', 'B', 'A']);
  assert.strictEqual(tour.refusedCount, 0);
});

test('nothing happens after Stop', () => {
  const { world, tour, pass } = setup(['A', 'B']);
  world.playing = true;
  pass(1000);
  tour.stop();
  pass(60000);
  tour.onFailure(0);
  assert.deepStrictEqual(world.asked, ['A']);
  assert.strictEqual(tour.running, false);
});
