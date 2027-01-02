// What is hidden in a copy of a recording, and when (docs/recording/ FR-14). DOM-free.
// The model misses people and its boxes are tight, so all of this hides too much
// rather than too little.

import type { Detection } from '../analysis/detections';
import { Tracker } from '../analysis/tracker';

/** In parts of the picture, 0 to 1. */
export interface Area { x: number; y: number; width: number; height: number }
export type Kind = 'person' | 'vehicle';
interface Way { kind: Kind; points: { time: number; box: Area }[] }
/** Drawn by the user; seconds of the recording. */
export interface DrawnArea extends Area { from: number; to: number }

/** A person is hidden for this long before the first and after the last time that the model found them. */
const AROUND_S = 1;
/** Lost for less than this is the same person, hidden in between. */
const MAX_LOST_S = 3;
/** Added on each side, in parts of the box; and at least this much of the picture. */
const MARGIN = 0.15;
const MIN_MARGIN = 0.01;

const kindOf = ({ className }: Detection): Kind => (className === 'person' ? 'person' : 'vehicle');

const around = (a: Area, b: Area): Area => {
  const [x, y] = [Math.min(a.x, b.x), Math.min(a.y, b.y)];
  return { x, y, width: Math.max(a.x + a.width, b.x + b.width) - x, height: Math.max(a.y + a.height, b.y + b.height) - y };
};

function widened({ x, y, width, height }: Area): Area {
  const [left, top] = [Math.max(MIN_MARGIN, width * MARGIN), Math.max(MIN_MARGIN, height * MARGIN)];
  const [x0, y0, x1, y1] = [x - left, y - top, x + width + left, y + height + top].map((one) => Math.min(1, Math.max(0, one)));
  return { x: x0, y: y0, width: x1 - x0, height: y1 - y0 };
}

export class FoundAreas {
  private readonly tracker = new Tracker();
  private readonly ways = new Map<number, Way>();

  /** What the model found at `time`, in the order of time; also what it is not sure of. */
  add(time: number, found: readonly Detection[]): void {
    for (const { id, isSeen, detection } of this.tracker.update(found, time, MAX_LOST_S)) {
      if (!isSeen) continue;
      const { x, y, width, height } = detection;
      let way = this.ways.get(id);
      if (way === undefined) this.ways.set(id, way = { kind: kindOf(detection), points: [] });
      way.points.push({ time, box: { x, y, width, height } });
    }
  }

  count(kind: Kind): number {
    return [...this.ways.values()].filter((way) => way.kind === kind).length;
  }

  /** Between two pictures that were looked at, the place in both of them and all between. */
  at(time: number, kinds: readonly Kind[]): Area[] {
    const areas: Area[] = [];
    for (const { kind, points } of this.ways.values()) {
      if (!kinds.includes(kind) || time < points[0].time - AROUND_S || time > points[points.length - 1].time + AROUND_S) continue;
      const next = points.findIndex((point) => point.time >= time);
      const after = points[next === -1 ? points.length - 1 : next];
      const before = points[next === -1 ? points.length - 1 : Math.max(0, next - 1)];
      areas.push(widened(around(before.box, after.box)));
    }
    return areas;
  }
}

export const drawnAt = (drawn: readonly DrawnArea[], time: number): Area[] => drawn.filter(({ from, to }) => time >= from && time <= to);

/** In pixels, whole ones and never smaller than the area. */
export function pixelsOf({ x, y, width, height }: Area, pictureWidth: number, pictureHeight: number): Area {
  const [left, top] = [Math.floor(x * pictureWidth), Math.floor(y * pictureHeight)];
  return { x: left, y: top, width: Math.min(pictureWidth, Math.ceil((x + width) * pictureWidth)) - left, height: Math.min(pictureHeight, Math.ceil((y + height) * pictureHeight)) - top };
}
