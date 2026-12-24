// Playback -- SRS FR-7. docs/architecture.md's "Playback controls" section
// documents the legacy (pre-redesign) manual time range / 1 Day-3 Month
// toggle narrative; docs/window-ui/SRS.md FR-7.1-7.4 documents this
// module's CURRENT design (v2.0, `src/shared-v2/`-only): as of the
// Playback search redesign, both this manual flow and playbackCalendar.ts's
// Calendar flow search via the shared Event Timeline widget's own
// 1H/6H/1D/1W/1M/1Y preset buttons (anchored to "now") instead of typed
// `#start_date`/`#end_date` ranges -- see runManualTimelineSearch() below
// and docs/window-ui/DESIGN.md for the full rationale (reported directly
// by the user).

import { mountEventTimeline, EventTimelineController, EventTimelineItem, EventTimelineRow, EventTimelineTickUnit } from '../../component/event-timeline/event-timeline';
import { state } from './state';
import { changedebug, fastJsonStringfy } from './helpers';
import { initSunapiManager } from './device';
import { canSeekInSession, onPlayerFrameRendered, restartPlayback } from './videoControl';
import { t, translateAttribute } from '../../component/i18n/i18n';
import { formatPlaybackTime, playbackDisplayOffsetMinutes, instantToSearchTime, parsePlaybackTime, wallClockToPlayerTime } from './playbackTimeZone';

declare var SunapiError: any;
declare var RTSPOverWebSocketBaseError: any;
declare var RTSPOverWebSocketPlayState: any;
declare var HTTP_STATUS_CODES: any;

// ---------------------------------------------------------------------
// FR-7.1: manual-flow search, driven entirely by the Event Timeline
// widget's own preset buttons (docs/window-ui/SRS.md FR-7.1 v2.0) --
// `#start_date`/`#end_date`/"Search Overlapped Id"/"Search Date"/"1 Day"/
// "3 Month"/"Search Timeline" no longer exist; a default "1 day ending
// now" search auto-fires the first time this panel becomes visible
// (mirroring FR-7.8.3's Calendar auto-firing its first month search), and
// clicking a preset re-fires with that preset's own [now-preset, now]
// range instead.
// ---------------------------------------------------------------------

/** Whether the default "1 day ending now" search has already fired for
 *  this panel-visible session -- reset whenever the panel hides, so a
 *  fresh default search fires again the next time it's shown (matching
 *  playbackCalendar.ts's own `panelInitialized` pattern for the Calendar
 *  panel). No DOM field tracks "what range is currently queried" any more
 *  (see file header) -- a preset click always just recomputes
 *  `[now - preset, now]` fresh, it never needs to know the previous range. */
let manualPanelInitialized = false;


/** FR-7.1/FR-7.3 v2.0: getOverlappedIdList() then getTimeline() for
 *  `[fromDate, toDate]` -- sequenced, not concurrent, for the same reason
 *  playbackCalendar.ts's runOverlappedAndTimelineSearch() is (a real,
 *  confirmed digest-auth race in the vendored
 *  `@melchi45/rtsp-over-websocket` library's SunapiClient when two
 *  requests both need a fresh challenge at once -- see MEMORY.md). Called
 *  both for the initial default "1 day ending now" search
 *  (`updateManualPlaybackPanelVisibility()`) and for every subsequent
 *  Event Timeline preset-button click (`onManualRangePresetSelect`). */
/** FR-7.1 v2.94: request generation for the manual flow -- same rule as
 *  playbackCalendar.ts's FR-7.8.7: a reply to a superseded preset click is
 *  ignored (and its dependent getTimeline() is not sent). */
let manualTimelineSearchSeq = 0;

function runManualTimelineSearch(fromDate: Date, toDate: Date): void {
  const seq = ++manualTimelineSearchSeq;
  try {
    if (!state.getSelectedPlayer().sunapiClient) {
      initSunapiManager();
    }

    // FR-7.10 (v3.11): playbackTimeZone.ts.
    const fromStr = instantToSearchTime(fromDate);
    const toStr = instantToSearchTime(toDate);
    const channel = Number(state.getSelectedPlayer().channel) - 1;

    // `state.deviceInformation.attributes` is populated deep inside
    // initSunapiManager()'s own async chain (device.ts) -- the call above
    // is fire-and-forget (no Promise to await), so on this function's
    // very first, auto-fired invocation (FR-7.1 v2.0's default search,
    // called synchronously right after that self-init) attributes may not
    // exist yet at all. Optional chaining treats "not loaded yet" the same
    // as "not the single-channel special case" (falls through to the
    // `else` branch below, passing `channel` explicitly) rather than
    // throwing -- the original `search_overlapped_id()` never hit this
    // race in practice, since a user only ever clicked it well after
    // SUNAPI had already finished initializing via the checkbox flow.
    let overlappedIDList: Promise<any>;
    if (state.getSelectedPlayer().device === 'camera' && Number(state.deviceInformation.attributes?.MaxChannel) === 1) {
      overlappedIDList = state.getSunapiManager().getOverlappedIdList(fromStr, toStr);
    } else {
      overlappedIDList = state.getSunapiManager().getOverlappedIdList(fromStr, toStr, channel);
    }

    // FR-15: the select itself now lives inside the Event Timeline widget's
    // own toolbar (event-timeline.ts), not a standalone #overlapped_id_area
    // -- this fetch's result is threaded through to updateTimeline() below
    // instead of being DOM-built here directly. `overlappedId` (the value
    // used for the getTimeline() query right below, same as before) is
    // ids[ids.length - 1] -- the pre-move select box's own native default,
    // since its options were appended highest-index-first.
    let overlappedIds: string[] = [];
    let overlappedId: string | undefined;

    overlappedIDList
      .then((overlapped_id_list: any) => {
        if (seq !== manualTimelineSearchSeq) {
          return;
        }
        if (typeof overlapped_id_list.OverlappedIDList !== 'undefined' && overlapped_id_list.OverlappedIDList.length > 0) {
          overlappedIds = overlapped_id_list.OverlappedIDList;
          overlappedId = overlappedIds[overlappedIds.length - 1];
          state.getSelectedPlayer().overlappedId = overlappedId;
        }
      })
      .catch((error: any) => {
        if (seq !== manualTimelineSearchSeq) {
          return;
        }
        if (error instanceof SunapiError) {
          (window as any).popup('<div><h4>getOverlappedIdList error: ' + error.errorCode + '<br>message: ' + error.message + '<br>URI: ' + error.uri + '</h4></div>');
        } else if (error instanceof RTSPOverWebSocketBaseError) {
          (window as any).popup('<div><h4>getOverlappedIdList error: ' + error.errorCode + '<br>message: ' + error.message + '</h4></div>');
        }
      })
      .finally(() => {
        if (seq !== manualTimelineSearchSeq) {
          return;
        }
        const requestPromise = overlappedId !== undefined
          ? state.getSunapiManager().getTimeline(fromStr, toStr, channel, overlappedId)
          : state.getSunapiManager().getTimeline(fromStr, toStr, channel);

        requestPromise
          .then((timeline: any) => {
            if (seq !== manualTimelineSearchSeq) {
              return;
            }
            if (typeof timeline !== 'undefined') {
              updateTimeline(timeline.TimeLineSearchResults, onManualRangePresetSelect, { start: fromDate, end: toDate }, overlappedIds, overlappedId);
              (document.getElementById('timeline') as HTMLElement).style.display = 'block';
            } else {
              throw new Error((timeline as any).Error.Details);
            }
          })
          .catch((error: any) => {
            if (typeof error === 'number') {
              console.error('Http Error: ' + HTTP_STATUS_CODES[error]);
            } else {
              console.error('getTimeline error: ', fastJsonStringfy(error));
            }
          });
      });
  } catch (error) {
    console.error(error);
  }
}

function onManualRangePresetSelect(fromDate: Date, toDate: Date): void {
  runManualTimelineSearch(fromDate, toDate);
}

/** Called from playbackCalendar.ts's updatePlaybackSunapiUIVisibility()
 *  whenever this manual panel's own visibility is decided (mirrors that
 *  file's own `panelInitialized`/`initPlaybackCalendarPanel()` pattern for
 *  the Calendar panel) -- fires the default "1 day ending now" search the
 *  first time the panel becomes visible, and resets so a fresh default
 *  fires again the next time (device/channel may have changed meanwhile). */
export function updateManualPlaybackPanelVisibility(isVisible: boolean): void {
  if (isVisible) {
    // Guard against firing before any device has actually been selected --
    // Play Type can be switched to Playback with no row picked yet in
    // #datatable (a perfectly normal page state, e.g. a user exploring the
    // radio buttons first), in which case `hostname` is still empty and
    // initSunapiManager()/getOverlappedIdList() would run against a blank
    // device, surfacing real connection-error popups for no reason.
    const player = state.getSelectedPlayer();
    if (!manualPanelInitialized && player !== null && player.hostname) {
      manualPanelInitialized = true;
      const toDate = new Date();
      const fromDate = new Date(toDate.getTime() - 24 * 3600_000);
      runManualTimelineSearch(fromDate, toDate);
    }
  } else {
    manualPanelInitialized = false;
  }
}

/** FR-7.2/FR-7.8.4: extracts the day-of-month numbers (1-31) that have
 *  recordings from one `CalenderSearchResults[dateKey]` entry's per-day
 *  bitmask -- factored out of search_date() above so playbackCalendar.ts's
 *  month search (docs/window-ui/SRS.md FR-7.8.4) uses the exact same
 *  parsing logic rather than a second, potentially-drifting copy of it.
 *  `dateKey` defaults to the object's own single key when the response has
 *  exactly one (the normal case for a one-month `calendarsearch` query). */
export function parseRecordedDaysFromCalendarSearch(calendar: any, dateKey?: string): number[] {
  const key = dateKey ?? Object.keys(calendar.CalenderSearchResults ?? {})[0];
  if (key === undefined) {
    return [];
  }
  const recordedDates: number[] = [];
  const record_dates: any[] = Array.from(calendar.CalenderSearchResults[key].Result);
  for (let i = 0; i < record_dates.length; i++) {
    if (parseInt(record_dates[i]) === 1) {
      recordedDates.push(i + 1);
    }
  }
  return recordedDates;
}

// ---------------------------------------------------------------------
// FR-7.5
// ---------------------------------------------------------------------
/** FR-7.5 v2.95: `#speed` holds only the magnitude and `#speed_direction`
 *  (`aria-pressed="true"` = reverse) the sign -- they used to be one 26-option
 *  list ("-0.25x".."-256x" after the forward ones). The value sent to the
 *  player keeps the old option strings: `"2"` forward, `"-2"` reverse. The
 *  old `+0.0x`/`-0.0x` options are gone: `Number('-0.0') === 0`, so the
 *  player resolved both to the same 0x entry, which plays nothing. */
export function getRequestedSpeed(): string {
  const magnitude = (document.getElementById('speed') as HTMLSelectElement).value;
  return isReverseSpeedSelected() ? '-' + magnitude : magnitude;
}

function isReverseSpeedSelected(): boolean {
  return document.getElementById('speed_direction')?.getAttribute('aria-pressed') === 'true';
}

function setSpeedDirection(reverse: boolean): void {
  const button = document.getElementById('speed_direction');
  if (button === null) {
    return;
  }
  button.setAttribute('aria-pressed', String(reverse));
  const label = reverse ? 'player.forward' : 'player.reverse';
  translateAttribute(button, 'aria-label', label);
  translateAttribute(button, 'title', label);
}

/** Shows a signed speed (a player-reported correction, or a reset to `1`)
 *  in the two controls. A magnitude with no matching option leaves `#speed`
 *  blank, the same native no-op the single list had. */
export function setSpeedControls(speed: number | string): void {
  const value = Number(speed);
  if (Number.isNaN(value)) {
    return;
  }
  setSpeedDirection(value < 0);
  (document.getElementById('speed') as HTMLSelectElement).value = String(Math.abs(value));
}

export function changespeed(): void {
  try {
    state.getSelectedPlayer().playSpeed = getRequestedSpeed();
  } catch (error) {
    console.error(error);
  }
}

function onclickspeeddirection(): void {
  setSpeedDirection(!isReverseSpeedSelected());
  changespeed();
}

/** FR-7.5: the reverse direction of changespeed() above -- the player's own
 *  'changespeed' event (RTSPOverWebSocket.ts) fires when a device rejects/
 *  clamps a requested RTSP Scale and reports back the one it actually
 *  applied instead (e.g. requesting 0.75x on a camera that only supports
 *  whole-number speeds gets `Scale: 1` back). Without this, #speed kept
 *  showing the requested value even though the device was playing at a
 *  different one. A corrected value with no matching <option> is a normal
 *  native <select> no-op. Reported directly by the user with a real RTSP
 *  transcript. */
export function onchangespeed(event: any): void {
  try {
    if (document.getElementById('speed') !== null) {
      setSpeedControls(event.detail.speed);
    }
  } catch (error) {
    console.error(error);
  }
}

// ---------------------------------------------------------------------
// One "All" row (no more separate Normal/Event rows -- see MEMORY.md for
// why this was the original merge), rendered by src/component/event-timeline/'s
// custom widget (not vis.Timeline -- see docs/window-ui/SRS.md FR-7.6
// v1.16/docs/event-timeline-component/ for why this replaced it). As of a
// later change, Normal additionally gets its own detail row below "All",
// same as every distinct Rule# already did (updateTimeline() below) --
// requested directly by the user; not a reversal of the original All-row
// merge, "All" still exists and still combines everything. Each item's
// color is assigned dynamically by distinct `Type` string (see
// assignEventColorClass() below) rather than a fixed enum of known
// detection-type names -- a real device's Timeline items are labeled by
// which Rule triggered them (e.g. "Rule1"), not a generic category, so a
// fixed switch on known names left every real event bucketed into the
// same "unknown" color.
// `evt-`-prefixed so these can never collide with an unrelated global CSS
// class of the same bare name -- `src/shared/css/table.css`'s own `.normal`
// (`height: 40px; border: 1px solid red;`, meant for something else
// entirely in the discovery table) is reused as-is by src/shared-v2/'s
// window.html and was silently bleeding into the Normal row's label/items
// here, inflating that one row's height far past every other row's.
// Reported directly by the user as the Normal row's height visibly
// differing from every other row. Matches the `--evt-<class>-border/-bg`
// custom-property naming already used by event-timeline.css.
const EVENT_COLOR_CLASSES = [
  'evt-motiondetection', 'evt-audiodetection', 'evt-facedetection', 'evt-audioanalysis',
  'evt-videoanalysis', 'evt-defocusdetection', 'evt-ai', 'evt-unknown',
];

/** The same `type` string always gets the same color class, keyed off the
 *  Rule number embedded in the type itself (e.g. `"Rule3"` -> index 2 ->
 *  EVENT_COLOR_CLASSES[2]) rather than "whichever distinct type happened
 *  to be seen first in this render" -- the same physical Rule now keeps
 *  the same color across separate searches/renders instead of shifting
 *  depending on event ordering. Falls back to first-seen-order cycling
 *  only for a type string with no trailing number. `"normal"` always gets
 *  its own fixed green ('normal' class), never counted against the
 *  cycling palette. */
/** Resolves a Timeline result's raw "Rule<N>" Type string (1-based, e.g.
 *  "Rule3") to its configured RuleName (e.g. "MD 1") from
 *  state.dynamicRuleEntries -- the same getDynamicRules() entries
 *  playbackCalendar.ts's populateRuleSelect() uses for the Rule dropdown,
 *  with the same `Rule<N>` = entry's 0-based `Rule` field + 1 offset (see
 *  the comment there / MEMORY.md). Falls back to the raw type string when
 *  no matching/named rule is cached (e.g. the calendar panel hasn't been
 *  opened yet this session, or SUNAPI is Off). "Normal" is not
 *  rule-triggered data and is returned unchanged, never looked up.
 *
 *  Matches purely by Rule number, with no channel constraint -- a real
 *  device's Timeline response for one channel legitimately includes
 *  another channel's configured Rules (e.g. a dual-sensor camera whose
 *  optical/thermal channels share one physical recording timeline), so an
 *  earlier version of this lookup requiring the candidate's `EventSources`
 *  to include the currently-selected channel wrongly left those results
 *  unlabeled/dropped. Reported directly by the user comparing a real
 *  device's `eventrules.cgi`/`recording.cgi` responses: Channel 2's
 *  `Rule5`/`Rule6`/`Rule8`/`Rule9` (TD/Diff/MD) are real events that
 *  belong on Channel 1's timeline too, not a cross-channel leak to filter
 *  out. See MEMORY.md. */
function resolveEventLabel(type: string): string {
  const key = (type ?? '').toLowerCase();
  if (key === '' || key === 'normal') {
    return type;
  }
  const ruleNumber = parseInt(key.match(/^rule(\d+)$/)?.[1] ?? '', 10);
  if (Number.isNaN(ruleNumber)) {
    return type;
  }
  const entry = state.dynamicRuleEntries.find((candidate: any) => Number(candidate?.Rule) === ruleNumber - 1);
  return typeof entry?.RuleName === 'string' && entry.RuleName !== '' ? entry.RuleName : type;
}

/** event-timeline FR-23 (window-ui FR-7.9.9, v3.06): what a Timeline
 *  result's raw "Rule<N>" Type is, for the row's sublabel and the hover
 *  card -- `kind` (the event type name), `rule` ("Rule<N>") and `channels`
 *  ("CH1", "CH1, CH2"). The configured rule comes from
 *  state.dynamicRuleEntries (same `Rule<N>` = `Rule` + 1 offset as
 *  resolveEventLabel()). Each of its `EventSources` is named by its own
 *  `EventName_<Language>` (present in the real-device response this page's
 *  fixture copies), else by getDynamicRulesOptions()' `Type_<Language>` for
 *  the same channel and `Type`, else by the raw `Type`. `null` for Normal
 *  and for a rule with no cached entry. */
function describeRule(type: string): { kind: string; rule: string; channels: string } | null {
  const ruleNumber = parseInt((type ?? '').toLowerCase().match(/^rule(\d+)$/)?.[1] ?? '', 10);
  if (Number.isNaN(ruleNumber)) {
    return null;
  }
  const entry = state.dynamicRuleEntries.find((candidate: any) => Number(candidate?.Rule) === ruleNumber - 1);
  const sources: any[] = Array.isArray(entry?.EventSources) ? entry.EventSources : [];
  if (sources.length === 0) {
    return null;
  }
  const localizedValue = (obj: any, prefix: string): string | null => {
    const key = Object.keys(obj ?? {}).find((k) => k.startsWith(prefix) && typeof obj[k] === 'string' && obj[k] !== '');
    return key !== undefined ? obj[key] : null;
  };
  const names: string[] = [];
  const channels: string[] = [];
  for (const source of sources) {
    let name = localizedValue(source, 'EventName_');
    if (name === null) {
      const channelOptions = state.dynamicRuleOptions.find((option: any) => Number(option?.Channel) === Number(source?.Channel));
      const sourceOption = (channelOptions?.EventSources ?? []).find((option: any) => option?.Type === source?.Type);
      name = localizedValue(sourceOption, 'Type_') ?? (typeof source?.Type === 'string' ? source.Type : null);
    }
    if (name !== null && !names.includes(name)) {
      names.push(name);
    }
    const channel = Number(source?.Channel);
    if (Number.isInteger(channel) && channel >= 0 && !channels.includes('CH' + (channel + 1))) {
      channels.push('CH' + (channel + 1));
    }
  }
  return { kind: names.join(' + '), rule: 'Rule' + ruleNumber, channels: channels.join(', ') };
}

/** Collapses runs of overlapping/touching same-`Type` Timeline rows into a
 *  single [earliest StartTime, latest EndTime] row. A real device's Timeline
 *  response has been observed returning several "Normal" rows for what is
 *  really the same still-recording segment -- identical StartTime, each
 *  subsequent row's EndTime a little further along than the last (Result
 *  15..20 in the same poll, EndTime growing 00s/03s/07s/11s/15s/18s off the
 *  same 00s start) -- apparently the device re-indexes the still-open
 *  recording file on every poll rather than emitting one row once it
 *  closes. Rendered literally (one EventTimelineItem per raw row), these
 *  draw as several same-colored bars stacked directly on top of each other
 *  at the same left edge, reported directly by the user with a live
 *  example. Sorting by StartTime and merging any row whose StartTime falls
 *  strictly before the current run's EndTime -- keyed per `Type` so distinct
 *  event kinds never merge into each other -- fixes this while leaving
 *  genuinely separate (non-overlapping, or merely back-to-back with zero
 *  gap) occurrences of the same Type as distinct items, exactly as before
 *  (tools/mock-sunapi-server/'s fixture data can legitimately produce a
 *  zero-gap boundary between two consecutive same-Type segments -- that's
 *  adjacency, not the duplicate-snapshot overlap this exists to collapse,
 *  so it must NOT merge; see tests/window-ui-equivalence/'s TC-18 exact
 *  item-count parity check). */
function mergeOverlappingSameTypeResults(elements: any[]): any[] {
  const byType = new Map<string, any[]>();
  for (const element of elements) {
    const key = element.Type ?? '';
    const list = byType.get(key);
    if (list) {
      list.push(element);
    } else {
      byType.set(key, [element]);
    }
  }

  const merged: any[] = [];
  for (const list of byType.values()) {
    list.sort((a, b) => new Date(a.StartTime).getTime() - new Date(b.StartTime).getTime());
    let current: any | null = null;
    for (const element of list) {
      if (current === null) {
        current = { ...element };
        continue;
      }
      const elementStart = new Date(element.StartTime).getTime();
      const currentEnd = new Date(current.EndTime).getTime();
      if (elementStart < currentEnd) {
        if (new Date(element.EndTime).getTime() > currentEnd) {
          current.EndTime = element.EndTime;
          current.Result = element.Result;
        }
      } else {
        merged.push(current);
        current = { ...element };
      }
    }
    if (current !== null) {
      merged.push(current);
    }
  }
  return merged;
}

/** FR-7.9.13 (v3.12): the colour of a Rule's lane follows its event kind, as
 *  in the approved design (motion amber, audio blue, face purple...), from
 *  the rule's first EventSources `Type`. `null` when the rule has no cached
 *  entry or an unmapped kind; the Rule-number palette applies then. */
function kindColorClass(type: string): string | null {
  const ruleNumber = parseInt((type ?? '').toLowerCase().match(/^rule(\d+)$/)?.[1] ?? '', 10);
  if (Number.isNaN(ruleNumber)) {
    return null;
  }
  const entry = state.dynamicRuleEntries.find((candidate: any) => Number(candidate?.Rule) === ruleNumber - 1);
  const sourceType = String((Array.isArray(entry?.EventSources) ? entry.EventSources[0]?.Type : '') ?? '').toLowerCase();
  if (sourceType === '') return null;
  if (sourceType.includes('motion')) return 'evt-motiondetection';
  if (sourceType.includes('audioanalysis') || sourceType.includes('soundclassification')) return 'evt-audioanalysis';
  if (sourceType.includes('audio')) return 'evt-audiodetection';
  if (sourceType.includes('face')) return 'evt-facedetection';
  if (sourceType.includes('defocus') || sourceType.includes('tamper')) return 'evt-defocusdetection';
  if (sourceType.includes('object') || sourceType.includes('videoanalysis') || sourceType.includes('iva')) return 'evt-videoanalysis';
  return null;
}

function assignEventColorClass(colorAssignments: Map<string, string>, type: string): string {
  const key = (type ?? '').toLowerCase();
  if (key === 'normal') {
    return 'evt-normal';
  }
  let colorClass = colorAssignments.get(key);
  if (typeof colorClass === 'undefined') {
    const byKind = kindColorClass(type);
    if (byKind !== null) {
      colorAssignments.set(key, byKind);
      return byKind;
    }
    const ruleNumber = parseInt(key.match(/(\d+)\s*$/)?.[1] ?? '', 10);
    const index = Number.isNaN(ruleNumber) ? colorAssignments.size : ruleNumber - 1;
    const wrapped = ((index % EVENT_COLOR_CLASSES.length) + EVENT_COLOR_CLASSES.length) % EVENT_COLOR_CLASSES.length;
    colorClass = EVENT_COLOR_CLASSES[wrapped];
    colorAssignments.set(key, colorClass);
  }
  return colorClass;
}

/** The widget's own "Selected Time" (docs/event-timeline-component/SRS.md
 *  FR-11) is wiped back to its "now, no end" default on every remount
 *  (the component has no memory across its own destroy()/mount cycle --
 *  see event-timeline.ts's file header) -- persisted here instead, and
 *  re-applied to each freshly-mounted instance below, so a user's chosen
 *  playback point survives every subsequent timeline refresh (Rule
 *  change, range-preset click, ...) until they pick a new one or
 *  playbackCalendar.ts's resetPlaybackSearchStateForChannelChange() clears
 *  it via clearSelectedTime() on channel change. `null` means "nothing
 *  selected yet this session" (leave the freshly-mounted default as-is). */
let lastSelectedTime: { startDate: string; startTime: string; endDate: string | null; endTime: string | null } | null = null;

/** FR-7.6 (v3.02): bumped on every user pick of a Selected Time (an item
 *  click/double-click, or typing into the fields). videoControl.ts snapshots
 *  it when a session starts and, on STOPPED, only rewinds the player's
 *  startTime to the last played position if no pick happened since -- a pick
 *  made while the stop was still in flight (or during playback) wins. */
let selectionVersion = 0;
export function getSelectionVersion(): number {
  return selectionVersion;
}

/** FR-7.8.6/device.ts's changechannel(): the previous channel's Selected
 *  Time (and the player's startTime/endTime it drove) is meaningless for
 *  the new channel. Resets the persisted state above and, if a timeline is
 *  currently mounted, its displayed Selected Time back to the same "now,
 *  no end" default a fresh mount starts with. */
export function clearSelectedTime(): void {
  lastSelectedTime = null;
  state.getSelectedPlayer().startTime = null;
  state.getSelectedPlayer().endTime = null;
  if (state.eventTimeline !== null) {
    const now = new Date();
    const pad2 = (n: number) => String(n).padStart(2, '0');
    const startDate = `${now.getFullYear()}-${pad2(now.getMonth() + 1)}-${pad2(now.getDate())}`;
    const startTime = `${pad2(now.getHours())}:${pad2(now.getMinutes())}:${pad2(now.getSeconds())}`;
    state.eventTimeline.setSelectedTime(startDate, startTime, null, null);
  }
}

// FR-7.6: the event-timeline render. `onRangePresetSelect` is supplied by
// whichever flow (this module's own runManualTimelineSearch(), or
// playbackCalendar.ts's Calendar equivalent) actually issued this search --
// kept as a parameter rather than importing playbackCalendar.ts here, so
// the existing one-directional import (playbackCalendar.ts -> playback.ts)
// stays one-directional.
// ---------------------------------------------------------------------
/** FR-7.6 v2.96: the timeline updateTimeline() mounted last, and what it was
 *  mounted with -- an in-place `setData()` is only valid for the same
 *  controller and the same flow callbacks (they are fixed at mount). */
let timelineMount: {
  controller: EventTimelineController;
  onRangePresetSelect?: (fromDate: Date, toDate: Date, label: string) => void;
  onRuleTypeChange?: (value: string) => void;
  rangeKey: string | null;
} | null = null;

/** Shared tail of a mount or an in-place update. Restores the caller-owned
 *  Selected Time and, for a new range, puts the playhead on the first item
 *  (as every fresh mount did). For the same range (a Rule change) the
 *  playhead is left alone: FR-9's auto-paging would otherwise move the zoom
 *  window the update just kept. */
function finishTimelineUpdate(items: EventTimelineItem[], sameRange: boolean): void {
  if (state.eventTimeline === null) {
    return;
  }
  if (lastSelectedTime !== null) {
    state.eventTimeline.setSelectedTime(lastSelectedTime.startDate, lastSelectedTime.startTime, lastSelectedTime.endDate, lastSelectedTime.endTime);
  }
  if (!sameRange && items.length > 0) {
    const itemMin = Math.min(...items.map((item) => item.start.getTime()));
    state.eventTimeline.setCustomTime(new Date(itemMin));
  }
}

// FR-7.9.13 (v3.12): with nothing playing, the playhead marks where Play
// will start, as in the approved design (the selected event carries the
// orange line and its time). While a stream runs it keeps following the
// stream's own timestamps.
function movePlayheadIfIdle(time: Date): void {
  const readyState = state.getSelectedPlayer()?.readyState;
  if (readyState !== RTSPOverWebSocketPlayState.PLAYING && readyState !== RTSPOverWebSocketPlayState.PAUSED) {
    state.eventTimeline?.setCustomTime(time);
  }
}

// FR-7.6 (v3.11): a double-click on empty track space -- Selected Time
// starts at `time`, with no end.
function applyInstantToSelectedTime(time: Date): void {
  const player = state.getSelectedPlayer();
  player.startTime = time.toISOString();
  player.endTime = null;
  const startDate = formatPlaybackTime(time, 'YYYY-MM-DD');
  const startTime = formatPlaybackTime(time, 'HH:mm:ss');
  lastSelectedTime = { startDate, startTime, endDate: null, endTime: null };
  selectionVersion++;
  state.eventTimeline?.setSelectedTime(startDate, startTime, null, null);
  movePlayheadIfIdle(time);
}

export interface PlaybackPosition {
  at: Date;
  device: string;
  channel: string;
}

/** The last position a stream reported, with the device it came from. */
let lastPosition: PlaybackPosition | null = null;

/** FR-7.11: what a bookmark points at; null until the connected device has
 *  reported a position. */
export function getPlaybackPosition(): PlaybackPosition | null {
  flushPendingTimestampReadout();
  const player = state.getSelectedPlayer();
  return lastPosition !== null && lastPosition.device === String(player?.hostname ?? '')
    && lastPosition.channel === String(player?.channel ?? '1') ? lastPosition : null;
}

/** Plays the recording from `time` with no end: FR-7.6's double-click on the
 *  timeline, and FR-7.11's bookmarks. */
export function playFromInstant(time: Date): void {
  applyInstantToSelectedTime(time);
  if (canSeekInSession()) {
    // The setter normalizes to UTC (rtsp-over-websocket MEMORY.md).
    state.getSelectedPlayer().seekingTime = time.toISOString();
  } else {
    restartPlayback();
  }
}

export function updateTimeline(
  results: any,
  onRangePresetSelect?: (fromDate: Date, toDate: Date, label: string) => void,
  // The actual [fromDate, toDate] this search covered -- threaded through
  // to the widget's own `dataRange` (event-timeline.ts's FR-2), so a 1H/
  // 6H/1D/1W/1M/1Y preset (or the initial default search) always shows its
  // full requested period, even one with few or zero events in it, instead
  // of collapsing to just wherever the actual data happens to fall.
  // Requested directly by the user.
  dataRange?: { start: Date; end: Date },
  // FR-15: the same search's already-fetched Overlapped Id list, threaded
  // through to the widget's own toolbar control (event-timeline.ts's
  // `overlappedIds` mount option) -- both runManualTimelineSearch() and
  // playbackCalendar.ts's runOverlappedAndTimelineSearch() fetch this
  // BEFORE calling getTimeline()/updateTimeline(), since it's also a query
  // param of that same getTimeline() call.
  overlappedIds?: string[],
  // FR-15: which of overlappedIds the just-completed getTimeline() call
  // actually used -- only needed by playbackCalendar.ts's Rule-change path
  // (runCalendarTimelineSearch(), no fresh Overlapped Id fetch), so the
  // widget's redrawn select keeps showing that value instead of silently
  // snapping back to overlappedIds' own default (event-timeline.ts's
  // `selectedOverlappedId`).
  selectedOverlappedId?: string,
  // FR-16: the Calendar/SUNAPI flow's Rule options, threaded through to the
  // widget's own toolbar control (event-timeline.ts's `ruleTypes` mount
  // option) -- same move/reasoning as overlappedIds above. The manual flow
  // (runManualTimelineSearch()) never passes these, so its own
  // updateTimeline() calls render no Rule control (Calendar/SUNAPI-only).
  ruleTypes?: { value: string; label: string }[],
  // Which of ruleTypes is currently selected -- mirrors selectedOverlappedId,
  // so a Rule-change remount keeps showing the value just queried with.
  selectedRuleType?: string,
  // Fires when the user changes the Rule select inside the remounted
  // widget -- playbackCalendar.ts wires this back into its own re-search.
  onRuleTypeChange?: (value: string) => void,
): void {
  // Only the outer envelope being empty (no `results[0]` at all) is a real
  // error worth the popup below -- `results[0].Results` being an empty
  // array is a normal, expected "no events in this period" outcome for a
  // valid search (a 1H preset with no motion in the last hour, say), not a
  // failure, and should still mount an empty timeline covering the full
  // requested range rather than silently doing nothing.
  if (results.length > 0) {
    // No channel filtering here -- a real device's Timeline response for
    // one channel legitimately includes another channel's configured Rules
    // (e.g. a dual-sensor camera whose optical/thermal channels share one
    // physical recording timeline), so every result the device returns is
    // shown. An earlier version filtered results down to the currently
    // selected player's channel (via EventSources[].Channel); reverted
    // after the user confirmed those "other-channel" results (Channel 2's
    // TD/Diff/MD Rules while Channel 1 was queried) are real events that
    // belong on this timeline, not a cross-channel leak. See MEMORY.md.
    const mergedResults = mergeOverlappingSameTypeResults(results[0].Results ?? []);

    // "All" stays one combined line -- Normal + every Rule# event together,
    // colored per rule type. Each distinct Rule# additionally gets its own
    // row below "All" (sorted by its trailing rule number) so a channel
    // with several configured rules can still be told apart without
    // hunting through the merged row -- see docs/window-ui/SRS.md FR-7.6
    // v1.16 / docs/event-timeline-component/.
    const ruleGroupIds: string[] = [];
    const seenRuleGroups = new Set<string>();
    mergedResults.forEach((timeline_element: any) => {
      const type = timeline_element.Type;
      const key = (type ?? '').toLowerCase();
      if (key !== '' && key !== 'normal' && !seenRuleGroups.has(key)) {
        seenRuleGroups.add(key);
        ruleGroupIds.push(type);
      }
    });
    ruleGroupIds.sort((a, b) => {
      const numA = parseInt(String(a).match(/(\d+)\s*$/)?.[1] ?? '', 10);
      const numB = parseInt(String(b).match(/(\d+)\s*$/)?.[1] ?? '', 10);
      if (!Number.isNaN(numA) && !Number.isNaN(numB)) {
        return numA - numB;
      }
      return String(a).localeCompare(String(b));
    });

    // Normal (not rule-triggered) additionally gets its own detail row,
    // same as every distinct Rule# does above -- only added when at least
    // one Normal-classed item is actually present in these results,
    // matching how a Rule# row only appears for rules that actually occur.
    // Requested directly by the user.
    const hasNormal = mergedResults.some((timeline_element: any) => ((timeline_element.Type ?? '').toLowerCase()) === 'normal');

    // event-timeline FR-23 (v3.06): each detail row's sublabel is its event
    // type and item count ("움직임 감지 · 4"); a Rule with no cached entry
    // shows the count alone.
    const countByType = new Map<string, number>();
    mergedResults.forEach((timeline_element: any) => {
      const key = (timeline_element.Type ?? '').toLowerCase();
      countByType.set(key, (countByType.get(key) ?? 0) + 1);
    });
    const ruleDescriptions = new Map<string, ReturnType<typeof describeRule>>();
    ruleGroupIds.forEach((type) => ruleDescriptions.set(type, describeRule(type)));
    const sublabelFor = (kind: string | undefined, count: number): string =>
      (kind !== undefined && kind !== '' ? kind + ' · ' : '') + count;

    const colorAssignments = new Map<string, string>();
    const rows: EventTimelineRow[] = [
      // event-timeline FR-25 (window-ui FR-7.9.11, v3.08): the overview row
      // above the list and the lanes, as in the approved design.
      // FR-7.9.13 (v3.12): "Day overview", the design's caption.
      { id: 'All', label: t('timeline.overview'), sublabel: t('timeline.overviewHint'), overview: true },
      ...(hasNormal ? [{ id: 'Normal', label: 'Normal', colorClass: 'evt-normal', sublabel: sublabelFor('Recording', countByType.get('normal') ?? 0), listed: false }] : []),
      ...ruleGroupIds.map((type) => ({
        id: type,
        label: resolveEventLabel(type),
        colorClass: assignEventColorClass(colorAssignments, type),
        sublabel: sublabelFor(ruleDescriptions.get(type)?.kind, countByType.get(type.toLowerCase()) ?? 0),
      })),
    ];

    // FR-23: the hover card's third line -- "움직임 감지 · Rule1 · CH1".
    const itemDetail = (type: string): string | undefined => {
      if ((type ?? '').toLowerCase() === 'normal') {
        return 'Recording';
      }
      const description = ruleDescriptions.get(type) ?? describeRule(type);
      if (description === null || description === undefined) {
        return undefined;
      }
      return [description.kind, description.rule, description.channels].filter((part) => part !== '').join(' · ');
    };

    const items: EventTimelineItem[] = [];
    mergedResults.forEach((timeline_element: any) => {
      try {
        // FR-7.10 (v3.11): a camera's times are its own wall clock.
        const start = parsePlaybackTime(timeline_element.StartTime);
        const end = parsePlaybackTime(timeline_element.EndTime);
        const colorClass = assignEventColorClass(colorAssignments, timeline_element.Type);
        const item: EventTimelineItem = {
          id: String(timeline_element.Result),
          rowId: 'All',
          start,
          end,
          label: resolveEventLabel(timeline_element.Type),
          className: colorClass,
          detail: itemDetail(timeline_element.Type),
          raw: timeline_element,
        };
        items.push(item);

        // Every event additionally gets a second copy of the same item in
        // its own row -- 'Normal' for Normal-classed items, its own Rule#
        // for everything else -- a distinct `id` since item ids must be
        // unique, but otherwise identical, so clicking either copy drives
        // the same onSelect behavior below.
        const groupRowId = colorClass === 'evt-normal' ? 'Normal' : timeline_element.Type;
        items.push({ ...item, id: item.id + '__group', rowId: groupRowId });
      } catch (error) {
        console.error(error);
      }
    });

    // FR-7.10 (v3.11): the device's zone when known, else the browser's.
    // This used the device's zone only while #use_gmt was UNchecked (when
    // #timezone holds a stale/default value) -- the test was inverted.
    function formatTick(date: Date): string {
      return formatPlaybackTime(date, 'MM-DD HH:mm:ss');
    }
    // event-timeline FR-25: the event list and the overview ticks show the
    // time of day only, in the same zone as the axis.
    function formatClock(date: Date): string {
      return formatPlaybackTime(date, 'HH:mm:ss');
    }

    // Shared by onSelect and onDoubleClick below. onSelect bails out
    // entirely while PLAYING (Selected Time is a pre-play config panel, not
    // meant to be edited live) -- but a double-click landing directly on an
    // item during active playback still needs Selected Time (and
    // player.startTime/endTime) to reflect that item; without this, onSelect
    // silently skipping it left Selected Time/startTime/endTime stuck on
    // whatever range was previously configured while the double-click seek
    // (onDoubleClick below) jumped the player somewhere else entirely.
    // Reported directly by the user with a console trace: double-clicking a
    // 4-minute event while a different, older range was still playing left
    // `startTime` unchanged and the actual seek landed on neither the old
    // range nor the double-clicked event.
    function applyItemToSelectedTime(item: EventTimelineItem): void {
      // DEVIATION from legacy behavior (see docs/window-ui/DESIGN.md):
      // every selected item sets both Start and End Time, Normal-classed
      // items included. recording.cgi's Timeline response always carries a
      // real EndTime for every Result row regardless of Type (Normal or
      // Rule#) -- the legacy `src/shared/window.ts` nonetheless
      // special-cased 'normal' to null out endTime, with no documented
      // rationale (see MEMORY.md); reported by the user as unwanted, so not
      // reproduced here.
      // rtsp-over-websocket's startTime/endTime/seekingTime now normalize
      // unconditionally to true UTC at the setter, regardless of device
      // type (see that repo's MEMORY.md) -- no more camera/nvr branch
      // needed when writing them. The UI display fields below are no
      // longer read back from the player (that would now show UTC digits,
      // not local ones); they're computed independently from `item.start`/
      // `item.end` via formatPlaybackTime() (FR-7.10), same as this file's
      // string-`item.start` handling elsewhere.
      const player = state.getSelectedPlayer();
      player.startTime = item.start.toISOString();
      // FR-7.10 (v3.11): same zone as the timeline's labels.
      const startDate = formatPlaybackTime(item.start, 'YYYY-MM-DD');
      const startTime = formatPlaybackTime(item.start, 'HH:mm:ss');

      let endDate: string | null = null;
      let endTime: string | null = null;
      if (item.end) {
        player.endTime = item.end.toISOString();
        endDate = formatPlaybackTime(item.end, 'YYYY-MM-DD');
        endTime = formatPlaybackTime(item.end, 'HH:mm:ss');
      } else {
        player.endTime = null;
      }

      lastSelectedTime = { startDate, startTime, endDate, endTime };
      selectionVersion++;
      state.eventTimeline?.setSelectedTime(startDate, startTime, endDate, endTime);
      movePlayheadIfIdle(item.start);
    }

    // FR-7.6 v2.96 (event-timeline FR-18): a timeline this function mounted
    // earlier, with the same flow callbacks, is updated in place -- its zoom
    // (for the same range), collapsed state and Selected Time survive, and no
    // DOM/observers are rebuilt. Anything else -- nothing mounted yet,
    // playbackCalendar.ts's callback-less "shell", or the other search flow's
    // timeline -- is replaced by a fresh mount, as before.
    const rangeKey = dataRange !== undefined ? `${dataRange.start.getTime()}-${dataRange.end.getTime()}` : null;
    const sameRange = rangeKey !== null && rangeKey === timelineMount?.rangeKey;
    if (
      state.eventTimeline !== null
      && timelineMount !== null
      && state.eventTimeline === timelineMount.controller
      && timelineMount.onRangePresetSelect === onRangePresetSelect
      && timelineMount.onRuleTypeChange === onRuleTypeChange
    ) {
      state.eventTimeline.setData({ rows, items, dataRange, overlappedIds, selectedOverlappedId });
      state.eventTimeline.setRuleTypes(ruleTypes ?? [], selectedRuleType);
      timelineMount.rangeKey = rangeKey;
      finishTimelineUpdate(items, sameRange);
      return;
    }

    if (state.eventTimeline !== null) {
      state.eventTimeline.destroy();
      state.eventTimeline = null;
    }

    state.eventTimeline = mountEventTimeline({
      containerId: 'timeline',
      // event-timeline FR-24 (window-ui FR-7.9.10, v3.07): the event list
      // beside the rows and previous/next event.
      eventList: true,
      rows,
      items,
      dataRange,
      overlappedIds,
      selectedOverlappedId,
      ruleTypes,
      selectedRuleType,
      onRuleTypeChange,
      formatTick,
      formatClock,
      // FR-7.9.13 (v3.12): round ticks in the same zone as everything else.
      formatAxisLabel: (date: Date, unit: EventTimelineTickUnit) => formatPlaybackTime(date, unit === 'second' ? 'HH:mm:ss' : unit === 'day' ? 'MM-DD' : 'HH:mm'),
      utcOffsetMinutes: playbackDisplayOffsetMinutes,
      onSelect: (item) => {
        // FR-7.6 (v3.02): no longer ignored while PLAYING. A single click
        // always updates Selected Time and the player's startTime/endTime
        // (the setters only store them); it does not seek -- double-click
        // (below) still does. Requested by the user after a real-device run:
        // Connect starts Live, and every click in Playback was silently
        // dropped while that stream was still running.
        try {
          applyItemToSelectedTime(item);
        } catch (error) {
          // Was previously unguarded in the original; a real "start time is
          // empty" (0x0411) report traced back to an unhandled exception
          // here. Guarded there already -- kept guarded here too (not a
          // deviation, this fix is already part of the behavior being
          // matched).
          console.error('timeline select error:', error);
        }
      },
      onDoubleClick: (time, item) => {
        // FR-7.6 (v3.11): a double-click always plays from what was
        // double-clicked. It used to act only while PLAYING, and only by
        // seeking: stopped or paused it did nothing, and in a session started
        // with an end time (Selected Time from an item always has one) a seek
        // outside that range went nowhere -- seen on a real camera, where the
        // picked event was 1 s long and the session had already ended. Now it
        // seeks only in an open-ended running session and otherwise restarts
        // playback from the new Selected Time.
        try {
          // `item` (v2.14, event-timeline.ts) is only provided when the
          // double-click landed on an event item -- prefer its exact start
          // over the pixel-derived `time`. Empty track space selects `time`
          // with no end.
          if (item === undefined) {
            playFromInstant(time);
            return;
          }
          applyItemToSelectedTime(item);
          if (canSeekInSession()) {
            // The setter normalizes to UTC (rtsp-over-websocket MEMORY.md).
            state.getSelectedPlayer().seekingTime = item.start.toISOString();
          } else {
            restartPlayback();
          }
        } catch (error) {
          console.error('timeline double-click error:', error);
        }
      },
      // FR-14 (docs/event-timeline-component/SRS.md): dragging the
      // current-time marker seeks exactly like onDoubleClick above (same
      // GMT-aware branching, same readyState guard) -- the difference is
      // this ALSO updates the shared #timestamp_date/#timestamp_time
      // readout (Video Control panel, `updateTimestampReadout()` above,
      // same fields 'live' mode uses) immediately, rather than waiting for
      // the player's own next `timestamp` event to report the new
      // position. Reported directly by the user: Current Time/its display
      // stays exactly where it already was (Video Control); only the
      // timeline's own line becomes interactive.
      onCustomTimeSeek: (time) => {
        try {
          const player = state.getSelectedPlayer();
          if (player.readyState !== RTSPOverWebSocketPlayState.PLAYING) {
            return;
          }
          // rtsp-over-websocket's seekingTime now normalizes unconditionally
          // to true UTC at the setter regardless of device type (see that
          // repo's MEMORY.md) -- no more camera-only/#use_gmt-gated branch
          // needed here. `displayTime` is the separate, purely-local string
          // used below for updateTimestampReadout()'s own display.
          const seekingTime = time.toISOString();
          const displayTime = formatPlaybackTime(time, 'YYYY-MM-DD[T]HH:mm:ss');
          // Reported directly by the user: dragging the marker backward
          // (to an earlier point) and resuming played the stream in
          // reverse instead of forward from the new position. The most
          // likely cause is a stale negative value left over in the Speed
          // dropdown/`playSpeed` from earlier reverse-playback testing
          // (`#speed` has "-0.25x".."-256x" options) persisting across an
          // unrelated seek -- forcing normal forward speed on every
          // drag-seek keeps this interaction predictable regardless of
          // whatever speed was last selected. Scoped to this drag-seek
          // path only (not onDoubleClick above) since that's what was
          // reported; not verified against real hardware.
          //
          // Real bug fix, found live via a console trace the user
          // captured: `player.playSpeed = '1'`'s own setter calls through
          // to `speed()` (a real, separate RTSP PLAY request) whenever the
          // player is actively playing -- which it always is here, this
          // handler already returned above otherwise. Setting it
          // unconditionally on every drag-seek meant every single seek
          // fired *two* requests back-to-back (this one, immediately
          // followed by the `seekingTime` seek two lines down), each
          // tearing down and rebuilding the underlying video/audio
          // decoder -- a redundant, visibly wasteful round trip on the
          // overwhelmingly common case where speed was already 1x (i.e.
          // no prior reverse-playback testing happened at all). Skipping
          // the write entirely when it wouldn't change anything preserves
          // the original fix's actual intent (still resets a genuinely
          // stale reverse speed before the seek) while cutting the
          // request in half for ordinary forward-speed dragging.
          if (player.playSpeed !== 1) {
            setSpeedControls(1);
            player.playSpeed = '1';
          }
          player.seekingTime = seekingTime;
          discardPendingTimestampReadout();
          updateTimestampReadout(displayTime.split('T')[0], displayTime.split('T')[1].replace(/Z/gi, ''), false);
        } catch (error) {
          console.error('custom time seek error:', error);
        }
      },
      onSelectedTimeChange: (startDate, startTime, endDate, endTime) => {
        // Fires only on a user-driven edit of the Selected Time inputs
        // (typing a new value, or toggling "Has End Time") -- never for
        // the setSelectedTime() calls this function makes itself (see
        // event-timeline.ts's own doc comment on why that's safe).
        try {
          const player = state.getSelectedPlayer();
          // Naive (no trailing 'Z') -- these are raw local-wall-clock DOM
          // input values, not UTC. rtsp-over-websocket's setter now
          // GMT-converts a naive string itself (see that repo's MEMORY.md);
          // appending 'Z' here would instead have it wrongly trusted as
          // literal UTC.
          // FR-7.10 (v3.11): typed in the display zone (playbackTimeZone.ts).
          player.startTime = wallClockToPlayerTime(startDate, startTime);
          player.endTime = endDate !== null && endTime !== null ? wallClockToPlayerTime(endDate, endTime) : null;
          lastSelectedTime = { startDate, startTime, endDate, endTime };
          selectionVersion++;
          // Real bug fix, reported directly by the user: startTime/endTime's
          // own setters (rtsp-over-websocket's RTSPOverWebSocket.ts) only
          // update internal fields -- generateRTSPURL() is exclusively
          // triggered from the seekingTime setter (via seeking()), same as
          // onDoubleClick/onCustomTimeSeek above already rely on. Without
          // this, editing Selected Time (including toggling "Has End Time")
          // while PLAYING silently no-opped: the new range reached the
          // player object but never reached the device. Re-seeking to
          // currentTimestamp (not startTime) keeps playback exactly where it
          // already was -- only startTime/endTime actually changed, and
          // generateRTSPURL()'s strEnd/end= is read from this.endTime
          // directly regardless of seekingTime, so the new end time lands in
          // the regenerated URL even though the seek target itself is the
          // unchanged current position.
          if (player.readyState === RTSPOverWebSocketPlayState.PLAYING && player.currentTimestamp !== null && player.currentTimestamp !== undefined) {
            player.seekingTime = player.currentTimestamp;
          }
        } catch (error) {
          console.error('selected time change error:', error);
        }
      },
      onRangePresetSelect,
    });
    timelineMount = { controller: state.eventTimeline, onRangePresetSelect, onRuleTypeChange, rangeKey };
    // Persist the previous Selected Time (if any) across this remount --
    // see lastSelectedTime's own doc comment above.
    finishTimelineUpdate(items, false);
  } else {
    (window as any).popup('Result is empty' + fastJsonStringfy(results));
  }
}

/** Shared by `ontimestamp()`'s 'live' AND 'playback' cases (unified per the
 *  user's explicit request -- previously 'playback' wrote to a separate,
 *  static `#seeking_date`/`#seeking_time` pair; now both modes share this
 *  one dynamically-created readout in the Video Control panel's
 *  `#live_control`, created on first use exactly like the original
 *  'live'-only behavior did).
 *
 *  FR-14: also moves the Event Timeline's current-time marker
 *  (`#event_timeline_custom_time`/`_hit`) to this exact `dateStr`/`timeStr`
 *  instant, keeping it in sync with whatever this readout itself displays.
 *  Previously the 'playback' ontimestamp() case computed the marker's
 *  position separately, via its own parallel GMT-aware `currentTimeBar` --
 *  that computation could drift from this readout's own value, leaving the
 *  marker positioned far from the actually-playing position `#timestamp_date`/
 *  `#timestamp_time` correctly showed at the same instant. Reported directly
 *  by the user with a screenshot. `moveTimelineMarker` (default `true`) lets
 *  `ontimestamp()`'s 'playback' case still pass `false` to clear the marker
 *  instead of moving it while not actually PLAYING (FR-14's "only reflect an
 *  actually-playing position" guard, needed so a late in-flight timestamp
 *  can't re-draw a stale line right as `onstatechange()` (`videoControl.ts`)
 *  clears it on PAUSED/STOPPED) -- every other caller (the 'live' case,
 *  `onCustomTimeSeek`'s drag-seek) just wants it moved.
 *
 *  Reconstructed with or without a trailing `'Z'` depending on the explicit
 *  `isUtcDigits` parameter -- `true` means `dateStr`/`timeStr` are true-UTC
 *  digits (`'Z'` appended), `false` means they're local-styled digits
 *  instead (same convention this component's own timeline items already
 *  use: `updateTimeline()`'s `parsePlaybackTime(timeline_element.StartTime)`
 *  reads SUNAPI's bare, timezone-less `"YYYY-MM-DD HH:mm:ss"` wire format in
 *  the Playback zone (FR-7.10 v3.11; plain local-time parsing before), see
 *  `tools/mock-sunapi-server/server.js`'s `formatLocalSunapiTime()` comment,
 *  confirmed against a real device). Getting this wrong in either direction
 *  shifts the reconstructed instant by this machine's own UTC offset
 *  relative to how the surrounding items are positioned -- reported
 *  directly by the user with a screenshot after an initial version of this
 *  fix always appended `'Z'`, unconditionally. Previously read a
 *  `#universaltime_checkbox` (`player.coordinatedUniversalTime`) global
 *  toggle instead of an explicit parameter -- removed along with that
 *  property (see rtsp-over-websocket's MEMORY.md): a single checkbox
 *  couldn't correctly describe every caller anyway, since `ontimestamp()`'s
 *  own two branches below pass local (`timestamp.detail.local`) or true-UTC
 *  (`timestamp.detail.timestamp`) digits interchangeably depending on which
 *  the player happened to report -- each caller now declares which shape
 *  it's passing directly. */
/** FR-7.7 v2.94: cached readout elements. STOPPED (videoControl.ts) removes
 *  all three, so a cached ref is reused only while still `isConnected`. */
let timestampDateEl: HTMLInputElement | null = null;
let timestampTimeEl: HTMLInputElement | null = null;
let timestampReadoutEl: HTMLElement | null = null;

function updateTimestampReadout(dateStr: string, timeStr: string, isUtcDigits: boolean, moveTimelineMarker = true): void {
  if (timestampDateEl === null || !timestampDateEl.isConnected) {
    timestampDateEl = document.getElementById('timestamp_date') as HTMLInputElement | null;
    timestampTimeEl = document.getElementById('timestamp_time') as HTMLInputElement | null;
    timestampReadoutEl = document.getElementById('timestamp_readout');
  }
  if (timestampDateEl === null) {
    const dateInput = document.createElement('input');
    dateInput.id = 'timestamp_date';
    dateInput.type = 'date';
    // Same reasoning as #timestamp_time below: legacy's 100px was too
    // narrow to render the full "2026-09-01" (10 chars) in a disabled
    // native date input -- the last digit got clipped, visually leaving a
    // trailing "-" as the last thing shown. Reported directly by the user.
    dateInput.setAttribute('style', 'min-width: 140px;width: 140px !important;');
    document.getElementById('live_control')!.append(dateInput);

    const timeInput = document.createElement('input');
    timeInput.id = 'timestamp_time';
    timeInput.type = 'time';
    timeInput.step = '0.001';
    timeInput.min = '00:00:00.000';
    timeInput.max = '23:59:59.999';
    // Legacy's own "min-width: 130px;width: 100px !important;" was
    // self-contradictory and too narrow to render the full
    // "00:00:00.000" (step=0.001 adds a milliseconds field the native
    // time picker needs real room for) -- widened per the user's explicit
    // request, a deliberate deviation from legacy's sizing (not a port).
    timeInput.setAttribute('style', 'min-width: 160px;width: 160px !important;');
    document.getElementById('live_control')!.append(timeInput);

    (document.getElementById('timestamp_date') as HTMLInputElement).disabled = true;
    (document.getElementById('timestamp_time') as HTMLInputElement).disabled = true;
    // FR-7.9 (v2.91): the native date/time inputs stay (their values are the
    // contract other code and tests read) but are hidden; one locale-
    // independent text readout shows the position instead. Native time
    // inputs render per browser locale (e.g. "오후 12시00분32.736초"), which
    // read as a second, different clock next to the timeline's labels.
    dateInput.hidden = true;
    timeInput.hidden = true;
    const readout = document.createElement('span');
    readout.id = 'timestamp_readout';
    readout.className = 'timestamp-readout';
    translateAttribute(readout, 'title', 'timeline.position');
    document.getElementById('live_control')!.append(readout);
    timestampDateEl = dateInput;
    timestampTimeEl = timeInput;
    timestampReadoutEl = readout;
  }

  // Unchanged values are not rewritten (no style/layout work for a repeat).
  if (timestampDateEl.value !== dateStr) {
    timestampDateEl.value = dateStr;
  }
  if (timestampTimeEl !== null && timestampTimeEl.value !== timeStr) {
    timestampTimeEl.value = timeStr;
  }
  if (timestampReadoutEl !== null) {
    // UTC digits (no `local` from the player) are labelled, so they can't be
    // mistaken for the device-local time the timeline labels show.
    const text = dateStr + ' ' + timeStr + (isUtcDigits ? ' UTC' : '');
    if (timestampReadoutEl.textContent !== text) {
      timestampReadoutEl.textContent = text;
    }
  }

  // FR-7.10 (v3.11): local digits are read in the same zone as the items.
  const markerDate = isUtcDigits ? new Date(dateStr + 'T' + timeStr + 'Z') : parsePlaybackTime(dateStr + ' ' + timeStr);
  state.eventTimeline?.setCustomTime(moveTimelineMarker ? markerDate : null);
  const player = state.getSelectedPlayer();
  if (!Number.isNaN(markerDate.getTime())) {
    lastPosition = { at: markerDate, device: String(player?.hostname ?? ''), channel: String(player?.channel ?? '1') };
  }
}

/** FR-7.7 v2.94: the player fires `timestamp` once per decoded frame (tens to
 *  hundreds per second), but the screen only paints once per animation frame.
 *  ontimestamp() now just records the latest value; the DOM readout, the
 *  timeline marker and FR-6.11's step-button fallback are applied at most
 *  once per frame, from the newest value. */
interface PendingTimestamp {
  dateStr: string;
  timeStr: string;
  isUtcDigits: boolean;
  moveTimelineMarker: boolean;
  /** Set for a `playback` frame: FR-6.11 v2.34's onPlayerFrameRendered(). */
  playbackPlayType?: unknown;
}

let pendingTimestamp: PendingTimestamp | null = null;
let pendingTimestampFrame: number | null = null;

function queueTimestampReadout(pending: PendingTimestamp): void {
  pendingTimestamp = pending;
  if (pendingTimestampFrame === null) {
    pendingTimestampFrame = requestAnimationFrame(() => flushPendingTimestampReadout());
  }
}

/** Applies a queued `timestamp` now. Also called by onstatechange()'s
 *  STOPPED/PAUSED branches (videoControl.ts) before they read or clear the
 *  readout, so STOPPED's `startTime` reset uses the last frame's position
 *  and a queued frame can't redraw the marker or re-create the readout
 *  after them. */
export function flushPendingTimestampReadout(): void {
  if (pendingTimestampFrame !== null) {
    cancelAnimationFrame(pendingTimestampFrame);
    pendingTimestampFrame = null;
  }
  const pending = pendingTimestamp;
  pendingTimestamp = null;
  if (pending === null) {
    return;
  }
  try {
    if ('playbackPlayType' in pending) {
      onPlayerFrameRendered(pending.playbackPlayType);
    }
    updateTimestampReadout(pending.dateStr, pending.timeStr, pending.isUtcDigits, pending.moveTimelineMarker);
  } catch (error) {
    console.error(error);
  }
}

/** Drops a queued `timestamp` -- for a caller that writes the readout itself
 *  (an item click), which an older queued frame must not overwrite. */
function discardPendingTimestampReadout(): void {
  if (pendingTimestampFrame !== null) {
    cancelAnimationFrame(pendingTimestampFrame);
    pendingTimestampFrame = null;
  }
  pendingTimestamp = null;
}

/** `toISOString()` once, split into the readout's date and time digits. */
function splitIsoDigits(value: unknown): [string, string] {
  const iso = new Date(value as any).toISOString();
  const tIndex = iso.indexOf('T');
  return [iso.slice(0, tIndex), iso.slice(tIndex + 1).replace(/Z$/i, '')];
}

/** FR-7.7. v2.94: the date math runs once per event (one `toISOString()`),
 *  and everything that touches the DOM is coalesced to one animation frame
 *  -- see queueTimestampReadout() above. */
export function ontimestamp(timestamp: any): void {
  const elementPlayer = state.getSelectedPlayer();
  try {
    const detail = timestamp.detail;
    if (detail.mode !== 'live' && detail.mode !== 'playback') {
      return;
    }
    // `local` (device-local digits) when the player reports it, otherwise the
    // true-UTC `timestamp` -- see updateTimestampReadout()'s isUtcDigits.
    const hasLocal = detail.local !== undefined && detail.local !== null;
    const [dateStr, timeStr] = splitIsoDigits(hasLocal ? detail.local : detail.timestamp);
    if (detail.mode === 'live') {
      queueTimestampReadout({ dateStr, timeStr, isUtcDigits: !hasLocal, moveTimelineMarker: true });
      return;
    }
    // FR-14: the marker only reflects an actually-playing position --
    // when paused/stopped, ontimestamp() stops firing new frames
    // entirely, which would otherwise leave a stale line frozen at the
    // last position forever; onstatechange() (videoControl.ts) is what
    // actually clears it on PAUSED/STOPPED, this guard just keeps a
    // late-arriving in-flight timestamp from re-drawing it in between.
    // The marker's Date comes from this exact readout's dateStr/timeStr
    // (v2.18) -- see updateTimestampReadout()'s own comment.
    // FR-6.11 v2.34: a rendered frame is proof a live player instance
    // exists -- onPlayerFrameRendered() (videoControl.ts, called from the
    // flush) self-corrects #forward/#backward back to enabled if a
    // 'playerstatechange'/'statechange' ordering hiccup left them stuck
    // disabled after playback actually resumed. See MEMORY.md.
    queueTimestampReadout({
      dateStr,
      timeStr,
      isUtcDigits: !hasLocal,
      moveTimelineMarker: elementPlayer.readyState === RTSPOverWebSocketPlayState.PLAYING,
      playbackPlayType: elementPlayer.playType,
    });
  } catch (error) {
    console.error(error);
  }
}

export function setupPlayback(): void {
  // FR-15's original startup block (window.ts ~L380-414) used to default
  // #seeking_date to today's date here. #seeking_date/#seeking_time no
  // longer exist as static markup -- unified into #timestamp_date/
  // #timestamp_time (updateTimestampReadout() above), which -- like 'live'
  // mode already did -- is created on demand by the first `timestamp`
  // event rather than needing a startup default. #start_date/#end_date
  // also no longer exist as of the v2.0 Playback search redesign
  // (docs/window-ui/SRS.md FR-7.1-7.4) -- Selected Time
  // (src/component/event-timeline/) defaults to "now" itself, on mount.
  // #search_aitimeline/#search_three_month_aitimeline are known dead
  // controls (SRS "Known dead controls") -- stay disabled/unwired forever,
  // same as the original; unaffected by the search redesign.
  (document.getElementById('search_aitimeline') as HTMLButtonElement).disabled = true;

  const speedSelect = document.getElementById('speed') as HTMLSelectElement;
  const speedDirection = document.getElementById('speed_direction') as HTMLButtonElement;
  speedSelect.addEventListener('change', changespeed);
  speedDirection.addEventListener('click', onclickspeeddirection);
  // FR-7.5 v2.95: #speed_direction follows #speed's disabled state, which
  // several places set (videoControl.ts's PLAYING/STOPPED/PAUSED, backup.ts)
  // -- one observer instead of a second line at each of them.
  new MutationObserver(() => { speedDirection.disabled = speedSelect.disabled; })
    .observe(speedSelect, { attributes: true, attributeFilter: ['disabled'] });
  speedSelect.disabled = true;
  speedDirection.disabled = true;

  (document.getElementById('forward') as HTMLButtonElement).disabled = true;
  (document.getElementById('backward') as HTMLButtonElement).disabled = true;
}
