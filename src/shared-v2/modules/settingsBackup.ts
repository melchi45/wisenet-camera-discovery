// Time and video settings of devices in a file, and what differs from it --
// SRS FR-2.26 (ROADMAP F18). DOM-free. The file can come from anywhere: every
// value in it is checked again before it goes into a request.

import type { SettingChange } from './settingsChange';
import { ntpSetting, ntpText, parseServers, readNtp } from './timeSetting';
import { parseProfiles, parseVideoValues, VIDEO_FIELDS, videoSetting, videoText, type VideoProfile } from './videoSetting';

const FILE_KIND = 'wisenet-settings-backup';

export interface DeviceSettings {
  name: string;
  ip: string;
  mac: string;
  model: string;
  /** Null when the device did not tell it. */
  time: { sync: string; servers: string[] } | null;
  profiles: VideoProfile[];
}

/** The answers of a device. Null when there was none. */
export interface Answers { date: string | null; profiles: string | null }

export interface Difference {
  setting: { kind: 'time' } | { kind: 'profile'; channel: number; name: string };
  now: string;
  saved: string;
  /** Null when it can't be set from here. */
  change: SettingChange | null;
}

export function settingsOf(device: Pick<DeviceSettings, 'name' | 'ip' | 'mac' | 'model'>, { date, profiles }: Answers): DeviceSettings {
  const time = date === null ? null : readNtp(date);
  return { ...device, time: time === null || time.sync === '' ? null : time, profiles: profiles === null ? [] : parseProfiles(profiles) };
}

export const toBackup = (devices: readonly DeviceSettings[], now: Date): string =>
  JSON.stringify({ kind: FILE_KIND, version: 1, savedAt: now.toISOString(), devices }, null, 2);

const text = (value: unknown): string => (typeof value === 'string' ? value.slice(0, 200) : '');
const isIndex = (value: unknown): value is number => Number.isInteger(value) && (value as number) >= 0 && (value as number) < 1000;

/** Null when it is no such file. Entries that are not understood are left out. */
export function parseBackup(content: string): DeviceSettings[] | null {
  try {
    const file = JSON.parse(content);
    if (file?.kind !== FILE_KIND || file.version !== 1 || !Array.isArray(file.devices)) return null;
    return file.devices.filter((device: any) => typeof device === 'object' && device !== null).map((device: any): DeviceSettings => ({
      name: text(device.name), ip: text(device.ip), mac: text(device.mac), model: text(device.model),
      time: typeof device.time?.sync !== 'string' ? null : { sync: text(device.time.sync), servers: Array.isArray(device.time.servers) ? device.time.servers.map(text) : [] },
      profiles: !Array.isArray(device.profiles) ? [] : device.profiles.filter((profile: any) => isIndex(profile?.channel) && isIndex(profile.profile)).map((profile: any): VideoProfile => ({
        channel: profile.channel, profile: profile.profile, name: text(profile.name),
        EncodingType: text(profile.EncodingType), Resolution: text(profile.Resolution), FrameRate: text(profile.FrameRate), Bitrate: text(profile.Bitrate),
      })),
    }));
  } catch {
    return null;
  }
}

/** The device itself, else the one that has taken its place: the same address and model, and the old one is not here. */
export function savedFor<Device extends { ip: string; mac: string; model: string }>(device: Device, saved: readonly DeviceSettings[], present: readonly Device[]): DeviceSettings | undefined {
  const same = (a: string, b: string): boolean => a !== '' && a.toLowerCase() === b.toLowerCase();
  return saved.find(({ mac }) => same(mac, device.mac))
    ?? saved.find((one) => one.ip === device.ip && same(one.model, device.model) && !present.some(({ mac }) => same(mac, one.mac)));
}

function timeDifference(saved: DeviceSettings['time'], date: string | null): Difference[] {
  if (saved === null || date === null) return [];
  const now = readNtp(date);
  const isNtp = saved.sync.toUpperCase() === 'NTP';
  if (now.sync === '' || (isNtp ? ntpSetting(saved.servers).isDone(date) : now.sync.toUpperCase() === saved.sync.toUpperCase())) return [];
  const servers = isNtp ? parseServers(saved.servers.join(',')) : null; // a time of day can't come back from a file
  return [{ setting: { kind: 'time' }, now: ntpText(now), saved: ntpText(saved), change: servers && ntpSetting(servers) }];
}

/** By channel and name; the number only helps where a name is there twice. */
function profileDifferences(saved: readonly VideoProfile[], answer: string | null): Difference[] {
  if (answer === null) return [];
  const present = parseProfiles(answer);
  return saved.flatMap((one): Difference[] => {
    const named = present.filter(({ channel, name }) => channel === one.channel && name === one.name);
    const now = named.find(({ profile }) => profile === one.profile) ?? (named.length === 1 ? named[0] : undefined);
    const setting = { kind: 'profile' as const, channel: one.channel, name: one.name };
    if (now === undefined) return [{ setting, now: '', saved: videoText(one), change: null }];
    const different = VIDEO_FIELDS.filter((field) => one[field] !== '' && one[field] !== now[field]);
    if (different.length === 0) return [];
    // A new codec can bring its own values, so then all of them are sent.
    const sent = different.includes('EncodingType') ? VIDEO_FIELDS : different;
    const values = parseVideoValues({ EncodingType: '', Resolution: '', FrameRate: '', Bitrate: '', ...Object.fromEntries(sent.map((field) => [field, one[field]])) });
    return [{ setting, now: videoText(now), saved: videoText(one), change: values && videoSetting(now, values) }];
  });
}

export const differences = (saved: DeviceSettings, answers: Answers): Difference[] =>
  [...timeDifference(saved.time, answers.date), ...profileDifferences(saved.profiles, answers.profiles)];
