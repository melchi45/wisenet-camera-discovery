// The video profiles of a device as a setting -- SRS FR-2.25 (ROADMAP F23).
// DOM-free.
//
// SUNAPI `media.cgi` `videoprofile` `update` with `Channel` and `Profile`, as
// ianda-tech/Hanwha-hass sends it. Not checked with a real device, so
// settingsChange.ts looks at the result.

import { parseBody, text } from './deviceCheck';
import { NotPossibleError, type SettingChange } from './settingsChange';

export const PROFILES_URI = '/stw-cgi/media.cgi?msubmenu=videoprofile&action=view';
const UPDATE_URI = '/stw-cgi/media.cgi?msubmenu=videoprofile&action=update';
/** A new codec can take a device several seconds. */
const LOOKS = 10;

export const VIDEO_FIELDS = ['EncodingType', 'Resolution', 'FrameRate', 'Bitrate'] as const;
type Field = typeof VIDEO_FIELDS[number];
/** Only the fields to change. */
export type VideoValues = Partial<Record<Field, string>>;

/** `channel` is SUNAPI's, from 0. */
export interface VideoProfile extends Record<Field, string> { channel: number; profile: number; name: string }

type Json = Record<string, unknown>;
const listOf = (value: unknown): Json[] => (Array.isArray(value) ? value.filter((one) => typeof one === 'object' && one !== null) : []);

function profileOf(channel: unknown, profile: Json): VideoProfile[] {
  const numbers = [channel, profile.Profile].map((value) => (text(value) === '' ? NaN : Number(value)));
  if (!numbers.every((number) => Number.isInteger(number) && number >= 0)) return [];
  const [EncodingType, Resolution, FrameRate, Bitrate] = VIDEO_FIELDS.map((field) => text(profile[field]));
  return [{ channel: numbers[0], profile: numbers[1], name: text(profile.Name), EncodingType: EncodingType.replace('.', '').toUpperCase(), Resolution, FrameRate, Bitrate }];
}

/** Profiles below their channel, or next to each other, or lines `Channel.0.Profile.1.Name=…`. */
export function parseProfiles(body: string): VideoProfile[] {
  const answer = parseBody(body);
  if (Array.isArray(answer.VideoProfiles)) {
    return listOf(answer.VideoProfiles).flatMap((entry) => (
      Array.isArray(entry.Profiles) ? listOf(entry.Profiles).flatMap((profile) => profileOf(entry.Channel, profile)) : profileOf(entry.Channel, entry)));
  }
  const found = new Map<string, { channel: string; profile: Json }>();
  for (const [key, value] of Object.entries(answer)) {
    const match = /^Channel\.(\d+)\.Profile\.(\d+)\.(\w+)$/.exec(key);
    if (match === null) continue;
    const id = `${match[1]}.${match[2]}`;
    if (!found.has(id)) found.set(id, { channel: match[1], profile: { Profile: match[2] } });
    found.get(id)!.profile[match[3]] = value;
  }
  return [...found.values()].flatMap(({ channel, profile }) => profileOf(channel, profile));
}

export const videoText = (values: VideoValues): string =>
  [values.EncodingType, values.Resolution, values.FrameRate && `${values.FrameRate} fps`, values.Bitrate && `${values.Bitrate} kbps`].filter(Boolean).join(' · ');

const inRange = (value: string, max: number): boolean => /^\d+$/.test(value) && Number(value) >= 1 && Number(value) <= max;

/** Empty fields stay as they are. Null when one is not valid; they go into a URL as they are. */
export function parseVideoValues(typed: Record<Field, string>): VideoValues | null {
  const [codec, resolution, frameRate, bitrate] = VIDEO_FIELDS.map((field) => typed[field].trim());
  const size = /^(\d{2,5})\s*[x×*]\s*(\d{2,5})$/i.exec(resolution);
  if ((codec !== '' && !/^H26[45]$/.test(codec)) || (resolution !== '' && size === null)
    || (frameRate !== '' && !inRange(frameRate, 120)) || (bitrate !== '' && !inRange(bitrate, 100000))) return null;
  return {
    ...(codec === '' ? {} : { EncodingType: codec }),
    ...(size === null ? {} : { Resolution: `${Number(size[1])}x${Number(size[2])}` }),
    ...(frameRate === '' ? {} : { FrameRate: String(Number(frameRate)) }),
    ...(bitrate === '' ? {} : { Bitrate: String(Number(bitrate)) }),
  };
}

export function videoSetting({ channel, profile, name }: Pick<VideoProfile, 'channel' | 'profile' | 'name'>, values: VideoValues): SettingChange {
  const wanted = Object.entries(values) as [Field, string][];
  const find = (body: string): VideoProfile | undefined => parseProfiles(body).find((one) => one.channel === channel && one.profile === profile);
  const isDone = (body: string): boolean => {
    const now = find(body);
    return now !== undefined && wanted.every(([field, value]) => now[field] === value);
  };
  return {
    viewUri: PROFILES_URI,
    looks: LOOKS,
    isDone,
    uriFor(body) {
      // The number could belong to another profile by now.
      if (find(body)?.name !== name) throw new NotPossibleError();
      // All chosen values, also equal ones: a new codec can bring its own bitrate.
      return isDone(body) ? null : `${UPDATE_URI}&Channel=${channel}&Profile=${profile}${wanted.map(([field, value]) => `&${field}=${value}`).join('')}`;
    },
  };
}
