// Between an init segment and WebCodecs (docs/recording/ FR-14): how to decode the
// video of a recording, and the init segment for video that was encoded here. DOM-free.

import { codecOf } from './dashWriter';
import { box, boxesOf, find, fullBox, join, nameOf, readU32, u16, u32, VIDEO, type Box } from './samples';

export interface VideoConfig { codec: string; codedWidth: number; codedHeight: number; description?: Uint8Array }

/** In front of the boxes of a visual sample entry (ISO/IEC 14496-12, 12.1.3). */
const ENTRY_HEAD = 78;

const idOf = (trak: Box): number => { const { content } = find(boxesOf(trak.content), 'tkhd'); return readU32(content, content[0] === 1 ? 20 : 12); };

function videoOf(init: Uint8Array): { moov: Box[]; trak: Box; entry: Box } {
  const moov = boxesOf(find(boxesOf(init), 'moov').content);
  const trak = moov.find((one) => one.name === 'trak' && idOf(one) === VIDEO);
  if (trak === undefined) throw new Error('no video');
  const stbl = find(boxesOf(find(boxesOf(find(boxesOf(trak.content), 'mdia').content), 'minf').content), 'stbl');
  return { moov, trak, entry: boxesOf(find(boxesOf(stbl.content), 'stsd').content.subarray(8))[0] };
}

export function decoderConfigOf(init: Uint8Array): VideoConfig {
  const { entry } = videoOf(init);
  const inside = boxesOf(entry.content.subarray(ENTRY_HEAD));
  const own = inside.find(({ name }) => name === 'avcC' || name === 'hvcC');
  const size = new DataView(entry.content.buffer, entry.content.byteOffset);
  return { codec: codecOf(entry), codedWidth: size.getUint16(24), codedHeight: size.getUint16(26), ...(own === undefined ? {} : { description: own.content }) };
}

/** Of the video; the sound has the same. */
export function timescaleOf(init: Uint8Array): number {
  const { content } = find(boxesOf(find(boxesOf(videoOf(init).trak.content), 'mdia').content), 'mdhd');
  return readU32(content, content[0] === 1 ? 20 : 12);
}

/** The sample entry for what an encoder tells. Of VP9 it tells no box: "vp09.PP.LL.DD" says all that it needs. */
function entryFor({ codec, codedWidth, codedHeight, description }: VideoConfig): Uint8Array {
  const head = join([new Uint8Array(6), u16(1), new Uint8Array(16), u16(codedWidth), u16(codedHeight), u32(0x480000), u32(0x480000), u32(0), u16(1), new Uint8Array(32), u16(24), u16(0xffff)]);
  if (codec.startsWith('avc1') && description !== undefined) return box('avc1', head, box('avcC', description));
  const [kind, profile, level, depth] = codec.split('.');
  if (kind !== 'vp09') throw new Error(codec);
  // 4:2:0, and the colors of BT.709 in the range of television.
  return box('vp09', head, fullBox('vpcC', 1, 0, [Number(profile), Number(level), (Number(depth) << 4) | (1 << 1), 1, 1, 1], u16(0)));
}

/** For video without a camera's init segment: one track without samples. */
export function newInit(config: VideoConfig, timescale: number): Uint8Array {
  const matrix = [0x10000, 0, 0, 0, 0x10000, 0, 0, 0, 0x40000000].flatMap(u32);
  const none = ['stts', 'stsc', 'stco'].map((name) => fullBox(name, 0, 0, u32(0)));
  const stbl = box('stbl', fullBox('stsd', 0, 0, u32(1), entryFor(config)), ...none, fullBox('stsz', 0, 0, u32(0), u32(0)));
  const minf = box('minf', fullBox('vmhd', 0, 1, new Uint8Array(8)), box('dinf', fullBox('dref', 0, 0, u32(1), fullBox('url ', 0, 1))), stbl);
  const hdlr = fullBox('hdlr', 0, 0, u32(0), nameOf('vide'), new Uint8Array(12), nameOf('Video'), [0]);
  const mdia = box('mdia', fullBox('mdhd', 0, 0, u32(0), u32(0), u32(timescale), u32(0), u16(0x55c4), u16(0)), hdlr, minf);
  const tkhd = fullBox('tkhd', 0, 3, u32(0), u32(0), u32(VIDEO), u32(0), u32(0), new Uint8Array(16), matrix, u32(config.codedWidth * 65536), u32(config.codedHeight * 65536));
  const mvhd = fullBox('mvhd', 0, 0, u32(0), u32(0), u32(timescale), u32(0), u32(0x10000), u16(0x100), new Uint8Array(10), matrix, new Uint8Array(24), u32(VIDEO + 1));
  return join([box('ftyp', nameOf('isom'), u32(0x200), nameOf('isom'), nameOf('iso6'), nameOf('mp41')), box('moov', mvhd, box('trak', tkhd, mdia))]);
}

/** `init` with other video; its sound only with `withSound`. */
export function initWith(init: Uint8Array, config: VideoConfig, withSound: boolean): Uint8Array {
  const { moov, trak } = videoOf(init);
  const inside = boxesOf(trak.content);
  const mdia = boxesOf(find(inside, 'mdia').content);
  const minf = boxesOf(find(mdia, 'minf').content);
  const stbl = boxesOf(find(minf, 'stbl').content);
  const change = (boxes: readonly Box[], name: string, bytes: Uint8Array): Uint8Array[] => boxes.map((one) => (one.name === name ? bytes : one.bytes));
  const made = box('trak', ...change(inside, 'mdia', box('mdia', ...change(mdia, 'minf', box('minf', ...change(minf, 'stbl', box('stbl', ...change(stbl, 'stsd', fullBox('stsd', 0, 0, u32(1), entryFor(config))))))))));
  return join([find(boxesOf(init), 'ftyp').bytes, box('moov', ...moov.filter((one) => one.name !== 'trak' || one === trak || withSound).map((one) => (one === trak ? made : one.bytes)))]);
}
