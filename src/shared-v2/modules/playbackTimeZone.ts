// FR-7.10 (docs/window-ui/SRS.md v3.11): one time zone for every Playback
// time -- the search range sent to recording.cgi, the timeline's extent, its
// labels, the items parsed from the reply, and Selected Time.
//
// The zone is the device's when it is known (`#use_gmt` checked: device.ts
// sets it on connect from the device's own time zone), else the browser's.
//
// A camera takes and returns recording.cgi times as its own wall clock:
// rtsp-over-websocket's buildTimelineUri() strips any `T`/`Z` from FromDate/
// ToDate for a camera, and the reply's StartTime/EndTime carry no zone. So a
// camera search is sent as device wall-clock digits, and zone-less strings
// (the search bounds, the reply's times) are read in the device's zone. An
// NVR keeps the UTC form (`...Z`), which the library passes through.
//
// The bug this replaced (found on a real TNM-C2712TDR, see MEMORY.md): the
// day's bounds were built as `moment(raw).utcOffset(tz)` + `[Z]` -- device
// digits labelled UTC. The library stripped the `Z`, so the search itself was
// right, but the timeline's extent parsed the same strings as UTC: a KST day
// showed as 09:00-08:59, with its first nine hours off the left edge.
import moment from 'moment';
import { state } from './state';
import { gettimezonestring } from './helpers';

const SUNAPI_LOCAL_FORMAT = 'YYYY-MM-DD HH:mm:ss';
const SUNAPI_UTC_FORMAT = 'YYYY-MM-DD[T]HH:mm:ss[Z]';

/** The device's UTC offset ("+09:00") when `#use_gmt` is checked, else null. */
export function deviceUtcOffset(): string | null {
  const useGmt = document.getElementById('use_gmt') as HTMLInputElement | null;
  const timezone = document.getElementById('timezone') as HTMLInputElement | null;
  if (useGmt === null || timezone === null || !useGmt.checked) {
    return null;
  }
  return gettimezonestring(timezone.value);
}

/** The zone every Playback time is shown in: the device's when known, else
 *  the browser's. */
export function playbackDisplayOffset(): string {
  return deviceUtcOffset() ?? state.localGmtOffset;
}

function isCamera(): boolean {
  try {
    return state.getSelectedPlayer()?.device !== 'nvr';
  } catch {
    return true;
  }
}

/** Formats an instant in the Playback display zone. */
/** FR-7.9.13 (v3.12): the display offset in minutes (event-timeline's
 *  round ticks align to it). */
export function playbackDisplayOffsetMinutes(): number {
  return moment().utcOffset(playbackDisplayOffset()).utcOffset();
}

export function formatPlaybackTime(date: Date, format: string): string {
  return moment(date).utcOffset(playbackDisplayOffset()).format(format);
}

/** A recording.cgi time string -> an instant. A string with a zone (`Z` or an
 *  offset) is taken as is; a zone-less one is the display zone's wall clock. */
export function parsePlaybackTime(text: string): Date {
  if (/(Z|[+-]\d\d:?\d\d)$/i.test(text.trim())) {
    return new Date(text);
  }
  const parsed = moment(text.trim().replace('T', ' ') + playbackDisplayOffset(), 'YYYY-MM-DD HH:mm:ssZ', true);
  return parsed.isValid() ? parsed.toDate() : new Date(text);
}

/** `raw` is a wall-clock `YYYY-MM-DD HH:mm:ss` in the display zone (a
 *  calendar day's bounds); returns the recording.cgi search parameter. */
export function wallClockToSearchTime(raw: string): string {
  const offset = deviceUtcOffset();
  if (offset === null || isCamera()) {
    return raw;
  }
  return moment(raw + offset, 'YYYY-MM-DD HH:mm:ssZ').utc().format(SUNAPI_UTC_FORMAT);
}

/** `date` is an instant (e.g. a preset's "now - 1 day"); returns the
 *  recording.cgi search parameter. */
export function instantToSearchTime(date: Date): string {
  if (deviceUtcOffset() !== null && !isCamera()) {
    return moment(date).utc().format(SUNAPI_UTC_FORMAT);
  }
  return formatPlaybackTime(date, SUNAPI_LOCAL_FORMAT);
}

/** Selected Time's date/time fields (display-zone wall clock) -> the ISO
 *  string the player's startTime/endTime setters take. */
export function wallClockToPlayerTime(date: string, time: string): string {
  const offset = deviceUtcOffset();
  if (offset === null) {
    return date + 'T' + time;
  }
  return moment(`${date} ${time}${offset}`, 'YYYY-MM-DD HH:mm:ssZ').toISOString();
}
