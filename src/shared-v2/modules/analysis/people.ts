// Video analysis: which people were seen, and who looks alike on another camera
// (docs/video-analysis/ FR-10). DOM-free. In memory only.

import type { Detection } from './detections';
import type { Track } from './tracker';

/** A person who was followed on one camera. Somebody who was hidden for a while is there twice. */
export interface Seen<Picture> {
  id: number;
  /** Address and channel. */
  camera: string;
  /** What the user knows the camera as. */
  name: string;
  /** The camera's time. */
  first: Date;
  last: Date;
  /** How many pictures were compared, and their vectors added up. */
  pictures: number;
  sum: Float32Array;
  /** The largest one. */
  picture: Picture;
  area: number;
  /** The PC's clock: when it is forgotten. */
  heard: number;
}

export const KEPT_MS = 3600_000;
const MAX_PEOPLE = 300;
/** So many pictures of one person, apart enough to be different ones. */
const MAX_PICTURES = 5;
const MIN_APART_MS = 1000;
/** In pixels of the camera's picture: below this, clothes are a few spots. */
const MIN_HEIGHT = 64;
/** Height to width: below this, only a part of the person can be seen. */
const MIN_SHAPE = 1.3;
/** Near the border, a person is cut. */
const EDGE = 0.005;
/** Of a person, that somebody else may cover. */
const MAX_COVERED = 0.25;
/** Different people on one camera were below 0.61 in 95% of the cases, the same one around 0.83. Other cameras make everybody less alike. */
export const MIN_LIKENESS = 0.5;
const MAX_SIMILAR = 6;

const shared = (a: Detection, b: Detection): number => Math.max(0, Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x))
  * Math.max(0, Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y));

/** Those who can be seen whole, large enough and not behind somebody. */
export function comparable(tracks: readonly Track[], width: number, height: number): Track[] {
  const people = tracks.filter(({ isSeen, detection }) => isSeen && detection.className === 'person');
  return people.filter(({ isSure, detection: box }) => isSure
    && box.height * height >= MIN_HEIGHT && box.height * height >= MIN_SHAPE * box.width * width
    && box.x > EDGE && box.y > EDGE && box.x + box.width < 1 - EDGE && box.y + box.height < 1 - EDGE
    && people.every(({ detection }) => detection === box || shared(detection, box) <= MAX_COVERED * box.width * box.height));
}

/** Of two sums of vectors: 1 is the same direction. */
function likeness(a: Float32Array, b: Float32Array): number {
  let [dot, aa, bb] = [0, 0, 0];
  for (let i = 0; i < a.length; i++) {
    dot += a[i] * b[i];
    aa += a[i] * a[i];
    bb += b[i] * b[i];
  }
  return aa === 0 || bb === 0 ? 0 : dot / Math.sqrt(aa * bb);
}

export class People<Picture> {
  private seen: Seen<Picture>[] = [];
  private byTrack = new WeakMap<Track, Seen<Picture>>();
  private asked = new WeakMap<Track, number>();
  private nextId = 1;

  /** Newest first. */
  list(): readonly Seen<Picture>[] {
    return this.seen;
  }

  /** They are still there. */
  stay(tracks: readonly Track[], at: Date, now: number): void {
    for (const track of tracks) {
      const known = track.isSeen ? this.byTrack.get(track) : undefined;
      if (known !== undefined) Object.assign(known, { last: at, heard: now });
    }
  }

  /** Whose picture is wanted most: who has the fewest, then the largest. */
  next(tracks: readonly Track[], now: number): Track | null {
    const count = (track: Track): number => this.byTrack.get(track)?.pictures ?? 0;
    const area = ({ detection }: Track): number => detection.width * detection.height;
    return tracks.filter((track) => count(track) < MAX_PICTURES && now - (this.asked.get(track) ?? -Infinity) >= MIN_APART_MS)
      .sort((a, b) => count(a) - count(b) || area(b) - area(a))[0] ?? null;
  }

  ask(track: Track, now: number): void {
    this.asked.set(track, now);
  }

  add(track: Track, where: { camera: string; name: string; at: Date }, vector: Float32Array, picture: Picture, area: number, now: number): void {
    const known = this.byTrack.get(track);
    if (known === undefined) {
      const seen = { id: this.nextId++, camera: where.camera, name: where.name, first: where.at, last: where.at, pictures: 1, sum: Float32Array.from(vector), picture, area, heard: now };
      this.byTrack.set(track, seen);
      this.seen = [seen, ...this.seen].slice(0, MAX_PEOPLE);
      return;
    }
    known.pictures++;
    vector.forEach((value, i) => { known.sum[i] += value; });
    if (area > known.area) Object.assign(known, { picture, area });
  }

  /** Of somebody who was compared: the mean of the vectors. */
  vectorOf(track: Track): Float32Array | null {
    const known = this.byTrack.get(track);
    return known === undefined ? null : known.sum.map((value) => value / known.pictures);
  }

  /** On other cameras only, the most alike first. */
  similar(id: number): { seen: Seen<Picture>; likeness: number }[] {
    const chosen = this.seen.find((one) => one.id === id);
    if (chosen === undefined) return [];
    return this.seen.filter(({ camera }) => camera !== chosen.camera)
      .map((seen) => ({ seen, likeness: likeness(chosen.sum, seen.sum) }))
      .filter((one) => one.likeness >= MIN_LIKENESS)
      .sort((a, b) => b.likeness - a.likeness)
      .slice(0, MAX_SIMILAR);
  }

  forgetOld(now: number): void {
    this.seen = this.seen.filter(({ heard }) => now - heard < KEPT_MS);
  }

  forgetAll(): void {
    this.seen = [];
    this.byTrack = new WeakMap();
    this.asked = new WeakMap();
  }
}
