// Dates at a fixed UTC offset ("+09:00") -- all the Playback time zone code
// (playbackTimeZone.ts, SRS FR-7.10) needs, in place of `moment`
// (ROADMAP M4). No zone names and no daylight saving rules: the device
// reports an offset, not a zone. tests/unit/fixed-offset-time.test.js checks
// it against `moment`.

const MINUTE_MS = 60000;

/** "+09:00" / "-03:30" / "Z" -> minutes; 0 for anything else, like moment. */
export function offsetToMinutes(offset: string): number {
  const match = /^([+-])(\d{1,2}):?(\d{2})$/.exec(offset.trim());
  if (match === null) return 0;
  const minutes = Number(match[2]) * 60 + Number(match[3]);
  return match[1] === '-' ? -minutes : minutes;
}

/** `format` knows YYYY MM DD HH mm ss and [literal text]. */
export function formatAtOffset(date: Date, offset: string, format: string): string {
  const shifted = new Date(date.getTime() + offsetToMinutes(offset) * MINUTE_MS);
  if (Number.isNaN(shifted.getTime())) return 'Invalid date';
  const two = (n: number): string => String(n).padStart(2, '0');
  const fields: Record<string, string> = {
    YYYY: String(shifted.getUTCFullYear()).padStart(4, '0'),
    MM: two(shifted.getUTCMonth() + 1),
    DD: two(shifted.getUTCDate()),
    HH: two(shifted.getUTCHours()),
    mm: two(shifted.getUTCMinutes()),
    ss: two(shifted.getUTCSeconds()),
  };
  return format.replace(/\[([^\]]*)\]|YYYY|MM|DD|HH|mm|ss/g, (token, literal) => literal ?? fields[token]);
}

/** A wall-clock `YYYY-MM-DD HH:mm[:ss]` at `offset` -> the instant, or null
 *  when it is not a real date and time (24:00:00 is the next midnight). */
export function wallClockToInstant(text: string, offset: string): Date | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})(?::(\d{2}))?$/.exec(text.trim());
  if (match === null) return null;
  const [year, month, day, hour, minute, second] = match.slice(1).map((part) => Number(part ?? 0));
  if (hour > 24 || minute > 59 || second > 59 || (hour === 24 && minute + second > 0)) return null;
  const midnight = new Date(Date.UTC(year, month - 1, day));
  if (midnight.getUTCMonth() !== month - 1 || midnight.getUTCDate() !== day) return null;
  return new Date(Date.UTC(year, month - 1, day, hour, minute, second) - offsetToMinutes(offset) * MINUTE_MS);
}
