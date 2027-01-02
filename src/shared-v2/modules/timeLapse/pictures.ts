// Time-lapse (docs/time-lapse/): which of the kept pictures go into a video. DOM-free.

/** `day`: "2027-01-02"; `name`: "120000.jpg", both of the PC's clock. */
export interface Picture { day: string; name: string }

/** Seconds of the day. */
const secondOf = ({ name }: Picture): number => Number(name.slice(0, 2)) * 3600 + Number(name.slice(2, 4)) * 60 + Number(name.slice(4, 6));

export const timeOf = ({ day, name }: Picture): Date => new Date(`${day}T${name.slice(0, 2)}:${name.slice(2, 4)}:${name.slice(4, 6)}`);

/** One for each `seconds` of a day: the one nearest to the middle, so that of a whole day it is the one of noon. 0: all. */
export function picked(pictures: readonly Picture[], seconds: number): Picture[] {
  if (seconds <= 0) return [...pictures];
  const best = new Map<string, { picture: Picture; distance: number }>();
  for (const picture of pictures) {
    const slot = Math.floor(secondOf(picture) / seconds);
    const key = `${picture.day}/${slot}`;
    const distance = Math.abs(secondOf(picture) - (slot + 0.5) * seconds);
    const known = best.get(key);
    if (known === undefined || distance < known.distance) best.set(key, { picture, distance });
  }
  return [...best.values()].map(({ picture }) => picture);
}

const minutesOf = (time: string): number => Number(time.slice(0, 2)) * 60 + Number(time.slice(3, 5));

/** Of each camera. `from`, `to` as isInHours() of the native host's timeLapse.ts: the same twice is the whole day. */
export function picturesPerDay(seconds: number, from: string, to: string): number {
  const minutes = (minutesOf(to) - minutesOf(from) + 1440) % 1440 || 1440;
  return Math.round(minutes * 60 / seconds);
}

