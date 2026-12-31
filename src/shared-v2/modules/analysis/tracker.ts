// Video analysis: which box is the same object as in the last picture. DOM-free.

import type { ClassName, Detection } from './detections';

export interface Point { x: number; y: number }

export interface Track {
  id: number;
  detection: Detection;
  /** Bottom middle of the box: where a person stands. */
  at: Point;
  /** The same in the picture before; null in the first. */
  before: Point | null;
  /** Found in this picture. */
  isSeen: boolean;
  /** Found at least twice: one wrong box is no object. */
  isSure: boolean;
}

/** A track that is not found again for this long has ended. */
export const MAX_LOST_S = 3;
/** Without overlap: how far it may have moved, in sizes of its box. */
const MAX_DISTANCE = 1;
const MAX_WEAK_OVERLAP = 0.5;

/** The model changes its mind between these from picture to picture. */
const kindOf = (name: ClassName): string => (name === 'car' || name === 'truck' || name === 'bus' ? 'vehicle' : name);

function overlap(a: Detection, b: Detection): number {
  const width = Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x);
  const height = Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y);
  if (width <= 0 || height <= 0) return 0;
  return (width * height) / (a.width * a.height + b.width * b.height - width * height);
}

/** Above 0 when both can be one object: 1 to 2 with overlap, below 1 when only near. */
function likeness(a: Detection, b: Detection): number {
  if (kindOf(a.className) !== kindOf(b.className)) return 0;
  const shared = overlap(a, b);
  if (shared > 0.1) return 1 + shared;
  // In sizes of the box for each direction, so the shape of the picture doesn't matter.
  const distance = Math.hypot(
    (a.x + a.width / 2 - b.x - b.width / 2) / Math.max(a.width, b.width),
    (a.y + a.height / 2 - b.y - b.height / 2) / Math.max(a.height, b.height),
  );
  return distance < MAX_DISTANCE ? 1 - distance : 0;
}

/** What is seen now, with those that only a weak box goes on with. */
export const seenIn = (tracks: readonly Track[]): Detection[] => tracks.filter(({ isSeen }) => isSeen).map(({ detection }) => detection);

export class Tracker {
  private tracks: (Track & { lastSeen: number })[] = [];
  private nextId = 1;

  /** `time` in seconds of the video. `maxLost`: more where pictures are far apart. `weak`: boxes that the model is less sure of. They go on with an
   *  object that is known, such as one half behind another, and begin none. */
  update(detections: readonly Detection[], time: number, maxLost = MAX_LOST_S, weak: readonly Detection[] = []): readonly Track[] {
    this.tracks = this.tracks.filter(({ lastSeen }) => time - lastSeen <= maxLost);
    const pairs = this.tracks.flatMap((track) => detections.map((detection) => ({ track, detection, score: likeness(track.detection, detection) })))
      .filter(({ score }) => score > 0)
      .sort((a, b) => b.score - a.score);
    const used = new Set<Detection>();
    this.tracks.forEach((track) => { track.isSeen = false; });
    for (const { track, detection } of pairs) {
      if (track.isSeen || used.has(detection)) continue;
      used.add(detection);
      Object.assign(track, { detection, before: track.at, at: footOf(detection), isSeen: true, isSure: true, lastSeen: time });
    }
    const lost = this.tracks.filter(({ isSeen, isSure }) => !isSeen && isSure);
    const seen = this.tracks.filter(({ isSeen }) => isSeen).map(({ detection }) => detection);
    // Only with overlap, and not a second box of an object that was found.
    const candidates = weak.filter((one) => !seen.some((other) => overlap(one, other) > MAX_WEAK_OVERLAP));
    const weakPairs = lost.flatMap((track) => candidates.map((detection) => ({ track, detection, score: likeness(track.detection, detection) })))
      .filter(({ score }) => score > 1).sort((a, b) => b.score - a.score);
    for (const { track, detection } of weakPairs) {
      if (track.isSeen || used.has(detection)) continue;
      used.add(detection);
      Object.assign(track, { detection, before: track.at, at: footOf(detection), isSeen: true, lastSeen: time });
    }
    for (const detection of detections) {
      if (!used.has(detection)) this.tracks.push({ id: this.nextId++, detection, at: footOf(detection), before: null, isSeen: true, isSure: false, lastSeen: time });
    }
    return this.tracks;
  }
}

const footOf = ({ x, y, width, height }: Detection): Point => ({ x: x + width / 2, y: y + height });
