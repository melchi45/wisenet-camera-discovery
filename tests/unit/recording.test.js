'use strict';

// docs/recording/TC.md REC-1 to REC-6 (src/shared-v2/modules/recording/, native-host/recordingFiles.ts).

const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const esbuild = require('esbuild');

const load = (file, platform = 'browser') => {
  const { outputFiles } = esbuild.buildSync({ entryPoints: [path.join(__dirname, '..', '..', 'src', file)], bundle: true, write: false, format: 'cjs', target: 'es2020', platform });
  const mod = { exports: {} };
  new Function('module', 'exports', 'require', outputFiles[0].text)(mod, mod.exports, require);
  return mod.exports;
};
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
  const { openRecording, writeRecording, closeRecording, defaultFolder } = load('chrome-extension/native-host/recordingFiles.ts', 'node');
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
  const { openRecordingFolder, writeRecordingFile, closeRecordingFolder } = load('chrome-extension/native-host/recordingFiles.ts', 'node');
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
