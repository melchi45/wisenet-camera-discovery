'use strict';

// docs/window-ui/TC.md TC-153 (src/shared-v2/modules/floorPlan.ts).

const test = require('node:test');
const assert = require('node:assert');
const path = require('path');
const esbuild = require('esbuild');

const { outputFiles } = esbuild.buildSync({
  entryPoints: [path.join(__dirname, '..', '..', 'src', 'shared-v2', 'modules', 'floorPlan.ts')], bundle: true, write: false, format: 'cjs', target: 'es2020',
});
const mod = { exports: {} };
new Function('module', 'exports', outputFiles[0].text)(mod, mod.exports);
const { parsePlans, placed, refreshed, removed, serializePlans } = mod.exports;

const IMAGE = 'data:image/png;base64,iVBORw0KGgo=';
const plan = (cameras = []) => ({ id: 'p1', name: 'Floor 1', image: IMAGE, cameras });
const camera = (n, x = 0.5, y = 0.5) => ({ mac: `AA:BB:CC:00:00:0${n}`, ip: `10.0.0.${n}`, name: `CAM-${n}`, x, y });

test('TC-153: a camera is once on a plan, by its MAC address', () => {
  let one = placed(plan(), camera(1), 0.2, 0.3);
  one = placed(one, { ...camera(1), mac: 'aa:bb:cc:00:00:01', ip: '10.0.0.9' }, 1.7, -3);
  assert.deepEqual(one.cameras, [{ ...camera(1, 1, 0), ip: '10.0.0.9' }]);
  one = placed(one, { mac: '', ip: '10.0.0.3', name: 'by hand' }, 0.1, 0.1);
  assert.equal(one.cameras.length, 2);
  assert.deepEqual(removed(one, { mac: '', ip: '10.0.0.3' }).cameras.length, 1);
});

test('TC-153: names and addresses follow the device', () => {
  const old = plan([camera(1), camera(2)]);
  assert.equal(refreshed(old, [camera(1)]), old); // nothing to store
  const now = refreshed(old, [{ ...camera(2), ip: '10.0.0.77', name: 'GATE' }]);
  assert.deepEqual(now.cameras[1], { ...camera(2), ip: '10.0.0.77', name: 'GATE' });
  assert.equal(now.cameras[0], old.cameras[0]);
  // Added by hand first, then found.
  assert.equal(refreshed(plan([{ ...camera(3), mac: '' }]), [camera(3)]).cameras[0].mac, camera(3).mac);
});

test('TC-153: a file of plans, and what is refused', () => {
  const good = plan([camera(1), camera(2)]);
  assert.deepEqual(parsePlans(serializePlans([good])), [good]);
  for (const text of ['', 'x', '[]', '{"kind":"wisenet-saved-devices","plans":[]}']) assert.equal(parsePlans(text), null);
  const file = (value) => JSON.stringify({ kind: 'wisenet-floor-plans', version: 1, plans: [value] });
  for (const image of ['https://example.com/a.png', 'data:image/svg+xml;base64,AAAA', 'javascript:alert(1)', 'data:image/png;base64,AA"onload=', undefined]) assert.deepEqual(parsePlans(file({ ...good, image })), []);
  assert.deepEqual(parsePlans(file({ ...good, id: '../x' })), []);
  const odd = parsePlans(file({ ...good, name: 5, cameras: [camera(1, 2, 0), { ...camera(2), ip: 'nowhere' }, { ...camera(3), x: 'a' }, null, { ...camera(1), password: 'secret' }] }));
  assert.equal(odd[0].name, '');
  assert.deepEqual(odd[0].cameras, [camera(1)]); // once, without the password
});
