// Video analysis: how many people and vehicles are usual at an hour, and what is not
// (docs/video-analysis/ FR-12, ROADMAP F63). DOM-free. Statistics, not a network: with
// the few weeks that there are they were nearer to the truth (DESIGN.md, "Usual times").

import type { ClassName } from './detections';
import type { Track } from './tracker';

export type Group = 'person' | 'vehicle';
export const GROUPS: readonly Group[] = ['person', 'vehicle'];
const VEHICLES: readonly ClassName[] = ['car', 'motorcycle', 'bus', 'truck'];
const groupOf = (name: ClassName): Group | null => (name === 'person' ? 'person' : VEHICLES.includes(name) ? 'vehicle' : null);

/** A part of an hour that was watched. `from`: the begin of the hour, `watched` in ms. */
export interface Tally { id: string; camera: string; group: Group; from: number; watched: number; count: number }

const HOUR_MS = 3600_000;
/** Nobody watched during a longer break. */
const GAP_MS = 15_000;
const WRITE_MS = 10_000;

export function hourOf(time: number): number {
  const date = new Date(time);
  return date.setMinutes(0, 0, 0);
}

interface Running { tallies: Map<Group, Tally>; hour: number; at: number; writtenAt: number }

/** Counts the objects that one source shows, each once. */
export class CountLog {
  private readonly running = new Map<string, Running>();
  /** The tracker keeps one object for each track. */
  private counted = new WeakSet<Track>();

  /** `source`: two sources of the same hour are two parts; the same one again replaces it. */
  constructor(private readonly source: string) {}

  /** `classes`: what is looked for. What is not has no count, not even 0. Returns the parts to write; those of an hour that is over are in `ended`. */
  note(camera: string, tracks: readonly Track[], classes: readonly ClassName[], now: number): { written: Tally[]; ended: Tally[] } {
    const hour = hourOf(now);
    let one = this.running.get(camera);
    const ended = one !== undefined && one.hour !== hour ? [...one.tallies.values()] : [];
    const before = one?.at ?? now;
    if (one === undefined || one.hour !== hour) {
      one = { tallies: new Map(), hour, at: now, writtenAt: now };
      this.running.set(camera, one);
    }
    const gap = now - before;
    // The part before a full hour is left out: at most one look.
    const watched = ended.length === 0 && gap > 0 && gap <= GAP_MS ? gap : 0;
    for (const group of GROUPS) {
      if (!classes.some((name) => groupOf(name) === group)) continue;
      const tally = one.tallies.get(group) ?? { id: `${camera} ${hour} ${group} ${this.source}`, camera, group, from: hour, watched: 0, count: 0 };
      tally.watched += watched;
      one.tallies.set(group, tally);
    }
    for (const track of tracks) {
      if (!track.isSure || this.counted.has(track)) continue;
      this.counted.add(track);
      const tally = one.tallies.get(groupOf(track.detection.className)!);
      if (tally !== undefined) tally.count++;
    }
    one.at = now;
    const isDue = now - one.writtenAt >= WRITE_MS || now < one.writtenAt;
    if (isDue) one.writtenAt = now;
    return { written: [...ended, ...(isDue ? one.tallies.values() : [])].map((tally) => ({ ...tally })), ended };
  }

  /** Of the hour that goes on. */
  now(camera: string): Tally[] {
    return [...this.running.get(camera)?.tallies.values() ?? []];
  }

  all(): Tally[] {
    return [...this.running.values()].flatMap(({ tallies }) => [...tallies.values()].map((tally) => ({ ...tally })));
  }

  clear(): void {
    this.running.clear();
    this.counted = new WeakSet();
  }
}

/** Saturday and Sunday are another kind of day. */
export const isWeekend = (time: number): boolean => [0, 6].includes(new Date(time).getDay());

/** Days with the hour watched for half of it or more, before it counts as known. */
export const MIN_DAYS = 4;
const MIN_WATCHED = 0.5;
/** The hours beside it say something too, which helps while there are few days. */
const BESIDE = 0.15;

/** `rate`: objects in an hour. `days`: that it is known from. */
export interface Usual { rate: number; days: number }
interface Hour { from: number; watched: number; count: number }

/** What is known of the cameras. */
export class UsualTimes {
  private readonly hours = new Map<string, Map<number, Hour>>();

  constructor(tallies: readonly Tally[]) {
    for (const { camera, group, from, watched, count } of tallies) {
      const key = this.keyOf(camera, group, isWeekend(from), new Date(from).getHours());
      const known = this.hours.get(key) ?? new Map<number, Hour>();
      const hour = known.get(from) ?? { from, watched: 0, count: 0 };
      hour.watched += watched / HOUR_MS;
      hour.count += count;
      known.set(from, hour);
      this.hours.set(key, known);
    }
  }

  /** `without`: an hour that is judged itself. Null when too few days are known. */
  at(camera: string, group: Group, weekend: boolean, hour: number, without = NaN): Usual | null {
    let [count, watched, days] = [0, 0, 0];
    for (const [beside, weight] of [[0, 1], [-1, BESIDE], [1, BESIDE]]) {
      for (const one of this.hours.get(this.keyOf(camera, group, weekend, hour + beside))?.values() ?? []) {
        if (one.from === without) continue;
        count += weight * one.count;
        watched += weight * one.watched;
        if (beside === 0 && one.watched >= MIN_WATCHED) days++;
      }
    }
    return days < MIN_DAYS ? null : { rate: (count + 0.1) / (watched + 0.1), days };
  }

  /** The hours since `since` that were not as usual, newest first. `until`: the begin of the hour that goes on. */
  unusual(camera: string, since: number, until: number): { group: Group; hour: Hour; usual: Usual; verdict: Verdict }[] {
    const found: { group: Group; hour: Hour; usual: Usual; verdict: Verdict }[] = [];
    for (const group of GROUPS) {
      for (const weekend of [false, true]) {
        for (let clock = 0; clock < 24; clock++) {
          for (const hour of this.hours.get(this.keyOf(camera, group, weekend, clock))?.values() ?? []) {
            if (hour.from < since || hour.from >= until) continue;
            const usual = this.at(camera, group, weekend, clock, hour.from);
            const verdict = usual === null ? null : judge(hour.count, usual.rate, hour.watched, true);
            if (usual !== null && verdict !== null) found.push({ group, hour, usual, verdict });
          }
        }
      }
    }
    return found.sort((a, b) => b.hour.from - a.hour.from);
  }

  private keyOf(camera: string, group: Group, weekend: boolean, hour: number): string {
    return `${camera} ${group} ${weekend ? 1 : 0} ${hour}`;
  }
}

export type Verdict = 'more' | 'fewer';

/** Counts vary more than by chance alone: some days are busier. */
const SPREAD = 0.2;
/** As rare as this is unusual: about one wrong message in two weeks for a camera. */
const RARE = 0.002;
/** Where there is hardly ever anybody, one is worth telling. */
const EMPTY = 0.15;
const RARE_WHERE_EMPTY = 0.05;

/** How likely `count` or fewer are where `mean` are usual (negative binomial). */
function upTo(count: number, mean: number): number {
  const size = 1 / SPREAD;
  const share = mean / (size + mean);
  let term = (1 - share) ** size;
  let sum = 0;
  for (let i = 0; i <= count; i++) {
    sum += term;
    term *= (i + size) / (i + 1) * share;
  }
  return Math.min(1, sum);
}

/** `watched`: in hours. `isOver`: before that it can only be more. */
export function judge(count: number, rate: number, watched: number, isOver: boolean): Verdict | null {
  const mean = Math.max(0.02, rate * (isOver ? watched : 1));
  if (count > mean && 1 - upTo(count - 1, mean) < (mean <= EMPTY ? RARE_WHERE_EMPTY : RARE)) return 'more';
  return isOver && watched >= MIN_WATCHED && count < mean && upTo(count, mean) < RARE ? 'fewer' : null;
}
