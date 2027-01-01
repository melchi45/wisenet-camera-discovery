'use strict';

// docs/window-ui/TC.md TC-145 (src/shared-v2/modules/updateCheck.ts).

const test = require('node:test');
const assert = require('node:assert');
const path = require('path');
const esbuild = require('esbuild');

const { outputFiles } = esbuild.buildSync({
  entryPoints: [path.join(__dirname, '..', '..', 'src', 'shared-v2', 'modules', 'updateCheck.ts')], bundle: true, write: false, format: 'cjs', target: 'es2020',
});
const mod = { exports: {} };
new Function('module', 'exports', outputFiles[0].text)(mod, mod.exports);
const { isNewer, readRelease, readState, isDue } = mod.exports;

const BASE = 'https://github.com/melchi45/wisenet-camera-discovery/releases/download/v1.6.0/';
const asset = (name) => ({ browser_download_url: BASE + name });

test('TC-145: versions', () => {
  for (const [a, b] of [['1.5.10', '1.5.9'], ['2.0', '1.99.99'], ['1.5.1', '1.5'], ['1.5.0.1', '1.5.0']]) {
    assert.strictEqual(isNewer(a, b), true, a);
    assert.strictEqual(isNewer(b, a), false, b);
  }
  for (const wrong of ['', '1.5.23', '1.6.0-beta.1', 'x', '1..2', '99999999']) assert.strictEqual(isNewer(wrong, '1.5.23'), false, wrong);
});

test('TC-145: an answer of GitHub', () => {
  const assets = [asset('a-1.6.0-windows.zip'), asset('a-1.6.0.zip')];
  assert.deepStrictEqual(readRelease({ tag_name: 'v1.6.0', assets }, true), { version: '1.6.0', url: BASE + 'a-1.6.0-windows.zip' });
  assert.deepStrictEqual(readRelease({ tag_name: 'v1.6.0', assets }, false), { version: '1.6.0', url: BASE + 'a-1.6.0.zip' });
  const evil = (browser_download_url) => ({ tag_name: 'v1.6.0', assets: [{ browser_download_url }] });
  for (const none of [null, {}, { tag_name: 'v1.6.0' }, { tag_name: 'v1.6.0', assets: [] }, { tag_name: 'v1.6.0', assets, draft: true }, { tag_name: 'v1.6.0', assets, prerelease: true },
    { tag_name: 'v1.6.0-beta', assets }, evil('https://github.com/other/x/releases/download/a.zip'), evil('javascript:alert(1)//a.zip'), evil(BASE + '../../../../../other/a.zip')]) assert.strictEqual(readRelease(none, false), null);
});

test('TC-145: when it asks', () => {
  const now = Date.now();
  const fresh = readState(null);
  assert.deepStrictEqual([fresh.isEnabled, isDue(fresh, now)], [true, true]);
  assert.strictEqual(isDue({ ...fresh, isEnabled: false }, now), false);
  assert.strictEqual(isDue({ ...fresh, checkedAt: now - 23 * 3600e3 }, now), false);
  assert.strictEqual(isDue({ ...fresh, checkedAt: now - 25 * 3600e3, triedAt: now - 60e3 }, now), false); // without internet a moment ago
  assert.strictEqual(isDue({ ...fresh, checkedAt: now - 25 * 3600e3, triedAt: now - 2 * 3600e3 }, now), true);
  const damaged = readState(JSON.stringify({ checkedAt: now + 1e9, latest: { version: '9.9.9', url: 'https://evil.example/a.zip' }, skipped: 3 }));
  assert.deepStrictEqual([damaged.checkedAt, damaged.latest, damaged.skipped], [0, null, '']);
  assert.strictEqual(readState('{').isEnabled, true);
});
