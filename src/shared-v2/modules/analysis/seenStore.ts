// Video analysis: keeps what was seen in this browser (docs/video-analysis/ FR-11).

import { indexedStore } from '../indexedStore';
import { KEEP_DAYS } from './analysisSettings';
import { SeenLog, type Seen } from './seenLog';

const DAY_MS = 86_400_000;
const PURGE_MS = 3600_000;
const MAX_FOUND = 20_000;

const ask = indexedStore('wisenet-seen', 'seen', 'from');
const log = new SeenLog();
let days = 0;
let purgedAt = -Infinity;
/** What is shown in the search was written before. */
let writing: Promise<unknown> = Promise.resolve();

function write(entries: readonly Seen[]): void {
  for (const entry of entries) writing = writing.then(() => ask('readwrite', (store) => store.put(entry))).catch((error) => console.error('[seen]', error));
}

function purge(now: number): void {
  if (now - purgedAt < PURGE_MS) return;
  purgedAt = now;
  const until = IDBKeyRange.upperBound(now - (days || KEEP_DAYS[KEEP_DAYS.length - 1]) * DAY_MS);
  // The index has no delete of its own. By `from`: an entry that goes on is never that old.
  writing = writing.then(() => ask('readwrite', (store) => {
    const keys = store.index('from').getAllKeys(until);
    keys.onsuccess = () => keys.result.forEach((key) => store.delete(key));
    return keys;
  })).catch((error) => console.error('[seen]', error));
}

/** The live picture of a camera was analyzed. */
export function noteSeen(camera: string, classNames: readonly string[]): void {
  if (days === 0 || camera === '') return;
  const now = Date.now();
  write(log.note(camera, classNames, now));
  purge(now);
}

export function noteSeenRule(camera: string, className: string, rule: string): void {
  if (days > 0) log.rule(camera, className, rule);
}

export function endSeen(): void {
  write(log.flush(Date.now()));
}

export function setKeepDays(next: number): void {
  if (next === 0) {
    endSeen();
    log.clear();
  }
  if (next !== days) purgedAt = -Infinity;
  days = next;
  if (next > 0) purge(Date.now());
}

/** Began within this time, the newest 20000 at most. */
export async function seenBetween(from: number, to: number): Promise<Seen[]> {
  endSeen();
  await writing;
  const found: Seen[] = await ask('readonly', (store) => store.index('from').getAll(IDBKeyRange.bound(from, to)));
  return found.slice(-MAX_FOUND);
}

/** A recording was looked at: in place of what was known of that camera and time, so that nothing is there twice. */
export async function replaceSeen(camera: string, from: number, to: number, entries: readonly Seen[]): Promise<void> {
  await writing;
  await ask('readwrite', (store) => {
    const known = store.index('from').getAll(IDBKeyRange.bound(from, to));
    known.onsuccess = () => {
      (known.result as Seen[]).filter((one) => one.camera === camera).forEach(({ id }) => store.delete(id));
      entries.forEach((entry) => store.put(entry));
    };
    return known;
  });
}

export async function forgetSeen(): Promise<void> {
  log.clear();
  await writing;
  await ask('readwrite', (store) => store.clear());
}
