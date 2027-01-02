// Recording (docs/recording/) as MPEG-DASH: a folder with an init file and numbered
// segments for each track, and `manifest.mpd`. DOM-free. The manifest is written
// again with each segment, so the folder plays up to the last one at any time.

import { box, boxesOf, emptyMoov, find, join, nameOf, pieceOf, SampleWriter, u32, VIDEO, type Box, type MediaSample, type Track } from './samples';

export interface DashFile { file: string; data: Uint8Array }

/** A segment ends at the first key frame after this many seconds. */
const SEGMENT_S = 2;

interface Segments { track: Track; name: 'video' | 'audio'; codec: string; list: { time: number; duration: number; size: number }[] }

const hex = (value: number, digits = 2): string => value.toString(16).padStart(digits, '0');

/** Without the 3 of each 0 0 3. */
const unescaped = (nal: Uint8Array): Uint8Array => nal.filter((value, i) => !(value === 3 && i >= 2 && nal[i - 1] === 0 && nal[i - 2] === 0));

function hevcSps(config: Uint8Array): Uint8Array {
  const u16At = (at: number): number => (config[at] << 8) | config[at + 1];
  let at = 23;
  for (let array = 0; array < config[22]; array++) {
    const type = config[at] & 63;
    let count = u16At(at + 1);
    at += 3;
    for (; count > 0; count--) {
      if (type === 33) return config.subarray(at + 2, at + 2 + u16At(at));
      at += 2 + u16At(at);
    }
  }
  throw new Error('no SPS');
}

/** What the `codecs` attribute says (RFC 6381), from the sample entry in `stsd`. */
export function codecOf(entry: Box): string {
  // A visual entry has 78 bytes before its boxes, a sound entry 28.
  const boxes = boxesOf(entry.content.subarray(/^(mp4a|Opus)$/.test(entry.name) ? 28 : 78));
  if (entry.name === 'Opus') return 'opus';
  if (entry.name === 'mp4a') {
    // ES_Descriptor (3) > DecoderConfigDescriptor (4) > DecoderSpecificInfo (5), whose first 5 bits are the object type.
    const data = find(boxes, 'esds').content;
    let at = 4;
    const enter = (tag: number): void => {
      if (data[at] !== tag) throw new Error('unknown sound description');
      at++;
      while (data[at] & 128) at++;
      at++;
    };
    enter(3);
    at += 3;
    enter(4);
    at += 13;
    enter(5);
    return `mp4a.40.${data[at] >> 3}`;
  }
  if (entry.name === 'vp09') { // not of a camera, but a copy can be in it (FR-14)
    const config = find(boxes, 'vpcC').content;
    return `vp09.${[config[4], config[5], config[6] >> 4].map((one) => String(one).padStart(2, '0')).join('.')}`;
  }
  // From the SPS, which the decoder reads, and not from the copy before it that the player fills in.
  if (entry.name.startsWith('avc')) {
    const sps = find(boxes, 'avcC').content.subarray(8);
    return `${entry.name}.${hex(sps[1])}${hex(sps[2])}${hex(sps[3])}`;
  }
  if (entry.name === 'hvc1' || entry.name === 'hev1') {
    const sps = unescaped(hevcSps(find(boxes, 'hvcC').content));
    // After the NAL header (2) and one byte: profile (1), flags (4), constraints (6), level (1).
    const [space, tier, profile] = [sps[3] >> 6, (sps[3] >> 5) & 1, sps[3] & 31];
    // The 32 flags in reverse order, then the constraint bytes without the zeros at their end.
    let flags = 0;
    for (let bit = 0; bit < 32; bit++) if ((sps[4 + (bit >> 3)] >> (7 - (bit % 8))) & 1) flags += 2 ** bit;
    const constraints = Array.from(sps.subarray(8, 14));
    while (constraints.length > 0 && constraints[constraints.length - 1] === 0) constraints.pop();
    return [entry.name, `${['', 'A', 'B', 'C'][space]}${profile}`, flags.toString(16).toUpperCase(), `${tier === 1 ? 'H' : 'L'}${sps[14]}`,
      ...constraints.map((value) => value.toString(16).toUpperCase())].join('.');
  }
  throw new Error(`MPEG-DASH: unknown format ${entry.name}`);
}

function entryOf(track: Track): Box {
  const path = ['mdia', 'minf', 'stbl', 'stsd'].reduce((content, name) => find(boxesOf(content), name).content, boxesOf(track.trak)[0].content);
  return boxesOf(path.subarray(8))[0];
}

const seconds = (value: number): string => `PT${Math.round(value * 1000) / 1000}S`;

export class DashWriter extends SampleWriter<DashFile> {
  private readonly segments: Segments[];

  constructor(init: Uint8Array, withAudio: boolean, created: Date) {
    super(init, withAudio, created);
    this.segments = this.tracks.map((track) => ({ track, name: track.id === VIDEO ? 'video' : 'audio', codec: codecOf(entryOf(track)), list: [] }));
  }

  /** Write these first. */
  get head(): DashFile[] {
    return this.segments.map(({ track, name }) => ({ file: `${name}-init.mp4`, data: join([this.ftyp, emptyMoov(this.mvhd, [track])]) }));
  }

  /** Every segment begins with a key frame, so that a player can seek to it. */
  protected isEnd({ isKeyFrame }: MediaSample, length: number): boolean {
    return isKeyFrame && length >= SEGMENT_S;
  }

  protected flush(): DashFile[] {
    const files = this.segments.filter(({ track }) => track.waiting.length > 0).map(({ track, name, list }): DashFile => {
      const { moof, mdat } = pieceOf(list.length + 1, [track]);
      const data = join([box('styp', nameOf('msdh'), u32(0), nameOf('msdh'), nameOf('msix')), moof, mdat]);
      list.push({ time: track.waiting[0].time, duration: track.waiting.reduce((sum, { sample }) => sum + sample.duration, 0), size: data.length });
      track.waiting = [];
      return { file: `${name}-${String(list.length).padStart(5, '0')}.m4s`, data };
    });
    // The manifest last: it only names files that are there.
    return files.length === 0 ? [] : [...files, { file: 'manifest.mpd', data: new TextEncoder().encode(this.manifest()) }];
  }

  finish(): DashFile[] {
    return this.flush();
  }

  private manifest(): string {
    const shown = this.segments.filter(({ list }) => list.length > 0);
    const endOf = ({ track, list }: Segments): number => (list[list.length - 1].time + list[list.length - 1].duration) / track.timescale;
    const longest = Math.max(...shown.flatMap(({ track, list }) => list.map(({ duration }) => duration / track.timescale)));
    const sets = shown.map((segments, i) => {
      const { track, name, codec, list } = segments;
      const entry = entryOf(track).content;
      const size = name === 'video' ? ` width="${(entry[24] << 8) | entry[25]}" height="${(entry[26] << 8) | entry[27]}"` : '';
      const bandwidth = Math.ceil(Math.max(...list.map((segment) => (segment.size * 8 * track.timescale) / Math.max(1, segment.duration))));
      // `r`: how often the same duration follows, without a gap.
      const entries: { time: number; duration: number; more: number }[] = [];
      for (const { time, duration } of list) {
        const last = entries[entries.length - 1];
        if (last !== undefined && last.duration === duration && last.time + (last.more + 1) * duration === time) last.more++;
        else entries.push({ time, duration, more: 0 });
      }
      const timeline = entries.map(({ time, duration, more }) => `          <S t="${time}" d="${duration}"${more > 0 ? ` r="${more}"` : ''}/>`).join('\n');
      return `    <AdaptationSet id="${i}" contentType="${name}" mimeType="${name}/mp4" startWithSAP="1">
      <Representation id="${name}" codecs="${codec}"${size} bandwidth="${bandwidth}">
        <SegmentTemplate timescale="${track.timescale}" initialization="${name}-init.mp4" media="${name}-$Number%05d$.m4s" startNumber="1">
         <SegmentTimeline>
${timeline}
         </SegmentTimeline>
        </SegmentTemplate>
      </Representation>
    </AdaptationSet>`;
    });
    return `<?xml version="1.0" encoding="UTF-8"?>
<MPD xmlns="urn:mpeg:dash:schema:mpd:2011" type="static" profiles="urn:mpeg:dash:profile:isoff-live:2011" minBufferTime="${seconds(longest)}" mediaPresentationDuration="${seconds(Math.max(...shown.map(endOf)))}">
  <Period id="0" start="PT0S">
${sets.join('\n')}
  </Period>
</MPD>
`;
  }
}
