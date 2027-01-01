// Reads the samples of a recording of this program again (docs/recording/ FR-13), to
// save a part of it: a finished MP4 file by its tables, one that was cut off and
// MPEG-DASH by their pieces. DOM-free. Nothing is decoded.

import type { DashTrack } from './dashPlayer';
import { AUDIO, box, boxesOf, find, fullBox, join, readU32, u32, VIDEO, withU32, type Box, type MediaData, type MediaSample } from './samples';

/** Bytes `from` up to, without, `to`; fewer at the end. */
export type ReadBytes = (from: number, to: number) => Promise<Uint8Array>;

/** Presentation times in seconds, as a player shows them. */
export interface RecordingReader {
  /** What the player would give first. */
  init: Uint8Array;
  /** From the last key frame at or before `from`; about a second at a time. */
  samples(from: number, to: number): AsyncGenerator<MediaData>;
}

interface TrackHead { id: number; timescale: number; trak: Uint8Array }
/** `at`: in the file, or in the data of the piece. */
interface Placed { time: number; duration: number; offset: number; isKeyFrame: boolean; at: number; size: number }

const view = (data: Uint8Array): DataView => new DataView(data.buffer, data.byteOffset, data.byteLength);

/** A `trak` without samples, times and edits of its own. */
function emptyTrak(trak: Box): TrackHead {
  const inside = boxesOf(trak.content);
  const mdia = boxesOf(find(inside, 'mdia').content);
  const minf = boxesOf(find(mdia, 'minf').content);
  const [tkhd, mdhd] = [find(inside, 'tkhd').bytes, find(mdia, 'mdhd').bytes];
  const stbl = box('stbl', find(boxesOf(find(minf, 'stbl').content), 'stsd').bytes, fullBox('stts', 0, 0, u32(0)), fullBox('stsc', 0, 0, u32(0)), fullBox('stsz', 0, 0, u32(0), u32(0)), fullBox('stco', 0, 0, u32(0)));
  return {
    id: readU32(tkhd, tkhd[8] === 1 ? 28 : 20), timescale: readU32(mdhd, mdhd[8] === 1 ? 28 : 20),
    trak: box('trak', withU32(tkhd, 8 + (tkhd[8] === 1 ? 32 : 20), 0),
      box('mdia', withU32(mdhd, 8 + (mdhd[8] === 1 ? 28 : 16), 0), find(mdia, 'hdlr').bytes, box('minf', ...minf.filter(({ name }) => name !== 'stbl').map(({ bytes }) => bytes), stbl))),
  };
}

/** `moov`: its content. */
function headOf(ftyp: Uint8Array, moov: Uint8Array): { init: Uint8Array; tracks: TrackHead[] } {
  const boxes = boxesOf(moov);
  const tracks = boxes.filter(({ name }) => name === 'trak').map(emptyTrak);
  const video = tracks.find(({ id }) => id === VIDEO);
  if (video === undefined) throw new Error('no video');
  // Times of both tracks are compared without conversion, as the player has one clock for all.
  const used = tracks.filter(({ timescale }) => timescale === video.timescale);
  return { init: join([ftyp, box('moov', find(boxes, 'mvhd').bytes, ...used.map(({ trak }) => trak))]), tracks: used };
}

// ---- A finished file ----

/** All samples of one `trak` in a finished file. */
function tableOf(trak: Box, movieTimescale: number, timescale: number): Placed[] {
  const inside = boxesOf(trak.content);
  const stbl = boxesOf(find(boxesOf(find(boxesOf(find(inside, 'mdia').content), 'minf').content), 'stbl').content);
  const table = (name: string): DataView | null => { const found = stbl.find((one) => one.name === name); return found === undefined ? null : view(found.content); };
  const [stts, ctts, stss, stsc, stsz] = ['stts', 'ctts', 'stss', 'stsc', 'stsz'].map(table);
  const chunks = table('co64') ?? table('stco');
  if (stts === null || stsc === null || stsz === null || chunks === null) throw new Error('no sample table');
  const isWide = table('co64') !== null;
  // Sound that begins later has an empty stretch first.
  const edts = inside.find(({ name }) => name === 'edts');
  const elst = edts === undefined ? null : view(find(boxesOf(edts.content), 'elst').content);
  const delay = elst !== null && elst.getUint8(0) === 0 && elst.getUint32(4) > 1 && elst.getInt32(12) === -1 ? elst.getUint32(8) / movieTimescale * timescale : 0;

  const count = stsz.getUint32(8);
  const samples: Placed[] = [];
  const keys = stss === null ? null : new Set(Array.from({ length: stss.getUint32(4) }, (_, i) => stss.getUint32(8 + i * 4)));
  let time = Math.round(delay);
  for (let run = 0, i = 0; run < stts.getUint32(4); run++) {
    const duration = stts.getUint32(12 + run * 8);
    for (let left = stts.getUint32(8 + run * 8); left > 0 && i < count; left--, i++) {
      samples.push({ time, duration, offset: 0, isKeyFrame: keys === null || keys.has(i + 1), at: 0, size: stsz.getUint32(4) || stsz.getUint32(12 + i * 4) });
      time += duration;
    }
  }
  if (ctts !== null) {
    for (let run = 0, i = 0; run < ctts.getUint32(4); run++) for (let left = ctts.getUint32(8 + run * 8); left > 0 && i < samples.length; left--) samples[i++].offset = ctts.getInt32(12 + run * 8);
  }
  for (let chunk = 0, run = 0, i = 0; chunk < chunks.getUint32(4); chunk++) {
    while (run + 1 < stsc.getUint32(4) && stsc.getUint32(8 + (run + 1) * 12) <= chunk + 1) run++;
    let at = isWide ? chunks.getUint32(8 + chunk * 8) * 2 ** 32 + chunks.getUint32(12 + chunk * 8) : chunks.getUint32(8 + chunk * 4);
    for (let left = stsc.getUint32(12 + run * 12); left > 0 && i < samples.length; left--) {
      samples[i].at = at;
      at += samples[i++].size;
    }
  }
  return samples;
}

const media = (id: number, timescale: number, samples: readonly Placed[], dataOf: (one: Placed) => Uint8Array): MediaData => ({
  type: id === VIDEO ? 'video' : 'audio', timescale, decodeTime: samples[0].time,
  samples: samples.map((one): MediaSample => ({ data: dataOf(one), duration: one.duration, compositionTimeOffset: one.offset, isKeyFrame: one.isKeyFrame })),
});

/** The last key frame that is shown at or before `from`. */
const keyBefore = (video: readonly Placed[], from: number): number => video.reduce((found, one, i) => (one.isKeyFrame && one.time + one.offset <= from ? i : found), -1);

function finishedReader(ftyp: Uint8Array, moov: Uint8Array, read: ReadBytes): RecordingReader {
  const { init, tracks } = headOf(ftyp, moov);
  const boxes = boxesOf(moov);
  const mvhd = find(boxes, 'mvhd').content;
  const movieTimescale = readU32(mvhd, mvhd[0] === 1 ? 20 : 12);
  const traks = boxes.filter(({ name }) => name === 'trak');
  const tables = tracks.map(({ id, timescale }) => ({ id, timescale, all: tableOf(traks.find((trak) => emptyTrak(trak).id === id)!, movieTimescale, timescale) })).sort((a, b) => a.id - b.id);
  return {
    init,
    async* samples(from, to) {
      const { all, timescale } = tables[0];
      const first = Math.max(0, keyBefore(all, from * timescale + 1));
      const end = to * timescale;
      for (let start = all[first]?.time ?? end; start < end; start += timescale) {
        const until = Math.min(end, start + timescale);
        const parts = tables.map(({ id, all: samples }) => ({ id, samples: samples.filter(({ time }) => time >= start && time < until) })).filter(({ samples }) => samples.length > 0);
        if (parts.length === 0) continue;
        // They were written together, so what is between them is little.
        const placed = parts.flatMap(({ samples }) => samples);
        const [low, high] = [Math.min(...placed.map(({ at }) => at)), Math.max(...placed.map(({ at, size }) => at + size))];
        const data = await read(low, high);
        if (data.length < high - low) throw new Error('the file is shorter than its tables say');
        for (const { id, samples } of parts) yield media(id, timescale, samples, ({ at, size }) => data.subarray(at - low, at - low + size));
      }
    },
  };
}

// ---- Pieces ----

interface Run { id: number; samples: Placed[] }

/** `moof`: its content. `at` of the samples: from the start of the `moof` box. */
function runsOf(moof: Uint8Array): Run[] {
  return boxesOf(moof).filter(({ name }) => name === 'traf').map(({ content }): Run => {
    const boxes = boxesOf(content);
    const tfhd = view(find(boxes, 'tfhd').content);
    const flags = tfhd.getUint32(0) & 0xffffff;
    let place = 8 + (flags & 1 ? 8 : 0) + (flags & 2 ? 4 : 0);
    const standard = [8, 16, 32].map((flag) => { if (!(flags & flag)) return 0; place += 4; return tfhd.getUint32(place - 4); });
    const tfdt = view(find(boxes, 'tfdt').content);
    let time = tfdt.getUint8(0) === 1 ? tfdt.getUint32(4) * 2 ** 32 + tfdt.getUint32(8) : tfdt.getUint32(4);
    const samples: Placed[] = [];
    for (const trun of boxes.filter(({ name }) => name === 'trun').map((one) => view(one.content))) {
      const told = trun.getUint32(0) & 0xffffff;
      let at = 8;
      const next = (flag: number, otherwise: number): number => { if (!(told & flag)) return otherwise; at += 4; return trun.getUint32(at - 4); };
      let data = next(1, 0);
      const firstFlags = next(4, standard[2]);
      for (let i = 0; i < trun.getUint32(4); i++) {
        const [duration, size, sampleFlags, offset] = [next(0x100, standard[0]), next(0x200, standard[1]), next(0x400, i === 0 ? firstFlags : standard[2]), next(0x800, 0)];
        samples.push({ time, duration, size, offset: offset | 0, at: data, isKeyFrame: (sampleFlags & 0x10000) === 0 });
        time += duration;
        data += size;
      }
    }
    return { id: tfhd.getUint32(4), samples };
  });
}

/** One piece: `moof` with `mdat` behind it. */
interface Piece { runs: Run[]; bytes(): Promise<Uint8Array> }

/** `pieces`: in order, from one that begins at or before the key frame that is wanted. */
function pieceReader(init: Uint8Array, tracks: readonly TrackHead[], pieces: (from: number) => AsyncGenerator<Piece>): RecordingReader {
  const { timescale } = tracks.find(({ id }) => id === VIDEO)!;
  return {
    init,
    async* samples(from, to) {
      // What waits begins with the last key frame that is not behind `from`.
      let waiting: Piece[] = [];
      let hasBegun = false;
      let start = 0;
      const given = async function* (piece: Piece): AsyncGenerator<MediaData> {
        const data = await piece.bytes();
        for (const { id, samples } of piece.runs) {
          const used = samples.filter(({ time }) => time >= start && time < to * timescale);
          if (used.length > 0 && tracks.some((track) => track.id === id)) yield media(id, timescale, used, ({ at, size }) => data.subarray(at, at + size));
        }
      };
      for await (const piece of pieces(from)) {
        const video = piece.runs.find(({ id }) => id === VIDEO)?.samples ?? [];
        if (!hasBegun) {
          const key = keyBefore(video, from * timescale + 1);
          if (key >= 0) {
            waiting = [];
            start = video[key].time;
          }
          if (video.length === 0 || video[0].time <= from * timescale) {
            waiting.push(piece);
            continue;
          }
          hasBegun = true;
          for (const one of waiting) yield* given(one);
        }
        if (video.length > 0 && video[0].time >= to * timescale) return;
        yield* given(piece);
      }
      if (!hasBegun) for (const one of waiting) yield* given(one);
    },
  };
}

/** An MP4 file of this program, finished or cut off. */
export async function openMp4(read: ReadBytes): Promise<RecordingReader> {
  /** Name and place of the box at `at`; null at the end, also of what a power cut left. */
  const boxAt = async (at: number): Promise<{ name: string; header: number; size: number } | null> => {
    const head = await read(at, at + 16);
    if (head.length < 8) return null;
    const isLarge = readU32(head, 0) === 1;
    if (isLarge && head.length < 16) return null;
    const size = isLarge ? readU32(head, 8) * 2 ** 32 + readU32(head, 12) : readU32(head, 0);
    return size < 8 ? null : { name: String.fromCharCode(...head.subarray(4, 8)), header: isLarge ? 16 : 8, size };
  };
  let ftyp: Uint8Array | null = null;
  for (let at = 0; ;) {
    const found = await boxAt(at);
    if (found === null) throw new Error('no MP4 file');
    const content = (): Promise<Uint8Array> => read(at + found.header, at + found.size);
    if (found.name === 'ftyp') ftyp = await read(at, at + found.size);
    if (found.name === 'moov') {
      const moov = await content();
      if (ftyp === null || moov.length < found.size - found.header) throw new Error('no MP4 file');
      if (!boxesOf(moov).some(({ name }) => name === 'mvex')) return finishedReader(ftyp, moov, read);
      const { init, tracks } = headOf(ftyp, moov);
      const begin = at + found.size;
      return pieceReader(init, tracks, async function* () {
        for (let place = begin; ;) {
          const moof = await boxAt(place);
          const mdat = moof === null ? null : await boxAt(place + moof.size);
          if (moof === null || mdat === null || moof.name !== 'moof' || mdat.name !== 'mdat') return;
          const [from, to] = [place, place + moof.size + mdat.size];
          const runs = runsOf(await read(place + moof.header, place + moof.size));
          yield { runs, bytes: async () => {
            const data = await read(from, to);
            if (data.length < to - from) throw new Error('the last piece is not complete');
            return data;
          } };
          place = to;
        }
      });
    }
    at += found.size;
  }
}

/** A folder of `dashWriter.ts`. */
export async function openDash(list: readonly DashTrack[], load: (file: string) => Promise<Uint8Array>): Promise<RecordingReader> {
  const heads = await Promise.all(list.map(async ({ init }) => {
    const boxes = boxesOf(await load(init));
    return { ftyp: find(boxes, 'ftyp').bytes, moov: boxesOf(find(boxes, 'moov').content) };
  }));
  // The tracks are in files of their own, with the same `mvhd`.
  const moov = join([find(heads[0].moov, 'mvhd').bytes, ...heads.flatMap((head) => head.moov.filter(({ name }) => name === 'trak').map(({ bytes }) => bytes))]);
  const { init, tracks } = headOf(heads[0].ftyp, moov);
  return pieceReader(init, tracks, async function* (from) {
    const video = list.find((one) => one.init.startsWith('video'))!;
    // Every segment begins with a key frame; segments have the same number in both tracks as long as both have one.
    const first = Math.max(0, video.segments.reduce((found, { time }, i) => (time / video.timescale <= from ? i : found), 0));
    const starts = video.segments[first].time / video.timescale;
    const next = list.map(({ segments, timescale }) => Math.max(0, segments.findIndex(({ time, duration }) => (time + duration) / timescale > starts)));
    for (;;) {
      // In the order of their times, so that sound and pictures come together.
      const [track] = list.map((_, i) => i).filter((i) => next[i] < list[i].segments.length)
        .sort((a, b) => list[a].segments[next[a]].time / list[a].timescale - list[b].segments[next[b]].time / list[b].timescale || a - b);
      if (track === undefined) return;
      const data = await load(list[track].media.replace('$Number%05d$', String(++next[track]).padStart(5, '0')));
      let at = 0;
      for (const { name, bytes, content } of boxesOf(data)) {
        const start = at;
        if (name === 'moof') yield { runs: runsOf(content), bytes: async () => data.subarray(start) };
        at += bytes.length;
      }
    }
  });
}

export const hasSound = (init: Uint8Array): boolean => boxesOf(find(boxesOf(init), 'moov').content).some((one) => one.name === 'trak' && emptyTrak(one).id === AUDIO);
