// What the video analysis last found on each camera, for requests to an AI
// (docs/ai-requests/ FR-3). Both analyses tell it; only the last picture is kept.

import { people } from '../analysis/peopleSeen';
import type { Track } from '../analysis/tracker';

export interface SentObject {
  type: string;
  confidence: number;
  x: number;
  y: number;
  width: number;
  height: number;
  track: number;
  vector?: number[];
}

/** Older ones say nothing about the picture of now. */
const MAX_AGE_MS = 3000;

const last = new Map<string, { at: number; objects: SentObject[] }>();
const round = (value: number): number => Math.round(value * 10000) / 10000;
/** A number that stays when the tracker starts again: its tracks begin at 1 each time. */
const numbers = new WeakMap<Track, number>();
let lastNumber = 0;

export function noteObjects(camera: string, tracks: readonly Track[]): void {
  last.set(camera, {
    at: performance.now(),
    objects: tracks.filter(({ isSeen }) => isSeen).map((track) => {
      if (!numbers.has(track)) numbers.set(track, ++lastNumber);
      const { className, confidence, x, y, width, height } = track.detection;
      const vector = people.vectorOf(track);
      return {
        type: className, confidence: round(confidence), x: round(x), y: round(y), width: round(width), height: round(height), track: numbers.get(track)!,
        ...(vector === null ? {} : { vector: Array.from(vector, round) }),
      };
    }),
  });
}

/** Null when the camera is not analyzed now. */
export function objectsNow(camera: string): SentObject[] | null {
  const known = last.get(camera);
  return known === undefined || performance.now() - known.at > MAX_AGE_MS ? null : known.objects;
}
