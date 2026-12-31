// The time of a device as a setting -- SRS FR-2.24 (ROADMAP F14). DOM-free.
//
// SUNAPI `system.cgi` `date` `set`. Its parameters are taken from two public
// projects (hemla-com/hanwha-mcp, ianda-tech/Hanwha-hass), which agree on
// SyncType and NTPURLList; for a time of day the first one's are used. Not
// checked with a real device, so settingsChange.ts looks at the result.

import { DATE_URI, parseBody, parseClock, text } from './deviceCheck';
import { NotPossibleError, type SettingChange } from './settingsChange';

const SET_URI = '/stw-cgi/system.cgi?msubmenu=date&action=set';
export const MAX_SERVERS = 5;
/** Between setting a time of day and reading it again. */
const MAX_OFFSET_SECONDS = 5;

/** Names or IP addresses, separated by commas. Null when one is not valid. They go into a URL as they are. */
export function parseServers(typed: string): string[] | null {
  const servers = typed.split(',').map((server) => server.trim()).filter((server) => server !== '');
  const isValid = (server: string): boolean => server.length <= 253
    && (/^[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?(?:\.[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?)*$/.test(server) || (server.includes(':') && /^[0-9A-Fa-f:.]+$/.test(server)));
  return servers.length > 0 && servers.length <= MAX_SERVERS && servers.every(isValid) ? servers : null;
}

function serversOf(value: unknown): string[] {
  return (Array.isArray(value) ? value.map(text) : text(value).split(',')).map((server) => server.trim()).filter((server) => server !== '');
}

export function readNtp(body: string): { sync: string; servers: string[] } {
  const date = parseBody(body);
  return { sync: text(date.SyncType), servers: serversOf(date.NTPURLList) };
}

/** `Manual`, `NTP (pool.ntp.org)`. */
export const ntpText = ({ sync, servers }: { sync: string; servers: readonly string[] }): string =>
  (sync.toUpperCase() === 'NTP' && servers.length > 0 ? `${sync} (${servers.join(', ')})` : sync);

export function ntpSetting(servers: readonly string[]): SettingChange {
  const isDone = (body: string): boolean => {
    const now = readNtp(body);
    return now.sync.toUpperCase() === 'NTP' && now.servers.join() === servers.join();
  };
  return { viewUri: DATE_URI, isDone, uriFor: (body) => (isDone(body) ? null : `${SET_URI}&SyncType=NTP&NTPURLList=${servers.join(',')}`) };
}

function timeOf(value: unknown): number | null {
  const match = /^(\d{4})-(\d{1,2})-(\d{1,2})[ T](\d{1,2}):(\d{2}):(\d{2})/.exec(text(value));
  if (match === null) return null;
  const [year, month, day, hour, minute, second] = match.slice(1).map(Number);
  return Date.UTC(year, month - 1, day, hour, minute, second);
}

/** The time of this PC, in the device's own zone, which is left as it is. */
export function pcTimeSetting(now: () => number = Date.now): SettingChange {
  return {
    viewUri: DATE_URI,
    uriFor(body) {
      const date = parseBody(body);
      const [local, utc] = [timeOf(date.LocalTime), timeOf(date.UTCTime)];
      if (local === null || utc === null) throw new NotPossibleError();
      const time = new Date(Math.round(now() / 1000) * 1000 + local - utc);
      return `${SET_URI}&SyncType=Manual&Year=${time.getUTCFullYear()}&Month=${time.getUTCMonth() + 1}&Day=${time.getUTCDate()}`
        + `&Hour=${time.getUTCHours()}&Minute=${time.getUTCMinutes()}&Second=${time.getUTCSeconds()}`;
    },
    isDone(body) {
      const clock = parseClock(body, now());
      return clock !== undefined && clock.sync.toUpperCase() === 'MANUAL' && Math.abs(clock.offsetSeconds) <= MAX_OFFSET_SECONDS;
    },
  };
}
