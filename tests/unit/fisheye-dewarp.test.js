'use strict';

// SRS FR-6.14 (docs/window-ui/SRS.md) -- fisheye dewarp: the DOM-free pieces of
// src/shared-v2/modules/fisheyeLens.ts (lens detection/lookup, image circle
// detection). The dewarp view math lives in the player package
// (@melchi45/rtsp-over-websocket src/player/util/fisheyeDewarp.ts, own vitest
// suite). See docs/window-ui/TC.md TC-64/TC-65. The module is transpiled in-memory with esbuild, same as
// sip-call-status-channel.test.js.

const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const esbuild = require('esbuild');

function loadTs(name) {
  const file = path.join(__dirname, '..', '..', 'src', 'shared-v2', 'modules', name);
  const { code } = esbuild.transformSync(fs.readFileSync(file, 'utf8'), { loader: 'ts', format: 'cjs', target: 'es2020' });
  const mod = { exports: {} };
  new Function('module', 'exports', 'require', code)(mod, mod.exports, require);
  return mod.exports;
}

const lens = loadTs('fisheyeLens.ts');

// ---------- fisheyeLens.ts ----------

test('detectFisheyeSupport reads Image/Support/FisheyeLens from XML and JSON attributes', () => {
  const xml = (v) =>
    `<capabilities><group name="Network"><category name="Support"><attribute name="SIP" type="bool" value="True"/></category></group>` +
    `<group name="Image"><category name="Support"><attribute name="EFLens" type="bool" value="False" accesslevel="suser"/>` +
    `<attribute name="FisheyeLens" type="bool" value="${v}" accesslevel="guest"/></category></group></capabilities>`;
  assert.strictEqual(lens.detectFisheyeSupport(xml('True')), true);
  assert.strictEqual(lens.detectFisheyeSupport(xml('False')), false);
  assert.strictEqual(lens.detectFisheyeSupport('<capabilities></capabilities>'), false);
  assert.strictEqual(lens.detectFisheyeSupport({ FisheyeLens: true }), true);
  assert.strictEqual(lens.detectFisheyeSupport({ FisheyeLens: 'True' }), true);
  assert.strictEqual(lens.detectFisheyeSupport({ Image: { Support: { FisheyeLens: 'True' } } }), true);
  assert.strictEqual(lens.detectFisheyeSupport({ SIP: true }), false);
  assert.strictEqual(lens.detectFisheyeSupport(null), false);
});

test('resolveLensProfile: verified table entry for XNF-A8014R, default otherwise', () => {
  const hit = lens.resolveLensProfile(' xnf-a8014r ');
  assert.deepStrictEqual({ fov: hit.fov, projection: hit.projection, verified: hit.verified }, { fov: 185, projection: 'stereographic', verified: true });
  assert.match(hit.source, /product page/);
  const miss = lens.resolveLensProfile('XNF-9999');
  assert.deepStrictEqual(miss, { fov: 170, projection: 'equidistant', verified: false });
  assert.deepStrictEqual(lens.resolveLensProfile(undefined), miss);
  // returned objects are copies, not the shared table entry
  hit.fov = 1;
  assert.strictEqual(lens.resolveLensProfile('XNF-A8014R').fov, 185);
});

test('parseFisheyeLensView parses the key=value text form and JSON forms', () => {
  // real XNF-A8014R response shape
  const text = 'Channel.0.LensModel=AL1\r\nChannel.0.CameraPosition=Ceiling\r\nChannel.0.RPLNumber=E5VVT\r\n';
  assert.deepStrictEqual(lens.parseFisheyeLensView(text), { lensModel: 'AL1', cameraPosition: 'Ceiling' });
  assert.deepStrictEqual(lens.parseFisheyeLensView({ FisheyeLens: [{ Channel: 0, LensModel: 'AL1', CameraPosition: 'Wall' }] }), { lensModel: 'AL1', cameraPosition: 'Wall' });
  assert.deepStrictEqual(lens.parseFisheyeLensView({ LensModel: 'X', CameraPosition: 'Ceiling' }), { lensModel: 'X', cameraPosition: 'Ceiling' });
  assert.deepStrictEqual(lens.parseFisheyeLensView('NG\nError Code: 608'), {});
  assert.strictEqual(lens.mountFromCameraPosition('Wall'), 'wall');
  assert.strictEqual(lens.mountFromCameraPosition('Ceiling'), 'ceiling');
  assert.strictEqual(lens.mountFromCameraPosition('Ground'), 'ground');
  assert.strictEqual(lens.mountFromCameraPosition(undefined), 'ceiling');
});

test('fitCircle recovers an exact circle', () => {
  const pts = [];
  for (let k = 0; k < 24; k++) {
    const t = (2 * Math.PI * k) / 24;
    pts.push(37 + 12.5 * Math.cos(t), -4 + 12.5 * Math.sin(t));
  }
  const c = lens.fitCircle(pts);
  assert.ok(Math.abs(c.cx - 37) < 1e-6 && Math.abs(c.cy + 4) < 1e-6 && Math.abs(c.r - 12.5) < 1e-6, JSON.stringify(c));
  assert.ok(c.rms < 1e-6);
  assert.strictEqual(lens.fitCircle([1, 2, 3, 4]), null);
});

function disc(w, h, cx, cy, r) {
  const px = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = (y * w + x) * 4;
    const inside = Math.hypot(x - cx, y - cy) <= r;
    px[i] = px[i + 1] = px[i + 2] = inside ? 180 : 4;
    px[i + 3] = 255;
  }
  return px;
}

test('detectImageCircle finds a centered and an offset circle, and checkImageCircle flags the offset one', () => {
  const W = 256;
  const centered = lens.detectImageCircle(disc(W, W, 127.5, 127.5, 126), W, W);
  assert.ok(Math.abs(centered.cx - 127.5) < 1 && Math.abs(centered.cy - 127.5) < 1 && Math.abs(centered.r - 126) < 1.5, JSON.stringify(centered));
  assert.deepStrictEqual(lens.checkImageCircle(centered, W, W), { ok: true, issues: [] });

  const offset = lens.detectImageCircle(disc(W, W, 150, 120, 90), W, W);
  assert.ok(Math.abs(offset.cx - 150) < 1.5 && Math.abs(offset.cy - 120) < 1.5 && Math.abs(offset.r - 90) < 1.5, JSON.stringify(offset));
  const check = lens.checkImageCircle(offset, W, W);
  assert.strictEqual(check.ok, false);
  assert.ok(check.issues.some((s) => s.includes('center')) && check.issues.some((s) => s.includes('radius')));
});

test('detectImageCircle: a circle clipped by the frame still fits from the visible rim; a fully bright frame gives null', () => {
  const W = 200;
  // radius slightly larger than half the frame -- like XNF-A8014R's 1285px on 2560px
  const clipped = lens.detectImageCircle(disc(W, W, 99.5, 99.5, 103), W, W);
  assert.ok(clipped !== null && Math.abs(clipped.r - 103) < 2 && clipped.coverage < 1, JSON.stringify(clipped));
  const full = new Uint8ClampedArray(W * W * 4).fill(200);
  assert.strictEqual(lens.detectImageCircle(full, W, W), null);
  const check = lens.checkImageCircle(null, 640, 360);
  assert.strictEqual(check.ok, false);
  assert.ok(check.issues[0].includes('not square'));
});

test('describeLens', () => {
  assert.strictEqual(lens.describeLens('XNF-A8014R', lens.resolveLensProfile('XNF-A8014R'), 'ceiling'), 'XNF-A8014R · 185° stereographic · ceiling');
  assert.strictEqual(lens.describeLens(undefined, lens.resolveLensProfile(undefined), 'wall'), 'Unknown model · unverified lens, using default 170° equidistant · wall');
});
