// Recording (docs/recording/ FR-7): the times at which it records, in the PC's
// time. DOM-free.

export interface Schedule {
  /** "18:00". With `to` not after it, the period goes on into the next day; the same time twice is a whole day. */
  from: string;
  to: string;
  /** Days on which a period begins, 0 is Sunday. */
  days: number[];
}

const minutesOf = (time: string): number => Number(time.slice(0, 2)) * 60 + Number(time.slice(3, 5));

export const isTime = (time: unknown): time is string => typeof time === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(time);

export function isDue({ from, to, days }: Schedule, at: Date): boolean {
  const now = at.getHours() * 60 + at.getMinutes();
  const [start, end] = [minutesOf(from), minutesOf(to)];
  const today = at.getDay();
  if (start < end) return days.includes(today) && now >= start && now < end;
  return (days.includes(today) && now >= start) || (days.includes((today + 6) % 7) && now < end);
}

/** When the next period begins; null without a day. */
export function nextStart({ from, days }: Schedule, after: Date): Date | null {
  for (let day = 0; day <= 7; day++) {
    const start = new Date(after.getFullYear(), after.getMonth(), after.getDate() + day, 0, minutesOf(from));
    if (days.includes(start.getDay()) && start > after) return start;
  }
  return null;
}
