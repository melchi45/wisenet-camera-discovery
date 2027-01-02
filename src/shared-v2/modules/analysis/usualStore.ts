// Video analysis: keeps the numbers of each hour in this browser, and tells when one is
// unusual (docs/video-analysis/ FR-12).

import { getOnvifToastSettings } from '../../../component/settings-dashboard/settings-dashboard';
import { getLocale, t } from '../../../component/i18n/i18n';
import { indexedStore } from '../indexedStore';
import { addOnvifHistoryEntry } from '../onvifEventHistory';
import { showEventToast } from '../onvifEventToast';
import type { ClassName } from './detections';
import type { Track } from './tracker';
import { CountLog, hourOf, isWeekend, judge, UsualTimes, type Group, type Tally, type Verdict } from './usual';

const DAY_MS = 86_400_000;
/** Longer than the search can keep: these are numbers of an hour only. */
const KEEP_MS = 90 * DAY_MS;

const ask = indexedStore('wisenet-counts', 'counts', 'from');
const source = `live ${Date.now()}`;
const log = new CountLog(source);
let isOn = false;
let isTelling = false;
let writing: Promise<unknown> = Promise.resolve();
/** As it was at the begin of this hour. */
let known: { hour: number; tallies: Tally[]; times: UsualTimes } | null = null;
let isReading = false;
/** Once for each camera, hour and group. */
let told = new Set<string>();

const queue = (act: () => Promise<unknown>): void => { writing = writing.then(act).catch((error) => console.error('[usual]', error)); };

export function putCounts(tallies: readonly Tally[]): void {
  for (const tally of tallies) queue(() => ask('readwrite', (store) => store.put(tally)));
}

async function read(): Promise<Tally[]> {
  await writing;
  return ask('readonly', (store) => store.index('from').getAll(IDBKeyRange.lowerBound(Date.now() - KEEP_MS)));
}

/** Once an hour: what is too old goes, and what is usual is computed anew. */
async function refresh(hour: number): Promise<void> {
  isReading = true;
  queue(() => ask('readwrite', (store) => {
    const keys = store.index('from').getAllKeys(IDBKeyRange.upperBound(Date.now() - KEEP_MS));
    keys.onsuccess = () => keys.result.forEach((key) => store.delete(key));
    return keys;
  }));
  try {
    const tallies = await read();
    known = { hour, tallies, times: new UsualTimes(tallies) };
    told = new Set([...told].filter((key) => key.endsWith(` ${hour}`)));
  } catch (error) {
    console.error('[usual]', error);
  } finally {
    isReading = false;
  }
}

export const groupText = (group: Group): string => t(group === 'person' ? 'usual.people' : 'usual.vehicles');
export const rateText = (rate: number): string => rate.toLocaleString(getLocale(), { maximumFractionDigits: rate < 10 ? 1 : 0 });
export const verdictText = (verdict: Verdict, group: Group, count: number, usual: number): string => t(verdict === 'more' ? 'usual.more' : 'usual.fewer', { what: groupText(group), count, usual: rateText(usual) });

function tell({ camera, group, from, watched, count }: Tally, isOver: boolean): void {
  const key = `${camera} ${group} ${from}`;
  if (known === null || told.has(key)) return;
  const usual = known.times.at(camera, group, isWeekend(from), new Date(from).getHours(), from);
  if (usual === null) return;
  // After a reload this hour has more than one part.
  const others = known.tallies.filter((one) => one.camera === camera && one.group === group && one.from === from && one.id.includes(' live ') && !one.id.endsWith(source));
  const total = others.reduce((sum, one) => sum + one.count, count);
  const hours = others.reduce((sum, one) => sum + one.watched, watched) / 3600_000;
  const verdict = judge(total, usual.rate, hours, isOver);
  if (verdict === null) return;
  told.add(key);
  const at = new Date();
  const event = t('usual.event');
  const time = (moment: number): string => new Date(moment).toLocaleTimeString(getLocale(), { hour: '2-digit', minute: '2-digit' });
  const text = `${verdictText(verdict, group, total, usual.rate * (isOver ? hours : 1))} · ${time(from)} – ${time(isOver ? from + 3600_000 : at.getTime())}`;
  addOnvifHistoryEntry({ at, device: camera.replace(/\/[^/]*$/, ''), event, source: text, topic: 'analysis/unusual' });
  const { enabled, durationSec } = getOnvifToastSettings();
  if (enabled) showEventToast({ title: event, message: `${camera.replace(/\/1$/, '')} · ${text}`, tone: 'warn', durationMs: durationSec * 1000 });
}

/** The live picture of a camera was analyzed. */
export function noteCounts(camera: string, tracks: readonly Track[], classes: readonly ClassName[]): void {
  if (!isOn || camera === '') return;
  const now = Date.now();
  const { written, ended } = log.note(camera, tracks, classes, now);
  putCounts(written);
  if (!isTelling) return;
  ended.forEach((tally) => tell(tally, true)); // against what was known during that hour
  const hour = hourOf(now);
  if (known?.hour !== hour) {
    if (!isReading) void refresh(hour);
    return;
  }
  log.now(camera).forEach((tally) => tell(tally, false));
}

export function endCounts(): void {
  if (isOn) putCounts(log.all());
}

/** `on`: numbers are kept, with the search of FR-11. */
export function setCounting(on: boolean, telling: boolean): void {
  if (isOn && !on) {
    endCounts();
    log.clear();
  }
  isOn = on;
  isTelling = on && telling;
}

/** All that is kept, with the hour that goes on. */
export async function readCounts(): Promise<Tally[]> {
  endCounts();
  return read();
}

export async function forgetCounts(): Promise<void> {
  log.clear();
  known = null;
  told.clear();
  queue(() => ask('readwrite', (store) => store.clear()));
  await writing;
}
