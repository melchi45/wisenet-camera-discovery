# SRS — Event Timeline Component

| | |
|---|---|
| Title | Event Timeline Component — Software Requirements Specification (SRS) |
| Abstract | Functional and non-functional requirements for `mountEventTimeline()`. |
| Status | Draft |
| Author | Youngho Kim |
| Milestone | Unreleased (post v1.0.2) |
| Related docs | [PRD](PRD.md) · [MRD](MRD.md) · [DESIGN](DESIGN.md) · [TC](TC.md) |

## History

| Version | Date | Author | Description |
|---|---|---|---|
| 1.0 | 2026-08-31 | Youngho Kim | Initial SRS. |
| 2.0 | 2026-08-31 | Youngho Kim | Added Selected Time (FR-13) and `onRangePresetSelect` (FR-5 rewrite) — this component now owns the single "what will play" state shared by both of `playback.ts`'s Playback UIs, and its preset buttons can trigger a caller-owned re-fetch instead of only a local re-zoom. Reported directly by the user; see `docs/window-ui/SRS.md` FR-7.1-7.4/FR-7.8 v2.0 and `PRD.md`'s retracted non-goal. |
| 2.1 | 2026-08-31 | Youngho Kim | FR-9's playhead marker (renamed "current-time marker" here) becomes draggable (FR-14): dragging it seeks `rtsp-over-websocket` once on release, via the caller's new `onCustomTimeSeek`. `#seeking_date`/`#seeking_time` (Video Control panel) are unaffected and NOT duplicated inside this component — an earlier draft of this change had moved that display into the widget; the user explicitly rejected this ("기존에 Video Control 에 있어야 하는 것을 네맘대로 timeline 으로 넣어 버렸네") and it was reverted before landing. The marker is now also gated on actual PLAYING state — `playback.ts`/`videoControl.ts` clear it (`setCustomTime(null)`) whenever playback is paused/stopped, rather than leaving it frozen at the last position. |
| 2.2 | 2026-08-31 | Youngho Kim | FR-9/FR-14: the marker now spans the overview ("ALL EVENTS") row too, not just the detail rows — it was being appended into `.event-timeline-rows` alone, a sibling of the overview row rather than an ancestor of it, so it never actually overlaid "ALL EVENTS" even though it visually abutted it. Fixed via a new wrapper (`.event-timeline-rows-wrapper`) containing both the overview row and `.event-timeline-rows`, which the marker is now positioned/appended relative to. Reported directly by the user. |
| 2.3 | 2026-08-31 | Youngho Kim | FR-3/FR-7: the overview row's items (Normal-classed ones especially, since Normal only ever appears there, never in its own detail row) were never actually reachable by a click, despite FR-7 already specifying "either the overview row or a detail row" — `wireOverviewDrag()` only ever wired the highlight rectangle's own pan/resize-handle dragging, with no click-vs-drag path into `handleItemOrTrackActivation()` at all. Compounding this, the highlight rectangle used a solid, opaque fill and sat on top of the items in z-order with `pointer-events: auto` covering its full body, so at the initial full-extent zoom (`windowStart`/`windowEnd` = `dataStart`/`dataEnd`, i.e. the highlight spans 100% of the track) it also visually hid every overview item underneath it. Fixed by making the highlight a purely visual, `pointer-events: none` overlay with a translucent (not solid) fill, and wiring the same drag-vs-click disambiguation used elsewhere (FR-6's threshold-based approach) directly onto the overview track itself — see v2.6 below for why the two edge-handles could not stay separate `pointer-events: auto` elements. Reported directly by the user. |
| 2.4 | 2026-08-31 | Youngho Kim | Formalized FR-14 (draggable current-time marker) as its own requirement, retargeted at `#timestamp_date`/`#timestamp_time` (the shared readout `playback.ts`'s `updateTimestampReadout()` now uses for both 'live' and 'playback' modes) instead of the now-retired `#seeking_date`/`#seeking_time` — see `docs/window-ui/SRS.md`'s corresponding entry. Both marker elements (`#event_timeline_custom_time`/`#event_timeline_custom_time_hit`) gained explicit ids, requested directly by the user. |
| 2.5 | 2026-08-31 | Youngho Kim | FR-9/FR-14: found while verifying v2.3 above — the draggable current-time marker's `pointer-events: auto` hit area spans the same full height as its visual line (v2.2, overview row included), and `playback.ts` initializes it to the *earliest* item's own start on every search, which in practice is always that item's own Normal bar in the overview row — so the marker sat directly on top of, and intercepted clicks meant for, precisely the item a v2.3 fix was supposed to make selectable. Split into two elements: the always-visible 2px line still spans the full height (`pointer-events: none`, unchanged), but the wider drag hit-target now lives only in `.event-timeline-rows` (detail rows), never `.event-timeline-rows-wrapper`, so it can no longer sit over an overview-row item. Found live via Playwright, not reported separately by the user (surfaced by the same TC-7 regression run as v2.3). |
| 2.6 | 2026-08-31 | Youngho Kim | FR-3: found while re-verifying v2.3/v2.5 above — the two edge-resize handles were still separate `pointer-events: auto` elements, so at the same default full-extent zoom they sit exactly on the data range's own start/end pixel, still occluding whichever item starts/ends there (typically the earliest Normal item) for real mouse hit-testing, not just this component's own click routing. No amount of forwarding logic inside the handle's own event handlers fixes this, since a real browser (and Playwright's actionability check, which correctly refuses to click an occluded element) resolves the click to the handle first regardless. Fixed by removing the handles as real hit targets entirely (`pointer-events: none`, purely visual now) and detecting a resize by proximity (`RESIZE_EDGE_PX` = 6px) to the highlight's current edge instead, computed from `windowStart`/`windowEnd` directly inside the track's own single pointerdown/move/up flow — the same flow that already does the pan/click-select disambiguation. Found live via Playwright. |
| 2.7 | 2026-08-31 | Youngho Kim | Two additions requested directly by the user: FR-5, mouse wheel now zooms over the overview row's own track too (`wireWheelZoom()`, shared with the detail-rows area) — previously only the latter had wheel handling at all. FR-2, a new `dataRange` option seeds the full data extent (unioned with the item extent) instead of the extent always being purely item-derived — lets a preset search or the initial default search always display its full requested period even with few or zero items in it. |
| 2.8 | 2026-08-31 | Youngho Kim | FR-2 corrected: v2.7's union with the item extent is dropped — `dataRange`, when provided, now IS the extent, unconditionally. The union broke TC-6/TC-7/TC-8 (items rendered compressed into an unusable sliver, unclickable) against `tools/mock-sunapi-server/`'s always-static fixture, whose fixed historical dates sit months away from any real test run's "now" — unioning a "now"-anchored requested range with that fixture's own unrelated dates produced a combined extent spanning from the fixture's dates to "now". Found live via Playwright; also fixed the fixture itself (see MEMORY.md) so it stays realistic against this FR-2 behavior going forward. |
| 2.9 | 2026-09-01 | Youngho Kim | Three fixes reported directly by the user comparing the rendered timeline against a real device: (1) NFR-5, the Normal row's height differed visibly from every other row — `src/shared/css/table.css`'s own unrelated bare `.normal` rule (reused as-is on the `src/shared-v2/` page) collided with this component's own `normal` color class; every color class is now `evt-`-prefixed. (2) FR-1, detail row labels didn't line up with the overview row's "ALL EVENTS" label, offset by the overview-only collapse button's own width — detail rows now reserve a matching invisible spacer. (3) FR-3, the overview row's collapse button previously only hid its item markers (leaving an empty-looking, still full-height track behind, with the highlight rectangle deliberately left visible per v2.3-v2.8's own design) — reversed: it now hides the entire track (items, highlight, and edge-handles together), actually folding the row down to its header. |
| 2.10 | 2026-09-01 | Youngho Kim | Requested directly by the user, right after v2.9: `.event-timeline-row`/`.event-timeline-row-track`/`.event-timeline-overview-track` all explicitly set `height: 20px` (previously an un-set/auto row height, a 30px detail track, and a 25px overview track respectively) — every row (overview and detail alike) is now the same fixed height. `src/shared/css/table.css`'s own `.normal` rule (the v2.9/NFR-5 collision source) also had its `height: 40px` declaration removed outright, not just made unreachable by the `evt-` rename — its `border` declaration is untouched, since that part of the rule isn't implicated in the collision. |
| 2.11 | 2026-09-01 | Youngho Kim | New FR-15: this component now also owns the "Overlapped Id" select, in the toolbar immediately left of the 1H/6H/1D/1W/1M/1Y preset buttons — the same single-canonical-control move v2.0 already did for Selected Time, replacing `playback.ts`'s/`playbackCalendar.ts`'s own previously-separate `#overlapped_id_area`/`#calendar_overlapped_id_area` DOM-building. Requested directly by the user. |
| 2.12 | 2026-09-01 | Youngho Kim | New FR-16: this component now also owns the Calendar/SUNAPI flow's "Rule" select, immediately left of Overlapped Id — same move as FR-15, requested again after an earlier attempt that only relocated the static HTML markup regressed on the very next remount (see FR-16's own body). `playbackCalendar.ts` mounts an empty-rows/items "shell" instance of this component (`ensureEventTimelineShell()`) so Rule is interactive before the first search of a panel-visible session, unlike Overlapped Id which stays absent until real data exists. |
| 2.13 | 2026-09-01 | Youngho Kim | FR-9: the current-time marker's overview ("ALL EVENTS") portion is now a separate element (`customTimeOverviewEl`, inside the overview row's own `.event-timeline-overview-track`) positioned on the overview's own `dataStart`/`dataEnd` basis, instead of one element spanning both rows via a single `left` computed only from the detail rows' `windowStart`/`windowEnd`. Since v2.2, that single `left` put the overview copy at the wrong position once zoomed in, because the overview row's own items are always laid out on the full data extent (same basis `renderOverviewHighlight()` uses), not the current zoom window. The detail-rows marker (`#event_timeline_custom_time`) and its drag hit-target (`#event_timeline_custom_time_hit`, FR-14) are unchanged in behavior, just now appended into `.event-timeline-rows` directly rather than `.event-timeline-rows-wrapper`. Reported directly by the user. |
| 2.14 | 2026-09-01 | Youngho Kim | FR-8: `onDoubleClick` now also receives the double-clicked `item` when one was hit, and fixes a real ratio-conversion bug in the pixel→time math it already had — the header-column width wasn't subtracted from the double-click listener's own element before computing the click ratio, unlike every other such conversion in this file, so `time` was always shifted later than the actual clicked position. Reported directly by the user: double-clicking inside a 4-minute item during active playback seeked ~3 minutes past that item's own end instead of into it, because `playback.ts`'s `onSelect` (which would normally set `startTime`/`endTime` to the item's real range) also silently no-ops while `PLAYING`. See `docs/window-ui/SRS.md`'s corresponding entry for the caller-side fix. |
| 2.15 | 2026-09-01 | Youngho Kim | Two changes requested directly by the user: (1) FR-10 (per-row Hide) is removed outright — no row (overview or detail) has its own Hide/Show button any more. (2) FR-3's overview-row collapse button is retargeted: clicking it no longer folds the overview ("ALL EVENTS") row's own track (that stays visible either way) — it now collapses/expands the detail-rows list (`.event-timeline-rows`, every per-Rule row) instead. `.event-timeline-overview-collapsed`/`.event-timeline-hide-btn`/`.event-timeline-row-hidden` are all removed from event-timeline.css; `.event-timeline-rows-collapsed` (applied to `.event-timeline-rows` itself) replaces the former. |
| 2.16 | 2026-09-02 | Youngho Kim | FR-3: fixed the diamond point-marker's horizontal centering. `.event-timeline-item-point` already centered the 10px box vertically (`top: 50%; margin-top: -5px;`) but had no `margin-left: -5px;` counterpart, so `left` (set to the item's exact time) landed on the box's left edge rather than its center — every point marker (zero-duration event, `end` absent or `<= start`) rendered 5px right of its true time. Bar items were unaffected. Reported directly by the user. |
| 2.17 | 2026-09-02 | Youngho Kim | FR-14: hovering (or actively dragging) `#event_timeline_custom_time_hit` now shows a small red pill above the marker with a left-right arrow icon, requested directly by the user as a clearer hover cue that the current-time marker can be dragged left/right — `cursor: ew-resize` on its own wasn't an obvious enough affordance for a thin 2px line. Pure CSS (`::before` pseudo-element on the existing hit-target, opacity toggled by `:hover`/`:active`), no DOM/JS change. An inline-SVG icon is used instead of a Unicode arrow glyph (e.g. U+2194) — the glyph rendered as an illegible dash at the pill's small size in the page's default UI font. |
| 2.18 | 2026-09-10 | Youngho Kim | FR-9 rewritten: reported directly by the user — during playback, once the current-time marker reached the right edge of the visible zoom window it stayed visually pinned there instead of the window following it, because `renderCustomTime()`'s `visible` flag was computed from the *already-clamped* ratio (always `true`), never actually implementing this doc's own previously-specified hide-at-edge behavior. Rather than restoring hide-at-edge, the user asked for auto-follow instead: `setCustomTime(date)` now, when `date` lands outside `windowStart`/`windowEnd`, pages the window (same width, shifted by whole multiples of that width via `setWindow()`, so it still gets `setWindow()`'s own clamping to the full data extent for free) so the marker stays in view — applied symmetrically for forward playback (right edge) and rewind/seek (left edge), and unconditionally even if the user had manually panned/zoomed elsewhere (no "follow" toggle). The `visible`-before-clamp computation bug is fixed regardless, matching the overview row's own already-correct `overviewVisible` pattern, so a marker actually outside the *data* extent (not just the current window) still hides rather than pinning. See `DESIGN.md` v2.15. |
| 2.19 | 2026-12-16 | Youngho Kim | New FR-17 (compact presentation), part of `docs/window-ui/SRS.md` FR-7.9: the playhead carries a time label; the first/last axis labels stay inside the track; Selected Time is a range chip at the start of the toolbar with the end fields shown only while Has End Time is checked; Overlapped Id is hidden (still rendered) when there is only one id. Requested directly by the user. |
| 2.20 | 2026-12-16 | Youngho Kim | FR-17.5: Selected Time's start/end times are `HH:mm:ss` text inputs instead of `<input type="time">`, which rendered in the browser's locale ("오후 19시34분38초") unlike every other time on the page. Part of `docs/window-ui/SRS.md` FR-7.9 v2.95; requested directly by the user. |
| 2.21 | 2026-12-16 | Youngho Kim | New FR-18: `setData()` replaces rows/items/extent/Overlapped Ids in a mounted timeline, so `playback.ts` no longer destroys and re-mounts it on every search; FR-12 amended. Part of `docs/window-ui/SRS.md` FR-7.6 v2.96; requested directly by the user. |
| 2.22 | 2026-12-16 | Youngho Kim | New FR-19: the toolbar's presets and zoom controls are two labelled groups ("Last" / "Zoom"), and Reset becomes "Fit" inside the Zoom group. Behavior unchanged. Part of `docs/window-ui/SRS.md` FR-7.9 v2.97 (layout step 1); requested directly by the user. |
| 2.23 | 2026-12-17 | Youngho Kim | New FR-20: the axis picks its interval count from the track width, and the compact layout follows the widget's own width (container query) instead of the viewport. Needed once `docs/window-ui/SRS.md` FR-2.9 (v2.99) placed the widget in a narrow column on a wide screen. |
| 2.24 | 2026-12-22 | Youngho Kim | New FR-21: item lookup is rebuilt by `setData()` (it was filled once at mount, so after an in-place update a click resolved against the first search's items), and a click picks the item by the time under the pointer instead of the bar drawn on top. Reported via `docs/window-ui/SRS.md` v3.02. |
| 2.25 | 2026-12-22 | Youngho Kim | New FR-22: the toolbar fits one row at the widget's usual width and the overview strip reads as a day minimap. Step 1 of the timeline redesign (proposal "D", `docs/window-ui/SRS.md` FR-7.9.8 v3.05), approved directly by the user. |
| 2.26 | 2026-12-22 | Youngho Kim | New FR-23: detail rows carry a sublabel (event type · item count) and items a hover card that replaces the native tooltip (`aria-label` keeps the text); the label column's width is measured instead of assumed (the playhead was drawn too far right on narrow hosts) and is 120 px there; a press on the playhead's hit area that does not move clicks what is under it. Step 2 of the timeline redesign (`docs/window-ui/SRS.md` FR-7.9.9 v3.06). |
| 2.27 | 2026-12-22 | Youngho Kim | New FR-24: an opt-in event list beside the rows (`eventList`; the items of rows not marked `listed: false` that fall in the zoom window) and previous/next event buttons under the row labels. Collapsed behind an "Events" toggle on hosts at most 900 px wide. Step 3 of the timeline redesign (`docs/window-ui/SRS.md` FR-7.9.10 v3.07). |
| 2.28 | 2026-12-22 | Youngho Kim | FR-23.5: the hover card goes above the item when it would run past the widget's bottom (the last row's items, cut off by the host). Found checking a real camera's single Rule12 row. |
| 2.29 | 2026-12-23 | Youngho Kim | New FR-25: the layout of the approved design (proposal D, timeline redesign step 4 part A). The overview becomes its own row above the list and the rows, with tick labels and a label column as wide as the list; the list is 300 px with time-of-day entries and the window's range in its header; lanes are 36 px with 18 px bars, a colour dot and gridlines; the playhead label sits above the lanes. New `formatClock` option. Requested by the user after comparing the shipped widget with the design. |
| 2.30 | 2026-12-23 | Youngho Kim | New FR-26: the toolbar of the approved design (timeline redesign step 4 part B). One row: start date and a "Selected time" chip, Rule, Overlapped Id; previous/next event with the list toggle (moved from under the row labels, FR-24.3), the presets and the zoom group. The end time moved into a popover opened from the chip (FR-11's fields and ids unchanged). Captions off-screen at every width; the zoom readout also off-screen at most 900 px. |
| 2.31 | 2026-12-23 | Youngho Kim | Checked against the approved design on a real camera: FR-24.6 (new) list entries never overflow the list (it drew a horizontal scrollbar); FR-25.8 (new) the overview collapse button is 18 px; FR-26.4 the compact toolbar applies up to 1000 px (was 900), so it keeps one row at about 940 px. |
| 2.32 | 2026-12-23 | Youngho Kim | New FR-27: the approved design's look, matched on a real camera (TNM-C2712TDR, widget ~850 px) after the user found the page still differed: round axis/overview ticks labelled by step unit (new `formatAxisLabel`, `utcOffsetMinutes`), the playhead label shows the time of day within a day, solid lane bars in the event kind's colour, a 28 px overview strip (translucent recordings, 2 px event ticks, orange window), orange playhead/selection, icon zoom buttons, the list shown down to 640 px (240 px up to 1000 px), the "Selected time" caption down to 820 px. Supersedes FR-24.4's 900 px collapse width. |
| 2.33 | 2026-12-24 | Youngho Kim | New FR-28: a double-click on an event-list entry fires `onDoubleClick(item.start, item)`, as a double-click on that item's bar does, so the page plays that event. Requested directly by the user. |

## Interface

```ts
export interface EventTimelineRow {
  id: string;
  label: string;
  colorClass?: string;   // detail rows only -- one of the --evt-<class>-* keys
  overview?: boolean;    // exactly one row should set this: the "ALL EVENTS" strip
}

export interface EventTimelineItem {
  id: string;
  rowId: string;
  start: Date;
  end?: Date;            // absent/<=start -> rendered as a point marker, not a bar
  label: string;
  className: string;     // one of the --evt-<class>-* keys, or 'normal'
  raw?: unknown;         // passthrough, never read by this component
}

export interface MountEventTimelineOptions {
  containerId: string;
  rows: EventTimelineRow[];
  items: EventTimelineItem[];
  formatTick?: (date: Date) => string;
  formatDuration?: (ms: number) => string;
  onSelect?: (item: EventTimelineItem) => void;
  onDoubleClick?: (time: Date, item?: EventTimelineItem) => void; // v2.14: item set when a real item was double-clicked
  // v2.0 (FR-13): user-driven Selected Time edits -- never fired by
  // setSelectedTime() itself. endDate/endTime both null = open-ended.
  onSelectedTimeChange?: (startDate: string, startTime: string, endDate: string | null, endTime: string | null) => void;
  // v2.0 (FR-5): a preset button click, handing the caller [now-preset, now]
  // to re-fetch and re-mount with, instead of a local re-zoom.
  onRangePresetSelect?: (fromDate: Date, toDate: Date, label: string) => void;
  // v2.11 (FR-15): initial Overlapped Id options -- empty/omitted hides the
  // control. selectedOverlappedId picks which one starts selected (defaults
  // to the native highest-index-first default when omitted/not found).
  overlappedIds?: string[];
  selectedOverlappedId?: string;
}

export interface EventTimelineController {
  setCustomTime(date: Date): void;
  // v2.0 (FR-13): programmatic Selected Time update -- does not raise
  // onSelectedTimeChange.
  setSelectedTime(startDate: string, startTime: string, endDate: string | null, endTime: string | null): void;
  // v2.11 (FR-15): repopulates the Overlapped Id select ([] removes it) /
  // reads its current value ('null' when empty/not rendered).
  setOverlappedIds(ids: string[], selectedId?: string): void;
  getOverlappedId(): string | null;
  destroy(): void;
}

export function mountEventTimeline(config: MountEventTimelineOptions): EventTimelineController;
```

## Functional requirements

- **FR-1 (rows/layout)**: the row with `overview: true` renders first, as an "ALL EVENTS" strip
  whose collapse button (see FR-3) folds/unfolds every other row, rendered below it in `rows` array
  order as its own detail row. Both kinds share a two-column layout (a fixed-width label header,
  then a track). **As of v2.9**, every detail row's header also reserves an invisible spacer the
  same width as the overview row's own collapse button (`▾`), which only the overview row actually
  has — without it, only the overview row's label was pushed right by that leading button, so the
  row-title column didn't line up. Reported directly by the user.
- **FR-2 (data extent, v2.8)**: the full data extent (`dataStart`/`dataEnd`) is computed once at
  mount, and never changes for the lifetime of one mounted instance. When `dataRange` is provided, it
  **is** the extent, exactly (not unioned with the item extent — an earlier draft did union them
  "defensively", but a real server should never return an item outside the range it was queried for,
  so that union was meant to be a no-op; it instead broke badly against `tools/mock-sunapi-server/`'s
  always-static fixture, whose fixed historical dates are nowhere near any real test run's actual
  "now" — see MEMORY.md); when `dataRange` is omitted, the extent is purely item-derived, same as
  before. This is what lets a preset search (1H/6H/1D/1W/1M/1Y) or the initial default search always
  show its full requested period — even one with few or zero items in it — instead of collapsing to
  just wherever
  the actual data happens to fall. Requested directly by the user.
- **FR-3 (overview row)**: items are drawn on the overview row scaled to the *full data extent*
  (never zooms), one absolutely-positioned element per item — a bar for a real `start`/`end` span,
  a small rotated-square "diamond" marker for a point item (no `end`, or `end` <= `start`), its 10px
  box centered on the item's exact time both vertically and horizontally (`margin-top`/`margin-left:
  -5px` — see v2.16, a horizontal-centering bug fixed after being reported directly by the user). A
  draggable, edge-resizable highlight rectangle over this row shows the current zoom window,
  positioned on the same full-extent scale; dragging its body pans the zoom window, dragging either
  edge resizes it (zooms). **As of v2.3/v2.6**, the highlight rectangle and its two edge-handles are
  all `pointer-events: none` and the fill translucent — none of them are ever a real click target or
  fully hide the items underneath; panning, resizing, and clicking an item are all detected directly
  on the track itself (resize by proximity to the highlight's current edge, `RESIZE_EDGE_PX`, rather
  than a separate hit-testable handle element — v2.6). This row's own header button (the same
  `.event-timeline-collapse-btn` FR-1 describes) does **not** collapse this row's own track — as of
  **v2.15**, clicking it collapses/expands the detail rows below instead (see FR-10). The overview
  row's track (items, highlight, edge-handles) stays visible regardless of that button's state.
  (v2.3-v2.9 had this button fold the overview row's own track down to just its header instead —
  reversed directly by the user: clicking "ALL EVENTS"'s collapse button is meant to hide the
  detail rows it summarizes, not itself.)
- **FR-4 (detail rows)**: each non-overview row draws only the items whose `rowId` matches it,
  scaled to the *current zoom window* (so these rows visually zoom/pan together), styled per that
  row's `colorClass`. A bar wide enough (see NFR-2) shows an inline `"<label> <duration>"` text
  label; every item (labeled or not) carries a `title` attribute with the full label/duration/time
  range, for hover.
- **FR-5 (zoom)**: mouse wheel over the detail-rows/axis area **or the overview row's own track
  (v2.5)** zooms in/out centered on the cursor's time — both wire the same wheel handler
  (`wireWheelZoom()`) onto the same shared `windowStart`/`windowEnd`, so scrolling zooms identically
  regardless of which row the pointer happens to be over; the zoom in/out toolbar buttons zoom centered on the window's midpoint; a Reset button
  restores the window to the full data extent. All zooming is clamped so the window never exceeds
  the full data extent or shrinks below a minimum (5 seconds). Six preset buttons (1H/6H/1D/1W/1M/
  1Y): **as of v2.0**, if `onRangePresetSelect` is provided, a click computes `[now - preset, now]`
  (real wall-clock "now", not the data extent's own end) and hands those two `Date`s plus the
  preset's own label to that callback **instead of** re-zooming locally — the caller is expected to
  re-fetch for that range and re-mount with fresh data (the existing "always a fresh instance,
  caller destroys the old one first" pattern, FR-12). If `onRangePresetSelect` is omitted, a click
  falls back to the pre-v2.0 behavior: set the window to that fixed width ending at the data
  extent's own end, clamped like any other zoom.
- **FR-6 (pan)**: dragging anywhere in the detail-rows/axis area pans the current window (clamped to
  the data extent — panning cannot move the window's start before `dataStart` or its end after
  `dataEnd`).
- **FR-7 (selection)**: a plain click (no drag beyond a small movement threshold) on an item, in
  either the overview row or a detail row, invokes `onSelect(item)` with that exact `item` object
  and visually marks it selected (a dedicated CSS class); selecting one item deselects any
  previously-selected one.
- **FR-8 (double-click seek)**: a double-click anywhere in the detail-rows/axis area invokes
  `onDoubleClick(time, item)`, where `time` is the `Date` corresponding to the clicked pixel's
  position in the *current zoom window* — matching the previous `vis.Timeline`-based design's
  `doubleClick`/`properties.time` semantics, not necessarily an item's own `start`. **v2.14**:
  `item` (the same `EventTimelineItem` `onSelect` would receive) is additionally passed when the
  double-click landed on an actual item, so a caller wanting an exact seek onto that event can use
  `item.start`/`item.end` instead of the pixel-derived `time`. `time` itself is also now computed
  correctly for this specific caller — the ratio conversion previously used the double-click
  listener's own element (`rowsContainer`, which spans each row's `ROW_HEADER_WIDTH_PX` label
  column *and* its track) without subtracting that header width first, unlike every other
  pixel/ratio conversion in this file, systematically shifting every computed `time` later within
  the current zoom window by roughly (header width ÷ total width). Reported directly by the user:
  double-clicking well inside a 4-minute item's own bar seeked ~3 minutes past that item's end.
- **FR-9 (playhead)**: `setCustomTime(date)` positions a vertical marker line at `date`'s position
  in the current zoom window. `setCustomTime(null)` (v2.1) hides it outright. As of v2.18, when
  `date` is non-null and falls outside `windowStart`/`windowEnd`, the window auto-pages (shifts by
  whole multiples of its own current width via `setWindow()`) so the marker stays in view — applied
  the same way for both directions (forward playback past the right edge, or a rewind/seek past the
  left edge), and regardless of any manual pan/zoom the user had done, so the marker never idles
  pinned at an edge. If `date` still falls outside the window after that (only possible if it's
  outside the full data extent altogether, since paging always brings an in-extent `date` into
  view), the marker is hidden rather than clamped/redrawn at an edge. As of v2.2, the marker
  spans the overview row ("ALL EVENTS") as well as the detail rows, not the detail rows alone — but
  (v2.13) as two separately-positioned elements, not one: the detail-rows line uses the current zoom
  window (`windowStart`/`windowEnd`) as above, while the overview row's own copy uses the overview's
  own basis, the full data extent (`dataStart`/`dataEnd`, same as `renderOverviewHighlight()`) —
  each row's copy stays aligned with that row's own items, which use the same two different bases.
- **FR-10 (collapse all detail rows, v2.15)**: the overview ("ALL EVENTS") row's own
  `.event-timeline-collapse-btn` toggles the visibility of every detail row at once
  (`.event-timeline-rows`, the container holding all per-Rule rows) — not this button's own row's
  track (FR-3). `aria-expanded` on the button reflects the detail rows' current state; the button's
  glyph flips between `▾` (expanded) and `▸` (collapsed), same as before. Self-contained within the
  component (not exposed on `EventTimelineController` — nothing outside the component needs to drive
  this programmatically). **Replaces the previous per-row "Hide"/"Show" toggle button** (every row,
  overview and detail alike, had its own — carried over from the `vis.Timeline`-based design's
  `groupTemplate()` closure): removed outright per the user's explicit request, along with the
  `.event-timeline-hide-btn`/`.event-timeline-row-hidden` CSS it used.
- **FR-11 (resize-responsive)**: item/highlight/axis positions re-render whenever the mounted
  container's size changes (a `ResizeObserver`), not only on data/zoom/pan changes — the widget sits
  inside a resizable panel (`#right_panel`'s own `resize: horizontal`).
- **FR-12 (not idempotent by design)**: unlike `mountSwitch()`/`mountDisclosure()`/`mountCalendar()`,
  a second `mountEventTimeline()` call for the same container does **not** return/reuse a previous
  instance — it always builds a fresh one. The caller is responsible for calling a previous
  instance's `destroy()` first (see DESIGN.md for why).
  instance — it always builds a fresh one. The caller is responsible for calling a previous
  instance's `destroy()` first (see DESIGN.md for why). **v2.21**: still true of `mountEventTimeline()`
  itself, but a caller with new data for the same container now uses FR-18's `setData()` instead.
- **FR-13 (Selected Time, v2.0)**: the component renders its own "Selected Time" inputs in the
  toolbar area — Start date+time (`#selected_start_date`/`#selected_start_time`, always enabled) and
  End date+time (`#selected_end_date`/`#selected_end_time`) gated behind a "Has End Time" checkbox
  (`#selected_has_end_time`; unchecked disables and blanks the End inputs — open-ended). On mount,
  defaults to "now" with no end time. The component does **not** auto-populate Selected Time on its
  own `onSelect` (FR-7) firing — the caller's own `onSelect` handler is expected to resolve the
  clicked item's `start`/`end` against whatever device-specific time semantics apply (this component
  has no SUNAPI/GMT awareness — NFR-1) and then call `setSelectedTime()` itself with the result. A
  user directly editing any of the five Selected Time controls raises
  `onSelectedTimeChange` with the four current string values; `setSelectedTime()` itself never raises
  it (plain `.value =` assignment doesn't fire a native `change` event). These ids are unique per
  page (only one `#timeline` instance ever exists at a time).
- **FR-14 (draggable current-time marker, v2.1)**: when `onCustomTimeSeek` is provided, the marker
  becomes draggable — a separate, wider drag-hit element (`#event_timeline_custom_time_hit`,
  `.event-timeline-custom-time-hit`) is layered over the always-visible 2px line
  (`#event_timeline_custom_time`, `.event-timeline-custom-time`, FR-9), confined to the detail-rows'
  vertical extent only (not the overview row's, to avoid intercepting overview item clicks — see
  DESIGN.md). Dragging moves both elements together purely visually; on release,
  `onCustomTimeSeek(date)` fires once with the dropped position's time (never fired continuously
  during the drag). The caller (`playback.ts`) is responsible for the actual seek and for updating
  its own current-time display (`#timestamp_date`/`#timestamp_time`, shared with 'live' mode's
  readout, in the Video Control panel — **not** `#seeking_date`/`#seeking_time`, an earlier, now-
  retired separate field pair unified into the same readout per the user's explicit request) — this
  component has no SUNAPI/GMT awareness (NFR-1) and does not duplicate that display itself.
  **v2.17**: hovering (or actively dragging) the drag-hit element also reveals a small pill above the
  marker showing a left-right arrow icon, purely as a discoverability affordance for the drag —
  `cursor: ew-resize` alone wasn't an obvious enough cue that the thin 2px line is draggable at all.
  CSS-only (`.event-timeline-custom-time-hit::before`), no new DOM/JS.

- **FR-15 (Overlapped Id, v2.11)**: the component renders its own "Overlapped Id" select in the
  toolbar, immediately to the left of the 1H/6H/1D/1W/1M/1Y preset buttons (`#overlapped_id`,
  wrapped in `.event-timeline-overlapped-id`, itself inside a `.event-timeline-toolbar-left` group
  with `.event-timeline-presets` so the two sit adjacent). Empty/omitted `overlappedIds` renders no
  control at all — matching the pre-move `#overlapped_id_area`/`#calendar_overlapped_id_area` DOM-
  building's own "absent until there's data" behavior — rather than an empty, disabled `<select>`.
  Options render highest-index-first (`ids[ids.length - 1]` first), so the select's native default
  (its first `<option>`) matches the pre-move select boxes' own default exactly.
  `selectedOverlappedId`/`setOverlappedIds()`'s own `selectedId` argument pick a different starting
  selection (falling back to the native default when omitted or not present in `ids`) — needed by
  callers that remount without a fresh Overlapped Id fetch (e.g. `playbackCalendar.ts`'s Rule-change
  re-search) and want the redrawn select to keep showing whichever value the last query actually
  used, not silently snap back to the list's own default. Like Selected Time (FR-13), this control
  is wiped back to empty on every remount unless the caller re-supplies `overlappedIds` itself — this
  component has no memory across its own `destroy()`/`mountEventTimeline()` cycle by design (see
  DESIGN.md). Requested directly by the user (moved out of `#playback_control`/
  `#playback_control_calendar`, where it lived as two separate, near-identical DOM-building code
  paths, into this shared component instead).

- **FR-16 (Rule, v2.12)**: the component also renders a "Rule" select in the toolbar, immediately to
  the left of Overlapped Id (`#event_rules_type`, wrapped in `.event-timeline-rule-type`, same
  `.event-timeline-toolbar-left` group). Same "absent until there's data" behavior as Overlapped Id
  (empty/omitted `ruleTypes` renders no control), but Calendar/SUNAPI-flow-only — the manual flow
  (`playback.ts`) never passes `ruleTypes`, so its own timeline never shows this control. Unlike
  Overlapped Id (read passively via `getOverlappedId()`), selecting a Rule fires `onRuleTypeChange`
  since a Rule change is itself expected to trigger a fresh Timeline query, not just be read back
  later. `{ value, label }` options (not a plain string list like `overlappedIds`) since the select's
  value (the Timeline query's `Type` param, e.g. `Rule2`) and its display label (the device's
  configured `RuleName`) differ. `selectedRuleType`/`setRuleTypes()`'s own `selectedValue` argument
  mirror `selectedOverlappedId`/`setOverlappedIds()` exactly.

  Moved directly per the user's request, after an earlier attempt that only relocated the static
  HTML markup regressed: this component tears down and rebuilds its whole toolbar on every
  `mountEventTimeline()` call, so a plain DOM move without also wiring the value through this
  component's own mount options/controller (the way Overlapped Id already was) got wiped on the
  very next remount (any day/preset click). Unlike Overlapped Id, Rule data
  (`getDynamicRules()`) is meaningful and expected to be interactive *before* the first search of a
  panel-visible session — `playbackCalendar.ts` handles this by mounting an empty-rows/items "shell"
  instance of this component as soon as Rule data is ready (`ensureEventTimelineShell()`), which a
  real search later destroys and replaces via `updateTimeline()` exactly like any other remount
  (`ruleTypes`/`selectedRuleType` thread through that remount the same way `overlappedIds`/
  `selectedOverlappedId` already do).

- **FR-17 (compact presentation, v2.19)**:
  1. **Playhead label.** The marker line (`#event_timeline_custom_time`) contains
     `#event_timeline_custom_time_label`, showing `formatTick(date)`; it sits right of the line, and
     left of it once the marker is past 75% of the track.
  2. **Axis end labels.** The first tick is left-aligned to its position and the last right-aligned
     (`.event-timeline-axis-tick-first`/`-last`), so neither is clipped at the track edges.
  3. **Selected Time chip.** FR-13's controls form one pill (`.event-timeline-selected-time`) at the
     start of `.event-timeline-toolbar-left`, not a row of their own. The end date/time sit in
     `.event-timeline-selected-end` (with a → separator), hidden unless Has End Time is checked (still
     disabled/enabled as before). Ids are unchanged.
  4. **Single Overlapped Id.** With exactly one id the FR-15 select is still rendered (so
     `getOverlappedId()` and `#overlapped_id` keep working) but `.event-timeline-overlapped-id` is
     `hidden`; two or more show it.
  5. **24-hour time text (v2.20).** `#selected_start_time`/`#selected_end_time` are
     `<input type="text">` (`.event-timeline-time-input`, placeholder/`aria-label` naming `HH:mm:ss,
     24-hour`), not `type="time"`: the native control renders in the browser's locale (a Korean UI
     shows "오후 19시34분38초"), which disagreed with the axis, playhead and position readout. A typed
     `H:m`, `HH:mm` or `HH:mm:ss` is normalized to `HH:mm:ss` on `change` (`normalizeTimeText()`,
     exported) before `onSelectedTimeChange` fires; anything else reverts to the value it had on focus
     and fires nothing. `.value`, `setSelectedTime()` and `onSelectedTimeChange` keep the same
     `HH:mm:ss` contract. The date fields stay `type="date"` (their picker is useful and their format
     already matched).

- **FR-18 (update in place, v2.21)**: `setData({ rows, items, dataRange?, overlappedIds?,
  selectedOverlappedId? })` replaces those in a mounted timeline without `destroy()`/mount:
  1. The row elements are rebuilt; the toolbar, `rowsContainer` with its zoom/pan/double-click
     wiring, the playhead line and its drag hit area, and the `ResizeObserver` stay.
  2. The zoom window is kept when the new extent (FR-2) equals the old one, and reset to the full
     extent otherwise. The detail rows' collapsed state (FR-10), Selected Time (FR-13), the Rule select
     (FR-16, see `setRuleTypes()`) and the playhead position (FR-9) are kept.
  3. Overlapped Id (FR-15) is re-rendered from the new `overlappedIds`/`selectedOverlappedId`.
  4. Item selection (FR-7's highlight) is cleared — the selected elements no longer exist.
  5. Callbacks are those given at mount; a caller needing different callbacks mounts anew.

- **FR-19 (search vs. zoom groups, v2.22)**: the toolbar separates controls that change *what is
  searched* from controls that only change *what is shown*:
  1. **"Last" group** (`.event-timeline-presets`, `role="group"`): a "Last" caption, then 1H/6H/1D/1W/
     1M/1Y. With `onRangePresetSelect` they start a search for `[now − preset, now]` (FR-5, unchanged):
     `aria-label` "Search the last", titles "Search the last 1 day, ending now". Without it they zoom
     to the data's last N: "Show the last", "Show the last 1 day of the data". A left rule sets the
     group off from Rule/Overlapped Id.
  2. **"Zoom" group** (`.event-timeline-zoom-controls`, `role="group"`, `aria-label` "Zoom"): a "Zoom"
     caption, −, the `xN` readout, +, and **Fit** (`.event-timeline-reset-btn`, formerly "Reset" at the
     end of the presets) — zooms back to the whole extent, as Reset did. None of these sends anything.
  3. Captions are `aria-hidden`; the groups' `aria-label`s carry the meaning for assistive tech.

- **FR-20 (narrow hosts, v2.23)**: the widget works in a narrow column on a wide screen:
  1. The axis shows `min(5, floor(trackWidth / 110 px))` intervals (at least 1), so tick labels never
     overlap; first/last ticks stay aligned inward (v2.9). Recomputed on every render, including the
     `ResizeObserver`'s.
  2. The compact layout (84 px label column, narrower Rule/Overlapped Id selects) applies when the
     widget itself is at most 768 px wide (`.event-timeline` is an inline-size container), not when the
     viewport is. On a phone the widget is about as wide as the viewport, so it still applies there.

- **FR-21 (item picking, v2.24)**:
  1. `setData()` (FR-18) rebuilds the id → item lookup a click resolves through, with the rows.
     Before, it held the mount's items only: after an in-place update a click selected an item from
     the first search (wrong time) or nothing.
  2. A click (or double-click) on a detail row's track selects the row item whose `[start, end]`
     holds the time under the pointer -- the shortest if several do -- or else the nearest item
     within 4 px. Bars are at least 2 px wide, so short neighbours overlap, and the bar drawn on top
     used to win even when the pointer was over the other item's time. With nothing within 4 px the
     element-based result (FR-7) stands. The overview row is unchanged.

- **FR-22 (one-row toolbar and minimap, v2.25)**: step 1 of the timeline redesign the user approved
  (proposal "D": one-row toolbar, day minimap, event list; the list comes in a later step).
  1. At the widget's usual width (about 780 px: the left column under the video at a 1600 px
     viewport) the toolbar's four groups -- Selected Time, Rule (with Overlapped Id), the "Last"
     presets and the Zoom group -- sit on one row. Narrower, they wrap to at most two rows. Before
     this they wrapped to three rows at that width.
  2. The presets render as one joined strip. When the widget is at most 900 px wide, the
     "Selected Time:", "Rule:" and "Overlapped Id:" labels and the "Last"/"Zoom" captions move
     off-screen: they stay in the DOM and are still read by screen readers. The Rule and Overlapped
     Id selects and both date inputs carry an `aria-label` at every width. Wider, everything shows
     as before.
  3. The overview row is 30 px tall. The zoom window is a 2 px accent frame with a translucent fill
     and a grab bar drawn at each edge. Dragging, edge-resizing and clicking through to items are
     unchanged (FR-3, FR-7).
  4. No id, class or visible word changes, and no behavior changes.

- **FR-23 (row sublabels, hover card, label column, v2.26)**: step 2 of the timeline redesign.
  1. `EventTimelineRow.sublabel` (optional) renders as a second, muted line under a detail row's
     label; such rows are 32 px tall. The label element keeps its class and text, only wrapped.
     The row header's `title` holds both lines, for a label cut off by the column.
  2. `EventTimelineItem.detail` (optional) is the third line of a hover card shown while the pointer
     is over an item with no button pressed: the item's label (in its event color), its time range
     and duration (or a single time for a point item), then `detail`. A button press, the wheel,
     leaving the rows or `setData()` hides it. Items no longer set `title` (it showed a second,
     native tooltip); the same text is their `aria-label`.
  3. The label column's width is read from the axis row's spacer, not assumed to be 150 px. On
     hosts at most 768 px wide -- the usual width under the video -- CSS narrows the column, so the
     playhead, its drag and the double-click time were all offset by the difference. The narrow
     column is 120 px (was 84 px), room for a RuleName over its sublabel.
  4. A press on the playhead's drag hit area that moves less than 4 px is a click on what lies
     under it (FR-7/FR-21), not a zero-length seek. A fresh mount puts the playhead on the first
     item's start, so once the playhead was drawn in the right place its hit area covered that
     item.
  5. **(v2.28)** The card sits under the item unless it would run past the widget's bottom edge
     (the last row's items: the host, e.g. window-ui's `#playback_dock`, clips it); then it sits
     above the item when there is more room there. It carries `event-timeline-tooltip-above` while
     placed above.

- **FR-24 (event list, previous/next event, v2.27)**: step 3 of the timeline redesign.
  1. `MountEventTimelineOptions.eventList` (default off) adds a list to the left of the rows
     (`.event-timeline-list`, id `<containerId>_event_list`): a header with "Events" and a count,
     then one entry per item of a detail row that is not marked `EventTimelineRow.listed: false`,
     limited to items that overlap the zoom window, in start order. An entry shows a dot in the
     item's event color, its start time, its row's label and its duration. At most 300 entries are
     drawn; the rest are counted in a closing note. With nothing in the window it reads "No events
     in view". The list is as tall as the rows and scrolls on its own.
  2. Activating an entry selects its item as a click on its bar does (`onSelect`, then the
     selection mark, FR-7). An item outside the zoom window first pans the window, keeping its
     width, so the item starts a quarter of the way in. The entry of the selected item is marked
     (`aria-current`), whether it was picked in the list, on its bar, or on its copy in the
     overview row, and is kept in view inside the list.
  3. Previous/next event buttons (‹ ›) sit under the row labels with an "Events" toggle between
     them. They select the listed item that starts just before/after the selected item's start,
     else the playhead, else the window's start, as an entry would; each is disabled when there is
     no such item.
  4. On hosts at most 900 px wide the list is collapsed and the toggle opens it; wider, it shows by
     default and the toggle hides it. The toggle's `aria-expanded` follows what is on screen.
  5. Without `eventList`, nothing of this is built or shown; the toolbar is unchanged either way.
  6. (v2.31) Entries are never wider than the list: the list does not scroll sideways.

- **FR-25 (design layout, v2.29)**: step 4 of the timeline redesign, part A -- the layout of the
  approved design (proposal D). No id, class or behavior of FR-1..FR-24 changes.
  1. The overview row (`overview: true`) is rendered in its own `.event-timeline-overview` block
     between the toolbar and `.event-timeline-body`, spanning the widget's full width instead of
     sitting above the detail rows only. Its label column shows the row's `label` with its
     `sublabel` underneath (window-ui passes "Overview" / "Drag the window to zoom") after the
     collapse button. The column is as wide as the event list while the list shows, else as the
     detail rows' label column, so the overview track lines up with one or the other.
  2. Tick labels (`.event-timeline-overview-tick`) sit under the overview track over the whole
     extent, at most five, formatted with `formatClock` when the extent is at most a day and with
     `formatTick` otherwise.
  3. New option `formatClock(date)` (time of day, default the browser's local `HH:mm:ss`). The
     event list's entries show their start with it (the full `formatTick` text is the entry's
     tooltip), and the list header shows the zoom window's range with it, right-aligned after the
     count, updated on every render.
  4. The list is 300 px wide (200 px when opened on a host at most 900 px wide), separated from the
     rows by a rule; entries are 30 px tall. The body sits under a full-width rule. While the list
     shows, the body is at least 200 px tall so the list shows several entries even with one lane.
  5. Detail rows are 36 px tall with 18 px bars. Each label starts with a dot in the row's
     `colorClass` color; the label text itself uses the normal text color. Vertical gridlines
     (`.event-timeline-grid-line`) run across the lanes at each axis tick.
  6. The playhead's time label is centred above the lanes (the rows area has room above for it)
     instead of beside the line inside the first lane; near the right end it ends at the line.
  7. Hover cards (FR-23) are delegated from the widget's root, so overview items keep theirs.
  8. (v2.31) The overview row's collapse button is 18 px wide with a 12 px glyph, as in the design.

- **FR-26 (design toolbar, v2.30)**: step 4 of the timeline redesign, part B -- the toolbar of the
  approved design. Ids and the Selected Time contract (FR-11, `onSelectedTimeChange`,
  `setSelectedTime()`) are unchanged.
  1. The toolbar is two groups on one row: `.event-timeline-toolbar-left` (Selected Time, Rule,
     Overlapped Id) and `.event-timeline-toolbar-right`, pushed to the right end (previous/next
     event with the list toggle when `eventList` is set, the presets, the zoom group). This
     supersedes FR-24.3's placement under the row labels; the axis row's label cell is empty again.
  2. Selected Time is the start date field followed by a chip (`.event-timeline-selected-chip`):
     the caption "Selected time", the start time and an end button (`.event-timeline-end-toggle`).
     The button reads "+ End" with no end time and "→ HH:mm:ss" (the end time) with one, and opens
     a popover (`.event-timeline-end-popover`, `role="dialog"`) holding Has End Time and the end
     date/time (FR-11's `#selected_has_end_time`/`#selected_end_date`/`#selected_end_time`). The
     popover closes on the button, on Escape, and on a press outside Selected Time;
     `aria-expanded` follows it. `setSelectedTime()` and edits update the button's text.
  3. The list toggle is an icon button (☰, accessible name "Event list").
  4. The group captions ("Last", "Zoom") and the Rule/Overlapped Id captions are off-screen at every
     width (still in the DOM text; every control keeps its own accessible name). At most 1000 px
     wide (900 px before v2.31) the "Selected time" caption and the zoom readout are off-screen too
     and the preset segments and group gaps tighten, so the toolbar keeps one row at the usual
     width under the video (~780 px) and at about 940 px.

- **FR-27 (design match, v2.32)**: the approved design's look, checked on a real camera.
  1. Axis and overview ticks sit on round times: the smallest step from 1 s, 2 s, 5 s ... 30 min,
     1 h, 2 h, 3 h, 6 h, 12 h, 1 d ... that keeps at most one tick per 80 px (axis, at most 10) or
     100 px (overview, at most 6), aligned to the display zone (`utcOffsetMinutes`, default the
     browser's). They are labelled by `formatAxisLabel(date, unit)`: `second` (`HH:mm:ss`) for steps
     under a minute, `day` (`MM-DD`) for steps of a day or more and for midnight ticks of a window
     longer than a day, else `minute` (`HH:mm`). A day's midnight at its end reads `24:00` (a search
     day ending at 23:59:59 still gets it). Gridlines follow the ticks.
  2. The playhead label shows `formatClock` while the window is at most a day, else `formatTick`.
  3. Detail-row bars are solid in the row's kind colour (Normal as a 55 % mix), 3 px wide when the
     item has no end; a selected item has a 2 px orange (`#f37321`) outline 2 px out.
  4. The overview strip is 28 px with Normal items as a 32 % band over its full height and other
     items as 2 px × 10 px ticks at the bottom; the window is a 2 px orange border over an 18 %
     orange fill. The overview carries no playhead copy.
  5. The playhead and its label are orange with dark text; the selected list entry is tinted
     orange with an orange time.
  6. Zoom out/in and Fit are icon buttons (accessible names "Zoom out", "Zoom in", "Fit to
     recordings"; Fit keeps the text "Fit" off-screen).
  7. The event list shows by default down to a 640 px host (240 px wide up to 1000 px, 300 px
     above) and starts collapsed below; this supersedes FR-24.4's 900 px. The "Selected time"
     caption shows down to an 820 px host.

- **FR-28 (play from the event list, v2.33)**: requested directly by the user.
  1. A double-click on an event-list entry (FR-24) fires `onDoubleClick(item.start, item)` with that
     entry's item -- the same call a double-click on the item's bar makes, so the caller plays from
     the event's start (`docs/window-ui/SRS.md` FR-7.6).
  2. A single click keeps FR-24's behavior: it selects the item (and fires `onSelect`) and nothing
     else. A double-click's first click therefore selects the entry before the double-click fires.
  3. Nothing happens when `onDoubleClick` is not configured, or on the "more"/"No events in view"
     notes.

## Non-functional requirements

- **NFR-1 (no SUNAPI/network awareness)**: this component makes no network calls and imports
  nothing SUNAPI-related — `playback.ts` owns every `getTimeline()` call and feeds this component
  only plain `rows`/`items` data. **Still true as of v2.0**: `onRangePresetSelect` hands the caller
  plain `Date` math (`now`/`now - preset`), and Selected Time (FR-13) is plain
  `YYYY-MM-DD`/`HH:mm:ss` strings — neither involves this component making a request or
  interpreting GMT/camera-timezone semantics itself.
- **NFR-2 (no new dependency)**: vanilla DOM/TS only, no charting/timeline library — matching
  `calendar`/`switch`/`disclosure`. The inline item-duration label is shown only when the item's
  rendered pixel width is at least 46px; narrower items still carry the same text in a `title`
  attribute.
- **NFR-3 (not virtualized)**: item elements are rebuilt on every render (zoom/pan/resize) rather
  than incrementally diffed or virtualized — acceptable at the ~150-item realistic volume
  `MEMORY.md`'s prior investigation already established as this feature's benchmark; not validated
  at materially larger volumes.
- **NFR-4 (theme-aware, no new palette)**: all colors are `var(--...)` custom properties already
  defined by `window.css` (`--surface`, `--border-color`, `--accent`, etc.) plus the `--evt-<class>-
  border`/`-bg` tokens copied from `src/shared/css/timeline.css` — both already have light and dark
  values, so this component needs no palette of its own.
- **NFR-5 (namespaced color classes, v2.9)**: every per-`Type` color class (`playback.ts`'s
  `EVENT_COLOR_CLASSES`/`assignEventColorClass()`) is `evt-`-prefixed (`evt-normal`,
  `evt-motiondetection`, ...), never a bare word — `src/shared-v2/`'s `window.html` also loads
  `css/table.css` (reused as-is from `src/shared/`, per `docs/architecture.md`'s shared-asset
  convention), whose own unrelated `.normal { height: 40px; border: 1px solid red; }` rule
  (meant for the discovery result table) was silently applying to this component's own
  Normal-colored row label/items too, since both used the exact same bare `normal` class name —
  inflating just that one row's height far past every other row's. Reported directly by the user.
