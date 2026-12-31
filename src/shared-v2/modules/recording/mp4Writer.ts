// Recording (docs/recording/): an MP4 file, piece by piece, from the samples that
// the player gives. DOM-free. Nothing is encoded again.
//
// While it is written the file is fragmented (`moov`, then `moof` + `mdat` again and
// again), so it plays up to the last piece after a power cut. finish() appends a
// complete `moov` and turns a placeholder at the start into the header of one `mdat`
// around everything before it: then it is an ordinary MP4 file that every player
// can seek in.

export interface MediaSample { data: Uint8Array; duration: number; compositionTimeOffset: number; isKeyFrame: boolean }
/** The player's `mediaCallback` (its REQ-PLY-153). */
export type MediaData =
  | { type: 'init'; data: Uint8Array }
  | { type: 'video' | 'audio'; timescale: number; decodeTime: number; samples: MediaSample[] };

/** What finish() returns: append the first, then write the second over the bytes at `offset`. */
export interface FileEnd { append: Uint8Array; patch: Uint8Array; offset: number }

const VIDEO = 1;
const AUDIO = 2;
/** A piece without a key frame ends after this many seconds. */
const MAX_PIECE_S = 1;

// ---- Boxes ----

type Part = Uint8Array | number[];

const u16 = (value: number): number[] => [(value >>> 8) & 255, value & 255];
const u32 = (value: number): number[] => [(value >>> 24) & 255, (value >>> 16) & 255, (value >>> 8) & 255, value & 255];
const u64 = (value: number): number[] => [...u32(Math.floor(value / 2 ** 32)), ...u32(value % 2 ** 32)];

function join(parts: readonly Part[]): Uint8Array {
  const joined = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0));
  let at = 0;
  for (const part of parts) {
    joined.set(part, at);
    at += part.length;
  }
  return joined;
}

const nameOf = (name: string): number[] => Array.from(name, (letter) => letter.charCodeAt(0));

function box(name: string, ...parts: Part[]): Uint8Array {
  const size = 8 + parts.reduce((sum, part) => sum + part.length, 0);
  return join([u32(size), nameOf(name), ...parts]);
}
const fullBox = (name: string, version: number, flags: number, ...parts: Part[]): Uint8Array =>
  box(name, [version, ...u32(flags).slice(1)], ...parts);

interface Box { name: string; bytes: Uint8Array; content: Uint8Array }

/** The boxes that `data` consists of. Throws when a size is wrong. */
export function boxesOf(data: Uint8Array): Box[] {
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  const boxes: Box[] = [];
  for (let at = 0; at < data.length;) {
    let size = at + 8 <= data.length ? view.getUint32(at) : 0;
    let header = 8;
    if (size === 1 && at + 16 <= data.length) {
      size = view.getUint32(at + 8) * 2 ** 32 + view.getUint32(at + 12);
      header = 16;
    }
    if (size < header || at + size > data.length) throw new Error('not an MP4 box');
    boxes.push({ name: String.fromCharCode(...data.subarray(at + 4, at + 8)), bytes: data.subarray(at, at + size), content: data.subarray(at + header, at + size) });
    at += size;
  }
  return boxes;
}

function find(boxes: readonly Box[], name: string): Box {
  const found = boxes.find((candidate) => candidate.name === name);
  if (found === undefined) throw new Error(`no ${name}`);
  return found;
}

const readU32 = (data: Uint8Array, at: number): number => new DataView(data.buffer, data.byteOffset).getUint32(at);

function withU32(data: Uint8Array, at: number, value: number): Uint8Array {
  const copy = data.slice();
  new DataView(copy.buffer).setUint32(at, value);
  return copy;
}

// ---- Tracks ----

interface Track {
  id: number;
  /** Its `trak` box, as the player made it. */
  trak: Uint8Array;
  timescale: number;
  /** In the file's time; null before the first sample. */
  start: number | null;
  nextTime: number;
  waiting: { sample: MediaSample; time: number }[];
  // For the final `moov`, one entry per sample or per piece.
  sizes: number[];
  durations: number[];
  offsets: number[];
  keys: number[];
  chunks: { offset: number; count: number }[];
}

function readTracks(init: Uint8Array): { ftyp: Uint8Array; mvhd: Uint8Array; tracks: Track[] } {
  const top = boxesOf(init);
  const moov = boxesOf(find(top, 'moov').content);
  const tracks = moov.filter(({ name }) => name === 'trak').map(({ bytes, content }): Track => {
    const inside = boxesOf(content);
    const mdhd = find(boxesOf(find(inside, 'mdia').content), 'mdhd').content;
    return {
      id: readU32(find(inside, 'tkhd').content, find(inside, 'tkhd').content[0] === 1 ? 20 : 12), trak: bytes, timescale: readU32(mdhd, mdhd[0] === 1 ? 20 : 12),
      start: null, nextTime: 0, waiting: [], sizes: [], durations: [], offsets: [], keys: [], chunks: [],
    };
  });
  return { ftyp: find(top, 'ftyp').bytes, mvhd: find(moov, 'mvhd').bytes, tracks };
}

/** Equal neighbours as [count, value]. */
function runs(values: readonly number[]): [number, number][] {
  const found: [number, number][] = [];
  for (const value of values) {
    const last = found[found.length - 1];
    if (last !== undefined && last[1] === value) last[0]++;
    else found.push([1, value]);
  }
  return found;
}

function pairs(entries: readonly (readonly [number, number])[]): Uint8Array {
  const table = new Uint8Array(entries.length * 8);
  const view = new DataView(table.buffer);
  entries.forEach(([a, b], i) => {
    view.setUint32(i * 8, a);
    view.setUint32(i * 8 + 4, b >>> 0);
  });
  return table;
}

function numbers(values: readonly number[]): Uint8Array {
  const table = new Uint8Array(values.length * 4);
  const view = new DataView(table.buffer);
  values.forEach((value, i) => view.setUint32(i * 4, value));
  return table;
}

/** Of `movieTimescale` in `mvhd`; the player uses one for all. */
const durationIn = (track: Track, timescale: number): number => Math.round((track.durations.reduce((sum, value) => sum + value, 0) * timescale) / track.timescale);

export class Mp4Writer {
  /** Write this first. */
  readonly head: Uint8Array;
  private readonly mvhd: Uint8Array;
  private readonly tracks: Track[];
  private readonly placeholderAt: number;
  private position: number;
  private sequence = 1;
  /** The player's time that is 0 in the file; null before the first key frame. */
  private origin: number | null = null;

  constructor(init: Uint8Array, withAudio: boolean, created: Date) {
    const { ftyp, mvhd, tracks } = readTracks(init);
    // Seconds since 1904; the player leaves it at 1.
    const seconds = Math.floor(created.getTime() / 1000) + 2082844800;
    this.mvhd = mvhd[8] === 0 ? withU32(withU32(mvhd, 12, seconds), 16, seconds) : mvhd;
    this.tracks = tracks.filter(({ id }) => id === VIDEO || (withAudio && id === AUDIO));
    if (!this.tracks.some(({ id }) => id === VIDEO)) throw new Error('no video');
    const mvex = box('mvex', ...this.tracks.map(({ id }) => fullBox('trex', 0, 0, u32(id), u32(1), u32(0), u32(0), u32(0))));
    this.head = join([ftyp, box('free', new Uint8Array(8)), box('moov', this.mvhd, ...this.tracks.map(({ trak }) => trak), mvex)]);
    this.placeholderAt = ftyp.length;
    this.position = this.head.length;
  }

  /** Seconds of video so far. */
  get seconds(): number {
    const video = this.tracks[0];
    return video.start === null ? 0 : (video.nextTime - video.start) / video.timescale;
  }

  /** Bytes given out so far. */
  get size(): number {
    return this.position;
  }

  /** Whether `media` goes on where the file is; else a new file must begin. */
  follows(media: MediaData): boolean {
    if (media.type !== 'video' || this.origin === null) return media.type !== 'init';
    const gap = media.decodeTime - this.origin - this.tracks[0].nextTime;
    return gap >= -media.timescale / 100 && gap <= 5 * media.timescale;
  }

  /** What to append to the file now; often nothing. */
  add(media: MediaData): Uint8Array[] {
    if (media.type === 'init') return [];
    const track = this.tracks.find(({ id }) => id === (media.type === 'video' ? VIDEO : AUDIO));
    if (track === undefined || (this.origin === null && media.type === 'audio')) return [];
    const pieces: Uint8Array[] = [];
    let time = media.decodeTime - (this.origin ?? 0);
    for (const sample of media.samples) {
      const start = time;
      time += sample.duration;
      if (this.origin === null) {
        if (!sample.isKeyFrame) continue;
        this.origin = start;
        this.append(track, sample, 0);
        time = sample.duration;
        continue;
      }
      // Sound from before the first picture, or again after the player moved its clock back.
      if (media.type === 'audio' && start < track.nextTime - sample.duration / 2) continue;
      if (media.type === 'video' && track.waiting.length > 0
        && (sample.isKeyFrame || start - track.waiting[0].time >= MAX_PIECE_S * track.timescale)) pieces.push(...this.flush());
      this.append(track, sample, Math.max(start, track.nextTime));
    }
    return pieces;
  }

  private append(track: Track, sample: MediaSample, time: number): void {
    const before = track.waiting[track.waiting.length - 1];
    const gap = time - track.nextTime;
    if (track.start === null) track.start = time;
    else if (gap > 0) {
      // The sample before lasts until this one, in the piece and in the final table.
      if (before !== undefined) before.sample = { ...before.sample, duration: before.sample.duration + gap };
      track.durations[track.durations.length - 1] += gap;
    }
    track.waiting.push({ sample, time });
    track.sizes.push(sample.data.length);
    track.durations.push(sample.duration);
    track.offsets.push(sample.compositionTimeOffset);
    if (sample.isKeyFrame) track.keys.push(track.sizes.length);
    track.nextTime = time + sample.duration;
  }

  /** What waits, as one `moof` and `mdat`. */
  private flush(): Uint8Array[] {
    const tracks = this.tracks.filter(({ waiting }) => waiting.length > 0);
    if (tracks.length === 0) return [];
    const samplesOf = (track: Track): MediaSample[] => track.waiting.map(({ sample }) => sample);
    const moofWith = (dataAt: number): Uint8Array => {
      let at = dataAt;
      return box('moof', fullBox('mfhd', 0, 0, u32(this.sequence)), ...tracks.map((track) => {
        const samples = samplesOf(track);
        const run = numbers(samples.flatMap(({ data, duration, compositionTimeOffset, isKeyFrame }) =>
          [duration, data.length, isKeyFrame ? 0x02000000 : 0x01010000, compositionTimeOffset >>> 0]));
        const traf = box('traf',
          fullBox('tfhd', 0, 0x020000, u32(track.id)),
          fullBox('tfdt', 1, 0, u64(track.waiting[0].time)),
          fullBox('trun', 1, 0xf01, u32(samples.length), u32(at), run));
        at += samples.reduce((sum, { data }) => sum + data.length, 0);
        return traf;
      }));
    };
    const moof = moofWith(moofWith(0).length + 8);
    const mdat = box('mdat', ...tracks.flatMap((track) => samplesOf(track).map(({ data }) => data)));
    let at = this.position + moof.length + 8;
    for (const track of tracks) {
      track.chunks.push({ offset: at, count: track.waiting.length });
      at += samplesOf(track).reduce((sum, { data }) => sum + data.length, 0);
      track.waiting = [];
    }
    this.sequence++;
    this.position += moof.length + mdat.length;
    return [moof, mdat];
  }

  /** null when there was no picture. */
  finish(): FileEnd | null {
    if (this.origin === null) return null;
    const rest = join(this.flush());
    const movie = this.mvhd.subarray(8);
    const timescaleAt = movie[0] === 1 ? 20 : 12;
    const timescale = readU32(movie, timescaleAt);
    const tracks = this.tracks.filter(({ sizes }) => sizes.length > 0);
    const delayOf = (track: Track): number => Math.round((track.start! * timescale) / track.timescale);
    const longest = Math.max(...tracks.map((track) => delayOf(track) + durationIn(track, timescale)));
    const moov = box('moov', withU32(this.mvhd, 8 + (movie[0] === 1 ? 28 : 16), longest), ...tracks.map((track) => this.trakOf(track, timescale, delayOf(track))));
    const size = this.position - this.placeholderAt;
    return { append: join([rest, moov]), patch: join([u32(1), nameOf('mdat'), u64(size)]), offset: this.placeholderAt };
  }

  private trakOf(track: Track, timescale: number, delay: number): Uint8Array {
    const inside = boxesOf(boxesOf(track.trak)[0].content);
    const mdia = boxesOf(find(inside, 'mdia').content);
    const minf = boxesOf(find(mdia, 'minf').content);
    const stsd = find(boxesOf(find(minf, 'stbl').content), 'stsd').bytes;
    const tkhd = find(inside, 'tkhd').bytes;
    const mdhd = find(mdia, 'mdhd').bytes;
    const duration = durationIn(track, timescale);
    const parts: Uint8Array[] = [withU32(tkhd, 8 + (tkhd[8] === 1 ? 32 : 20), delay + duration)];
    // Sound that begins after the picture: an empty stretch first.
    if (delay > 0) parts.push(box('edts', fullBox('elst', 0, 0, u32(2), u32(delay), u32(0xffffffff), u16(1), u16(0), u32(duration), u32(0), u16(1), u16(0))));
    const chunkRuns = track.chunks.map(({ count }, i): [number, number] => [i + 1, count]).filter(([, count], i, list) => i === 0 || list[i - 1][1] !== count);
    const stbl: Uint8Array[] = [
      stsd,
      fullBox('stts', 0, 0, u32(runs(track.durations).length), pairs(runs(track.durations))),
      fullBox('stsc', 0, 0, u32(chunkRuns.length), numbers(chunkRuns.flatMap(([first, count]) => [first, count, 1]))),
      fullBox('stsz', 0, 0, u32(0), u32(track.sizes.length), numbers(track.sizes)),
      fullBox('co64', 0, 0, u32(track.chunks.length), pairs(track.chunks.map(({ offset }) => [Math.floor(offset / 2 ** 32), offset % 2 ** 32]))),
    ];
    if (track.offsets.some((offset) => offset !== 0)) stbl.push(fullBox('ctts', 1, 0, u32(runs(track.offsets).length), pairs(runs(track.offsets))));
    if (track.keys.length < track.sizes.length) stbl.push(fullBox('stss', 0, 0, u32(track.keys.length), numbers(track.keys)));
    parts.push(box('mdia',
      withU32(mdhd, 8 + (mdhd[8] === 1 ? 28 : 16), durationIn(track, track.timescale)), find(mdia, 'hdlr').bytes,
      box('minf', ...minf.filter(({ name }) => name !== 'stbl').map(({ bytes }) => bytes), box('stbl', ...stbl))));
    return box('trak', ...parts);
  }
}
