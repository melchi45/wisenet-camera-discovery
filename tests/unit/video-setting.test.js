'use strict';

// SRS FR-2.25, TC-143 (src/shared-v2/modules/videoSetting.ts, settingsChange.ts).

const test = require('node:test');
const assert = require('node:assert');
const path = require('node:path');
const esbuild = require('esbuild');

const { outputFiles } = esbuild.buildSync({
  stdin: { contents: "export * from './settingsChange'; export * from './videoSetting';", resolveDir: path.join(__dirname, '..', '..', 'src', 'shared-v2', 'modules'), loader: 'ts' },
  bundle: true, write: false, format: 'cjs', target: 'es2020',
});
const mod = { exports: {} };
new Function('module', 'exports', 'require', outputFiles[0].text)(mod, mod.exports, require);
const { changeSettings, parseProfiles, parseVideoValues, readSetting, videoSetting, videoText } = mod.exports;

const first = { channel: 0, profile: 2, name: 'H.264', EncodingType: 'H264', Resolution: '1920x1080', FrameRate: '30', Bitrate: '4096' };
const typed = (EncodingType = '', Resolution = '', FrameRate = '', Bitrate = '') => ({ EncodingType, Resolution, FrameRate, Bitrate });
const answer = (fields, profile = 2) => JSON.stringify({ VideoProfiles: [{ Channel: 0, Profiles: [
  { Profile: 1, Name: 'MJPEG', EncodingType: 'MJPEG', Resolution: '640x480', FrameRate: 5, Bitrate: 6144 },
  { Profile: profile, Name: 'H.264', EncodingType: 'H264', Resolution: '1920x1080', FrameRate: 30, Bitrate: 4096, ...fields },
] }] });

test('TC-143: the three ways a device tells its profiles', () => {
  assert.deepStrictEqual(parseProfiles(answer())[1], first);
  assert.deepStrictEqual(parseProfiles(JSON.stringify({ VideoProfiles: [{ Channel: 0, Profile: 2, Name: 'H.264', EncodingType: 'H.264', Resolution: '1920x1080', FrameRate: 30, Bitrate: 4096 }] })), [first]);
  const lines = ['Name=H.264', 'EncodingType=H264', 'Resolution=1920x1080', 'FrameRate=30', 'Bitrate=4096', 'H264.GOVLength=60'].map((line) => `Channel.0.Profile.2.${line}`);
  assert.deepStrictEqual(parseProfiles(lines.join('\r\n')), [first]);
  for (const body of ['', 'NG\r\nError Code: 490', '{"VideoProfiles":[{"Channel":0}, null, 3]}', '{"VideoProfiles":[{"Channel":"","Profile":1}]}']) assert.deepStrictEqual(parseProfiles(body), [], body);
});

test('TC-143: only valid values, which go into the URL as they are', () => {
  assert.deepStrictEqual(parseVideoValues(typed()), {});
  assert.deepStrictEqual(parseVideoValues(typed('H265', ' 1920 × 1080 ', '015', '2048')), { EncodingType: 'H265', Resolution: '1920x1080', FrameRate: '15', Bitrate: '2048' });
  for (const wrong of [typed('H265&a=b'), typed('', '1080p'), typed('', '1920x1080&a'), typed('', '', '0'), typed('', '', '121'), typed('', '', '1.5'), typed('', '', '', '-1'), typed('', '', '', '100001')]) {
    assert.strictEqual(parseVideoValues(wrong), null, JSON.stringify(wrong));
  }
  assert.strictEqual(videoText({ ...first, FrameRate: '15' }), 'H264 · 1920x1080 · 15 fps · 4096 kbps');
  assert.strictEqual(videoText({ FrameRate: '15' }), '15 fps');
});

test('TC-143: the request, and what counts as done', () => {
  const change = videoSetting(first, { EncodingType: 'H265', FrameRate: '30' });
  assert.strictEqual(change.uriFor(answer()), '/stw-cgi/media.cgi?msubmenu=videoprofile&action=update&Channel=0&Profile=2&EncodingType=H265&FrameRate=30');
  assert.strictEqual(change.uriFor(answer({ EncodingType: 'H265' })), null);
  assert.strictEqual(change.isDone(answer({ EncodingType: 'H265', FrameRate: 25 })), false);
  assert.strictEqual(change.isDone(''), false);
  assert.throws(() => change.uriFor(answer({ Name: 'other' }))); // the number has another profile now
  assert.throws(() => change.uriFor(answer({}, 3)));
});

test('TC-143: after a refused login the other channels of the device are left out', async () => {
  const [one, two] = [{ ip: '10.0.0.1' }, { ip: '10.0.0.2' }];
  const change = videoSetting(first, { FrameRate: '15' });
  const [asked, results] = [[], []];
  await changeSettings([{ target: one, change }, { target: one, change }, { target: two, change }], async ({ target }) => {
    asked.push(target.ip);
    return target === one ? { status: 490, body: '' } : { status: 200, body: answer({ FrameRate: 15 }) };
  }, new AbortController().signal, ({ target }, { state }) => { if (state !== 'running') results.push(`${target.ip} ${state}`); }, 0);
  assert.deepStrictEqual(asked, ['10.0.0.1', '10.0.0.2']);
  assert.deepStrictEqual(results, ['10.0.0.1 failed', '10.0.0.1 stopped', '10.0.0.2 same']);
});

test('TC-143: reads every device once, a few at the same time', async () => {
  const bodies = [];
  let [now, most] = [0, 0];
  await readSetting([...Array(20).keys()], '/x', async (n) => {
    most = Math.max(most, ++now);
    await new Promise((resolve) => setTimeout(resolve, 2));
    now--;
    if (n === 3) throw new Error('no');
    return { status: n === 4 ? 401 : 200, body: String(n) };
  }, new AbortController().signal, (n, body) => { bodies[n] = body; });
  assert.strictEqual(most, 6);
  assert.deepStrictEqual(bodies, [...Array(20).keys()].map((n) => (n === 3 || n === 4 ? null : String(n))));
});
