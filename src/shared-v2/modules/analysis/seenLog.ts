// Video analysis: when something was seen, for the search (docs/video-analysis/ FR-11,
// ROADMAP F49). DOM-free. One entry for each time that objects of a class were there
// without a longer break: no picture, no place in it, and nobody is told apart.

/** `from`, `to`: the PC's clock, in ms. `most`: how many at once. `rules`: zones and lines that were met. */
export interface Seen { id: string; camera: string; className: string; from: number; to: number; most: number; rules: string[] }

/** Somebody behind a car for a moment is the same visit. */
const GAP_MS = 15_000;
/** Seen once only is often a mistake of the model. */
const MIN_TIMES = 2;
/** An entry that goes on is written again after this time. */
const WRITE_MS = 10_000;
const MAX_RULES = 10;

interface Open { entry: Seen; times: number; writtenAt: number; isChanged: boolean }

export class SeenLog {
  private readonly open = new Map<string, Open>();

  /** What one camera shows now, each object by its class. Returns the entries to write. */
  note(camera: string, classNames: readonly string[], now: number): Seen[] {
    const counts = new Map<string, number>();
    for (const name of classNames) counts.set(name, (counts.get(name) ?? 0) + 1);
    const written = this.end(now);
    for (const [className, count] of counts) {
      const key = `${camera} ${className}`;
      let one = this.open.get(key);
      if (one === undefined) {
        one = { entry: { id: `${key} ${now}`, camera, className, from: now, to: now, most: count, rules: [] }, times: 0, writtenAt: -Infinity, isChanged: true };
        this.open.set(key, one);
      }
      one.times++;
      one.entry.to = now;
      one.entry.most = Math.max(one.entry.most, count);
      one.isChanged = true;
      if (one.times >= MIN_TIMES && now - one.writtenAt >= WRITE_MS) written.push(this.write(one, now));
    }
    return written;
  }

  /** A rule was met by an object that is noted already. */
  rule(camera: string, className: string, name: string): void {
    const one = this.open.get(`${camera} ${className}`);
    if (one === undefined || one.entry.rules.includes(name) || one.entry.rules.length >= MAX_RULES) return;
    one.entry.rules.push(name);
    one.isChanged = true;
  }

  /** All that goes on now: the analysis ends, or the page closes. */
  flush(now: number): Seen[] {
    return [...this.open.values()].filter(({ times, isChanged }) => isChanged && times >= MIN_TIMES).map((one) => this.write(one, now));
  }

  /** Forgets what goes on, too. */
  clear(): void {
    this.open.clear();
  }

  private end(now: number): Seen[] {
    const written: Seen[] = [];
    for (const [key, one] of this.open) {
      if (now - one.entry.to <= GAP_MS && now >= one.entry.to) continue; // also a clock that was set back ends it
      this.open.delete(key);
      if (one.isChanged && one.times >= MIN_TIMES) written.push(this.write(one, now));
    }
    return written;
  }

  private write(one: Open, now: number): Seen {
    one.writtenAt = now;
    one.isChanged = false;
    return { ...one.entry, rules: [...one.entry.rules] };
  }
}

/** '' for every camera and every class; `after` and `before`: "HH:MM" of each day, over midnight when they are the other way round. */
export interface SeenSearch { camera: string; className: string; after: string; before: string }

const minuteOf = (time: string): number | null => (/^\d\d:\d\d$/.test(time) ? Number(time.slice(0, 2)) * 60 + Number(time.slice(3)) : null);

/** Newest first. An entry counts when it was there at any moment of the searched time. */
export function searched(entries: readonly Seen[], { camera, className, after, before }: SeenSearch): Seen[] {
  const [from, to] = [minuteOf(after) ?? 0, minuteOf(before) ?? 24 * 60];
  const isIn = (minute: number): boolean => (from < to ? minute >= from && minute < to : minute >= from || minute < to);
  const fits = ({ from: start, to: end }: Seen): boolean => {
    if (from === 0 && to === 24 * 60) return true;
    const begin = new Date(start);
    const first = begin.getHours() * 60 + begin.getMinutes();
    if (isIn(first)) return true;
    // It began outside: does it reach the next begin of the searched time?
    return first + Math.floor((end - start) / 60_000) >= (from > first ? from : from + 24 * 60);
  };
  return entries.filter((one) => (camera === '' || one.camera === camera) && (className === '' || one.className === className) && fits(one)).sort((a, b) => b.from - a.from);
}
