'use strict';

// docs/recording/TC.md REC-1 to REC-11 (src/shared-v2/modules/recording/, native-host/recordingFiles.ts).

require('./temp-home'); // the list of made recordings
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const esbuild = require('esbuild');

const load = (file) => {
  const { outputFiles } = esbuild.buildSync({ entryPoints: [path.join(__dirname, '..', '..', 'src', file)], bundle: true, write: false, format: 'cjs', target: 'es2020', platform: 'browser' });
  const mod = { exports: {} };
  new Function('module', 'exports', 'require', outputFiles[0].text)(mod, mod.exports, require);
  return mod.exports;
};
/** Built by `npm run test:unit`. */
const HOST_FILES = path.join(__dirname, '..', '..', 'build', 'node', 'chrome-extension', 'native-host', 'recordingFiles.js');
const { Mp4Writer, boxesOf } = { ...load('shared-v2/modules/recording/mp4Writer.ts'), ...load('shared-v2/modules/recording/samples.ts') };
const { Recorder, fileNameOf, MIN_FREE } = load('shared-v2/modules/recording/recorder.ts');

// ---- What the player gives ----
const u32 = (value) => [value >>> 24, (value >>> 16) & 255, (value >>> 8) & 255, value & 255];
const box = (name, ...parts) => { const content = parts.flatMap((part) => [...part]); return Uint8Array.from([...u32(8 + content.length), ...Buffer.from(name), ...content]); };
const trak = (id) => box('trak', box('tkhd', u32(3), u32(1), u32(1), u32(id), u32(0), u32(0), new Uint8Array(60)),
  box('mdia', box('mdhd', u32(0), u32(1), u32(1), u32(10000), u32(0), u32(0)), box('hdlr', u32(0), Buffer.from(id === 1 ? 'vide' : 'soun')),
    box('minf', box(id === 1 ? 'vmhd' : 'smhd', u32(0)), box('dinf'), box('stbl', box('stsd', u32(0), u32(1), box(id === 1 ? 'avc1' : 'mp4a', [id])), box('stts', u32(0), u32(0))))));
const INIT = Uint8Array.from([...box('ftyp', Buffer.from('isom')), ...box('moov', box('mvhd', u32(0), u32(1), u32(1), u32(10000), u32(0), new Uint8Array(80)), trak(1), trak(2), box('mvex'))]);

let made = 0;
const sample = (isKeyFrame, duration = 400, compositionTimeOffset = 0) => ({ data: Uint8Array.from({ length: 5 + (made % 7) }, () => made++ % 256), duration, compositionTimeOffset, isKeyFrame });
const video = (decodeTime, ...samples) => ({ type: 'video', timescale: 10000, decodeTime, samples });
const audio = (decodeTime, ...samples) => ({ type: 'audio', timescale: 10000, decodeTime, samples });

// ---- What a player of the file reads ----
const find = (data, ...names) => names.reduce((content, name) => boxesOf(content).find((found) => found.name === name).content, data);
const read = (data, at) => Buffer.from(data.buffer, data.byteOffset, data.length).readUInt32BE(at);
function tableOf(content, columns, from = 8) {
  return Array.from({ length: (content.length - from) / (columns * 4) }, (_, row) => Array.from({ length: columns }, (__, column) => read(content, from + (row * columns + column) * 4)));
}
function samplesInFinalTable(file, trakContent) {
  const stbl = find(trakContent, 'mdia', 'minf', 'stbl');
  const sizes = tableOf(find(stbl, 'stsz'), 1, 12).flat();
  const offsets = tableOf(find(stbl, 'co64'), 2).map(([high, low]) => high * 2 ** 32 + low);
  const runs = tableOf(find(stbl, 'stsc'), 3);
  const samples = [];
  offsets.forEach((offset, chunk) => {
    const [, count] = runs.filter(([first]) => first <= chunk + 1).pop();
    for (let i = 0; i < count; i++) {
      const size = sizes[samples.length];
      samples.push([...file.subarray(offset, offset + size)]);
      offset += size;
    }
  });
  const durations = tableOf(find(stbl, 'stts'), 2).flatMap(([count, value]) => Array(count).fill(value));
  return { samples, durations, stbl };
}
function samplesInPieces(file, id) {
  const top = boxesOf(file);
  return top.flatMap(({ name, content }, i) => {
    if (name !== 'moof') return [];
    const moofAt = content.byteOffset - 8 - file.byteOffset;
    assert.strictEqual(top[i + 1].name, 'mdat');
    return boxesOf(content).filter((inside) => inside.name === 'traf' && read(find(inside.content, 'tfhd'), 4) === id).flatMap((traf) => {
      const trun = find(traf.content, 'trun');
      let at = moofAt + read(trun, 8);
      let time = read(find(traf.content, 'tfdt'), 8);
      return tableOf(trun, 4, 12).map(([duration, size, flags]) => {
        const found = { time, duration, isKey: flags === 0x02000000, data: [...file.subarray(at, at + size)] };
        at += size;
        time += duration;
        return found;
      });
    });
  });
}
const joinAll = (pieces) => Uint8Array.from(pieces.flatMap((piece) => [...piece]));

test('REC-1: the file plays in pieces while it is written, and as one afterwards', () => {
  const writer = new Mp4Writer(INIT, true, new Date('2026-12-31T00:00:00Z'));
  const pieces = [writer.head];
  const shown = [sample(true), sample(false, 400, 200), sample(false, 400, -200), sample(false), sample(true), sample(false)];
  const sounds = Array.from({ length: 4 }, () => sample(true, 640));
  pieces.push(...writer.add(audio(6900, sample(true, 640)))); // before the first picture
  pieces.push(...writer.add(video(6600, sample(false), ...shown.slice(0, 3)))); // starts within a group
  sounds.forEach((sound, i) => pieces.push(...writer.add(audio(7100 + i * 640, sound))));
  pieces.push(...writer.add(video(8200, ...shown.slice(3))));
  const written = joinAll(pieces);
  assert.strictEqual(writer.size, written.length);
  assert.deepStrictEqual(samplesInPieces(written, 1).map(({ data }) => data), shown.slice(0, 4).map(({ data }) => [...data])); // up to the second key frame
  const { append, patch, offset } = writer.finish();
  const file = joinAll([written, append]);
  assert.deepStrictEqual(samplesInPieces(file, 1).map(({ time, duration, isKey }) => [time, duration, isKey]),
    [[0, 400, true], [400, 400, false], [800, 400, false], [1200, 400, false], [1600, 400, true], [2000, 400, false]]);
  assert.deepStrictEqual(samplesInPieces(file, 2).map(({ time }) => time), [100, 740, 1380, 2020]);

  file.set(patch, offset);
  assert.deepStrictEqual(boxesOf(file).map(({ name }) => name), ['ftyp', 'mdat', 'moov']);
  const moov = find(file, 'moov');
  const [first, second] = boxesOf(moov).filter(({ name }) => name === 'trak').map(({ content }) => content);
  const picture = samplesInFinalTable(file, first);
  assert.deepStrictEqual(picture.samples, shown.map(({ data }) => [...data]));
  assert.deepStrictEqual(picture.durations, Array(6).fill(400));
  assert.deepStrictEqual(tableOf(find(picture.stbl, 'stss'), 1).flat(), [1, 5]);
  assert.deepStrictEqual(tableOf(find(picture.stbl, 'ctts'), 2), [[1, 0], [1, 200], [1, 2 ** 32 - 200], [3, 0]]);
  const sound = samplesInFinalTable(file, second);
  assert.deepStrictEqual(sound.samples, sounds.map(({ data }) => [...data]));
  assert.deepStrictEqual(tableOf(find(second, 'edts', 'elst'), 3), [[100, 2 ** 32 - 1, 65536], [2560, 0, 65536]]);
  assert.strictEqual(read(find(moov, 'mvhd'), 16), 2660);
  assert.strictEqual(read(find(moov, 'mvhd'), 4), Date.parse('2026-12-31T00:00:00Z') / 1000 + 2082844800);
  assert.strictEqual(find(first, 'mdia', 'minf', 'stbl', 'stsd').length, 17); // the camera's own description
});

test('REC-1: without sound; gaps; nothing at all', () => {
  const writer = new Mp4Writer(INIT, false, new Date());
  const pieces = [writer.head, ...writer.add(video(0, sample(true), sample(false))), ...writer.add(audio(0, sample(true)))];
  pieces.push(...writer.add(video(2000, sample(false)))); // 1200 are missing: the picture stays that long
  const end = writer.finish();
  const file = joinAll([...pieces, end.append]);
  assert.deepStrictEqual(samplesInPieces(file, 1).map(({ time, duration }) => [time, duration]), [[0, 400], [400, 1600], [2000, 400]]);
  assert.strictEqual(samplesInPieces(file, 2).length, 0);
  file.set(end.patch, end.offset);
  const tracks = boxesOf(find(file, 'moov')).filter(({ name }) => name === 'trak');
  assert.strictEqual(tracks.length, 1);
  assert.deepStrictEqual(samplesInFinalTable(file, tracks[0].content).durations, [400, 1600, 400]);
  assert.strictEqual(new Mp4Writer(INIT, true, new Date()).finish(), null);
  assert.throws(() => new Mp4Writer(INIT.subarray(0, 100), true, new Date()));
});

/** Keeps what the host would write. */
function memory(free = Infinity) {
  const files = [];
  return {
    files,
    open: async (name) => { files.push({ name, bytes: [], isClosed: false }); return name; },
    write: async (data) => { files.at(-1).bytes.push(...data); return free; },
    close: async (end) => { const file = files.at(-1); if (end) { file.bytes.push(...end.append); [...end.patch].forEach((byte, i) => { file.bytes[end.offset + i] = byte; }); } file.isClosed = true; },
  };
}
/** 25 pictures a second with a key frame each second, `count` seconds from `start`, four in each call as in Live. */
function play(recorder, start, count) {
  const all = Array.from({ length: count * 25 }, (_, i) => sample(i % 25 === 0));
  for (let i = 0; i < all.length; i += 4) recorder.take(video(start + i * 400, ...all.slice(i, i + 4)));
  return all;
}
const countOf = ({ bytes }) => samplesInFinalTable(Uint8Array.from(bytes), boxesOf(find(Uint8Array.from(bytes), 'moov')).find(({ name }) => name === 'trak').content).samples.length;

test('REC-11: the first picture is shown at 0, however long the video played before', () => {
  const played = (firstOffset) => {
    const writer = new Mp4Writer(INIT, true, new Date());
    const offsets = [0, 30, -20, 200, -200, 10].map((offset) => offset + firstOffset);
    const pieces = [writer.head, ...writer.add(video(30000000, ...offsets.map((offset, i) => sample(i === 0, 400, offset))))];
    for (let i = 0; i < 3; i++) pieces.push(...writer.add(audio(30001000 + i * 640, sample(true, 640))));
    const end = writer.finish();
    const file = joinAll([...pieces, end.append]);
    const sounds = samplesInPieces(file, 2).map(({ time }) => time);
    file.set(end.patch, end.offset);
    const [first] = boxesOf(find(file, 'moov')).filter(({ name }) => name === 'trak');
    return { offsets: tableOf(find(samplesInFinalTable(file, first.content).stbl, 'ctts'), 2).map(([, offset]) => offset | 0), sounds };
  };
  assert.deepStrictEqual(played(0), { offsets: [0, 30, -20, 200, -200, 10], sounds: [1000, 1640, 2280] });
  assert.deepStrictEqual(played(900), { offsets: [0, 30, -20, 200, -200, 10], sounds: [100, 740, 1380] }); // the sound moves with the picture
  assert.deepStrictEqual(played(357000), { offsets: [0, 30, -20, 200, -200, 10], sounds: [1000, 1640, 2280] }); // player before 1.1.26
});

test('REC-2: files end at a key frame, and at a break of the video', async () => {
  const errors = [];
  let n = 0;
  const start = (storage, minutesPerFile = 10) => new Recorder(storage, { format: 'mp4', withAudio: false, minutesPerFile, nameOf: () => `f${++n}.mp4` }, () => errors.push(1));

  let storage = memory();
  let recorder = start(storage, 1);
  recorder.take({ type: 'init', data: INIT });
  const all = play(recorder, 5000, 130);
  recorder.take({ type: 'init', data: INIT }); // the same again changes nothing
  await recorder.stop();
  assert.deepStrictEqual(storage.files.map(countOf), [1500, 1500, 250]);
  assert.ok(storage.files.every(({ isClosed }) => isClosed));
  assert.strictEqual(storage.files.reduce((sum, { bytes }) => sum + bytes.length, 0), recorder.bytes);
  assert.strictEqual(Math.round(recorder.seconds), 130);
  assert.strictEqual(all.length, 3250);

  storage = memory();
  recorder = start(storage);
  play(recorder, 0, 1); // no init segment yet
  recorder.take({ type: 'init', data: INIT });
  play(recorder, 0, 2);
  play(recorder, 0, 2); // a new session: its clock starts again
  recorder.take({ type: 'init', data: Uint8Array.from([...INIT, ...box('free')]) }); // another picture size
  play(recorder, 20000, 3);
  recorder.pause();
  play(recorder, 9e6, 1);
  await recorder.stop();
  recorder.take(video(0, sample(true)));
  assert.deepStrictEqual(storage.files.map(countOf), [50, 50, 75, 25]);
  assert.deepStrictEqual(errors, []);
});

test('REC-2: a full disk ends it with a file that plays; an error tells its reason', async () => {
  const errors = [];
  const options = { format: 'mp4', withAudio: false, minutesPerFile: 10, nameOf: () => 'a.mp4' };
  const full = memory(MIN_FREE - 1);
  let recorder = new Recorder(full, options, () => errors.push('told'));
  recorder.take({ type: 'init', data: INIT });
  play(recorder, 0, 1);
  await new Promise((resolve) => setTimeout(resolve, 10));
  play(recorder, 10000, 1);
  await recorder.stop();
  assert.deepStrictEqual([errors, recorder.failure.error], [['told'], 'diskFull']);
  assert.strictEqual(full.files.length, 1);
  assert.strictEqual(countOf(full.files[0]), 25);

  recorder = new Recorder({ ...memory(), open: async () => { throw new Error('EACCES'); } }, options, () => errors.push('again'));
  recorder.take({ type: 'init', data: INIT });
  play(recorder, 0, 3);
  await recorder.stop();
  assert.deepStrictEqual([errors, recorder.failure], [['told'], { error: 'failed', reason: 'EACCES' }]); // stopped before the error came
});

test('REC-3: file names', () => {
  const at = new Date(2026, 0, 2, 3, 4, 5);
  assert.strictEqual(fileNameOf('192.168.0.10', '1', at), '192.168.0.10_ch1_20260102-030405');
  assert.strictEqual(fileNameOf('../../[fe80::1]\\x', '2/3', at), '-..-fe80-1-x_ch2-3_20260102-030405'.replace(/^-?[.-]*/, ''));
  assert.strictEqual(fileNameOf('', '', at), 'camera_ch1_20260102-030405');
});

test('REC-4: the native host writes new files only, in the folder', async () => {
  const { openRecording, writeRecording, closeRecording, defaultFolder } = require(HOST_FILES);
  const folder = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'wisenet-rec-')), 'new', 'folder');
  const text = (value) => Buffer.from(value).toString('base64');
  try {
    assert.ok(path.isAbsolute(defaultFolder()));
    const { id, name } = await openRecording(folder, 'cam.mp4');
    assert.strictEqual(name, 'cam.mp4');
    const [free] = await Promise.all([writeRecording(id, text('hello ')), writeRecording(id, text('world'))]);
    assert.ok(free > 0);
    await assert.rejects(closeRecording(id, text('xx'), 10), /wrong place/);
    await assert.rejects(writeRecording(id, text('x')), /not an open recording/);
    assert.strictEqual(fs.readFileSync(path.join(folder, name), 'utf8'), 'hello world');
    const again = await openRecording(folder, 'cam.mp4');
    assert.strictEqual(again.name, 'cam-2.mp4');
    await writeRecording(again.id, text('hello'));
    await closeRecording(again.id, text('J'), 0);
    assert.strictEqual(fs.readFileSync(path.join(folder, 'cam-2.mp4'), 'utf8'), 'Jello');
    assert.strictEqual(fs.readFileSync(path.join(folder, 'cam.mp4'), 'utf8'), 'hello world');
    for (const bad of ['../x.mp4', 'a/b.mp4', 'a\\b.mp4', '.hidden.mp4', 'x.exe', 'x.mp4.exe', 'c:x.mp4', '', null, 'x\0.mp4']) await assert.rejects(openRecording(folder, bad), /not a file name/, String(bad));
    for (const bad of ['relative/folder', '', null, '../x', folder + '\0']) await assert.rejects(openRecording(bad, 'x.mp4'), /not an absolute/, String(bad));
    assert.deepStrictEqual(fs.readdirSync(folder).sort(), ['cam-2.mp4', 'cam.mp4']);
  } finally {
    fs.rmSync(path.dirname(path.dirname(folder)), { recursive: true });
  }
});

// ---- MPEG-DASH ----
const { DashWriter, codecOf } = load('shared-v2/modules/recording/dashWriter.ts');
const REAL_INIT = new Uint8Array(fs.readFileSync(path.join(__dirname, '..', 'extension', 'fixtures', 'init.mp4')));

test('REC-5: MPEG-DASH segments begin at key frames, and the manifest names what is there', async () => {
  const files = new Map();
  let closed = 0;
  const storage = { open: async (name) => `${name}/manifest.mpd`, write: async (data, file) => { files.set(file, data); return Infinity; }, close: async (end) => { assert.strictEqual(end, null); closed++; } };
  const recorder = new Recorder(storage, { format: 'dash', withAudio: false, minutesPerFile: 10, nameOf: () => 'cam' }, () => assert.fail());
  recorder.take({ type: 'init', data: REAL_INIT });
  const all = play(recorder, 5000, 5);
  await new Promise((resolve) => setTimeout(resolve, 10));
  assert.deepStrictEqual([...files.keys()].sort(), ['manifest.mpd', 'video-00001.m4s', 'video-00002.m4s', 'video-init.mp4']); // plays before Stop
  assert.match(Buffer.from(files.get('manifest.mpd')).toString(), /mediaPresentationDuration="PT4S"/);
  await recorder.stop();
  assert.strictEqual(closed, 1);
  const segments = [1, 2, 3].map((number) => files.get(`video-0000${number}.m4s`));
  const samples = segments.flatMap((segment) => {
    assert.deepStrictEqual(boxesOf(segment).map(({ name }) => name), ['styp', 'moof', 'mdat']);
    const found = samplesInPieces(segment, 1);
    assert.ok(found[0].isKey);
    return found;
  });
  assert.deepStrictEqual(samples.map(({ data }) => data), all.map(({ data }) => [...data]));
  assert.deepStrictEqual(samples.map(({ time }) => time), all.map((_, i) => i * 400));
  assert.deepStrictEqual(boxesOf(files.get('video-init.mp4')).map(({ name }) => name), ['ftyp', 'moov']);
  const manifest = Buffer.from(files.get('manifest.mpd')).toString();
  assert.match(manifest, /type="static"[^>]* mediaPresentationDuration="PT5S"/);
  assert.match(manifest, /codecs="avc1\.[0-9a-f]{6}" width="\d+" height="\d+" bandwidth="\d+"/);
  assert.match(manifest, /<S t="0" d="20000" r="1"\/>\s*<S t="40000" d="10000"\/>/);
  assert.strictEqual(recorder.bytes, [...files].filter(([name]) => name !== 'manifest.mpd').reduce((sum, [, data]) => sum + data.length, 0));
  assert.strictEqual(new DashWriter(REAL_INIT, false, new Date()).finish().length, 0);
});

test('REC-5: codecs', () => {
  const entry = (name, before, ...boxes) => boxesOf(box(name, new Uint8Array(before), ...boxes))[0];
  assert.strictEqual(codecOf(entry('avc1', 78, box('avcC', [1, 0, 0, 0, 255, 225, 0, 4, 0x67, 0x4d, 0x40, 0x1e]))), 'avc1.4d401e');
  // x265, Main, level 2.1, with the 0 0 3 of its NAL unit.
  const sps = [0x42, 1, 1, 1, 0x60, 0, 0, 3, 0, 0x90, 0, 0, 3, 0, 0, 3, 0, 0x3f, 0xa0];
  const hvcC = box('hvcC', new Uint8Array(22), [2, 32, 0, 1, 0, 2, 0x40, 1, 33, 0, 1, 0, sps.length, ...sps]);
  assert.strictEqual(codecOf(entry('hvc1', 78, hvcC)), 'hvc1.1.6.L63.90');
  assert.strictEqual(codecOf(entry('mp4a', 28, box('esds', u32(0), [3, 25, 0, 2, 0, 4, 17, ...new Uint8Array(13), 5, 2, 0x14, 8]))), 'mp4a.40.2');
  assert.throws(() => codecOf(entry('mjpg', 78)), /unknown format/);
});

test('REC-6: the native host makes a new folder; only the manifest is replaced', async () => {
  const { openRecordingFolder, writeRecordingFile, closeRecordingFolder } = require(HOST_FILES);
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'wisenet-rec-'));
  const text = (value) => Buffer.from(value).toString('base64');
  try {
    fs.mkdirSync(path.join(root, 'cam'));
    fs.writeFileSync(path.join(root, 'cam', 'manifest.mpd'), 'mine');
    const { id, name } = await openRecordingFolder(root, 'cam');
    assert.strictEqual(name, 'cam-2');
    const read = (file) => fs.readFileSync(path.join(root, name, file), 'utf8');
    assert.ok(await writeRecordingFile(id, 'video-00001.m4s', text('hello '), true) > 0);
    await assert.rejects(writeRecordingFile(id, 'manifest.mpd', text('x'), false), /not finished/);
    await writeRecordingFile(id, 'video-00001.m4s', text('world'), false);
    assert.strictEqual(read('video-00001.m4s'), 'hello world');
    await assert.rejects(writeRecordingFile(id, 'video-00001.m4s', text('x'), false), /EEXIST/);
    await writeRecordingFile(id, 'manifest.mpd', text('a longer one'), false);
    await writeRecordingFile(id, 'manifest.mpd', text('sho'), true);
    await writeRecordingFile(id, 'manifest.mpd', text('rt'), false);
    assert.strictEqual(read('manifest.mpd'), 'short');
    for (const bad of ['../cam/manifest.mpd', 'x.m4s', 'video-1.m4s', 'video-00001.m4s.exe', '', null]) await assert.rejects(writeRecordingFile(id, bad, '', false), /not a file name/, String(bad));
    for (const bad of ['..', '.', 'a/b', 'a\\b', '', null]) await assert.rejects(openRecordingFolder(root, bad), /not a folder name/, String(bad));
    await assert.rejects(openRecordingFolder('relative', 'x'), /not an absolute/);
    await closeRecordingFolder(id);
    await assert.rejects(writeRecordingFile(id, 'video-00002.m4s', '', false), /not an open recording/);
    assert.strictEqual(fs.readFileSync(path.join(root, 'cam', 'manifest.mpd'), 'utf8'), 'mine');
  } finally {
    fs.rmSync(root, { recursive: true });
  }
});

test('REC-7: the set times', () => {
  const { isDue, nextStart, isTime } = load('shared-v2/modules/recording/schedule.ts');
  const at = (day, hour, minute = 0) => new Date(2026, 0, 4 + day, hour, minute); // day 0 is a Sunday
  const office = { from: '09:00', to: '17:30', days: [1, 2] };
  assert.deepStrictEqual([at(1, 8, 59), at(1, 9), at(1, 17, 29), at(1, 17, 30), at(3, 12)].map((time) => isDue(office, time)), [false, true, true, false, false]);
  // Friday night goes on into Saturday, and Saturday night does not begin.
  const night = { from: '18:00', to: '08:00', days: [5] };
  assert.deepStrictEqual([at(5, 7), at(5, 18), at(6, 7, 59), at(6, 8), at(6, 18), at(7, 7)].map((time) => isDue(night, time)), [false, true, true, false, false, false]);
  const wholeDay = { from: '06:00', to: '06:00', days: [0] };
  assert.deepStrictEqual([at(0, 5), at(0, 6), at(1, 5, 59), at(1, 6)].map((time) => isDue(wholeDay, time)), [false, true, true, false]);
  assert.deepStrictEqual(nextStart(office, at(1, 8)), at(1, 9));
  assert.deepStrictEqual(nextStart(office, at(2, 9)), at(8, 9)); // from Tuesday to the next Monday
  assert.strictEqual(nextStart({ ...office, days: [] }, at(1, 8)), null);
  assert.deepStrictEqual(['24:00', '9:00', '23:59', null].map(isTime), [false, false, true, false]);
});

test('REC-8: old recordings are deleted, and nothing else', async () => {
  const host = require(HOST_FILES);
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'wisenet-rec-'));
  const folder = path.join(root, 'cam');
  const other = path.join(root, 'other');
  const DAY = 86400000;
  const now = Date.now();
  const age = (file, days) => { const time = (now - days * DAY) / 1000; fs.utimesSync(file, time, time); };
  const listing = () => fs.readdirSync(folder).sort();
  const record = async (name, days, size = 1000, into = folder) => {
    const { id } = await host.openRecording(into, name);
    await host.writeRecording(id, Buffer.alloc(size).toString('base64'));
    await host.closeRecording(id, '', 0);
    age(path.join(into, name), days);
  };
  // `later`: the recordings were all begun just now, which counts too.
  const clean = (days, gigabytes, later = 0, into = folder) => host.cleanUpRecordings(into, days, gigabytes, now + later * DAY);
  try {
    await record('a.mp4', 9);
    await record('b.mp4', 5);
    await record('replaced.mp4', 9);
    await record('elsewhere.mp4', 9, 1000, other);
    await record('below.mp4', 9, 1000, path.join(folder, 'sub'));
    // The user's own files: one of the same kind, one in the place of a recording, a link in the place of another.
    fs.writeFileSync(path.join(folder, 'own_ch1_20200101-000000.mp4'), 'mine');
    age(path.join(folder, 'own_ch1_20200101-000000.mp4'), 900);
    fs.writeFileSync(path.join(root, 'draft'), 'mine too');
    fs.renameSync(path.join(root, 'draft'), path.join(folder, 'replaced.mp4'));
    age(path.join(folder, 'replaced.mp4'), 900);
    await record('link.mp4', 9);
    fs.rmSync(path.join(folder, 'link.mp4'));
    fs.symlinkSync(path.join(folder, 'own_ch1_20200101-000000.mp4'), path.join(folder, 'link.mp4'));
    // A folder with something of the user in it.
    const { id, name } = await host.openRecordingFolder(folder, 'dash');
    for (const file of ['video-init.mp4', 'video-00001.m4s', 'manifest.mpd']) {
      await host.writeRecordingFile(id, file, Buffer.alloc(500).toString('base64'), false);
      age(path.join(folder, name, file), 9);
    }
    await host.closeRecordingFolder(id);
    fs.writeFileSync(path.join(folder, name, 'notes.txt'), 'mine');
    const all = ['a.mp4', 'b.mp4', 'dash', 'link.mp4', 'own_ch1_20200101-000000.mp4', 'replaced.mp4', 'sub'];

    for (const limits of [[0, 0], [undefined, null], ['1', '1'], [-1, NaN]]) assert.deepStrictEqual(await clean(...limits, 30), { deleted: 0, bytes: 0 });
    assert.deepStrictEqual(await clean(1, 1e-9), { deleted: 0, bytes: 0 }); // just begun: perhaps not finished
    assert.deepStrictEqual(listing(), all);
    await assert.rejects(host.cleanUpRecordings('cam', 1, 0), /not an absolute/);
    assert.deepStrictEqual(await clean(1, 0, 30, path.join(root, 'missing')), { deleted: 0, bytes: 0 });

    // A range that the user saved is not in the list.
    const kept = [await host.openRecording(folder, 'kept.mp4', true), await host.openRecordingFolder(folder, 'kept', true)];
    await host.closeRecording(kept[0].id, '', 0);
    await host.closeRecordingFolder(kept[1].id);
    assert.deepStrictEqual(await clean(1, 1e-9, 0), { deleted: 0, bytes: 0 });

    // By size: the oldest first, until the rest fits. a (1000), b (1000) and dash (1500) are 3500 bytes.
    assert.deepStrictEqual(await clean(0, 2600 / 1e9, 1), { deleted: 1, bytes: 1000 });
    assert.deepStrictEqual(listing(), [...all.slice(1), 'kept', 'kept.mp4'].sort());
    // By age, a day apart: the rest of the list, and not the user's files.
    assert.deepStrictEqual(await clean(2, 0, 1), { deleted: 0, bytes: 0 });
    assert.deepStrictEqual(await clean(2, 0, 3), { deleted: 2, bytes: 2500 });
    assert.deepStrictEqual(listing(), ['dash', 'kept', 'kept.mp4', 'link.mp4', 'own_ch1_20200101-000000.mp4', 'replaced.mp4', 'sub']);
    assert.deepStrictEqual(fs.readdirSync(path.join(folder, 'dash')), ['notes.txt']);
    assert.strictEqual(fs.readFileSync(path.join(folder, 'replaced.mp4'), 'utf8'), 'mine too');
    assert.strictEqual(fs.readFileSync(path.join(folder, 'own_ch1_20200101-000000.mp4'), 'utf8'), 'mine');
    assert.ok(fs.existsSync(path.join(other, 'elsewhere.mp4')) && fs.existsSync(path.join(folder, 'sub', 'below.mp4')));
  } finally {
    fs.rmSync(root, { recursive: true });
  }
});

test('REC-9: when an event asks for recording', () => {
  const { EventWatch } = load('shared-v2/modules/recording/eventWatch.ts');
  const motion = (value, propertyOperation = 'Changed', key = []) => ({
    topicPath: 'VideoSource/MotionAlarm', propertyOperation, source: [{ name: 'Source', value: 'V1' }], key, data: [{ name: 'State', value }],
  });
  const S = 1000;
  const watch = new EventWatch(30 * S);
  assert.strictEqual(watch.isActive(0), false);
  watch.noteOnvif(motion('true', 'Initialized'), 0); // on since before: nothing happens now
  assert.strictEqual(watch.isActive(1), false);
  watch.note(10 * S); // a rule
  assert.deepStrictEqual([39 * S, 41 * S].map((at) => watch.isActive(at)), [true, false]);
  // As long as the motion goes on, and 30 s more.
  watch.noteOnvif(motion('true'), 100 * S);
  assert.strictEqual(watch.isActive(250 * S), true);
  watch.noteOnvif(motion('false'), 250 * S);
  assert.deepStrictEqual([279 * S, 281 * S].map((at) => watch.isActive(at)), [true, false]);
  watch.noteOnvif(motion('false'), 300 * S); // it was off already
  assert.strictEqual(watch.isActive(301 * S), false);
  // An "off" without a key is for every key; one that never comes ends after 5 minutes without a message.
  watch.noteOnvif(motion('true', 'Changed', [{ name: 'Object', value: '7' }]), 400 * S);
  watch.noteOnvif(motion('false'), 410 * S);
  assert.strictEqual(watch.isActive(441 * S), false);
  watch.noteOnvif(motion('true'), 500 * S);
  watch.noteOnvif(motion('true'), 700 * S);
  assert.deepStrictEqual([999 * S, 1001 * S].map((at) => watch.isActive(at)), [true, false]);
  watch.noteOnvif({ ...motion('x'), data: [{ name: 'ObjectId', value: '15' }] }, 2000 * S); // a pulse
  assert.deepStrictEqual([2029 * S, 2031 * S].map((at) => watch.isActive(at)), [true, false]);
});

test('REC-9: the seconds before an event', () => {
  const { BeforeBuffer } = load('shared-v2/modules/recording/eventWatch.ts');
  const buffer = new BeforeBuffer();
  const feed = (from, seconds, keyEvery = 1) => { for (let i = 0; i < seconds * 25; i++) buffer.add(video((from * 25 + i) * 400, sample(i % (25 * keyEvery) === 0))); };
  const times = () => buffer.take().map(({ decodeTime }) => decodeTime / 10000);
  buffer.add(video(0, sample(false))); // no key frame yet
  buffer.add(audio(0, sample(true)));
  assert.deepStrictEqual(buffer.take(), []);
  feed(0, 20);
  buffer.add(audio(199000, sample(true, 640)));
  const kept = buffer.take();
  assert.strictEqual(kept[0].decodeTime, 140000); // 5 s and more, from a key frame
  assert.ok(kept[0].samples[0].isKeyFrame);
  assert.strictEqual(kept.at(-1).type, 'audio');
  assert.deepStrictEqual(buffer.take(), []); // once
  feed(0, 25, 10); // a key frame every 10 s
  assert.strictEqual(times()[0], 10);
  feed(100, 3);
  feed(0, 2); // the clock was set back
  assert.strictEqual(times()[0], 0);
  const big = { ...sample(true), data: new Uint8Array(30 * 1024 ** 2) };
  for (let i = 0; i < 4; i++) buffer.add(video(i * 400, big));
  assert.strictEqual(buffer.take().length, 2); // 64 MB at most
});

// ---- Evidence files ----
const crypto = require('node:crypto');
const { Sha256 } = load('shared-v2/modules/recording/sha256.ts');
const evidence = load('shared-v2/modules/recording/evidence.ts');

test('REC-10: SHA-256 in pieces is the same as in one', () => {
  for (const length of [0, 1, 55, 56, 63, 64, 65, 119, 120, 1000, 100003]) {
    const data = crypto.randomBytes(length);
    const hash = new Sha256();
    for (let at = 0, step = 1; at < length; at += step, step = (step * 7) % 1000 + 1) hash.update(data.subarray(at, at + step));
    assert.strictEqual(hash.digest(), crypto.createHash('sha256').update(data).digest('hex'), String(length));
  }
});

test('REC-10: an evidence file tells whether a recording was changed', async () => {
  const host = require(HOST_FILES);
  const { evidenceKey } = require(path.join(path.dirname(HOST_FILES), 'recordingEvidence.js'));
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'wisenet-rec-'));
  const fileOf = (...names) => new File([fs.readFileSync(path.join(root, ...names))], names.at(-1));
  const check = (json, files) => evidence.checkEvidence(json, evidence.openChosen(files), () => {});
  const results = ({ isSigned, files }) => [isSigned, ...files.map(({ result }) => result)];
  try {
    const { id } = await host.openRecording(root, 'cam.mp4');
    await host.writeRecording(id, Buffer.alloc(9 * 1024 ** 2, 7).toString('base64')); // more than one piece
    assert.deepStrictEqual(await host.closeRecording(id, Buffer.from('J').toString('base64'), 0, { model: 'PNM-1', seconds: 1.23456, sound: false, password: 'x', address: 5 }), {});
    const json = evidence.parseEvidence(fs.readFileSync(path.join(root, 'cam.mp4.evidence.json'), 'utf8'));
    assert.deepStrictEqual(json.signed.details, { model: 'PNM-1', seconds: 1.235, sound: false }); // only what is known
    assert.strictEqual(json.publicKey, evidenceKey());
    assert.match(await evidence.fingerprintOf(json.publicKey), /^([0-9A-F]{4} ){3}[0-9A-F]{4}$/);
    const video = fileOf('cam.mp4');
    assert.deepStrictEqual(results(await check(json, [video])), [true, 'same']);
    const bytes = fs.readFileSync(path.join(root, 'cam.mp4'));
    bytes[8 * 1024 ** 2 + 5] ^= 1;
    assert.deepStrictEqual(results(await check(json, [new File([bytes], 'cam.mp4')])), [true, 'changed']);
    assert.deepStrictEqual(results(await check(json, [new File([bytes.subarray(1)], 'cam.mp4')])), [true, 'changed']);
    assert.deepStrictEqual(results(await check(json, [])), [true, 'missing']);
    // Whoever changes the video cannot make the evidence file fit without the key.
    const forged = structuredClone(json);
    forged.signed.files[0].sha256 = crypto.createHash('sha256').update(bytes).digest('hex');
    assert.deepStrictEqual(results(await check(forged, [new File([bytes], 'cam.mp4')])), [false, 'same']);
    assert.strictEqual((await check({ ...json, publicKey: 'AAAA' }, [video])).isSigned, false);
    for (const bad of ['', 'x', '{}', JSON.stringify({ ...json, version: 2 }), JSON.stringify({ ...json, signed: { ...json.signed, files: [] } })]) assert.strictEqual(evidence.parseEvidence(bad), null);

    // MPEG-DASH: one evidence file, in the folder. Without details there is none.
    const dash = await host.openRecordingFolder(root, 'dash');
    for (const name of ['video-init.mp4', 'video-00001.m4s', 'manifest.mpd']) await host.writeRecordingFile(dash.id, name, Buffer.from(name).toString('base64'), false);
    assert.deepStrictEqual(await host.closeRecordingFolder(dash.id, {}), {});
    const dashJson = evidence.parseEvidence(fs.readFileSync(path.join(root, 'dash', 'dash.evidence.json'), 'utf8'));
    assert.deepStrictEqual(results(await check(dashJson, fs.readdirSync(path.join(root, 'dash')).map((name) => fileOf('dash', name)))), [true, 'same', 'same', 'same']);
    const plain = await host.openRecording(root, 'plain.mp4');
    assert.deepStrictEqual(await host.closeRecording(plain.id, '', 0), {});

    // An existing file stays; the recording is there all the same.
    const taken = await host.openRecording(root, 'taken.mp4');
    fs.writeFileSync(path.join(root, 'taken.mp4.evidence.json'), 'mine');
    assert.match((await host.closeRecording(taken.id, '', 0, {})).evidenceError, /EEXIST/);

    // Cleaning up takes our evidence files too, and not that one.
    assert.strictEqual((await host.cleanUpRecordings(root, 1, 0, Date.now() + 3 * 86400000)).deleted, 4);
    assert.deepStrictEqual(fs.readdirSync(root), ['taken.mp4.evidence.json']);
  } finally {
    fs.rmSync(root, { recursive: true });
  }
});

// ---- The list of recordings (FR-12) ----
const { chosen, isBusy, nextOf, sorted } = load('shared-v2/modules/recording/recordedFiles.ts');
const { parseDash, segmentAt } = load('shared-v2/modules/recording/dashPlayer.ts');

test('REC-12: what the names of recordings tell', () => {
  const file = (id, name, more = {}) => ({ id, name, folder: '/r', isFolder: !name.endsWith('.mp4'), size: 1, changed: 0, hasEvidence: false, ...more });
  const list = sorted([file('1', '10.0.0.1_ch1_20261231-235959.mp4'), file('2', '10.0.0.1_ch1_20270101-000000-10.mp4'), file('3', '10.0.0.1_ch1_20270101-000000-2'),
    file('4', 'gate_1.local_ch2_20270101-000000.mp4'), file('5', 'holiday.mp4'), file('6', '10.0.0.1_ch1_2027.mp4')]);
  assert.deepStrictEqual(list.map(({ id }) => id), ['2', '3', '4', '1']);
  assert.deepStrictEqual([list[2].address, list[2].channel, list[2].day, list[2].time], ['gate_1.local', '2', '2027-01-01', '00:00:00']);
  assert.deepStrictEqual(chosen(list, '10.0.0.1/1', '2027-01-01').map(({ id }) => id), ['2', '3']);
  assert.deepStrictEqual([0, 20_000, -20_000].map((age) => isBusy({ changed: 1e12 - age }, 1e12)), [true, false, false]); // also after a wrong clock
  assert.strictEqual(nextOf(list, list[3]).id, '3');
  assert.strictEqual(nextOf(list, list[0]), undefined);
});

test('REC-12: the manifest that this program writes is read again', () => {
  const text = fs.readFileSync(path.join(__dirname, '..', 'extension', 'fixtures', 'vp9', 'manifest.mpd'), 'utf8');
  const { duration, tracks: [track, ...others] } = parseDash(text);
  assert.strictEqual(duration, 4);
  assert.strictEqual(others.length, 0);
  assert.match(track.type, /^video\/mp4; codecs="vp09\./);
  assert.strictEqual(track.segments.length, 4);
  assert.deepStrictEqual([0, 0.95, 1, 2.5, 4, 9].map((second) => segmentAt(track, second)), [0, 1, 1, 2, -1, -1]);
  for (const bad of ['', '<MPD/>', text.replace('video-init.mp4', '../../secret'), text.replace('PT4.0S', 'P1D')]) assert.strictEqual(parseDash(bad), null);
});

const LIBRARY = path.join(path.dirname(HOST_FILES), 'recordingLibrary.js');
test('REC-13: the native host lists recordings and gives out nothing else', async () => {
  const http = require('http');
  const { listRecordings, rangeOf } = require(LIBRARY);
  const host = require(HOST_FILES);
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'wisenet-rec-'));
  const [folder, other] = [path.join(root, 'set'), path.join(root, 'other')];
  const ask = (url, { headers = {}, method = 'GET' } = {}) => new Promise((resolve, reject) => {
    const { port, pathname } = new URL(url);
    http.request({ host: '127.0.0.1', port, path: url.includes('..') ? url.slice(url.indexOf('/', 8)) : pathname, method, headers }, (answer) => {
      const pieces = [];
      answer.on('data', (piece) => pieces.push(piece)).on('end', () => resolve({ status: answer.statusCode, headers: answer.headers, body: Buffer.concat(pieces).toString() }));
    }).on('error', reject).end();
  });
  try {
    for (const one of [folder, other]) fs.mkdirSync(one);
    const write = (name, text) => fs.writeFileSync(path.join(folder, name), text);
    write('10.0.0.1_ch1_20270101-100000.mp4', '0123456789');
    write('10.0.0.1_ch1_20270101-100000.mp4.evidence.json', '{}');
    write('secret.txt', 'secret');
    write('holiday.mp4', 'mine');
    fs.symlinkSync(path.join(folder, 'secret.txt'), path.join(folder, '10.0.0.1_ch1_20270101-110000.mp4'));
    fs.mkdirSync(path.join(folder, '10.0.0.2_ch1_20270101-100000'));
    write('10.0.0.2_ch1_20270101-100000/manifest.mpd', '<MPD/>');
    write('10.0.0.2_ch1_20270101-100000/video-00001.m4s', 'segment');
    write('10.0.0.2_ch1_20270101-100000/notes.txt', 'mine');
    fs.mkdirSync(path.join(folder, '10.0.0.3_ch1_20270101-100000')); // no manifest
    // Made by this program in another folder, and one that was replaced there since.
    for (const name of ['10.0.0.4_ch1_20270101-100000.mp4', '10.0.0.5_ch1_20270101-100000.mp4']) {
      const { id } = await host.openRecording(other, name);
      await host.closeRecording(id, '', 0);
    }
    fs.writeFileSync(path.join(root, 'draft'), 'mine too');
    fs.renameSync(path.join(root, 'draft'), path.join(other, '10.0.0.5_ch1_20270101-100000.mp4'));

    const { url } = await listRecordings(folder);
    assert.match(url, /^http:\/\/127\.0\.0\.1:\d+\/[0-9a-f]{48}\/$/);
    const list = JSON.parse((await ask(`${url}list`)).body).filter((one) => one.folder.startsWith(root)).sort((a, b) => a.name.localeCompare(b.name));
    assert.deepStrictEqual(list.map(({ name, size, isFolder, hasEvidence }) => [name.slice(0, 8), size, isFolder, hasEvidence]),
      [['10.0.0.1', 10, false, true], ['10.0.0.2', null, true, false], ['10.0.0.4', 0, false, false]]);
    const [file, dash] = list.map(({ id }) => `${url}${id}/`);
    const whole = await ask(`${file}video`, { headers: { Origin: 'chrome-extension://abc' } });
    assert.deepStrictEqual([whole.status, whole.body, whole.headers['access-control-allow-origin']], [200, '0123456789', 'chrome-extension://abc']);
    const part = await ask(`${file}video`, { headers: { Range: 'bytes=2-4', Origin: 'https://example.com' } });
    assert.deepStrictEqual([part.status, part.body, part.headers['content-range'], part.headers['access-control-allow-origin']], [206, '234', 'bytes 2-4/10', undefined]);
    assert.strictEqual((await ask(`${file}video`, { headers: { Range: 'bytes=10-' } })).status, 416);
    // A player that is moved drops its requests: no file stays open.
    await Promise.all(Array.from({ length: 30 }, (_, i) => new Promise((resolve) => {
      const request = http.get(`${file}video`, { agent: false });
      request.on('error', () => {}).on('close', resolve);
      request.on('socket', (socket) => socket.on('connect', () => setTimeout(() => request.destroy(), i % 3)));
    })));
    if (process.platform === 'linux') {
      const open = () => fs.readdirSync('/proc/self/fd').filter((fd) => { try { return fs.readlinkSync(`/proc/self/fd/${fd}`).endsWith('10.0.0.1_ch1_20270101-100000.mp4'); } catch { return false; } }).length;
      for (let i = 0; i < 50 && open() > 0; i++) await new Promise((resolve) => setTimeout(resolve, 20));
      assert.strictEqual(open(), 0);
    }
    assert.strictEqual((await ask(`${file}evidence`)).body, '{}');
    assert.strictEqual((await ask(`${dash}video-00001.m4s`)).body, 'segment');
    for (const name of ['notes.txt', 'evidence', 'video', '../secret.txt', 'video-00002.m4s', '%2e%2e/secret.txt', '']) assert.strictEqual((await ask(dash + name)).status, 404, name);
    assert.strictEqual((await ask(`${file}manifest.mpd`)).status, 404);
    assert.strictEqual((await ask(url.replace(/[0-9a-f]{48}/, '0'.repeat(48)) + 'list')).status, 403);
    assert.strictEqual((await ask(`${url}list`, { headers: { Host: 'evil.example' } })).status, 403);
    assert.strictEqual((await ask(`${file}video`, { method: 'DELETE' })).status, 405);
    // Replaced by a link after it was listed; and a new list makes the old addresses useless.
    fs.rmSync(path.join(folder, '10.0.0.1_ch1_20270101-100000.mp4'));
    fs.symlinkSync(path.join(folder, 'secret.txt'), path.join(folder, '10.0.0.1_ch1_20270101-100000.mp4'));
    assert.strictEqual((await ask(`${file}video`)).status, 404);
    await listRecordings('');
    assert.strictEqual((await ask(`${dash}video-00001.m4s`)).status, 404);
    await assert.rejects(listRecordings('relative'), /not an absolute/);
    assert.deepStrictEqual([rangeOf('bytes=-3', 10), rangeOf('bytes=5-99', 10), rangeOf('bytes=0-1,4-5', 10), rangeOf(undefined, 10)],
      [{ start: 7, end: 9, isPart: true }, { start: 5, end: 9, isPart: true }, { start: 0, end: 9, isPart: false }, { start: 0, end: 9, isPart: false }]);
  } finally {
    fs.rmSync(root, { recursive: true });
  }
});

// ---- A part of a recording (FR-13) ----
const reading = { ...load('shared-v2/modules/recording/recordingReader.ts'), ...load('shared-v2/modules/recording/savePart.ts') };

test('REC-14: a part has the same samples, from the key frame before it', async () => {
  // 6 s with a key frame each second, pictures that are shown 200 later than they are decoded, and sound from 0.3 s on.
  const [pictures, sounds] = [Array.from({ length: 60 }, (_, i) => sample(i % 10 === 0, 1000, 200 + (i % 3) * 100)), Array.from({ length: 57 }, () => sample(true, 1000))];
  const feed = (writer) => pictures.flatMap((picture, i) => [...writer.add(video(i * 1000, picture)), ...(i < 3 ? [] : writer.add(audio(i * 1000 + 200, sounds[i - 3])))]);
  const writer = new Mp4Writer(INIT, true, new Date());
  const cutOff = joinAll([writer.head, ...feed(writer)]);
  const { append, patch, offset } = writer.finish();
  const finished = joinAll([cutOff, append]);
  finished.set(patch, offset);
  const folder = new DashWriter(REAL_INIT, false, new Date());
  const files = new Map();
  const put = (list) => list.forEach(({ file, data }) => files.set(file, data));
  put(folder.head);
  pictures.forEach((picture, i) => put(folder.add(video(i * 1000, picture))));
  put(folder.finish());
  const { tracks } = parseDash(Buffer.from(files.get('manifest.mpd')).toString());

  const reads = [];
  const from = (data) => reading.openMp4(async (a, b) => { reads.push(b - a); return data.slice(a, b); });
  const save = async (reader, begin, end, signal = new AbortController().signal) => {
    const pieces = [];
    let close = null;
    const recorder = await reading.savePart(reader, begin, end, { open: async (name) => `${name}.mp4`, write: async (data) => { pieces.push(data); return 2 ** 40; }, close: async (last, details) => { close = { last, details }; return null; } }, 'part', { cutFrom: 'x' }, signal, () => {});
    if (close === null) return { recorder, file: null };
    const file = joinAll([...pieces, close.last.append]);
    file.set(close.last.patch, close.last.offset);
    const traks = boxesOf(find(file, 'moov')).filter(({ name }) => name === 'trak').map(({ content }) => samplesInFinalTable(file, content));
    return { recorder, file, traks, details: close.details };
  };
  const data = (list) => list.map((one) => [...one.data]);
  const checkPictures = ({ traks }, first, last, name) => assert.deepStrictEqual(traks[0].samples, data(pictures.slice(first, last)), name);

  for (const [name, source] of [['finished', finished], ['cut off', cutOff]]) {
    const part = await save(await from(source), 2.55, 4.25);
    checkPictures(part, 20, 43, name);
    // Sound from the first picture on; its place to the picture stays.
    assert.ok(part.traks[1].samples.length >= 20, name);
    const begins = data(sounds).findIndex((one) => String(one) === String(part.traks[1].samples[0]));
    assert.ok(Math.abs(begins + 3 - 20) <= 1, `${name}: sound ${begins}`);
    assert.deepStrictEqual(part.traks[1].samples, data(sounds.slice(begins, begins + part.traks[1].samples.length)), name);
    assert.deepStrictEqual(part.details, { cutFrom: 'x' });
    assert.ok(Math.abs(part.recorder.seconds - 2.3) < 0.01, name);
  }
  // The start exactly at a key frame, as it is shown; the whole; only the end.
  checkPictures(await save(await from(finished), 3, 3.5), 30, 35, 'at a key frame');
  const whole = await save(await from(finished), 0, 99);
  checkPictures(whole, 0, 60, 'all');
  assert.strictEqual(whole.traks[1].samples.length, 57);
  checkPictures(await save(await from(finished), 5.95, 99), 50, 60, 'end');
  // A part of a part: picture 20 is shown after 2 s, so the first part begins with picture 10.
  checkPictures(await save(await from((await save(await from(finished), 2, 5)).file), 1.2, 1.5), 20, 25, 'twice');
  // Only what is needed is read: never the whole of a large file.
  reads.length = 0;
  await save(await from(finished), 2.55, 2.6);
  assert.ok(reads.every((size) => size < finished.length / 2));

  const loads = [];
  const dash = await reading.openDash(tracks, async (file) => { loads.push(file); return files.get(file); });
  checkPictures(await save(dash, 4.1, 5), 40, 50, 'MPEG-DASH');
  assert.ok(!loads.includes('video-00001.m4s'), loads.join());
  checkPictures(await save(dash, 0, 99), 0, 60, 'MPEG-DASH, all');

  const stopped = new AbortController();
  stopped.abort();
  assert.strictEqual((await save(await from(finished), 0, 5, stopped.signal)).file, null);
  for (const bad of [new Uint8Array(0), Uint8Array.from(Buffer.from('no video at all, only text')), finished.subarray(0, 100)]) await assert.rejects(from(bad), /./);
  await assert.rejects(save(await from(finished.slice()), 0, 1).then(async () => { const short = finished.slice(); const reader = await reading.openMp4(async (a, b) => (b - a > 20 && a > 0 && b < finished.length - append.length ? short.slice(a, a + 5) : short.slice(a, b))); await save(reader, 0, 2); }), /shorter/);
});

// ---- A copy with people hidden (FR-14) ----
test('REC-15: what is hidden, and when', () => {
  const { FoundAreas, drawnAt, pixelsOf } = load('shared-v2/modules/recording/hideAreas.ts');
  const person = (x, more = {}) => ({ className: 'person', confidence: 0.5, x, y: 0.4, width: 0.1, height: 0.3, ...more });
  const areas = new FoundAreas();
  areas.add(2, [person(0.1)]);
  areas.add(2.2, [person(0.12), person(0.7, { className: 'car' })]);
  areas.add(2.4, [person(0.7, { className: 'truck' })]); // the person is lost once; the model changes its mind about the car
  areas.add(3, [person(0.2)]);
  assert.deepStrictEqual([areas.count('person'), areas.count('vehicle')], [1, 1]);
  const at = (time, kinds = ['person']) => areas.at(time, kinds);
  const holds = (area, { x, y, width, height }) => area.x <= x && area.y <= y && area.x + area.width >= x + width && area.y + area.height >= y + height;
  assert.strictEqual(at(0.9).length, 0);
  assert.ok(holds(at(1)[0], person(0.1))); // from a second before
  assert.ok(holds(at(2)[0], person(0.1)) && at(2)[0].width > 0.12);
  assert.ok(holds(at(2.6)[0], person(0.12)) && holds(at(2.6)[0], person(0.2))); // both places while it is lost
  assert.ok(holds(at(4)[0], person(0.2)));
  assert.strictEqual(at(4.1).length, 0);
  assert.strictEqual(at(2.3, ['person', 'vehicle']).length, 2);
  // Never beyond the picture.
  const edge = new FoundAreas();
  edge.add(0, [person(0.95, { y: 0, width: 0.05 })]);
  const { x, y, width } = edge.at(0, ['person'])[0];
  assert.ok(x < 0.95 && y === 0 && Math.abs(x + width - 1) < 1e-9);
  assert.deepStrictEqual(pixelsOf({ x: 0.101, y: 0, width: 0.1, height: 1 }, 100, 50), { x: 10, y: 0, width: 11, height: 50 });
  const drawn = [{ x: 0, y: 0, width: 1, height: 1, from: 2, to: 3 }];
  assert.deepStrictEqual([1.9, 2, 3, 3.1].map((time) => drawnAt(drawn, time).length), [0, 1, 1, 0]);
});

test('REC-16: an init segment for WebCodecs and back', () => {
  const { decoderConfigOf, initWith, timescaleOf } = load('shared-v2/modules/recording/videoCodec.ts');
  const config = decoderConfigOf(REAL_INIT);
  assert.match(config.codec, /^avc1\.[0-9a-f]{6}$/);
  assert.ok(config.codedWidth > 0 && config.codedHeight > 0 && config.description[0] === 1);
  assert.ok(timescaleOf(REAL_INIT) > 0);
  const same = decoderConfigOf(initWith(REAL_INIT, config, false));
  assert.deepStrictEqual({ ...same, description: [...same.description] }, { ...config, description: [...config.description] });
  const vp9 = decoderConfigOf(initWith(REAL_INIT, { codec: 'vp09.00.51.08', codedWidth: 1280, codedHeight: 720 }, false));
  assert.deepStrictEqual(vp9, { codec: 'vp09.00.51.08', codedWidth: 1280, codedHeight: 720 });
  const traks = (init) => boxesOf(find(init, 'moov')).filter(({ name }) => name === 'trak').length;
  assert.deepStrictEqual([true, false].map((sound) => traks(initWith(REAL_INIT, config, sound))), [traks(REAL_INIT), 1]);
  assert.throws(() => initWith(REAL_INIT, { codec: 'av01.0.08M.08', codedWidth: 2, codedHeight: 2 }, false), /av01/);
  assert.throws(() => decoderConfigOf(new Uint8Array(0)));
});

test('REC-17: the name of a copy with people hidden', () => {
  const file = (id, name, more = {}) => ({ id, name, folder: '/r', isFolder: false, size: 1, changed: new Date(2027, 0, 1, 12).getTime(), hasEvidence: false, ...more });
  const list = sorted([file('1', '10.0.0.1_ch1_20270101-100000.mp4'), file('2', '10.0.0.1_ch1_20270101-100500_hidden.mp4'), file('3', '10.0.0.1_ch1_20270101-100500_hidden-2.mp4'), file('4', '10.0.0.1_ch1_20270101-110000.mp4')]);
  assert.deepStrictEqual(list.map(({ id, isHidden }) => [id, isHidden]), [['4', false], ['3', true], ['2', true], ['1', false]]);
  assert.strictEqual(nextOf(list, list[3]).id, '4'); // a recording does not go on with a copy
  const { recordingAt } = load('shared-v2/modules/recording/recordedFiles.ts');
  assert.strictEqual(recordingAt(list, '10.0.0.1/1', new Date(2027, 0, 1, 10, 6).getTime()).recording.id, '1');
});
