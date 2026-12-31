'use strict';

// SRS FR-2.26, TC-144 (src/shared-v2/modules/settingsBackup.ts).

const test = require('node:test');
const assert = require('node:assert');
const path = require('node:path');
const esbuild = require('esbuild');

const { outputFiles } = esbuild.buildSync({ entryPoints: [path.join(__dirname, '..', '..', 'src', 'shared-v2', 'modules', 'settingsBackup.ts')], bundle: true, write: false, format: 'cjs', target: 'es2020' });
const mod = { exports: {} };
new Function('module', 'exports', 'require', outputFiles[0].text)(mod, mod.exports, require);
const { differences, parseBackup, savedFor, settingsOf, toBackup } = mod.exports;

const device = { name: 'CAM', ip: '10.0.0.1', mac: 'AA:01', model: 'XNV-1' };
const date = (SyncType, NTPURLList = []) => JSON.stringify({ SyncType, NTPURLList, UTCTime: '2027-01-01 00:00:00', LocalTime: '2027-01-01 09:00:00' });
const profile = (fields) => ({ Profile: 2, Name: 'H.264', EncodingType: 'H264', Resolution: '1920x1080', FrameRate: 30, Bitrate: 4096, ...fields });
const profiles = (...list) => JSON.stringify({ VideoProfiles: [{ Channel: 0, Profiles: list }] });
const answers = { date: date('NTP', ['a.example']), profiles: profiles(profile()) };
const read = (text) => parseBackup(text)[0];
const saved = read(toBackup([settingsOf(device, answers)], new Date()));
/** Each as [now, saved, request without its beginning]. */
const listed = (from, to) => differences(from, to).map(({ now, saved: then, change }) => [now, then, change && change.uriFor(change.viewUri.includes('date') ? to.date : to.profiles).split('&').slice(2).join('&')]);

test('TC-144: a file comes back as it was saved, and has nothing else', () => {
  assert.deepStrictEqual(saved, settingsOf(device, answers));
  assert.deepStrictEqual(Object.keys(saved), ['name', 'ip', 'mac', 'model', 'time', 'profiles']);
  assert.deepStrictEqual(settingsOf(device, { date: null, profiles: null }), { ...device, time: null, profiles: [] });
  assert.deepStrictEqual(listed(saved, answers), []);
  for (const text of ['', '{', 'null', '[]', '{"kind":"wisenet-saved-devices","version":1,"devices":[]}', '{"kind":"wisenet-settings-backup","version":2,"devices":[]}']) assert.strictEqual(parseBackup(text), null, text);
  const odd = JSON.stringify({ kind: 'wisenet-settings-backup', version: 1, devices: [null, 3, { name: 5, time: { sync: 'NTP', servers: 'x' }, profiles: [{}, null, { channel: -1, profile: 1 }, { channel: 0, profile: 1, Bitrate: {} }] }] });
  assert.deepStrictEqual(parseBackup(odd), [{ name: '', ip: '', mac: '', model: '', time: { sync: 'NTP', servers: [] }, profiles: [{ channel: 0, profile: 1, name: '', EncodingType: '', Resolution: '', FrameRate: '', Bitrate: '' }] }]);
});

test('TC-144: only what differs is set back', () => {
  assert.deepStrictEqual(listed(saved, { date: date('Manual'), profiles: profiles(profile({ FrameRate: 15 })) }), [
    ['Manual', 'NTP (a.example)', 'SyncType=NTP&NTPURLList=a.example'],
    ['H264 · 1920x1080 · 15 fps · 4096 kbps', 'H264 · 1920x1080 · 30 fps · 4096 kbps', 'Channel=0&Profile=2&FrameRate=30'],
  ]);
  // Another codec: all values, with the number that the profile has now.
  assert.deepStrictEqual(listed(saved, { date: null, profiles: profiles(profile({ Profile: 7, EncodingType: 'H265' })) }).map((one) => one[2]),
    ['Channel=0&Profile=7&EncodingType=H264&Resolution=1920x1080&FrameRate=30&Bitrate=4096']);
  // Another MJPEG profile, whose codec is left alone.
  const mjpeg = read(toBackup([settingsOf(device, { date: null, profiles: profiles(profile({ EncodingType: 'MJPEG' })) })], new Date()));
  assert.deepStrictEqual(listed(mjpeg, { date: null, profiles: profiles(profile({ EncodingType: 'MJPEG', FrameRate: 5 })) }).map((one) => one[2]), ['Channel=0&Profile=2&FrameRate=30']);
});

test('TC-144: what can not be set back is told', () => {
  const none = (from, to) => listed(from, to).map((one) => one[2]);
  assert.deepStrictEqual(none(saved, { date: null, profiles: profiles(profile({ Name: 'other' })) }), [null]);
  assert.deepStrictEqual(none(saved, { date: null, profiles: profiles(profile({ Profile: 3, FrameRate: 1 }), profile({ Profile: 4, FrameRate: 1 })) }), [null]); // which one?
  assert.deepStrictEqual(none({ ...saved, time: { sync: 'Manual', servers: [] } }, answers), [null]); // a time of day
  assert.deepStrictEqual(none({ ...saved, time: { sync: 'NTP', servers: ['a&SyncType=Manual'] } }, answers), [null]);
  assert.deepStrictEqual(none({ ...saved, profiles: [{ ...saved.profiles[0], Bitrate: '1&action=remove' }] }, answers), [null]);
  assert.deepStrictEqual(none({ ...saved, profiles: [{ ...saved.profiles[0], EncodingType: 'MJPEG' }] }, answers), [null]);
});

test('TC-144: a device is found by its MAC address, a new one in its place by address and model', () => {
  const other = { ...device, mac: 'AA:02' };
  assert.strictEqual(savedFor({ ...device, ip: '10.0.0.9', mac: 'aa:01' }, [saved], []), saved);
  assert.strictEqual(savedFor(other, [saved], [other]), saved);
  assert.strictEqual(savedFor(other, [saved], [other, { ...device, ip: '10.0.0.9' }]), undefined); // it only moved
  assert.strictEqual(savedFor({ ...other, model: 'XNV-2' }, [saved], []), undefined);
  assert.strictEqual(savedFor({ ...other, model: '' }, [{ ...saved, model: '' }], []), undefined);
});
