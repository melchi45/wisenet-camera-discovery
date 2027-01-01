// How much disk recordings need -- SRS FR-2.27 (ROADMAP F47). DOM-free.
// GB and TB as the makers of disks count them: 1000, not 1024.

import type { VideoProfile } from './videoSetting';

export interface Stream { channel: number; /** kbps; null when the camera told none. */ rate: number | null; profile: VideoProfile | null }

const rateOf = ({ Bitrate }: VideoProfile): number | null => (/^\d{1,7}$/.test(Bitrate) && Number(Bitrate) > 0 ? Number(Bitrate) : null);

/** One stream per channel: the profile with this name (small letters), or with '' the one with the highest bitrate. */
export function streamsOf(profiles: readonly VideoProfile[], name: string): Stream[] {
  const channels = [...new Set(profiles.map(({ channel }) => channel))].sort((a, b) => a - b);
  return channels.flatMap((channel): Stream[] => {
    const found = profiles.filter((one) => one.channel === channel && (name === '' || one.name.toLowerCase() === name));
    if (found.length === 0) return [];
    const profile = found.reduce((best, one) => ((rateOf(one) ?? 0) > (rateOf(best) ?? 0) ? one : best));
    return [{ channel, rate: rateOf(profile), profile }];
  });
}

export const gbPerDay = (kbps: number, hours: number): number => kbps * 1000 / 8 * 3600 * hours / 1e9;
export const daysOn = (terabytes: number, perDay: number): number => Math.floor(terabytes * 1000 / perDay);

export interface Plan { hours: number; days: number | null; disk: number | null; others: number; othersRate: number }

const numberOf = (typed: string): number => (/^\d{1,7}([.,]\d{1,3})?$/.test(typed.trim()) ? Number(typed.trim().replace(',', '.')) : NaN);

/** Null when something typed is not valid. Days, disk and other cameras may be empty. */
export function readPlan(typed: Record<'hours' | 'days' | 'disk' | 'others' | 'othersRate', string>): Plan | null {
  const optional = (text: string): number | null => (text.trim() === '' ? null : numberOf(text));
  const [hours, days, disk, others] = [numberOf(typed.hours), optional(typed.days), optional(typed.disk), optional(typed.others) ?? 0];
  const othersRate = others === 0 ? 0 : numberOf(typed.othersRate);
  const isCount = (value: number | null): boolean => value === null || (Number.isInteger(value) && value >= 1);
  if (!(hours >= 1 && hours <= 24) || !isCount(days) || !(disk === null || disk > 0) || !(others === 0 || isCount(others)) || !(others === 0 || othersRate > 0)) return null;
  return { hours, days, disk, others, othersRate };
}
