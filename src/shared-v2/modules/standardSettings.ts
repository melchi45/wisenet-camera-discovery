// One set of settings for all cameras, and what differs from it -- SRS FR-2.29 (ROADMAP F44). DOM-free.

import type { Answers, Difference } from './settingsBackup';
import { ntpSetting, ntpText, parseServers, readNtp } from './timeSetting';
import { parseProfiles, parseVideoValues, VIDEO_FIELDS, videoSetting, videoText } from './videoSetting';

type Field = typeof VIDEO_FIELDS[number];
/** As typed. An empty field is not compared. */
export type StandardProfile = Record<Field | 'name', string>;
export interface Standard { servers: string; profiles: StandardProfile[] }

export const MAX_PROFILES = 4;
export const emptyProfile = (): StandardProfile => ({ name: '', EncodingType: '', Resolution: '', FrameRate: '', Bitrate: '' });
const isEmpty = (profile: StandardProfile): boolean => Object.values(profile).every((value) => value.trim() === '');
const keyOf = (name: string): string => name.trim().toLowerCase();

/** Always `MAX_PROFILES` profiles. */
export function readStandard(raw: string | null): Standard {
  let value: any = null;
  try {
    value = JSON.parse(raw ?? 'null');
  } catch { /* as if nothing was kept */ }
  const text = (given: unknown): string => (typeof given === 'string' ? given.slice(0, 1300) : '');
  const profiles = Array.isArray(value?.profiles) ? value.profiles : [];
  return {
    servers: text(value?.servers),
    profiles: Array.from({ length: MAX_PROFILES }, (_, i) => Object.fromEntries(Object.keys(emptyProfile()).map((field) => [field, text(profiles[i]?.[field])])) as StandardProfile),
  };
}

/** What is wrong with it: nothing typed, the servers, or the profile with this number (from 1). Null: it can be used. */
export function problemOf({ servers, profiles }: Standard): 'empty' | 'servers' | number | null {
  if (servers.trim() === '' && profiles.every(isEmpty)) return 'empty';
  if (servers.trim() !== '' && parseServers(servers) === null) return 'servers';
  const names = profiles.map(({ name }) => keyOf(name));
  const wrong = profiles.findIndex((profile, i) => {
    if (isEmpty(profile)) return false;
    const values = parseVideoValues(profile);
    return names[i] === '' || names.indexOf(names[i]) !== i || values === null || Object.keys(values).length === 0;
  });
  return wrong < 0 ? null : wrong + 1;
}

/** Nothing for a standard that can't be used. A profile is found by its name, on every channel. */
export function standardDifferences(standard: Standard, { date, profiles: answer }: Answers): Difference[] {
  if (problemOf(standard) !== null) return [];
  const found: Difference[] = [];
  const servers = standard.servers.trim() === '' ? null : parseServers(standard.servers);
  if (servers !== null && date !== null) {
    const change = ntpSetting(servers);
    const now = readNtp(date);
    if (!change.isDone(date)) found.push({ setting: { kind: 'time' }, now: ntpText(now), saved: ntpText({ sync: 'NTP', servers }), change: now.sync === '' ? null : change });
  }
  if (answer === null) return found;
  const present = parseProfiles(answer);
  for (const wanted of standard.profiles.filter((profile) => !isEmpty(profile))) {
    const values = parseVideoValues(wanted)!;
    const named = present.filter(({ name }) => keyOf(name) === keyOf(wanted.name));
    if (named.length === 0) found.push({ setting: { kind: 'profile', channel: 0, name: wanted.name.trim() }, now: '', saved: videoText(values), change: null });
    for (const now of named) {
      const different = VIDEO_FIELDS.filter((field) => values[field] !== undefined && values[field] !== now[field]);
      if (different.length === 0) continue;
      // A new codec can bring its own values, so then all that the standard has are sent.
      const sent = different.includes('EncodingType') ? values : Object.fromEntries(different.map((field) => [field, values[field]]));
      found.push({ setting: { kind: 'profile', channel: now.channel, name: now.name }, now: videoText(now), saved: videoText(values), change: videoSetting(now, sent) });
    }
  }
  return found;
}

/** The settings of a device as a standard: its first channel, the profiles that can be set from here. */
export function standardFrom({ date, profiles }: Answers): Standard {
  const { sync, servers } = date === null ? { sync: '', servers: [] } : readNtp(date);
  const all = profiles === null ? [] : parseProfiles(profiles);
  const first = Math.min(...all.map(({ channel }) => channel));
  const names = new Set<string>();
  const usable = all.filter(({ channel, name, EncodingType }) => {
    if (channel !== first || name === '' || !/^H26[45]$/.test(EncodingType) || names.has(keyOf(name))) return false;
    names.add(keyOf(name));
    return true;
  }).map(({ name, EncodingType, Resolution, FrameRate, Bitrate }) => ({ name, EncodingType, Resolution, FrameRate, Bitrate }));
  return { servers: sync.toUpperCase() === 'NTP' ? servers.join(', ') : '', profiles: Array.from({ length: MAX_PROFILES }, (_, i) => usable[i] ?? emptyProfile()) };
}
