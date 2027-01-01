'use strict';

// docs/window-ui/TC.md TC-148 (src/shared-v2/modules/standardSettings.ts).

const test = require('node:test');
const assert = require('node:assert');
const path = require('path');
const esbuild = require('esbuild');

const { outputFiles } = esbuild.buildSync({
  entryPoints: [path.join(__dirname, '..', '..', 'src', 'shared-v2', 'modules', 'standardSettings.ts')], bundle: true, write: false, format: 'cjs', target: 'es2020',
});
const mod = { exports: {} };
new Function('module', 'exports', outputFiles[0].text)(mod, mod.exports);
const { readStandard, problemOf, standardDifferences, standardFrom, MAX_PROFILES } = mod.exports;

const profile = (name, values = {}) => ({ name, EncodingType: '', Resolution: '', FrameRate: '', Bitrate: '', ...values });
const standard = (servers, ...profiles) => readStandard(JSON.stringify({ servers, profiles }));
const date = (sync, servers) => JSON.stringify({ SyncType: sync, NTPURLList: servers });
const profilesOf = (...channels) => JSON.stringify({ VideoProfiles: channels.map((Profiles, Channel) => ({ Channel, Profiles })) });
const one = (Profile, Name, EncodingType = 'H264', FrameRate = 30, Bitrate = 4096) => ({ Profile, Name, EncodingType, Resolution: '1920x1080', FrameRate, Bitrate });

test('TC-148: what can be used as a standard', () => {
  for (const raw of [null, '{', '[]', '{"servers":5,"profiles":[3,null]}']) {
    const read = readStandard(raw);
    assert.deepStrictEqual([read.servers, read.profiles.length, problemOf(read)], ['', MAX_PROFILES, 'empty']);
  }
  assert.strictEqual(problemOf(standard('pool.ntp.org')), null);
  assert.strictEqual(problemOf(standard('a b')), 'servers');
  assert.strictEqual(problemOf(standard('x&SyncType=Manual')), 'servers');
  assert.strictEqual(problemOf(standard('', profile('Main', { FrameRate: '15' }))), null);
  assert.strictEqual(problemOf(standard('', profile('Main'))), 1); // nothing to compare
  assert.strictEqual(problemOf(standard('', profile(''), profile('', { FrameRate: '15' }))), 2);
  assert.strictEqual(problemOf(standard('', profile('Main', { FrameRate: '15' }), profile(' main ', { FrameRate: '20' }))), 2);
  assert.strictEqual(problemOf(standard('', profile('Main', { Bitrate: '1&Channel=2' }))), 1);
});

test('TC-148: what differs, and only that is sent', () => {
  const wanted = standard('a.example, b.example', profile('main', { FrameRate: '15', Bitrate: '2048' }));
  const answers = { date: date('NTP', 'old.example'), profiles: profilesOf([one(1, 'Main'), one(2, 'Other')], [one(5, 'MAIN', 'H264', 15, 4096)], [one(7, 'Main', 'H264', 15, 2048)]) };
  const found = standardDifferences(wanted, answers);
  assert.deepStrictEqual(found.map(({ setting, now, saved }) => [setting.kind, setting.channel, now, saved]), [
    ['time', undefined, 'NTP (old.example)', 'NTP (a.example, b.example)'],
    ['profile', 0, 'H264 · 1920x1080 · 30 fps · 4096 kbps', '15 fps · 2048 kbps'],
    ['profile', 1, 'H264 · 1920x1080 · 15 fps · 4096 kbps', '15 fps · 2048 kbps'],
  ]);
  const query = ({ change }, body) => change.uriFor(body).split('action=')[1];
  assert.strictEqual(query(found[0], answers.date), 'set&SyncType=NTP&NTPURLList=a.example,b.example');
  assert.strictEqual(query(found[1], answers.profiles), 'update&Channel=0&Profile=1&FrameRate=15&Bitrate=2048');
  assert.strictEqual(query(found[2], answers.profiles), 'update&Channel=1&Profile=5&Bitrate=2048');

  // A new codec: everything of the standard with it.
  const codec = standardDifferences(standard('', profile('Main', { EncodingType: 'H265', FrameRate: '30' })), { date: null, profiles: profilesOf([one(1, 'Main')]) });
  assert.strictEqual(query(codec[0], profilesOf([one(1, 'Main')])), 'update&Channel=0&Profile=1&EncodingType=H265&FrameRate=30');
});

test('TC-148: nothing to compare with', () => {
  const wanted = standard('a.example', profile('Main', { FrameRate: '15' }));
  assert.deepStrictEqual(standardDifferences(wanted, { date: null, profiles: null }), []);
  const without = standardDifferences(wanted, { date: '{}', profiles: profilesOf([one(1, 'Other')]) });
  assert.deepStrictEqual(without.map(({ setting, change }) => [setting.kind, change]), [['time', null], ['profile', null]]);
  assert.deepStrictEqual(standardDifferences(standard('a b'), { date: date('Manual', ''), profiles: null }), []);
});

test('TC-148: taken from a device, it has no difference to it', () => {
  const answers = { date: date('NTP', 'a.example,b.example'), profiles: profilesOf([one(1, 'MJPEG', 'MJPEG'), one(2, 'H.264'), one(3, 'H.265', 'H265')], [one(5, 'Second')]) };
  const taken = standardFrom(answers);
  assert.deepStrictEqual(taken.profiles.map(({ name }) => name), ['H.264', 'H.265', '', '']); // MJPEG can't be set from here
  assert.deepStrictEqual([taken.servers, problemOf(taken), standardDifferences(taken, answers)], ['a.example, b.example', null, []]);
  assert.strictEqual(problemOf(standardFrom({ date: date('Manual', 'x.example'), profiles: null })), 'empty');
});
