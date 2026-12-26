// Reusable horizontal event-timeline UI component -- see
// docs/event-timeline-component/ (MRD/PRD/SRS/DESIGN/TC) for the full spec.
// src/shared-v2/-only (no src/shared/ consumer) -- replaces the vendored
// `vis` npm package's `vis.Timeline` for src/shared-v2/modules/playback.ts's
// Playback recording timeline (docs/window-ui/SRS.md FR-7.6 v1.16). Hand-
// rolled vanilla DOM/TS, no charting library, matching this repo's existing
// src/component/calendar|switch|disclosure convention.
//
// Like calendar.ts (and unlike switch.ts/disclosure.ts), this does NOT
// follow pure progressive enhancement: the whole widget (rows, items, zoom
// window) is inherently data-driven and gets torn down and rebuilt on every
// new search, so mountEventTimeline() always builds a fresh instance into an
// initially-empty container rather than caching/reusing a previous one --
// the caller (playback.ts) is expected to call the previous instance's
// destroy() itself before mounting a new one for the same container, since
// it already clears the container's innerHTML on every search anyway.
//
// As of docs/event-timeline-component/SRS.md v2.0: also owns a "Selected
// Time" input pair (docs FR-11), the single canonical "what will play"
// state shared by both of playback.ts's Playback UIs (manual FR-7.1 and
// the SUNAPI Calendar panel, FR-7.8) -- see MountEventTimelineOptions'
// `onSelectedTimeChange`/EventTimelineController's `setSelectedTime()`.
// Since a remount wipes any local Selected Time back to its "now, no end"
// default, playback.ts persists the last known selection itself and
// re-applies it via `setSelectedTime()` right after every remount -- this
// component has no memory across its own destroy()/mountEventTimeline()
// cycle by design (see the file-scope note above). The 1H/6H/1D/1W/1M/1Y
// preset buttons (docs FR-4 v2.0) can also now trigger a caller-owned
// re-fetch via `onRangePresetSelect` instead of a purely local re-zoom --
// still no network calls from this component itself (NFR-1 unchanged).
//
// As of docs FR-15: also owns the "Overlapped Id" select, in the toolbar
// immediately left of the 1H/6H/1D/1W/1M/1Y preset buttons -- replaces
// playback.ts's/playbackCalendar.ts's own previously-separate
// #overlapped_id_area/#calendar_overlapped_id_area DOM-building, same
// single-canonical-control move as Selected Time above. Moved directly per
// the user's request. Like Selected Time, this component still makes no
// network calls itself (NFR-1) -- callers populate it via `overlappedIds`/
// `setOverlappedIds()` with an already-fetched list and read the current
// selection back via `getOverlappedId()`.
//
// Also owns the Calendar/SUNAPI flow's "Rule" select (`#event_rules_type`),
// immediately left of Overlapped Id -- same move, requested again after an
// earlier attempt that only relocated the static HTML markup regressed:
// this component tears down and rebuilds its whole toolbar on every
// mountEventTimeline() call (file header above), so a plain DOM move
// without also wiring the value through this component's own mount
// options/controller (the way Overlapped Id already was) got wiped on the
// very next remount (any day/preset click). Unlike Overlapped Id, Rule data
// is meaningful and expected to be interactive *before* the first search of
// a panel-visible session (playbackCalendar.ts's getDynamicRules() fetch
// runs independently of any day click) -- playbackCalendar.ts handles this
// by mounting an empty-rows/items "shell" instance of this widget as soon
// as Rule data is ready, which a real search later destroys and replaces
// via updateTimeline() exactly like any other remount (ruleTypes/
// selectedRuleType thread through that remount the same way overlappedIds/
// selectedOverlappedId already do). Selecting a Rule fires
// `onRuleTypeChange` (unlike Overlapped Id, which callers read passively
// via `getOverlappedId()`) since a Rule change is itself expected to
// trigger a fresh Timeline query, not just be read back later.
import { translateAttribute, translateElement } from '../i18n/i18n';


export interface EventTimelineRow {
  id: string;
  label: string;
  /** Only meaningful for detail rows -- picks which --evt-<class>-border/
   *  bg token pair (event-timeline.css) colors this row's label and its
   *  items. Ignored for the overview row (id 'All'), whose items keep each
   *  item's own className instead of one fixed row color. */
  colorClass?: string;
  /** Exactly one row should set this -- rendered above the detail rows as
   *  the collapsible "ALL EVENTS" mini-overview/zoom-scrubber strip. */
  overview?: boolean;
  /** FR-23 (v2.26): a second, muted line under a detail row's label -- e.g.
   *  the event type and item count ("Motion detection · 4"). Rows that set it
   *  are taller (`.event-timeline-row-has-sublabel`). Ignored for the
   *  overview row. */
  sublabel?: string;
  /** FR-24 (v2.27): `false` keeps a detail row's items out of the event
   *  list and previous/next event (e.g. continuous Normal recording). */
  listed?: boolean;
}

export interface EventTimelineItem {
  id: string;
  rowId: string;
  start: Date;
  end?: Date;
  /** Display text, e.g. the raw `Type` string ("Normal", "Rule1", ...). */
  label: string;
  /** Color class -- one of timeline.css's existing --evt-<class>-* keys
   *  ("normal", "motiondetection", "unknown", ...). */
  className: string;
  /** FR-23 (v2.26): an extra line for the hover card under the label and
   *  the time range, e.g. "Motion detection · Rule1 · CH1". */
  detail?: string;
  /** Passthrough for the caller's own click handling -- never read by this
   *  component itself. */
  raw?: unknown;
}

/** FR-18 (v2.21): what `setData()` replaces in a mounted timeline -- the
 *  same fields `MountEventTimelineOptions` takes at mount. */
export interface EventTimelineData {
  rows: EventTimelineRow[];
  items: EventTimelineItem[];
  dataRange?: { start: Date; end: Date };
  overlappedIds?: string[];
  selectedOverlappedId?: string;
}

export interface MountEventTimelineOptions {
  /** id of an existing, empty container element. */
  containerId: string;
  /** First row with `overview: true` renders as the "ALL EVENTS" strip;
   *  every other row renders as its own detail row, in array order. */
  rows: EventTimelineRow[];
  items: EventTimelineItem[];
  /** The full extent to display (the "ALL EVENTS" overview scale, the
   *  outer zoom-clamp bound, and what a preset button's own active-state
   *  check compares against) -- when provided, this **is** the extent,
   *  exactly (not unioned with the item extent -- an earlier version of
   *  this option did union them "defensively, in case an item ever falls
   *  outside it", but a real server should never return an item outside
   *  the range it was queried for, and that union broke badly against a
   *  test double that doesn't honor query ranges at all; see MEMORY.md).
   *  Without it (FR-2's original behavior, still the fallback when
   *  omitted), a preset search that comes back with few or zero items
   *  collapses the display to just wherever those items happen to fall,
   *  instead of showing the full requested period (e.g. a real, empty
   *  hour for a 1H search) the way a search covering a wider span than
   *  its actual data always should. Pass the caller's own requested
   *  `[start, end]` here whenever one exists (a preset click, a Calendar
   *  day, the initial default search) -- omit only when there genuinely
   *  isn't one. */
  dataRange?: { start: Date; end: Date };
  /** GMT/timezone-aware axis tick + item tooltip formatter. Defaults to
   *  the browser's local-timezone `toLocaleTimeString()`. */
  formatTick?: (date: Date) => string;
  /** FR-25 (v2.29): time of day only (`HH:mm:ss`), for the event list's
   *  entries and its window range and for the overview's tick labels when
   *  the extent is at most a day. Defaults to the browser's local time. */
  formatClock?: (date: Date) => string;
  /** FR-27 (v2.32): axis and overview tick labels. Ticks sit on round times
   *  (every 5 minutes, every 6 hours...) and are labelled with the unit of
   *  their step: `second` -> `HH:mm:ss`, `minute` -> `HH:mm`, `day` ->
   *  `MM-DD`. Defaults to the browser's local time. */
  formatAxisLabel?: (date: Date, unit: EventTimelineTickUnit) => string;
  /** FR-27 (v2.32): the display zone's UTC offset in minutes, so round
   *  ticks fall on round local times. Defaults to the browser's offset. */
  utcOffsetMinutes?: () => number;
  /** Defaults to a plain "1h 2m 3s"-style formatter. */
  formatDuration?: (ms: number) => string;
  /** Fires on a plain (non-dragging) click on an item, in either the
   *  overview row or a detail row. */
  onSelect?: (item: EventTimelineItem) => void;
  /** Fires on a double-click anywhere in the detail-rows/axis area --
   *  `time` is the clicked pixel's corresponding Date in the current zoom
   *  window, matching the original vis.Timeline `doubleClick` handler's
   *  `properties.time` (not necessarily an item's own start time). `item` is
   *  additionally provided (v2.14) when the double-click landed on an actual
   *  item -- pixel-derived `time` is only ever an approximation of where the
   *  user clicked (a real, reported miss: `time` landed 3 minutes past the
   *  end of a 4-minute item the user had double-clicked well inside),
   *  whereas `item.start`/`item.end` are the event's real, exact boundaries.
   *  Callers that want an exact seek onto the double-clicked event itself
   *  should prefer `item` over `time` when it's present.
   *  FR-28 (v2.33): also fires on a double-click on an event-list entry
   *  (`eventList`), with `time` = `item.start` and that entry's item. */
  onDoubleClick?: (time: Date, item?: EventTimelineItem) => void;
  /** Fires when the user edits the Selected Time inputs directly (typing a
   *  new date/time, or toggling "Has End Time") -- NOT fired by
   *  `setSelectedTime()` itself (plain `.value =` assignment doesn't raise
   *  a native `change` event, so programmatic updates from `onSelect`
   *  don't loop back here). `endDate`/`endTime` both `null` means
   *  open-ended (no end time) -- see docs/event-timeline-component/SRS.md
   *  FR-11. The component only ever hands the caller these four plain
   *  strings (`YYYY-MM-DD`/`HH:mm:ss`, matching native `<input
   *  type="date"|"time">` values) -- it has no notion of GMT/camera
   *  timezone (NFR-1); the caller (playback.ts) is responsible for any
   *  device-specific interpretation. */
  onSelectedTimeChange?: (startDate: string, startTime: string, endDate: string | null, endTime: string | null) => void;
  /** Fires when the user clicks one of the 1H/6H/1D/1W/1M/1Y preset
   *  buttons -- `fromDate`/`toDate` are `[now - presetMs, now]` (see
   *  docs/event-timeline-component/SRS.md FR-4 v2.0). Unlike the
   *  pre-v2.0 behavior (a purely local `setWindow()` re-zoom of
   *  already-fetched data), providing this callback hands the *decision*
   *  of what range to display to the caller, who is expected to
   *  re-fetch and re-mount with fresh data -- the component itself still
   *  makes no network calls (NFR-1 unchanged), it only computes the
   *  requested window's boundary Dates. If omitted, the preset buttons
   *  fall back to the original local-zoom-only behavior. */
  onRangePresetSelect?: (fromDate: Date, toDate: Date, label: string) => void;
  /** Initial Overlapped Id option values, rendered in the toolbar
   *  immediately to the left of the 1H/6H/1D/1W/1M/1Y preset buttons
   *  (docs/event-timeline-component/SRS.md FR-15) -- omit or pass an empty
   *  array to start with no control shown at all, matching the pre-move
   *  `#overlapped_id_area`/`#calendar_overlapped_id_area` DOM-building's own
   *  "absent until there's data" behavior. Mirrors the controller's
   *  `setOverlappedIds()` below; both render into the same single, page-
   *  unique `#overlapped_id` select (FR-13's "only one #timeline instance
   *  ever exists at a time" reasoning applies here too -- this replaces
   *  BOTH of playback.ts's/playbackCalendar.ts's previously-separate manual/
   *  Calendar-flow selects). Options render highest-index-first, so the
   *  select's native default (its first `<option>`) matches the pre-move
   *  select boxes' own default exactly. */
  overlappedIds?: string[];
  /** Which of `overlappedIds` starts selected -- defaults to the select's
   *  native default (highest-index-first, see `overlappedIds` above) when
   *  omitted or not present in `overlappedIds`. Exists for callers that
   *  remount without a fresh Overlapped Id fetch (e.g. playbackCalendar.ts's
   *  Rule-change path) and want the redrawn select to keep showing
   *  whichever value the user had actually queried with, not silently snap
   *  back to the list's own default. */
  selectedOverlappedId?: string;
  /** Initial Rule option values, rendered in the toolbar immediately to the
   *  left of Overlapped Id (docs/event-timeline-component/SRS.md FR-16) --
   *  omit or pass an empty array to start with no control shown at all,
   *  matching Overlapped Id's own "absent until there's data" behavior
   *  (`overlappedIds` above). Calendar/SUNAPI-flow-only (playbackCalendar.ts)
   *  -- the manual flow (playback.ts) never passes this, so its own
   *  `updateTimeline()` calls render no Rule control, same as before this
   *  control existed. `{ value, label }` since the select's value (SUNAPI's
   *  `Rule<N>` Timeline `Type` param) and its display label (the
   *  configured RuleName) differ. */
  ruleTypes?: { value: string; label: string }[];
  /** Which of `ruleTypes` starts selected -- defaults to the select's
   *  native default (first option) when omitted or not present in
   *  `ruleTypes`. Mirrors `selectedOverlappedId` -- lets a remount (e.g. a
   *  Rule-change re-search) keep showing the value the user actually
   *  queried with. */
  selectedRuleType?: string;
  /** Fires when the user changes the Rule select -- unlike Overlapped Id
   *  (read passively via `getOverlappedId()`), a Rule change is itself
   *  expected to trigger a fresh Timeline query, so this is a callback
   *  rather than a getter. Not fired by `setRuleTypes()` itself. */
  onRuleTypeChange?: (value: string) => void;
  /** Fires once, on pointer release, when the user drags the current-time
   *  marker (`setCustomTime()`'s line) left/right -- `date` is the Date at
   *  the dropped position in the current zoom window. Not fired during the
   *  drag itself (docs/event-timeline-component/SRS.md FR-14: "seek once on
   *  release, not continuously"), and not fired at all unless this option
   *  is provided -- omitting it leaves the marker exactly as before
   *  (a fixed, non-interactive line, `pointer-events: none`). */
  onCustomTimeSeek?: (date: Date) => void;
  /** FR-24 (v2.27): shows the event list beside the rows (the items of
   *  listed detail rows inside the zoom window) and previous/next event
   *  buttons under the row labels. Off by default. */
  eventList?: boolean;
}

export interface EventTimelineController {
  /** Moves the "now"/playhead marker -- replaces vis.Timeline's
   *  addCustomTime()/setCustomTime(). Purely visual (the line itself);
   *  the caller (playback.ts) owns the actual current-time display
   *  (`#seeking_date`/`#seeking_time`, in the Video Control panel -- see
   *  FR-14, this component does not duplicate that display itself).
   *  `null` hides the marker -- the caller passes this whenever playback
   *  isn't actually in the PLAYING state (paused/stopped), since a frozen
   *  or stale line otherwise keeps showing the last position forever.
   *  As of FR-9 v2.18, a non-null `date` landing outside the current zoom
   *  window auto-pages the window (same width, shifted by whole multiples
   *  of that width) so the marker stays in view instead of pinning at the
   *  edge -- see FR-9's own body for why (this replaced clamped/pinned
   *  rendering, a real bug, not the originally-specified hide-at-edge
   *  behavior either). */
  setCustomTime(date: Date | null): void;
  /** FR-18 (v2.21): replaces rows, items, extent and Overlapped Ids in place
   *  -- no destroy()/mount. The zoom window is kept when the new extent equals
   *  the old one (a Rule change re-search) and reset to the full extent
   *  otherwise; Selected Time, Rule, the collapsed state and the playhead
   *  stay. Callbacks are the ones given at mount. */
  setData(data: EventTimelineData): void;
  /** Programmatically sets the Selected Time inputs (e.g. from
   *  `onSelect` after the caller resolves an item's GMT-adjusted start/
   *  end) without raising `onSelectedTimeChange` -- see that option's own
   *  doc comment. `endDate`/`endTime` both `null` clears End Time
   *  (unchecks "Has End Time", open-ended). */
  setSelectedTime(startDate: string, startTime: string, endDate: string | null, endTime: string | null): void;
  /** Repopulates the Overlapped Id select (FR-15) -- an empty array removes
   *  it entirely, same add/remove-on-empty behavior the pre-move
   *  `#overlapped_id_area`/`#calendar_overlapped_id_area` DOM-building had.
   *  Options render highest-index-first (matching `overlappedIds`'s own
   *  mount-time option above), so the native default selection lands on
   *  the same value the pre-move select boxes defaulted to.
   *  `selectedId` mirrors `MountEventTimelineOptions.selectedOverlappedId`
   *  -- omit for the plain default-selection behavior. */
  setOverlappedIds(ids: string[], selectedId?: string): void;
  /** The Overlapped Id select's current value, or `null` when the control
   *  is empty/not rendered. Callers read this right before their own
   *  `getTimeline()` call (Rule change, a Selected Time-independent re-
   *  search) instead of querying `#overlapped_id` directly. */
  getOverlappedId(): string | null;
  /** Repopulates the Rule select (FR-16) -- same add/remove-on-empty
   *  behavior as `setOverlappedIds()`. `selectedValue` mirrors
   *  `MountEventTimelineOptions.selectedRuleType`. */
  setRuleTypes(options: { value: string; label: string }[], selectedValue?: string): void;
  /** The Rule select's current value, or `null` when the control is empty/
   *  not rendered. */
  getRuleType(): string | null;
  /** Detaches all listeners/observers. Callers that re-mount into the same
   *  container on every search (playback.ts) must call this on the
   *  previous instance first. */
  destroy(): void;
}

const MIN_WINDOW_MS = 5000;
const WHEEL_ZOOM_FACTOR = 1.2;
const BUTTON_ZOOM_FACTOR = 1.5;
const DRAG_THRESHOLD_PX = 4;
const MIN_LABELED_ITEM_WIDTH_PX = 46;
/** FR-21: how far (px) from an item a click still selects it. */
const ITEM_PICK_TOLERANCE_PX = 4;
// The label column's width when it cannot be measured (FR-23 v2.26: the
// real width comes from rowHeaderWidthPx(), since CSS narrows the column to
// 120 px on hosts at most 768 px wide).
const ROW_HEADER_WIDTH_PX = 150;
/** FR-27 (v2.32): round ticks are short ("03:30"), so they can sit closer. */
const NICE_AXIS_MIN_INTERVAL_PX = 80;
const NICE_AXIS_MAX_INTERVALS = 10;

// FR-27 (v2.32): magnifier and fit icons for the zoom group (static markup).
const ICON_ATTRS = 'width="16" height="16" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" aria-hidden="true" focusable="false"';
const ZOOM_OUT_ICON = `<svg ${ICON_ATTRS}><circle cx="8.5" cy="8.5" r="5.5"/><path d="M12.5 12.5 17 17M6 8.5h5"/></svg>`;
const ZOOM_IN_ICON = `<svg ${ICON_ATTRS}><circle cx="8.5" cy="8.5" r="5.5"/><path d="M12.5 12.5 17 17M6 8.5h5M8.5 6v5"/></svg>`;
const FIT_ICON = `<svg ${ICON_ATTRS}><path d="M3 7V3h4M13 3h4v4M17 13v4h-4M7 17H3v-4"/></svg>`;

const ZOOM_PRESETS: { label: string; ms: number; name: string }[] = [
  { label: '1H', ms: 3600_000, name: '1 hour' },
  { label: '6H', ms: 6 * 3600_000, name: '6 hours' },
  { label: '1D', ms: 24 * 3600_000, name: '1 day' },
  { label: '1W', ms: 7 * 24 * 3600_000, name: '1 week' },
  { label: '1M', ms: 30 * 24 * 3600_000, name: '1 month' },
  { label: '1Y', ms: 365 * 24 * 3600_000, name: '1 year' },
];

function clamp(value: number, min: number, max: number): number {
  return Math.min(Math.max(value, min), max);
}

function defaultFormatTick(date: Date): string {
  return date.toLocaleTimeString();
}

function defaultFormatClock(date: Date): string {
  const pad2 = (n: number) => String(n).padStart(2, '0');
  return `${pad2(date.getHours())}:${pad2(date.getMinutes())}:${pad2(date.getSeconds())}`;
}

const DAY_MS = 24 * 3600_000;

export type EventTimelineTickUnit = 'second' | 'minute' | 'day';

function defaultFormatAxisLabel(date: Date, unit: EventTimelineTickUnit): string {
  const pad2 = (n: number) => String(n).padStart(2, '0');
  if (unit === 'day') {
    return `${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}`;
  }
  const hm = `${pad2(date.getHours())}:${pad2(date.getMinutes())}`;
  return unit === 'second' ? `${hm}:${pad2(date.getSeconds())}` : hm;
}

/** FR-27 (v2.32): tick steps, smallest first. */
const NICE_STEPS_MS = [
  1, 2, 5, 10, 15, 30,
].map((n) => n * 1000).concat(
  [1, 2, 5, 10, 15, 30].map((n) => n * 60_000),
  [1, 2, 3, 6, 12].map((n) => n * 3600_000),
  [1, 2, 7, 14, 30, 90, 180, 365].map((n) => n * DAY_MS),
);

/** A search day ends at 23:59:59, one second short of the next midnight; a
 *  tick that close to the end still counts, so a day reads 00:00 ... 24:00. */
const TICK_END_SLACK_MS = 1000;

interface AxisTick { time: number; label: string; }

/** FR-27 (v2.32): round ticks over [start, end] at most `maxIntervals`
 *  apart, aligned to the display zone (`offsetMs`), labelled by `format`. */
function computeNiceTicks(
  start: number,
  end: number,
  maxIntervals: number,
  offsetMs: number,
  format: (date: Date, unit: EventTimelineTickUnit) => string,
): AxisTick[] {
  const span = Math.max(end - start, 1);
  const step = NICE_STEPS_MS.find((s) => span / s <= maxIntervals) ?? NICE_STEPS_MS[NICE_STEPS_MS.length - 1];
  const ticks: AxisTick[] = [];
  const first = Math.ceil((start + offsetMs) / step) * step - offsetMs;
  for (let t = first; t <= end + TICK_END_SLACK_MS && ticks.length < 400; t += step) {
    const atMidnight = (((t + offsetMs) % DAY_MS) + DAY_MS) % DAY_MS === 0;
    let unit: EventTimelineTickUnit = step < 60_000 ? 'second' : step >= DAY_MS ? 'day' : 'minute';
    if (unit === 'minute' && atMidnight && span > DAY_MS + TICK_END_SLACK_MS) {
      unit = 'day';
    }
    let label = format(new Date(t), unit);
    if (unit === 'minute' && atMidnight && t > start && span <= DAY_MS + TICK_END_SLACK_MS) {
      label = '24:00';
    }
    ticks.push({ time: t, label });
  }
  return ticks;
}

function defaultFormatDuration(ms: number): string {
  const totalSeconds = Math.max(0, Math.round(ms / 1000));
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  if (hours > 0) {
    return `${hours}h ${minutes}m`;
  }
  if (minutes > 0) {
    return `${minutes}m ${seconds}s`;
  }
  return `${seconds}s`;
}

/** Mounts a fresh event-timeline widget into `config.containerId`. Not
 *  idempotent (see file header) -- always builds a new instance. */
/** FR-17.5 (v2.20): `H:m`, `HH:mm` or `HH:mm:ss` (24-hour, each part one or two
 *  digits) -> `HH:mm:ss`; `null` if it isn't a valid time. */
export function normalizeTimeText(text: string): string | null {
  const match = /^\s*(\d{1,2}):(\d{1,2})(?::(\d{1,2}))?\s*$/.exec(text);
  if (match === null) {
    return null;
  }
  const [h, m, s] = [Number(match[1]), Number(match[2]), Number(match[3] ?? '0')];
  if (h > 23 || m > 59 || s > 59) {
    return null;
  }
  const pad2 = (n: number) => String(n).padStart(2, '0');
  return `${pad2(h)}:${pad2(m)}:${pad2(s)}`;
}

/** FR-17.5 (v2.20): Selected Time's time fields are plain text in `HH:mm:ss`,
 *  not `<input type="time">`. The native control renders in the browser's
 *  locale (a Korean UI shows "오후 19시34분38초" -- a 12-hour prefix on 24-hour
 *  digits), which didn't match the 24-hour labels on the axis, the playhead
 *  and the position readout. `.value` keeps the same `HH:mm:ss` contract. */
function createTimeTextInput(id: string, label: string): HTMLInputElement {
  const input = document.createElement('input');
  input.type = 'text';
  input.id = id;
  input.className = 'event-timeline-time-input';
  input.inputMode = 'numeric';
  input.maxLength = 8;
  input.placeholder = 'HH:mm:ss';
  input.spellcheck = false;
  input.autocomplete = 'off';
  input.setAttribute('aria-label', label + ' (HH:mm:ss, 24-hour)');
  input.title = 'HH:mm:ss (24-hour)';
  return input;
}

export function mountEventTimeline(config: MountEventTimelineOptions): EventTimelineController {
  const container = document.getElementById(config.containerId);
  if (container === null) {
    throw new Error(`mountEventTimeline: "${config.containerId}" does not exist`);
  }

  const formatTick = config.formatTick ?? defaultFormatTick;
  const formatClock = config.formatClock ?? defaultFormatClock;
  const formatAxisLabel = config.formatAxisLabel ?? defaultFormatAxisLabel;
  const utcOffsetMs = (at: number): number => (config.utcOffsetMinutes !== undefined
    ? config.utcOffsetMinutes()
    : -new Date(at).getTimezoneOffset()) * 60_000;
  const formatDuration = config.formatDuration ?? defaultFormatDuration;

  // FR-18 (v2.21): rows/items/extent are replaceable after mount
  // (`setData()`), so they live in `let`s filled by applyData().
  let overviewRow: EventTimelineRow | null = null;
  let detailRows: EventTimelineRow[] = [];
  let itemsByRow = new Map<string, EventTimelineItem[]>();
  // FR-21 (v2.24): rebuilt with itemsByRow on every applyData(). It used to
  // be filled once from `config.items` at mount, so after an in-place
  // setData() (FR-18) a click resolved an item id against the *first*
  // search's items: the wrong item's time, or nothing at all.
  let itemsById = new Map<string, EventTimelineItem>();
  let dataStart = new Date();
  let dataEnd = new Date();
  // FR-24 (v2.27): the items of listed detail rows, sorted by start -- the
  // event list and previous/next event work on these.
  let listedItems: EventTimelineItem[] = [];

  function applyData(data: EventTimelineData): void {
    overviewRow = data.rows.find((r) => r.overview === true) ?? null;
    detailRows = data.rows.filter((r) => r.overview !== true);
    const listedRowIds = new Set(detailRows.filter((r) => r.listed !== false).map((r) => r.id));
    listedItems = data.items
      .filter((item) => listedRowIds.has(item.rowId))
      .sort((a, b) => a.start.getTime() - b.start.getTime());

    itemsByRow = new Map<string, EventTimelineItem[]>();
    itemsById = new Map<string, EventTimelineItem>();
    for (const item of data.items) {
      itemsById.set(item.id, item);
      const list = itemsByRow.get(item.rowId);
      if (list) {
        list.push(item);
      } else {
        itemsByRow.set(item.rowId, [item]);
      }
    }

    dataStart = new Date();
    dataEnd = new Date();
    if (data.dataRange) {
      // Deliberately NOT unioned with the item extent (an earlier version of
      // this did union them, defensively, "in case an item ever falls
      // outside the requested range") -- a real SUNAPI response should never
      // return an item outside the range it was queried for, so that union
      // was meant to be a no-op safety net. It instead actively broke every
      // test against tools/mock-sunapi-server/, which always returns the
      // same ~150-item static fixture regardless of the query's actual date
      // range (documented in MEMORY.md) -- unioning a "now"-anchored
      // requested range with that fixture's own unrelated fixed dates
      // produced a combined extent spanning from the fixture's dates all the
      // way to "now", compressing every real item into a sliver of the
      // track and making them overlap each other at the pixel level. Found
      // live via Playwright (TC-6/TC-7/TC-8 regressions right after adding
      // `dataRange`). Using the requested range as-is, unconditionally, both
      // matches real-server behavior exactly and sidesteps this entirely.
      dataStart = data.dataRange.start;
      dataEnd = data.dataRange.end.getTime() > dataStart.getTime()
        ? data.dataRange.end
        : new Date(dataStart.getTime() + MIN_WINDOW_MS);
    } else if (data.items.length > 0) {
      let minMs = Infinity;
      let maxMs = -Infinity;
      for (const item of data.items) {
        minMs = Math.min(minMs, item.start.getTime());
        maxMs = Math.max(maxMs, (item.end ?? item.start).getTime());
      }
      dataStart = new Date(minMs);
      dataEnd = new Date(maxMs === minMs ? minMs + MIN_WINDOW_MS : maxMs);
    }
  }
  applyData(config);
  const fullRangeMs = () => Math.max(dataEnd.getTime() - dataStart.getTime(), MIN_WINDOW_MS);

  let windowStart = dataStart.getTime();
  let windowEnd = dataEnd.getTime();
  let customTime: Date | null = null;

  // ---- DOM scaffold -----------------------------------------------------
  container.replaceChildren();
  const root = document.createElement('div');
  root.className = 'event-timeline';

  const toolbar = document.createElement('div');
  toolbar.className = 'event-timeline-toolbar';

  // ---- Overlapped Id (docs/event-timeline-component/SRS.md FR-15) ------
  // Replaces playback.ts's/playbackCalendar.ts's own previously-separate
  // #overlapped_id_area/#calendar_overlapped_id_area DOM-building -- lives
  // here now so both flows share one control, positioned immediately to
  // the left of the 1H/6H/1D/1W/1M/1Y preset buttons below. Moved directly
  // per the user's request.
  const overlappedIdEl = document.createElement('div');
  overlappedIdEl.className = 'event-timeline-overlapped-id';
  let overlappedIdSelect: HTMLSelectElement | null = null;

  function renderOverlappedIds(ids: string[], selectedId?: string): void {
    overlappedIdEl.replaceChildren();
    overlappedIdSelect = null;
    overlappedIdEl.hidden = false;
    if (ids.length === 0) {
      return;
    }
    const label = document.createElement('span');
    label.className = 'event-timeline-overlapped-id-label';
    label.textContent = 'Overlapped Id:';
    const select = document.createElement('select');
    select.id = 'overlapped_id';
    // FR-22: the visible caption is moved off-screen on narrow hosts.
    select.setAttribute('aria-label', 'Overlapped Id');
    // Highest-index-first, matching the pre-move select boxes' own option
    // order -- their native default (first <option>) landed on ids[ids.length
    // - 1], not ids[0].
    for (let i = ids.length - 1; i >= 0; i--) {
      const opt = document.createElement('option');
      opt.value = ids[i];
      opt.textContent = ids[i];
      select.append(opt);
    }
    if (selectedId !== undefined && ids.includes(selectedId)) {
      select.value = selectedId;
    }
    overlappedIdEl.append(label, select);
    overlappedIdSelect = select;
    // FR-15 v2.9: a single id leaves nothing to choose -- keep the select
    // (getOverlappedId() and callers still read it) but hide the control.
    overlappedIdEl.hidden = ids.length < 2;
  }
  renderOverlappedIds(config.overlappedIds ?? [], config.selectedOverlappedId);

  // ---- Rule (docs/event-timeline-component/SRS.md FR-16) ----------------
  // Calendar/SUNAPI-flow-only -- replaces playbackCalendar.ts's own
  // previously-separate static `#event_rules_type` markup, same move as
  // Overlapped Id above (see the file-header note on why a plain DOM move
  // alone doesn't survive a remount). Positioned immediately to the left of
  // Overlapped Id.
  const ruleTypeEl = document.createElement('div');
  ruleTypeEl.className = 'event-timeline-rule-type';
  let ruleTypeSelect: HTMLSelectElement | null = null;

  function renderRuleTypes(options: { value: string; label: string }[], selectedValue?: string): void {
    ruleTypeEl.replaceChildren();
    ruleTypeSelect = null;
    if (options.length === 0) {
      return;
    }
    const label = document.createElement('span');
    label.className = 'event-timeline-rule-type-label';
    label.textContent = 'Rule:';
    const select = document.createElement('select');
    select.id = 'event_rules_type';
    select.setAttribute('aria-label', 'Rule');
    for (const opt of options) {
      const optionEl = document.createElement('option');
      optionEl.value = opt.value;
      optionEl.textContent = opt.label;
      select.append(optionEl);
    }
    if (selectedValue !== undefined && options.some((opt) => opt.value === selectedValue)) {
      select.value = selectedValue;
    }
    select.addEventListener('change', () => config.onRuleTypeChange?.(select.value));
    ruleTypeEl.append(label, select);
    ruleTypeSelect = select;
  }
  renderRuleTypes(config.ruleTypes ?? [], config.selectedRuleType);

  const toolbarLeft = document.createElement('div');
  toolbarLeft.className = 'event-timeline-toolbar-left';

  // FR-19 (v2.22): two labelled groups -- "Last" (the presets: a new
  // search ending now when onRangePresetSelect is given, otherwise a local
  // zoom to the data's last N) on the left, and "Zoom" (− readout + Fit,
  // view only) on the right. Reset used to sit at the end of the presets,
  // reading like a search control; it only ever reset the zoom.
  const searchesRange = config.onRangePresetSelect !== undefined;
  const presetsEl = document.createElement('div');
  presetsEl.className = 'event-timeline-presets';
  presetsEl.setAttribute('role', 'group');
  presetsEl.setAttribute('aria-label', searchesRange ? 'Search the last' : 'Show the last');
  const presetsLabel = document.createElement('span');
  presetsLabel.className = 'event-timeline-group-label';
  translateElement(presetsLabel, 'timeline.last');
  presetsLabel.setAttribute('aria-hidden', 'true');
  presetsEl.append(presetsLabel);
  const presetButtons: HTMLButtonElement[] = [];
  for (const preset of ZOOM_PRESETS) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'event-timeline-preset-btn';
    btn.textContent = preset.label;
    btn.title = searchesRange ? `Search the last ${preset.name}, ending now` : `Show the last ${preset.name} of the data`;
    btn.addEventListener('click', () => {
      if (config.onRangePresetSelect) {
        const toDate = new Date();
        const fromDate = new Date(toDate.getTime() - preset.ms);
        config.onRangePresetSelect(fromDate, toDate, preset.label);
        return;
      }
      const end = dataEnd.getTime();
      const start = Math.max(dataStart.getTime(), end - preset.ms);
      setWindow(start, end);
    });
    presetsEl.append(btn);
    presetButtons.push(btn);
  }
  // FR-19: formerly "Reset", at the end of the presets. Same action.
  const resetBtn = document.createElement('button');
  resetBtn.type = 'button';
  resetBtn.className = 'event-timeline-preset-btn event-timeline-reset-btn';
  resetBtn.innerHTML = `${FIT_ICON}<span class="event-timeline-visually-hidden">Fit</span>`;
  translateAttribute(resetBtn, 'title', 'timeline.fitTitle');
  translateAttribute(resetBtn, 'aria-label', 'timeline.fit');
  resetBtn.addEventListener('click', () => setWindow(dataStart.getTime(), dataEnd.getTime()));

  const zoomControlsEl = document.createElement('div');
  zoomControlsEl.className = 'event-timeline-zoom-controls';
  zoomControlsEl.setAttribute('role', 'group');
  translateAttribute(zoomControlsEl, 'aria-label', 'timeline.zoom');
  const zoomLabel = document.createElement('span');
  zoomLabel.className = 'event-timeline-group-label';
  translateElement(zoomLabel, 'timeline.zoom');
  zoomLabel.setAttribute('aria-hidden', 'true');
  const zoomOutBtn = document.createElement('button');
  zoomOutBtn.type = 'button';
  zoomOutBtn.className = 'event-timeline-zoom-btn';
  // FR-27 (v2.32): icons, as in the design; each keeps its accessible name.
  zoomOutBtn.innerHTML = ZOOM_OUT_ICON;
  translateAttribute(zoomOutBtn, 'aria-label', 'timeline.zoomOut');
  const zoomReadout = document.createElement('span');
  zoomReadout.className = 'event-timeline-zoom-readout';
  const zoomInBtn = document.createElement('button');
  zoomInBtn.type = 'button';
  zoomInBtn.className = 'event-timeline-zoom-btn';
  zoomInBtn.innerHTML = ZOOM_IN_ICON;
  translateAttribute(zoomInBtn, 'aria-label', 'timeline.zoomIn');
  zoomOutBtn.addEventListener('click', () => zoomAroundRatio(0.5, BUTTON_ZOOM_FACTOR));
  zoomInBtn.addEventListener('click', () => zoomAroundRatio(0.5, 1 / BUTTON_ZOOM_FACTOR));
  zoomControlsEl.append(zoomLabel, zoomOutBtn, zoomReadout, zoomInBtn, resetBtn);

  // FR-26 (v2.30): one row as in the approved design -- Selected Time,
  // Rule and Overlapped Id on the left; previous/next event and the list
  // toggle, the presets and the zoom group on the right.
  const toolbarRight = document.createElement('div');
  toolbarRight.className = 'event-timeline-toolbar-right';
  toolbarLeft.append(ruleTypeEl, overlappedIdEl);
  toolbarRight.append(presetsEl, zoomControlsEl);
  toolbar.append(toolbarLeft, toolbarRight);
  root.append(toolbar);

  // ---- Selected Time (docs/event-timeline-component/SRS.md FR-11) -------
  // Pure playback-target state, owned by this component so both of
  // playback.ts's Playback UIs (manual FR-7.1 and the SUNAPI Calendar
  // panel, FR-7.8) share one place for "what will play" instead of each
  // keeping its own now-removed Manual Start/End Time fields. This
  // component never reads/writes SUNAPI or GMT concepts (NFR-1) -- it
  // only exposes plain YYYY-MM-DD/HH:mm:ss strings, exactly matching
  // native <input type="date"|"time"> values.
  const selectedTimeEl = document.createElement('div');
  selectedTimeEl.className = 'event-timeline-selected-time';

  const selectedTimeLabel = document.createElement('span');
  selectedTimeLabel.className = 'event-timeline-selected-time-label';
  translateElement(selectedTimeLabel, 'timeline.selectedTime');

  const selectedStartDate = document.createElement('input');
  selectedStartDate.type = 'date';
  selectedStartDate.id = 'selected_start_date';
  selectedStartDate.setAttribute('aria-label', 'Selected start date');
  const selectedStartTime = createTimeTextInput('selected_start_time', 'Selected start time');

  const hasEndTimeLabel = document.createElement('label');
  hasEndTimeLabel.className = 'event-timeline-has-end-time-label';
  const hasEndTimeCheckbox = document.createElement('input');
  hasEndTimeCheckbox.type = 'checkbox';
  hasEndTimeCheckbox.id = 'selected_has_end_time';
  hasEndTimeLabel.append(hasEndTimeCheckbox, document.createTextNode(' Has End Time'));
  hasEndTimeLabel.title = 'Stop playback at an end time';

  const selectedEndDate = document.createElement('input');
  selectedEndDate.type = 'date';
  selectedEndDate.id = 'selected_end_date';
  selectedEndDate.setAttribute('aria-label', 'Selected end date');
  const selectedEndTime = createTimeTextInput('selected_end_time', 'Selected end time');

  // FR-11 v2.9: a compact range chip in the toolbar (it used to take a
  // whole row of its own). The end fields sit in their own group, shown
  // only while Has End Time is checked.
  const selectedEndEl = document.createElement('span');
  selectedEndEl.className = 'event-timeline-selected-end';
  const rangeArrow = document.createElement('span');
  rangeArrow.className = 'event-timeline-selected-arrow';
  rangeArrow.textContent = '→';
  rangeArrow.setAttribute('aria-hidden', 'true');
  selectedEndEl.append(rangeArrow, selectedEndDate, selectedEndTime);

  // FR-26 (v2.30): as in the design, the toolbar shows the start date and a
  // "Selected time" chip with the start time; the end time moved into a
  // popover opened from the chip's end button, which shows "→ <end time>"
  // while one is set.
  const selectedChipEl = document.createElement('span');
  selectedChipEl.className = 'event-timeline-selected-chip';
  const endToggleBtn = document.createElement('button');
  endToggleBtn.type = 'button';
  endToggleBtn.className = 'event-timeline-end-toggle';
  endToggleBtn.setAttribute('aria-haspopup', 'dialog');
  endToggleBtn.setAttribute('aria-expanded', 'false');
  const endPopoverEl = document.createElement('div');
  endPopoverEl.className = 'event-timeline-end-popover';
  endPopoverEl.id = `${config.containerId}_end_popover`;
  endPopoverEl.setAttribute('role', 'dialog');
  endPopoverEl.setAttribute('aria-label', 'End time');
  endPopoverEl.hidden = true;
  endToggleBtn.setAttribute('aria-controls', endPopoverEl.id);
  endPopoverEl.append(hasEndTimeLabel, selectedEndEl);
  selectedChipEl.append(selectedTimeLabel, selectedStartTime, endToggleBtn);
  selectedTimeEl.append(selectedStartDate, selectedChipEl, endPopoverEl);
  toolbarLeft.prepend(selectedTimeEl);

  function updateEndToggle(): void {
    const hasEnd = hasEndTimeCheckbox.checked && selectedEndTime.value !== '';
    endToggleBtn.textContent = hasEnd ? `→ ${selectedEndTime.value}` : '+ End';
    endToggleBtn.classList.toggle('event-timeline-end-toggle-set', hasEnd);
    if (hasEnd) {
      // Written here, not by a language change: the text holds the time.
      endToggleBtn.removeAttribute('data-i18n-title');
      endToggleBtn.removeAttribute('data-i18n-aria-label');
      endToggleBtn.title = `Ends ${selectedEndDate.value} ${selectedEndTime.value} -- change or remove the end time`;
      endToggleBtn.setAttribute('aria-label', `End time ${selectedEndDate.value} ${selectedEndTime.value}`);
    } else {
      translateAttribute(endToggleBtn, 'title', 'timeline.addEnd');
      translateAttribute(endToggleBtn, 'aria-label', 'timeline.addEnd');
    }
  }

  function setEndPopoverOpen(open: boolean): void {
    endPopoverEl.hidden = !open;
    endToggleBtn.setAttribute('aria-expanded', String(open));
  }
  endToggleBtn.addEventListener('click', () => setEndPopoverOpen(endPopoverEl.hidden));
  // Closes on Escape and on a press outside the Selected Time group.
  const onDocumentPointerDown = (event: PointerEvent): void => {
    if (!endPopoverEl.hidden && !selectedTimeEl.contains(event.target as Node)) {
      setEndPopoverOpen(false);
    }
  };
  document.addEventListener('pointerdown', onDocumentPointerDown, true);
  selectedTimeEl.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && !endPopoverEl.hidden) {
      setEndPopoverOpen(false);
      endToggleBtn.focus();
    }
  });

  function updateEndFieldsEnabled(): void {
    const hasEnd = hasEndTimeCheckbox.checked;
    selectedEndDate.disabled = !hasEnd;
    selectedEndTime.disabled = !hasEnd;
    selectedEndEl.hidden = !hasEnd;
    updateEndToggle();
  }
  updateEndFieldsEnabled();

  // Default (before any item click / caller-driven setSelectedTime()):
  // now, no end time -- matches the pre-move #start_date/#support_end_time
  // startup defaults (today's date, End Time unchecked) exactly.
  {
    const now = new Date();
    const pad2 = (n: number) => String(n).padStart(2, '0');
    selectedStartDate.value = `${now.getFullYear()}-${pad2(now.getMonth() + 1)}-${pad2(now.getDate())}`;
    selectedStartTime.value = `${pad2(now.getHours())}:${pad2(now.getMinutes())}:${pad2(now.getSeconds())}`;
  }

  function emitSelectedTimeChange(): void {
    if (!config.onSelectedTimeChange) {
      return;
    }
    const hasEnd = hasEndTimeCheckbox.checked;
    config.onSelectedTimeChange(
      selectedStartDate.value, selectedStartTime.value,
      hasEnd ? selectedEndDate.value : null, hasEnd ? selectedEndTime.value : null,
    );
  }
  selectedStartDate.addEventListener('change', emitSelectedTimeChange);
  selectedEndDate.addEventListener('change', () => { updateEndToggle(); emitSelectedTimeChange(); });
  // FR-17.5 (v2.20): a typed time is normalized to HH:mm:ss; anything that
  // isn't a valid time reverts to the last accepted value and emits nothing.
  for (const input of [selectedStartTime, selectedEndTime]) {
    input.addEventListener('focus', () => { input.dataset.lastValid = input.value; });
    input.addEventListener('change', () => {
      const normalized = normalizeTimeText(input.value);
      if (normalized === null) {
        input.value = input.dataset.lastValid ?? '';
        return;
      }
      input.value = normalized;
      input.dataset.lastValid = normalized;
      updateEndToggle();
      emitSelectedTimeChange();
    });
  }
  hasEndTimeCheckbox.addEventListener('change', () => {
    updateEndFieldsEnabled();
    emitSelectedTimeChange();
  });

  interface RowRefs {
    row: EventTimelineRow;
    rowEl: HTMLElement;
    trackEl: HTMLElement;
    itemsLayerEl: HTMLElement;
  }

  let overviewRefs: RowRefs | null = null;
  // Gates the *detail rows'* (rowsContainer's) visibility -- clicking the
  // overview row's collapseBtn below collapses the whole per-Rule row list,
  // not the overview ("ALL EVENTS") row's own track. See the listener below.
  // FR-18: kept across setData(), like the zoom window.
  let allRowsCollapsed = false;
  let overviewHighlightEl: HTMLElement | null = null;
  let overviewAxisEl: HTMLElement | null = null;

  // Wraps the overview row AND the detail rows together (not just the
  // latter) so the current-time marker -- appended into this wrapper, not
  // rowsContainer alone -- visually spans "ALL EVENTS" too, instead of
  // starting only below it.
  const rowsWrapper = document.createElement('div');
  rowsWrapper.className = 'event-timeline-rows-wrapper';
  // FR-24 (v2.27): the rows and the axis sit in `.event-timeline-main`,
  // beside the optional event list, inside `.event-timeline-body`.
  const bodyEl = document.createElement('div');
  bodyEl.className = 'event-timeline-body';
  const mainEl = document.createElement('div');
  mainEl.className = 'event-timeline-main';
  const listEl = document.createElement('div');
  listEl.className = 'event-timeline-list';
  listEl.id = `${config.containerId}_event_list`;
  const listHeaderEl = document.createElement('div');
  listHeaderEl.className = 'event-timeline-list-header';
  const listTitleEl = document.createElement('span');
  listTitleEl.className = 'event-timeline-list-title';
  translateElement(listTitleEl, 'timeline.events');
  const listCountEl = document.createElement('span');
  listCountEl.className = 'event-timeline-list-count';
  // FR-25 (v2.29): the zoom window's range, at the header's right end.
  const listRangeEl = document.createElement('span');
  listRangeEl.className = 'event-timeline-list-range';
  listHeaderEl.append(listTitleEl, listCountEl, listRangeEl);
  const listScrollEl = document.createElement('div');
  listScrollEl.className = 'event-timeline-list-scroll';
  listScrollEl.setAttribute('role', 'list');
  listScrollEl.setAttribute('aria-label', 'Events in view');
  listEl.append(listHeaderEl, listScrollEl);
  // FR-28 (v2.33): a double-click on a list entry acts like a double-click
  // on that item's bar -- onDoubleClick(item.start, item), so the caller
  // plays from it. Delegated to listScrollEl, which lives for the whole
  // mount: the first click selects the entry, and selecting rebuilds every
  // entry (renderEventList's key includes the selection), so the second
  // click lands on a new element and a listener on the old one would never
  // see the double-click. The first click has already selected the item.
  const listEntryItems = new Map<string, EventTimelineItem>();
  listScrollEl.addEventListener('dblclick', (event) => {
    const entry = (event.target as HTMLElement).closest<HTMLElement>('.event-timeline-list-item');
    const item = entry?.dataset.itemId !== undefined ? listEntryItems.get(entry.dataset.itemId) : undefined;
    if (item === undefined || !config.onDoubleClick) {
      return;
    }
    event.preventDefault();
    config.onDoubleClick(item.start, item);
  });
  if (config.eventList === true) {
    root.classList.add('event-timeline-has-list');
    bodyEl.append(listEl);
  }
  bodyEl.append(mainEl);
  mainEl.append(rowsWrapper);
  // FR-25 (v2.29): the overview ("day minimap") row spans the whole widget,
  // above the list and the rows, instead of sitting over the rows only.
  const overviewHostEl = document.createElement('div');
  overviewHostEl.className = 'event-timeline-overview';
  root.append(overviewHostEl, bodyEl);

  // FR-18 (v2.21): rowsContainer -- and everything wired on it (zoom/pan,
  // double-click, the playhead line and its drag hit area) -- lives for the
  // whole mount; setData() rebuilds only the row elements (buildRows()).
  const rowsContainer = document.createElement('div');
  rowsContainer.className = 'event-timeline-rows';
  rowsWrapper.append(rowsContainer);
  // FR-25 (v2.29): vertical gridlines at the axis ticks, behind the bars.
  const gridEl = document.createElement('div');
  gridEl.className = 'event-timeline-grid';
  gridEl.setAttribute('aria-hidden', 'true');
  rowsContainer.append(gridEl);

  const detailRefs: RowRefs[] = [];

  /** Creates the row elements for the current `overviewRow`/`detailRows`.
   *  Called at mount and by setData() (after clearRows()). Must not touch
   *  the `let`s declared further down (customTime*, selectedItemEls): at
   *  mount they are still in their temporal dead zone. */
  function buildRows(): void {
    if (overviewRow !== null) {
      const rowEl = document.createElement('div');
      rowEl.className = 'event-timeline-row event-timeline-overview-row';

      const header = document.createElement('div');
      header.className = 'event-timeline-row-header';
      const collapseBtn = document.createElement('button');
      collapseBtn.type = 'button';
      collapseBtn.className = 'event-timeline-collapse-btn';
      collapseBtn.setAttribute('aria-expanded', String(!allRowsCollapsed));
      collapseBtn.textContent = allRowsCollapsed ? '▸' : '▾';
      collapseBtn.setAttribute('aria-label', 'Show or hide the event rows');
      const label = document.createElement('span');
      label.className = 'event-timeline-row-label event-timeline-overview-label';
      label.textContent = overviewRow.label;
      // Collapses/expands the detail rows (rowsContainer) below -- NOT this
      // overview row's own track, which stays visible either way.
      collapseBtn.addEventListener('click', () => {
        allRowsCollapsed = !allRowsCollapsed;
        collapseBtn.setAttribute('aria-expanded', String(!allRowsCollapsed));
        collapseBtn.textContent = allRowsCollapsed ? '▸' : '▾';
        rowsContainer.classList.toggle('event-timeline-rows-collapsed', allRowsCollapsed);
      });
      if (overviewRow.sublabel !== undefined && overviewRow.sublabel !== '') {
        // FR-25 (v2.29): "Overview" over "Drag the window to zoom".
        const labels = document.createElement('span');
        labels.className = 'event-timeline-row-labels';
        const sublabel = document.createElement('span');
        sublabel.className = 'event-timeline-row-sublabel';
        sublabel.textContent = overviewRow.sublabel;
        labels.append(label, sublabel);
        header.append(collapseBtn, labels);
      } else {
        header.append(collapseBtn, label);
      }
      rowEl.append(header);

      // FR-25: the track with its own tick labels underneath.
      const trackColEl = document.createElement('div');
      trackColEl.className = 'event-timeline-overview-track-col';
      const trackEl = document.createElement('div');
      trackEl.className = 'event-timeline-overview-track';
      const itemsLayerEl = document.createElement('div');
      itemsLayerEl.className = 'event-timeline-overview-items';
      const highlightEl = document.createElement('div');
      highlightEl.className = 'event-timeline-viewport-highlight';
      const handleLeft = document.createElement('div');
      handleLeft.className = 'event-timeline-viewport-handle event-timeline-viewport-handle-left';
      const handleRight = document.createElement('div');
      handleRight.className = 'event-timeline-viewport-handle event-timeline-viewport-handle-right';
      highlightEl.append(handleLeft, handleRight);
      trackEl.append(itemsLayerEl, highlightEl);
      const axisEl = document.createElement('div');
      axisEl.className = 'event-timeline-overview-axis';
      axisEl.setAttribute('aria-hidden', 'true');
      trackColEl.append(trackEl, axisEl);
      rowEl.append(trackColEl);
      overviewHostEl.append(rowEl);

      overviewRefs = { row: overviewRow, rowEl, trackEl, itemsLayerEl };
      overviewHighlightEl = highlightEl;
      overviewAxisEl = axisEl;

      wireOverviewDrag(trackEl);
      wireWheelZoom(trackEl);
    }
    rowsContainer.classList.toggle('event-timeline-rows-collapsed', allRowsCollapsed && overviewRow !== null);
    overviewHostEl.hidden = overviewRow === null;

    // Rows go before the playhead line/hit area (if they exist yet), keeping
    // the marker last in paint order. Looked up in the DOM rather than via
    // customTimeEl, which is still in its TDZ at mount.
    const markerEl = rowsContainer.querySelector(':scope > .event-timeline-custom-time, :scope > .event-timeline-custom-time-hit');
    for (const row of detailRows) {
      const rowEl = document.createElement('div');
      rowEl.className = 'event-timeline-row event-timeline-detail-row';

      const header = document.createElement('div');
      header.className = 'event-timeline-row-header';
      // FR-25 (v2.29): a colour dot leads each lane label. It took the place
      // of the invisible collapse-button spacer that aligned the labels with
      // the overview row's, which no longer shares this column.
      const collapseSpacer = document.createElement('span');
      collapseSpacer.className = `event-timeline-row-dot ${row.colorClass ?? ''}`;
      collapseSpacer.setAttribute('aria-hidden', 'true');
      const label = document.createElement('span');
      label.className = `event-timeline-row-label ${row.colorClass ?? ''}`;
      label.textContent = row.label;
      if (row.sublabel !== undefined && row.sublabel !== '') {
        // FR-23: label over sublabel. The label element itself is unchanged
        // (same class and text), only wrapped.
        rowEl.classList.add('event-timeline-row-has-sublabel');
        const labels = document.createElement('span');
        labels.className = 'event-timeline-row-labels';
        const sublabel = document.createElement('span');
        sublabel.className = 'event-timeline-row-sublabel';
        sublabel.textContent = row.sublabel;
        labels.append(label, sublabel);
        header.append(collapseSpacer, labels);
        header.title = `${row.label} · ${row.sublabel}`;
      } else {
        header.append(collapseSpacer, label);
      }
      rowEl.append(header);

      const trackEl = document.createElement('div');
      trackEl.className = 'event-timeline-row-track';
      rowEl.append(trackEl);
      rowsContainer.insertBefore(rowEl, markerEl);

      detailRefs.push({ row, rowEl, trackEl, itemsLayerEl: trackEl });
    }
  }
  buildRows();

  wireZoomPan(rowsContainer);

  // ---- Hover card (FR-23, v2.26) -------------------------------------------
  // One card for the whole widget, delegated from the root so it survives
  // setData() and every re-render. Shown only while no button is pressed, so
  // it never sits over a pan, a resize or a playhead drag.
  const tooltipEl = document.createElement('div');
  tooltipEl.className = 'event-timeline-tooltip';
  tooltipEl.setAttribute('role', 'tooltip');
  tooltipEl.hidden = true;
  root.append(tooltipEl);
  let tooltipItemId: string | null = null;

  function hideTooltip(): void {
    tooltipEl.hidden = true;
    tooltipItemId = null;
  }

  function showTooltip(itemEl: HTMLElement, item: EventTimelineItem, clientX: number): void {
    if (tooltipItemId !== item.id) {
      tooltipItemId = item.id;
      const evtClass = item.className.split(/\s+/).find((c) => c.startsWith('evt-')) ?? '';
      const title = document.createElement('span');
      title.className = `event-timeline-tooltip-title ${evtClass}`;
      title.textContent = item.label;
      const time = document.createElement('span');
      time.className = 'event-timeline-tooltip-time';
      const durationMs = (item.end ?? item.start).getTime() - item.start.getTime();
      time.textContent = item.end && durationMs > 0
        ? `${formatTick(item.start)} – ${formatTick(item.end)} · ${formatDuration(durationMs)}`
        : formatTick(item.start);
      const lines: HTMLElement[] = [title, time];
      if (item.detail !== undefined && item.detail !== '') {
        const detail = document.createElement('span');
        detail.className = 'event-timeline-tooltip-detail';
        detail.textContent = item.detail;
        lines.push(detail);
      }
      tooltipEl.replaceChildren(...lines);
    }
    tooltipEl.hidden = false;
    const rootRect = root.getBoundingClientRect();
    const itemRect = itemEl.getBoundingClientRect();
    const cardWidth = tooltipEl.offsetWidth;
    const left = clamp(clientX - rootRect.left + 12, 4, Math.max(4, rootRect.width - cardWidth - 4));
    tooltipEl.style.left = `${left}px`;
    // FR-23.5 (v2.28): under the item, unless that runs past the widget's
    // bottom (the last row's items, where the host -- e.g. window-ui's
    // #playback_dock -- clips it); then above it when there is more room
    // there.
    const cardHeight = tooltipEl.offsetHeight;
    const below = itemRect.bottom - rootRect.top + 6;
    const above = itemRect.top - rootRect.top - 6 - cardHeight;
    const fitsBelow = below + cardHeight <= rootRect.height - 4;
    const roomAbove = itemRect.top - rootRect.top;
    const roomBelow = rootRect.bottom - itemRect.bottom;
    const placeAbove = !fitsBelow && roomAbove > roomBelow;
    tooltipEl.classList.toggle('event-timeline-tooltip-above', placeAbove);
    tooltipEl.style.top = `${placeAbove ? Math.max(4, above) : below}px`;
  }

  // FR-25 (v2.29): on the root, since the overview row left rowsWrapper.
  root.addEventListener('pointermove', (event) => {
    if (event.buttons !== 0) {
      hideTooltip();
      return;
    }
    const itemEl = (event.target as HTMLElement | null)?.closest<HTMLElement>('.event-timeline-item') ?? null;
    const item = itemEl?.dataset.itemId !== undefined ? itemsById.get(itemEl.dataset.itemId) : undefined;
    if (itemEl === null || item === undefined) {
      hideTooltip();
      return;
    }
    showTooltip(itemEl, item, event.clientX);
  });
  root.addEventListener('pointerleave', hideTooltip);
  root.addEventListener('pointerdown', hideTooltip);
  root.addEventListener('wheel', hideTooltip, { passive: true });

  const axisRow = document.createElement('div');
  axisRow.className = 'event-timeline-axis-row';
  const axisSpacer = document.createElement('div');
  axisSpacer.className = 'event-timeline-row-header event-timeline-axis-spacer';
  const axisTrack = document.createElement('div');
  axisTrack.className = 'event-timeline-axis-track';
  axisRow.append(axisSpacer, axisTrack);
  mainEl.append(axisRow);

  // FR-24 (v2.27): previous event / list toggle / next event -- in the
  // toolbar since FR-26 (v2.30); they sat under the row labels before.
  const prevEventBtn = document.createElement('button');
  prevEventBtn.type = 'button';
  prevEventBtn.className = 'event-timeline-nav-btn event-timeline-prev-event';
  prevEventBtn.textContent = '‹';
  translateAttribute(prevEventBtn, 'aria-label', 'timeline.previous');
  translateAttribute(prevEventBtn, 'title', 'timeline.previous');
  const listToggleBtn = document.createElement('button');
  listToggleBtn.type = 'button';
  listToggleBtn.className = 'event-timeline-nav-btn event-timeline-list-toggle';
  // FR-26 (v2.30): an icon, to keep the toolbar on one row.
  listToggleBtn.textContent = '☰';
  listToggleBtn.setAttribute('aria-label', 'Event list');
  listToggleBtn.setAttribute('aria-controls', listEl.id);
  translateAttribute(listToggleBtn, 'title', 'timeline.list');
  const nextEventBtn = document.createElement('button');
  nextEventBtn.type = 'button';
  nextEventBtn.className = 'event-timeline-nav-btn event-timeline-next-event';
  nextEventBtn.textContent = '›';
  translateAttribute(nextEventBtn, 'aria-label', 'timeline.next');
  translateAttribute(nextEventBtn, 'title', 'timeline.next');
  if (config.eventList === true) {
    const navEl = document.createElement('div');
    navEl.className = 'event-timeline-nav';
    navEl.setAttribute('role', 'group');
    translateAttribute(navEl, 'aria-label', 'timeline.events');
    navEl.append(prevEventBtn, listToggleBtn, nextEventBtn);
    // FR-26 (v2.30): in the toolbar, before the presets, as in the design.
    toolbarRight.prepend(navEl);
  }
  prevEventBtn.addEventListener('click', () => stepEvent(-1));
  nextEventBtn.addEventListener('click', () => stepEvent(1));
  // Shown by default on wide hosts, hidden on narrow ones (CSS); the toggle
  // overrides whichever applies now.
  listToggleBtn.addEventListener('click', () => {
    const visible = isListVisible();
    root.classList.toggle('event-timeline-list-open', !visible);
    root.classList.toggle('event-timeline-list-closed', visible);
    updateListToggle();
    // The overview's label column follows the list (FR-25).
    render();
    renderEventList(true);
  });

  container.append(root);

  // ---- Scale / zoom-window math ------------------------------------------
  /** FR-23 (v2.26): the label column's real width, read from the axis
   *  row's spacer (same grid column as every row header). The math below
   *  used the 150 px constant, but CSS narrows the column on hosts at most
   *  768 px wide -- the usual width under the video -- so the playhead, its
   *  drag and the double-click time were all offset by the difference. */
  function rowHeaderWidthPx(): number {
    const spacer = root.querySelector<HTMLElement>('.event-timeline-axis-spacer');
    const width = spacer?.getBoundingClientRect().width ?? 0;
    return width > 0 ? width : ROW_HEADER_WIDTH_PX;
  }

  function timeToRatio(t: number, start: number, end: number): number {
    return (t - start) / (end - start);
  }

  function ratioToTime(ratio: number, start: number, end: number): number {
    return start + ratio * (end - start);
  }

  function setWindow(newStart: number, newEnd: number): void {
    let start = newStart;
    let end = Math.max(newEnd, start + MIN_WINDOW_MS);
    if (end - start > fullRangeMs()) {
      start = dataStart.getTime();
      end = dataEnd.getTime();
    }
    if (start < dataStart.getTime()) {
      end += dataStart.getTime() - start;
      start = dataStart.getTime();
    }
    if (end > dataEnd.getTime()) {
      start -= end - dataEnd.getTime();
      end = dataEnd.getTime();
    }
    windowStart = Math.max(start, dataStart.getTime());
    windowEnd = Math.min(end, dataEnd.getTime());
    render();
  }

  function zoomAroundRatio(ratio: number, factor: number): void {
    const anchorTime = ratioToTime(ratio, windowStart, windowEnd);
    const newRange = clamp((windowEnd - windowStart) * factor, MIN_WINDOW_MS, fullRangeMs());
    const newStart = anchorTime - ratio * newRange;
    setWindow(newStart, newStart + newRange);
  }

  // ---- Wheel zoom -- shared by the detail-rows area (wireZoomPan) and the
  // overview row's own track (wireOverviewDrag), so scrolling zooms the
  // same shared window regardless of which row the pointer happens to be
  // over. Requested directly by the user (the overview row previously had
  // no wheel handling of its own at all). ---------------------------------
  function wireWheelZoom(el: HTMLElement): void {
    el.addEventListener('wheel', (event) => {
      event.preventDefault();
      const rect = el.getBoundingClientRect();
      const ratio = clamp((event.clientX - rect.left) / rect.width, 0, 1);
      zoomAroundRatio(ratio, event.deltaY > 0 ? WHEEL_ZOOM_FACTOR : 1 / WHEEL_ZOOM_FACTOR);
    }, { passive: false });
  }

  // ---- Pointer interaction: zoom (wheel) + pan (drag) + click on items ---
  function wireZoomPan(el: HTMLElement): void {
    wireWheelZoom(el);

    let dragging = false;
    let dragStartX = 0;
    let dragStartWindowStart = 0;
    let dragStartWindowEnd = 0;
    let pointerDownTarget: HTMLElement | null = null;

    el.addEventListener('pointerdown', (event) => {
      if (event.button !== 0) {
        return;
      }
      dragging = false;
      dragStartX = event.clientX;
      dragStartWindowStart = windowStart;
      dragStartWindowEnd = windowEnd;
      pointerDownTarget = event.target as HTMLElement;
      el.setPointerCapture(event.pointerId);
    });

    el.addEventListener('pointermove', (event) => {
      if (pointerDownTarget === null) {
        return;
      }
      const deltaPx = event.clientX - dragStartX;
      if (!dragging && Math.abs(deltaPx) < DRAG_THRESHOLD_PX) {
        return;
      }
      dragging = true;
      const rect = el.getBoundingClientRect();
      const deltaMs = -(deltaPx / rect.width) * (dragStartWindowEnd - dragStartWindowStart);
      setWindow(dragStartWindowStart + deltaMs, dragStartWindowEnd + deltaMs);
    });

    const finishPointer = (event: PointerEvent): void => {
      if (pointerDownTarget === null) {
        return;
      }
      if (!dragging) {
        handleItemOrTrackActivation(pointerDownTarget, el, event.clientX, false, event.clientY);
      }
      dragging = false;
      pointerDownTarget = null;
    };
    el.addEventListener('pointerup', finishPointer);
    el.addEventListener('pointercancel', () => {
      dragging = false;
      pointerDownTarget = null;
    });

    el.addEventListener('dblclick', (event) => {
      handleItemOrTrackActivation(event.target as HTMLElement, el, event.clientX, true, event.clientY);
    });
  }

  /** `clientY`, when given, backstops `target.closest('.event-timeline-item')`
   *  with a point-based lookup (`elementsFromPoint`) whenever that fails --
   *  needed for a plain click released on the overview's resize handles
   *  (`.event-timeline-viewport-handle`), which sit at the exact left/right
   *  edges of the current zoom window and, at the default full-extent zoom,
   *  land directly on top of whichever item starts/ends the data range.
   *  `target.closest()` can never find the item there (the handle isn't a
   *  descendant of it), so without this fallback that item -- commonly the
   *  earliest Normal item -- would be unselectable exactly like the
   *  highlight/marker collisions fixed above. Found live via Playwright. */
  function handleItemOrTrackActivation(target: HTMLElement, trackEl: HTMLElement, clientX: number, isDoubleClick: boolean, clientY?: number): void {
    let itemEl = target.closest<HTMLElement>('.event-timeline-item');
    if (itemEl === null && clientY !== undefined) {
      for (const el of document.elementsFromPoint(clientX, clientY)) {
        const found = (el as HTMLElement).closest<HTMLElement>('.event-timeline-item');
        if (found !== null) {
          itemEl = found;
          break;
        }
      }
    }
    let matchedItem: EventTimelineItem | undefined;
    // FR-21 (v2.24): bars are at least 2 px wide, so short neighbours overlap
    // and the element on top (the later one) used to win even when the
    // pointer was over the earlier one's time. Resolve by time instead.
    const picked = pickItemAtPointer(target, clientX, clientY);
    if (picked !== null) {
      itemEl = picked.el;
    }
    if (itemEl !== null && itemEl.dataset.itemId !== undefined) {
      const item = itemsById.get(itemEl.dataset.itemId);
      if (item !== undefined) {
        matchedItem = item;
        if (config.onSelect) {
          config.onSelect(item);
        }
        markSelected(itemEl);
      }
    }
    if (isDoubleClick && config.onDoubleClick) {
      // `trackEl` here is `rowsContainer` (the only caller that ever passes
      // `isDoubleClick: true`, see wireZoomPan below) -- its bounding rect
      // spans BOTH each row's ROW_HEADER_WIDTH_PX label column AND the
      // actual time-scaled track, unlike the other ratio/pixel conversions
      // in this file (renderCustomTime, wireCustomTimeDrag) which all
      // subtract that header width first. Omitting it here shifted every
      // computed `time` later by roughly (header-width / total-width) of
      // the current zoom window's span -- a real, reported miss (double-
      // clicking inside an item landed the seek several minutes past the
      // item's own end). `matchedItem` (when present) sidesteps this
      // entirely by giving the caller the item's own exact boundaries
      // instead, but `time` itself still needs to be correct for a
      // double-click on empty track space, where there's no item to fall
      // back on.
      const rect = trackEl.getBoundingClientRect();
      const headerPx = rowHeaderWidthPx();
      const trackWidthPx = Math.max(rect.width - headerPx, 0);
      const ratio = trackWidthPx > 0 ? clamp((clientX - rect.left - headerPx) / trackWidthPx, 0, 1) : 0;
      config.onDoubleClick(new Date(ratioToTime(ratio, windowStart, windowEnd)), matchedItem);
    }
  }

  /** FR-21 (v2.24): the item of the detail row under the pointer whose
   *  [start, end] holds the pointer's time; if none does, the nearest one
   *  within ITEM_PICK_TOLERANCE_PX. Among several that hold it, the shortest
   *  (the most specific). `null` when the pointer is not over a detail row's
   *  track or nothing is close enough -- the caller then keeps its own
   *  element-based result. */
  function pickItemAtPointer(target: HTMLElement, clientX: number, clientY?: number): { item: EventTimelineItem; el: HTMLElement } | null {
    let trackEl = target.closest<HTMLElement>('.event-timeline-row-track');
    if (trackEl === null && clientY !== undefined) {
      for (const el of document.elementsFromPoint(clientX, clientY)) {
        trackEl = (el as HTMLElement).closest<HTMLElement>('.event-timeline-row-track');
        if (trackEl !== null) {
          break;
        }
      }
    }
    const refs = trackEl === null ? undefined : detailRefs.find((r) => r.trackEl === trackEl);
    if (refs === undefined) {
      return null;
    }
    const rect = refs.trackEl.getBoundingClientRect();
    if (rect.width <= 0) {
      return null;
    }
    const msPerPx = (windowEnd - windowStart) / rect.width;
    const t = ratioToTime((clientX - rect.left) / rect.width, windowStart, windowEnd);
    const tolerance = ITEM_PICK_TOLERANCE_PX * msPerPx;
    let best: EventTimelineItem | null = null;
    let bestKey = Infinity;
    for (const item of itemsByRow.get(refs.row.id) ?? []) {
      const s = item.start.getTime();
      const e = (item.end ?? item.start).getTime();
      const distance = t < s ? s - t : t > e ? t - e : 0;
      if (distance > tolerance) {
        continue;
      }
      // Containing items first (distance 0), shortest among them; then nearest.
      const key = distance === 0 ? -1 / Math.max(e - s, 1) : distance;
      if (key < bestKey) {
        bestKey = key;
        best = item;
      }
    }
    if (best === null) {
      return null;
    }
    const id = best.id;
    const el = Array.from(refs.itemsLayerEl.querySelectorAll<HTMLElement>('.event-timeline-item')).find((x) => x.dataset.itemId === id);
    return el === undefined ? null : { item: best, el };
  }

  const selectedItemEls = new Set<HTMLElement>();
  // FR-24: the selected item's id, for the event list and previous/next
  // (an item outside the zoom window has no element).
  let selectedItemId: string | null = null;
  function markSelected(itemEl: HTMLElement): void {
    for (const el of selectedItemEls) {
      el.classList.remove('event-timeline-item-selected');
    }
    selectedItemEls.clear();
    itemEl.classList.add('event-timeline-item-selected');
    selectedItemEls.add(itemEl);
    selectedItemId = itemEl.dataset.itemId ?? null;
    renderEventList();
  }

  // ---- Event list and previous/next event (FR-24, v2.27) -----------------
  function isListVisible(): boolean {
    return config.eventList === true && listEl.getClientRects().length > 0;
  }

  function updateListToggle(): void {
    listToggleBtn.setAttribute('aria-expanded', String(isListVisible()));
  }

  /** Selects `item` the way a click on its bar does: `onSelect`, then the
   *  selection mark. An item outside the zoom window first pans the window
   *  (same width) so the item starts a quarter of the way in. */
  function selectListedItem(item: EventTimelineItem): void {
    const width = windowEnd - windowStart;
    const itemEnd = (item.end ?? item.start).getTime();
    if (item.start.getTime() < windowStart || itemEnd > windowEnd) {
      const start = item.start.getTime() - width / 4;
      setWindow(start, start + width);
    }
    config.onSelect?.(item);
    const el = rowsContainer.querySelector<HTMLElement>(`.event-timeline-item[data-item-id="${CSS.escape(item.id)}"]`);
    if (el !== null) {
      markSelected(el);
    } else {
      selectedItemId = item.id;
      renderEventList();
    }
  }

  /** The listed item before (-1) or after (1) the reference time: the
   *  selected item's start, else the playhead, else the window's start. */
  function neighbourItem(direction: -1 | 1): EventTimelineItem | null {
    const selected = selectedItemId !== null ? itemsById.get(selectedItemId) : undefined;
    const ref = selected !== undefined ? selected.start.getTime() : (customTime?.getTime() ?? windowStart);
    if (direction === 1) {
      return listedItems.find((item) => item.start.getTime() > ref) ?? null;
    }
    for (let i = listedItems.length - 1; i >= 0; i -= 1) {
      if (listedItems[i].start.getTime() < ref) {
        return listedItems[i];
      }
    }
    return null;
  }

  function stepEvent(direction: -1 | 1): void {
    const item = neighbourItem(direction);
    if (item !== null) {
      selectListedItem(item);
    }
  }

  const LIST_MAX_ENTRIES = 300;
  let listKey = '';

  /** Rebuilds the list when the items in the zoom window or the selection
   *  changed (it runs on every render, including each pan frame). */
  function renderEventList(force = false): void {
    if (config.eventList !== true) {
      return;
    }
    prevEventBtn.disabled = neighbourItem(-1) === null;
    nextEventBtn.disabled = neighbourItem(1) === null;
    updateListToggle();
    const inView = listedItems.filter((item) => item.start.getTime() <= windowEnd && (item.end ?? item.start).getTime() >= windowStart);
    const key = `${inView.map((item) => item.id).join('|')}#${selectedItemId ?? ''}`;
    // Updated on every pan frame, unlike the entries below.
    listRangeEl.textContent = `${formatClock(new Date(windowStart))} – ${formatClock(new Date(windowEnd))}`;
    if (!force && key === listKey) {
      return;
    }
    listKey = key;
    listCountEl.textContent = String(inView.length);
    const rowLabel = new Map(detailRows.map((row) => [row.id, row.label]));
    const entries: HTMLElement[] = [];
    let selectedEntry: HTMLElement | null = null;
    listEntryItems.clear();
    for (const item of inView.slice(0, LIST_MAX_ENTRIES)) {
      listEntryItems.set(item.id, item);
      const entry = document.createElement('button');
      entry.type = 'button';
      entry.className = 'event-timeline-list-item';
      entry.dataset.itemId = item.id;
      entry.setAttribute('role', 'listitem');
      const evtClass = item.className.split(/\s+/).find((c) => c.startsWith('evt-')) ?? '';
      const dot = document.createElement('span');
      dot.className = `event-timeline-list-dot ${evtClass}`;
      dot.setAttribute('aria-hidden', 'true');
      const time = document.createElement('span');
      time.className = 'event-timeline-list-time';
      // FR-25 (v2.29): time of day only; the full date and time is the
      // entry's tooltip.
      time.textContent = formatClock(item.start);
      entry.title = formatTick(item.start);
      const name = document.createElement('span');
      name.className = 'event-timeline-list-name';
      name.textContent = rowLabel.get(item.rowId) ?? item.label;
      const duration = document.createElement('span');
      duration.className = 'event-timeline-list-duration';
      const durationMs = (item.end ?? item.start).getTime() - item.start.getTime();
      duration.textContent = durationMs > 0 ? formatDuration(durationMs) : '';
      entry.append(dot, time, name, duration);
      // A bar picked in the overview row carries the bare id; its listed
      // copy in the detail row is `<id>__group` (see applyData).
      if (selectedItemId !== null && (item.id === selectedItemId || item.id === `${selectedItemId}__group`)) {
        entry.classList.add('event-timeline-list-item-selected');
        entry.setAttribute('aria-current', 'true');
        selectedEntry = entry;
      }
      entry.addEventListener('click', () => selectListedItem(item));
      entries.push(entry);
    }
    if (inView.length > LIST_MAX_ENTRIES) {
      const more = document.createElement('span');
      more.className = 'event-timeline-list-more';
      more.textContent = `${inView.length - LIST_MAX_ENTRIES} more -- zoom in to list them`;
      entries.push(more);
    }
    if (inView.length === 0) {
      const empty = document.createElement('span');
      empty.className = 'event-timeline-list-empty';
      translateElement(empty, 'timeline.noEvents');
      entries.push(empty);
    }
    listScrollEl.replaceChildren(...entries);
    // Keep the selected entry in view inside the list only (scrollIntoView
    // would also scroll the page).
    if (selectedEntry !== null) {
      const top = selectedEntry.offsetTop;
      const bottom = top + selectedEntry.offsetHeight;
      if (top < listScrollEl.scrollTop) {
        listScrollEl.scrollTop = top;
      } else if (bottom > listScrollEl.scrollTop + listScrollEl.clientHeight) {
        listScrollEl.scrollTop = bottom - listScrollEl.clientHeight;
      }
    }
  }

  // How close (in px) a pointerdown must land to the highlight's own left/
  // right edge to be treated as a resize rather than a pan/click -- replaces
  // the old separate `.event-timeline-viewport-handle` elements as real hit
  // targets (see below).
  const RESIZE_EDGE_PX = 6;

  // ---- Overview row's own drag (pan) + edge-resize (zoom) + item
  // click-to-select ---------------------------------------------------------
  // Everything here is wired on `trackEl` itself, NOT `highlightEl` or the
  // two `.event-timeline-viewport-handle` elements -- both are purely
  // visual now (`pointer-events: none`, event-timeline.css), so a plain
  // click anywhere in the overview (including where the highlight is drawn
  // on top of a Normal-type item, or right at its edge where a handle used
  // to sit) resolves `event.target` to the actual item/track element
  // underneath instead of some other element swallowing or occluding it.
  // Making the handles real, separate hit targets (an earlier version of
  // this fix) does make resizing work, but at the *default* full-extent
  // zoom the highlight spans the entire track, so both handles sit exactly
  // on the data range's own start/end pixel -- directly on top of whichever
  // item starts/ends the data range (commonly the earliest Normal item).
  // Playwright's own actionability check refuses to click an occluded
  // element at all (by design, to catch exactly this kind of real bug), so
  // *any* separate element covering that pixel keeps that item genuinely
  // unclickable for a real user's mouse too, no matter how the occluding
  // element's own event handlers forward the interaction. The only real
  // fix is to not have a separate hit-testable element there in the first
  // place -- resize is instead detected by proximity (`RESIZE_EDGE_PX`) to
  // the highlight's current edge, computed from `windowStart`/`windowEnd`
  // at pointerdown time, entirely within the one pointerdown/move/up flow
  // below. Found live via Playwright, confirmed against real mouse
  // behavior (the browser's own hit-testing, not just this component's JS).
  function wireOverviewDrag(trackEl: HTMLElement): void {
    type Mode = 'pan' | 'resize-left' | 'resize-right';

    let dragging = false;
    let mode: Mode = 'pan';
    let dragStartX = 0;
    let dragStartWindowStart = 0;
    let dragStartWindowEnd = 0;
    let pointerDownTarget: HTMLElement | null = null;

    trackEl.addEventListener('pointerdown', (event) => {
      if (event.button !== 0) {
        return;
      }
      dragging = false;
      dragStartX = event.clientX;
      dragStartWindowStart = windowStart;
      dragStartWindowEnd = windowEnd;
      pointerDownTarget = event.target as HTMLElement;
      trackEl.setPointerCapture(event.pointerId);

      const rect = trackEl.getBoundingClientRect();
      const downX = event.clientX - rect.left;
      const leftEdgeX = timeToRatio(windowStart, dataStart.getTime(), dataEnd.getTime()) * rect.width;
      const rightEdgeX = timeToRatio(windowEnd, dataStart.getTime(), dataEnd.getTime()) * rect.width;
      if (Math.abs(downX - leftEdgeX) <= RESIZE_EDGE_PX) {
        mode = 'resize-left';
      } else if (Math.abs(downX - rightEdgeX) <= RESIZE_EDGE_PX) {
        mode = 'resize-right';
      } else {
        mode = 'pan';
      }
    });

    trackEl.addEventListener('pointermove', (event) => {
      if (pointerDownTarget === null) {
        return;
      }
      const deltaPx = event.clientX - dragStartX;
      if (!dragging && Math.abs(deltaPx) < DRAG_THRESHOLD_PX) {
        return;
      }
      dragging = true;
      const rect = trackEl.getBoundingClientRect();
      const deltaRatio = deltaPx / rect.width;
      const deltaMs = deltaRatio * fullRangeMs();
      if (mode === 'resize-left') {
        setWindow(dragStartWindowStart + deltaMs, dragStartWindowEnd);
      } else if (mode === 'resize-right') {
        setWindow(dragStartWindowStart, dragStartWindowEnd + deltaMs);
      } else {
        setWindow(dragStartWindowStart + deltaMs, dragStartWindowEnd + deltaMs);
      }
    });

    const finishPointer = (event: PointerEvent): void => {
      if (pointerDownTarget === null) {
        return;
      }
      if (!dragging) {
        handleItemOrTrackActivation(pointerDownTarget, trackEl, event.clientX, false, event.clientY);
      }
      dragging = false;
      pointerDownTarget = null;
    };
    trackEl.addEventListener('pointerup', finishPointer);
    trackEl.addEventListener('pointercancel', () => {
      dragging = false;
      pointerDownTarget = null;
    });
  }

  // ---- Item DOM + render --------------------------------------------------
  function buildItemEl(item: EventTimelineItem, start: number, end: number, widthPx: number): HTMLElement {
    const el = document.createElement('div');
    el.dataset.itemId = item.id;
    const durationMs = (item.end ?? item.start).getTime() - item.start.getTime();
    const isPoint = !item.end || durationMs <= 0;
    const left = timeToRatio(item.start.getTime(), start, end) * widthPx;

    if (isPoint) {
      el.className = `event-timeline-item event-timeline-item-point ${item.className}`;
      el.style.left = `${left}px`;
      // FR-23: the hover card replaces the native tooltip; the same text
      // stays as the accessible name.
      el.setAttribute('aria-label', `${item.label} @ ${formatTick(item.start)}`);
    } else {
      const right = timeToRatio((item.end as Date).getTime(), start, end) * widthPx;
      const barWidth = Math.max(right - left, 2);
      el.className = `event-timeline-item ${item.className}`;
      el.style.left = `${left}px`;
      el.style.width = `${barWidth}px`;
      el.setAttribute('aria-label', `${item.label} ${formatDuration(durationMs)} (${formatTick(item.start)} - ${formatTick(item.end as Date)})`);
      if (barWidth >= MIN_LABELED_ITEM_WIDTH_PX) {
        const labelEl = document.createElement('span');
        labelEl.className = 'event-timeline-item-label';
        labelEl.textContent = `${item.label} ${formatDuration(durationMs)}`;
        el.append(labelEl);
      }
    }
    if (selectedItemEls.size > 0) {
      for (const selectedEl of selectedItemEls) {
        if (selectedEl.dataset.itemId === item.id) {
          el.classList.add('event-timeline-item-selected');
        }
      }
    }
    return el;
  }

  function renderRowItems(refs: RowRefs, start: number, end: number): void {
    const widthPx = refs.trackEl.clientWidth;
    refs.itemsLayerEl.replaceChildren();
    const rowItems = itemsByRow.get(refs.row.id) ?? [];
    const fragment = document.createDocumentFragment();
    for (const item of rowItems) {
      fragment.append(buildItemEl(item, start, end, widthPx));
    }
    refs.itemsLayerEl.append(fragment);
  }

  function renderOverviewHighlight(): void {
    if (overviewRefs === null || overviewHighlightEl === null) {
      return;
    }
    const widthPx = overviewRefs.trackEl.clientWidth;
    const left = timeToRatio(windowStart, dataStart.getTime(), dataEnd.getTime()) * widthPx;
    const right = timeToRatio(windowEnd, dataStart.getTime(), dataEnd.getTime()) * widthPx;
    overviewHighlightEl.style.left = `${left}px`;
    overviewHighlightEl.style.width = `${Math.max(right - left, 4)}px`;
  }

  function renderAxis(): void {
    axisTrack.replaceChildren();
    const widthPx = axisTrack.clientWidth;
    // FR-27 (v2.32): round times, as in the design ("03:30", "03:35"...),
    // with one gridline per tick across the lanes (FR-25).
    const maxIntervals = Math.max(1, Math.min(NICE_AXIS_MAX_INTERVALS, Math.floor(widthPx / NICE_AXIS_MIN_INTERVAL_PX)));
    const ticks = computeNiceTicks(windowStart, windowEnd, maxIntervals, utcOffsetMs(windowStart), formatAxisLabel)
      .filter((tick) => tick.time >= windowStart && tick.time <= windowEnd + TICK_END_SLACK_MS);
    const headerPx = rowHeaderWidthPx();
    gridEl.style.left = `${headerPx}px`;
    const lines: HTMLElement[] = [];
    for (const { time, label } of ticks) {
      const ratio = clamp(timeToRatio(time, windowStart, windowEnd), 0, 1);
      const line = document.createElement('span');
      line.className = 'event-timeline-grid-line';
      line.style.left = `${ratio * 100}%`;
      lines.push(line);
      const tick = document.createElement('span');
      tick.className = 'event-timeline-axis-tick';
      // v2.9: labels at the very edges are not centred, or they get clipped.
      if (ratio * widthPx < 24) {
        tick.classList.add('event-timeline-axis-tick-first');
      } else if ((1 - ratio) * widthPx < 24) {
        tick.classList.add('event-timeline-axis-tick-last');
      }
      tick.style.left = `${ratio * widthPx}px`;
      tick.textContent = label;
      axisTrack.append(tick);
    }
    gridEl.replaceChildren(...lines);
  }

  /** FR-25 (v2.29): tick labels under the overview track, over the whole
   *  extent -- time of day only when the extent is at most a day. */
  function renderOverviewAxis(): void {
    if (overviewAxisEl === null || overviewRefs === null) {
      return;
    }
    const widthPx = overviewRefs.trackEl.clientWidth;
    const start = dataStart.getTime();
    const end = dataEnd.getTime();
    // FR-27 (v2.32): a day reads 00:00 06:00 12:00 18:00 24:00.
    const maxIntervals = Math.max(1, Math.min(6, Math.floor(widthPx / 100)));
    const ticks: HTMLElement[] = [];
    for (const { time, label } of computeNiceTicks(start, end, maxIntervals, utcOffsetMs(start), formatAxisLabel)) {
      const ratio = clamp(timeToRatio(time, start, end), 0, 1);
      const tick = document.createElement('span');
      tick.className = 'event-timeline-overview-tick';
      if (ratio * widthPx < 24) {
        tick.classList.add('event-timeline-overview-tick-first');
      } else if ((1 - ratio) * widthPx < 24) {
        tick.classList.add('event-timeline-overview-tick-last');
      }
      tick.style.left = `${ratio * 100}%`;
      tick.textContent = label;
      ticks.push(tick);
    }
    overviewAxisEl.replaceChildren(...ticks);
  }

  /** FR-25 (v2.29): the overview's label column is as wide as the event list
   *  when the list shows (as in the design), else as the lane labels. */
  function renderOverviewSide(): void {
    const listVisible = isListVisible();
    // The body's minimum height applies only while the list shows (CSS).
    root.classList.toggle('event-timeline-list-shown', listVisible);
    const side = listVisible ? listEl.getBoundingClientRect().width : rowHeaderWidthPx();
    root.style.setProperty('--event-timeline-overview-side', `${Math.round(side)}px`);
  }

  let customTimeEl: HTMLElement | null = null;
  // Overview ("ALL EVENTS") row's own copy of the marker line -- separate
  // element from `customTimeEl` because the two rows use different range
  // bases: detail rows show `windowStart`/`windowEnd` (the current zoom
  // window) while the overview row always shows the full `dataStart`/
  // `dataEnd` extent (same as `renderOverviewHighlight()`). A single `left`
  // computed from one basis and applied to both was visually wrong on
  // whichever row didn't share that basis -- most visible once zoomed in,
  // where the overview copy no longer lined up with its own items.
  // Reported directly by the user. `pointer-events: none`, purely visual,
  // like `customTimeEl` -- FR-14's draggable hit area stays detail-rows-only
  // regardless (see `customTimeHitEl` below).
  let customTimeOverviewEl: HTMLElement | null = null;
  // Separate from `customTimeEl` -- only created when `onCustomTimeSeek` is
  // provided, and appended into `rowsContainer` (the detail-rows-only
  // wrapper) rather than `rowsWrapper` (overview + detail rows), so its
  // pointer-events: auto hit area only ever spans the detail rows'
  // vertical extent, never the overview ("ALL EVENTS") row's. Without this
  // split, the single marker element spanning the full `rowsWrapper` height
  // (needed for FR-9 v2.2 -- the *visual* line must cross the overview row
  // too) would also sit, draggable, directly on top of whatever overview
  // item happens to start at the same time -- which by construction is
  // near-guaranteed to be the earliest Normal item, since `playback.ts`
  // initializes `customTime` to the earliest item's own start right after
  // every search. That silently made that item permanently unselectable
  // (`intercepts pointer events`, found live via Playwright), defeating the
  // overview click-to-select fix above for exactly the item most likely to
  // be clicked. The always-visible 2px line (`customTimeEl`) is unaffected
  // and keeps spanning the full height, pointer-events: none throughout.
  let customTimeHitEl: HTMLElement | null = null;
  // While true, renderCustomTime() leaves the marker's position alone --
  // the drag handler (wireCustomTimeDrag()) is moving it directly in
  // response to the pointer, and a render triggered by something else
  // (e.g. the ResizeObserver) mid-drag must not snap it back.
  let isDraggingCustomTime = false;

  /** FR-14: dragging the marker seeks once, on release, per
   *  docs/event-timeline-component/SRS.md's explicit "not continuously"
   *  choice -- during the drag the line follows the pointer (clamped to
   *  the current zoom window) purely visually, with no callback firing
   *  until pointerup. Only wired once, at marker-creation time, and only
   *  when `config.onCustomTimeSeek` is provided (omitting it leaves the
   *  marker exactly as before: fixed, `pointer-events: none`). `el` is
   *  `customTimeHitEl` (see above), NOT the always-visible line. */
  // rowsContainer spans BOTH the 150px row-header column and the track
  // column (it's the parent of full-width grid rows, header+track alike)
  // -- unlike each row's own `trackEl` (used for item positioning), which
  // starts right after the header. The marker/drag math below must offset
  // by ROW_HEADER_WIDTH_PX to land in the same track-relative space items
  // do; omitting this offset was a pre-existing latent bug (the marker
  // rendered shifted left by a header's width, most visible at low
  // ratios) that stayed harmless while the marker was purely a display
  // line (`pointer-events: none`) -- but the same unshifted math would
  // have positioned the new *draggable* hit area directly over the row
  // headers for any customTime near the start of the data range,
  // intercepting clicks meant for them. Found live via Playwright, not by
  // reading source.
  function wireCustomTimeDrag(el: HTMLElement): void {
    el.addEventListener('pointerdown', (downEvent) => {
      if (downEvent.button !== 0) {
        return;
      }
      downEvent.preventDefault();
      downEvent.stopPropagation();
      isDraggingCustomTime = true;
      el.setPointerCapture(downEvent.pointerId);
      // rowsContainer, not rowsWrapper -- same horizontal extent (both span
      // the full row width edge-to-edge), but using it directly keeps the
      // math anchored to el's actual positioning parent rather than relying
      // on the two happening to line up.
      const containerRect = rowsContainer.getBoundingClientRect();
      const headerPx = rowHeaderWidthPx();
      const trackLeft = containerRect.left + headerPx;
      const trackWidth = Math.max(containerRect.width - headerPx, 0);

      const ratioFromEvent = (moveEvent: PointerEvent): number => clamp((moveEvent.clientX - trackLeft) / trackWidth, 0, 1);

      const onMove = (moveEvent: PointerEvent): void => {
        const ratio = ratioFromEvent(moveEvent);
        const left = `${headerPx + ratio * trackWidth}px`;
        el.style.left = left;
        if (customTimeEl !== null) {
          customTimeEl.style.left = left;
        }
      };
      const onUp = (upEvent: PointerEvent): void => {
        el.releasePointerCapture(upEvent.pointerId);
        el.removeEventListener('pointermove', onMove);
        el.removeEventListener('pointerup', onUp);
        isDraggingCustomTime = false;
        // FR-23 (v2.26): a press that never moved is a click on whatever
        // the 9 px hit area covers. A fresh mount puts the playhead on the
        // first item's start, so once the playhead was drawn in the right
        // place (rowHeaderWidthPx()) the hit area sat on that item and a
        // click on it started a zero-length drag instead of selecting it.
        if (Math.abs(upEvent.clientX - downEvent.clientX) < DRAG_THRESHOLD_PX) {
          renderCustomTime();
          el.style.pointerEvents = 'none';
          const below = document.elementFromPoint(upEvent.clientX, upEvent.clientY) as HTMLElement | null;
          el.style.pointerEvents = '';
          if (below !== null && rowsContainer.contains(below)) {
            handleItemOrTrackActivation(below, rowsContainer, upEvent.clientX, false, upEvent.clientY);
          }
          return;
        }
        const ratio = ratioFromEvent(upEvent);
        const newTime = new Date(ratioToTime(ratio, windowStart, windowEnd));
        customTime = newTime;
        config.onCustomTimeSeek?.(newTime);
      };
      el.addEventListener('pointermove', onMove);
      el.addEventListener('pointerup', onUp);
    });
  }

  // v2.9: the playhead line carries its own time label.
  let customTimeLabelEl: HTMLElement | null = null;

  function renderCustomTime(): void {
    if (customTime === null) {
      if (customTimeEl !== null) {
        customTimeEl.style.display = 'none';
      }
      if (customTimeHitEl !== null) {
        customTimeHitEl.style.display = 'none';
      }
      if (customTimeOverviewEl !== null) {
        customTimeOverviewEl.style.display = 'none';
      }
      return;
    }
    if (customTimeEl === null) {
      customTimeEl = document.createElement('div');
      customTimeEl.id = 'event_timeline_custom_time';
      customTimeEl.className = 'event-timeline-custom-time';
      customTimeLabelEl = document.createElement('span');
      customTimeLabelEl.id = 'event_timeline_custom_time_label';
      customTimeLabelEl.className = 'event-timeline-custom-time-label';
      customTimeEl.append(customTimeLabelEl);
      rowsContainer.style.position = 'relative';
      rowsContainer.append(customTimeEl);
      if (config.onCustomTimeSeek) {
        customTimeHitEl = document.createElement('div');
        customTimeHitEl.id = 'event_timeline_custom_time_hit';
        customTimeHitEl.className = 'event-timeline-custom-time-hit';
        rowsContainer.append(customTimeHitEl);
        wireCustomTimeDrag(customTimeHitEl);
      }
    }
    // Outside the block above: setData() replaces the overview track (and
    // drops this marker with it) while customTimeEl itself stays.
    if (overviewRefs !== null && customTimeOverviewEl === null) {
      customTimeOverviewEl = document.createElement('div');
      customTimeOverviewEl.className = 'event-timeline-custom-time';
      overviewRefs.trackEl.style.position = 'relative';
      overviewRefs.trackEl.append(customTimeOverviewEl);
    }
    if (overviewRefs !== null && customTimeOverviewEl !== null) {
      const overviewWidthPx = overviewRefs.trackEl.clientWidth;
      const overviewRatio = timeToRatio(customTime.getTime(), dataStart.getTime(), dataEnd.getTime());
      const overviewVisible = overviewRatio >= 0 && overviewRatio <= 1;
      customTimeOverviewEl.style.left = `${clamp(overviewRatio, 0, 1) * overviewWidthPx}px`;
      customTimeOverviewEl.style.display = overviewVisible ? '' : 'none';
    }
    if (isDraggingCustomTime) {
      return;
    }
    const headerPx = rowHeaderWidthPx();
    const trackWidthPx = Math.max(rowsContainer.clientWidth - headerPx, 0);
    const rawRatio = timeToRatio(customTime.getTime(), windowStart, windowEnd);
    const visible = rawRatio >= 0 && rawRatio <= 1;
    const ratio = clamp(rawRatio, 0, 1);
    const left = `${headerPx + ratio * trackWidthPx}px`;
    customTimeEl.style.left = left;
    customTimeEl.style.display = visible ? '' : 'none';
    if (customTimeLabelEl !== null) {
      // FR-27 (v2.32): the time of day only within a day, as in the design.
      customTimeLabelEl.textContent = windowEnd - windowStart <= DAY_MS + TICK_END_SLACK_MS ? formatClock(customTime) : formatTick(customTime);
      // FR-25: centred on the line; only near the right end does it end there.
      customTimeLabelEl.classList.toggle('event-timeline-custom-time-label-flip', ratio > 0.92);
    }
    if (customTimeHitEl !== null) {
      customTimeHitEl.style.left = left;
      customTimeHitEl.style.display = visible ? '' : 'none';
    }
  }

  function render(): void {
    renderOverviewSide();
    if (overviewRefs !== null) {
      renderRowItems(overviewRefs, dataStart.getTime(), dataEnd.getTime());
      renderOverviewHighlight();
      renderOverviewAxis();
    }
    for (const refs of detailRefs) {
      renderRowItems(refs, windowStart, windowEnd);
    }
    renderAxis();
    renderCustomTime();
    renderEventList();
    const factor = fullRangeMs() / (windowEnd - windowStart);
    zoomReadout.textContent = `x${factor.toFixed(1)}`;

    for (let i = 0; i < ZOOM_PRESETS.length; i += 1) {
      const preset = ZOOM_PRESETS[i];
      const isActive = Math.abs((windowEnd - windowStart) - preset.ms) < 1000 && Math.abs(windowEnd - dataEnd.getTime()) < 1000;
      presetButtons[i].classList.toggle('event-timeline-preset-btn-active', isActive);
    }
  }

  /** FR-18: removes the current row elements (setData() only, never at
   *  mount). The overview playhead lives in the overview track, so it goes
   *  too; renderCustomTime() re-creates it. Item selection is cleared: the
   *  selected elements are gone. */
  function clearRows(): void {
    overviewRefs?.rowEl.remove();
    overviewRefs = null;
    overviewHighlightEl = null;
    overviewAxisEl = null;
    customTimeOverviewEl = null;
    for (const refs of detailRefs) {
      refs.rowEl.remove();
    }
    detailRefs.length = 0;
    selectedItemEls.clear();
    selectedItemId = null;
  }

  const resizeObserver = new ResizeObserver(() => render());
  resizeObserver.observe(root);

  render();

  return {
    setData(data: EventTimelineData): void {
      const previousStart = dataStart.getTime();
      const previousEnd = dataEnd.getTime();
      applyData(data);
      hideTooltip();
      clearRows();
      buildRows();
      renderOverlappedIds(data.overlappedIds ?? [], data.selectedOverlappedId);
      if (dataStart.getTime() !== previousStart || dataEnd.getTime() !== previousEnd) {
        windowStart = dataStart.getTime();
        windowEnd = dataEnd.getTime();
      }
      render();
    },
    setCustomTime(date: Date | null): void {
      customTime = date;
      if (date !== null) {
        const t = date.getTime();
        const pageWidth = windowEnd - windowStart;
        if (pageWidth > 0) {
          let pages = 0;
          if (t > windowEnd) {
            pages = Math.ceil((t - windowEnd) / pageWidth);
          } else if (t < windowStart) {
            pages = -Math.ceil((windowStart - t) / pageWidth);
          }
          if (pages !== 0) {
            setWindow(windowStart + pages * pageWidth, windowEnd + pages * pageWidth);
            return;
          }
        }
      }
      renderCustomTime();
    },
    setSelectedTime(startDate: string, startTime: string, endDate: string | null, endTime: string | null): void {
      selectedStartDate.value = startDate;
      selectedStartTime.value = startTime;
      hasEndTimeCheckbox.checked = endDate !== null && endTime !== null;
      selectedEndDate.value = endDate ?? '';
      selectedEndTime.value = endTime ?? '';
      updateEndFieldsEnabled();
    },
    setOverlappedIds(ids: string[], selectedId?: string): void {
      renderOverlappedIds(ids, selectedId);
    },
    getOverlappedId(): string | null {
      return overlappedIdSelect !== null ? overlappedIdSelect.value : null;
    },
    setRuleTypes(options: { value: string; label: string }[], selectedValue?: string): void {
      renderRuleTypes(options, selectedValue);
    },
    getRuleType(): string | null {
      return ruleTypeSelect !== null ? ruleTypeSelect.value : null;
    },
    destroy(): void {
      resizeObserver.disconnect();
      document.removeEventListener('pointerdown', onDocumentPointerDown, true);
      container.replaceChildren();
    },
  };
}
