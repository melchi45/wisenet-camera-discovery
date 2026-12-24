# DESIGN — Event Timeline Component

| | |
|---|---|
| Title | Event Timeline Component — Design Document |
| Abstract | The two-scale overview/detail-row model, click-vs-drag disambiguation, why this isn't idempotent, and known limitations. |
| Status | Draft |
| Author | Youngho Kim |
| Milestone | Unreleased (post v1.0.2) |
| Related docs | [PRD](PRD.md) · [MRD](MRD.md) · [SRS](SRS.md) · [TC](TC.md) |

## History

| Version | Date | Author | Description |
|---|---|---|---|
| 1.0 | 2026-08-31 | Youngho Kim | Initial DESIGN. |
| 2.0 | 2026-08-31 | Youngho Kim | Updated the file-changes list: `playback.ts`'s `onSelect` now wires `setSelectedTime()`/`onSelectedTimeChange` (Selected Time lives in this component, SRS.md FR-13) instead of an external Manual Start/End Time field sync; `onRangePresetSelect` is supplied per-caller (manual flow vs. Calendar flow) as `updateTimeline()`'s own parameter, keeping `playback.ts`->`playbackCalendar.ts` non-imports intact. Reported directly by the user. |
| 2.1 | 2026-08-31 | Youngho Kim | FR-14: the current-time marker becomes draggable (`onCustomTimeSeek`, seeks `#seeking_date`/`#seeking_time` + the player once on release) and is now hidden whenever playback isn't actually `PLAYING` (`videoControl.ts`'s `onstatechange()` clears it on `STOPPED`/`PAUSED`). `#seeking_date`/`#seeking_time` stay exactly where they already were (Video Control panel) — not duplicated into this component. |
| 2.2 | 2026-08-31 | Youngho Kim | Corrected the "Click vs. drag" section below and rewrote `wireOverviewDrag()` to match: the overview row's items (Normal-classed ones especially) were never actually reachable by a click — the previous text's claim that they "use the same item-click path as detail rows" did not match the shipped code, which only ever wired the highlight's own pan/resize-handle dragging. The opaque, `pointer-events: auto` highlight rectangle also sat on top of the items, hiding them at the (default) full-extent zoom where it spans the whole track. Fixed per SRS.md FR-3/FR-7 v2.3; reported directly by the user. |
| 2.3 | 2026-08-31 | Youngho Kim | FR-14's target field pair corrected: `#seeking_date`/`#seeking_time` retired, unified into `#timestamp_date`/`#timestamp_time` (shared with `'live'` mode) per the user's explicit request — see `docs/window-ui/SRS.md` v2.2. Drag-seek also now force-resets the player to forward speed, a mitigation for a reported reverse-playback symptom when dragging backward then resuming. |
| 2.4 | 2026-08-31 | Youngho Kim | Found while verifying v2.2: the draggable current-time marker (FR-14) also blocked overview-row item clicks, since its `pointer-events: auto` hit area spanned the same full height as its visual line (v2.2 above) and `playback.ts` starts it at the earliest item's own start — always that item's Normal bar in the overview row. Split into `customTimeEl` (always-visible line, unchanged, `pointer-events: none`, spans the full height) and a separate `customTimeHitEl` (the actual drag target, `.event-timeline-custom-time-hit`), appended only into the detail-rows wrapper so it can never sit over an overview item. See SRS.md FR-9/FR-14 v2.5. |
| 2.5 | 2026-08-31 | Youngho Kim | Found while re-verifying v2.2: the two edge-resize handles kept from v2.2 (`pointer-events: auto`, explicitly re-enabled) had the exact same problem as the highlight and the marker before their own fixes — at the default full-extent zoom they sit exactly on the data range's start/end pixel, occluding whichever item is there for the browser's real hit-testing (not just this component's own routing), confirmed by Playwright's actionability check correctly refusing to click an occluded element. Removed as real hit targets (`pointer-events: none`, purely visual); resize is now detected by proximity to the highlight's edge (`RESIZE_EDGE_PX`) inside the track's own single pointerdown/move/up flow instead of a separate element. See "Click vs. drag" below and SRS.md FR-3 v2.6. |
| 2.6 | 2026-09-01 | Youngho Kim | Three fixes reported directly by the user: color classes are now `evt-`-prefixed (`evt-normal`, `evt-motiondetection`, ...) so they can never collide with an unrelated bare-word global class — `src/shared/css/table.css`'s own `.normal` (reused as-is on the `src/shared-v2/` page) was leaking `height: 40px; border: 1px solid red;` into this component's Normal row; detail-row headers now reserve an invisible spacer matching the overview row's collapse-button width, so row-title labels actually line up in a column; and the overview row's collapse button now hides its entire track (items, highlight, edge-handles together), not just the item markers as v2.2-v2.5 left it — the empty-but-full-height leftover track read as broken, not as v2.3's deliberate "highlight stays available as a pan/zoom control" design. See SRS.md FR-1/FR-3/NFR-5 v2.9. |
| 2.7 | 2026-09-01 | Youngho Kim | Requested directly by the user right after v2.6: every row (overview and detail) is now a fixed `height: 20px` (`.event-timeline-row`/`.event-timeline-row-track`/`.event-timeline-overview-track`, previously auto/30px/25px respectively), and `src/shared/css/table.css`'s `.normal` rule had its `height: 40px` line deleted outright rather than just left unreachable by the v2.6 `evt-` rename. See SRS.md v2.10. |
| 2.8 | 2026-09-01 | Youngho Kim | Overlapped Id moves into this component's own toolbar (immediately left of the 1H/6H/1D/1W/1M/1Y preset buttons, `.event-timeline-toolbar-left` wrapping both) — requested directly by the user. Replaces `playback.ts`'s/`playbackCalendar.ts`'s own previously-separate `#overlapped_id_area`/`#calendar_overlapped_id_area` DOM-building with a single shared control (`setOverlappedIds()`/`getOverlappedId()`), the same single-canonical-control move v2.0 already did for Selected Time. See SRS.md FR-15 v2.11. |
| 2.9 | 2026-09-01 | Youngho Kim | Reported directly by the user: the current-time marker's overview ("ALL EVENTS") appearance used the wrong position once zoomed in, because v2.2's single `customTimeEl` spans both rows via one `left` computed only from the detail rows' `windowStart`/`windowEnd` basis, while the overview row's own items are always laid out on the full `dataStart`/`dataEnd` extent. Split into two elements: `customTimeEl` (unchanged id/behavior, now appended into `.event-timeline-rows` instead of the overview-spanning `.event-timeline-rows-wrapper`) and a new `customTimeOverviewEl`, appended into the overview row's own `.event-timeline-overview-track` and positioned on that track's own `dataStart`/`dataEnd` basis (same as `renderOverviewHighlight()`). `customTimeHitEl` (FR-14's drag target) is unaffected — already detail-rows-only since v2.4. See SRS.md FR-9 v2.13. |
| 2.10 | 2026-09-01 | Youngho Kim | `handleItemOrTrackActivation()`'s double-click ratio math (FR-8) computed the click's `time` from `rowsContainer.getBoundingClientRect()` without subtracting `ROW_HEADER_WIDTH_PX` first — every other pixel/ratio conversion in this file does (`renderCustomTime`, `wireCustomTimeDrag`), since `rowsContainer` spans each row's label column *and* its track, not just the track. Left uncorrected, this shifted every computed `time` later by roughly (header-width ÷ total-width) of the current zoom window's span. Reported directly by the user with a console trace: double-clicking well inside a 4-minute item seeked ~3 minutes past that item's own end. Fixed alongside a second change: `onDoubleClick` now also receives the double-clicked `EventTimelineItem` (when one was hit) as a second argument, so a caller can use that item's own exact `start`/`end` instead of relying on pixel math at all — `playback.ts` does exactly this (see `docs/window-ui/DESIGN.md`'s corresponding entry). See SRS.md FR-8 v2.14. |
| 2.11 | 2026-09-01 | Youngho Kim | Two changes requested directly by the user: the per-row "Hide"/"Show" button (every row, overview and detail) is removed outright (`hiddenRowIds`/`setRowHidden()`/`.event-timeline-hide-btn`/`.event-timeline-row-hidden` all deleted); and the overview row's own `.event-timeline-collapse-btn` click handler is retargeted from folding that row's own track (v2.6's `.event-timeline-overview-collapsed`) to instead toggling `.event-timeline-rows-collapsed` on `rowsContainer`, hiding/showing every detail row at once while "ALL EVENTS" itself stays visible either way. See SRS.md FR-3/FR-10 v2.15. |
| 2.12 | 2026-09-02 | Youngho Kim | Fixed a point-marker (zero-duration event, e.g. `StartTime == EndTime`) positioning bug in FR-3's diamond marker: `event-timeline.ts`'s `buildItemEl()` sets `left` to the item's exact time, and `.event-timeline-item-point` (event-timeline.css) already centers the 10px×10px box vertically (`top: 50%; margin-top: -5px;`) but was missing the equivalent `margin-left: -5px;` — so `left` landed on the box's left edge instead of its center, drawing every point marker's true position 5px right of the actual event time. Reported directly by the user, visible as ticks not lining up with their underlying data once zoomed in far enough for 5px to represent a noticeable time offset. Bar items (real `start`/`end` spans) were unaffected — their `left`/`width` are both computed from real edges, not a fixed centered box. |
| 2.13 | 2026-09-02 | Youngho Kim | FR-14: requested directly by the user — hovering (or dragging) `#event_timeline_custom_time_hit` reveals a small pill above the marker with a left-right arrow icon, since `cursor: ew-resize` alone wasn't an obvious enough cue that the thin 2px current-time line is draggable. Implemented as a `::before` pseudo-element on the existing hit-target element (`event-timeline.css` only, no `event-timeline.ts` change) so it inherits the hit-target's own `:hover`/`:active` states and its `left` positioning for free, rather than tracking the marker's position from a separate DOM node. The icon itself is an inline `data:image/svg+xml` background image rather than a Unicode arrow character (e.g. `\2194`) — verified visually via Playwright that the glyph renders as an illegible dash at the pill's 12px icon size in the page's default UI font, while the SVG renders crisp at any size. |
| 2.14 | 2026-09-03 | Youngho Kim | Part of the mobile-layout pass across `src/shared-v2/` (`docs/window-ui/DESIGN.md`'s "Mobile layout" section, v1.53) — CSS-only, `event-timeline.ts` unchanged. Added a `@media (max-width: 768px)` block narrowing `.event-timeline-row`/`.event-timeline-axis-row`'s `grid-template-columns` label column from `150px` to `84px`: `window.css`'s own new mobile breakpoint stacks `.event-timeline-slot` to full viewport width below 768px (previously side-by-side with the Calendar panel, `min-width: 380px`), and at phone width the unchanged 150px label column would otherwise eat close to half of that, leaving too little room for the track itself. Also shrinks `.event-timeline-rule-type select` (`max-width: 140px` → `96px`) and `.event-timeline-overlapped-id select` (`width: 56px` → `44px`) in the same block, for the same reason. Rule# label text still needs to stay legibly distinguishable, so the column is narrowed rather than removed. |
| 2.15 | 2026-09-10 | Youngho Kim | Reported directly by the user: during playback the current-time marker stayed visually pinned at the visible zoom window's right edge once the actual current time ran past it, since `renderCustomTime()`'s `visible` flag was derived from the already-`clamp()`-ed ratio (always `true`). Rather than restoring this doc's originally-specified hide-at-edge behavior, the user asked for the window itself to auto-follow: `setCustomTime()` now pages the window (same width, `setWindow()`-clamped) toward `date` whenever it falls outside `windowStart`/`windowEnd`, symmetrically for both directions and regardless of any manual pan/zoom in progress. See new "Auto-follow paging" section above and SRS.md FR-9 v2.18. |
| 2.16 | 2026-12-16 | Youngho Kim | SRS v2.19 FR-17: playhead label (a child of the marker line, so it follows it with no extra positioning code), first/last axis tick alignment classes, Selected Time moved into the toolbar as a chip with an end-field group toggled by `hidden`, Overlapped Id hidden for a single id. CSS in `event-timeline.css`. |
| 2.17 | 2026-12-16 | Youngho Kim | SRS v2.20 FR-17.5: `createTimeTextInput()` builds the two Selected Time time fields as text; the `change` handler normalizes with `normalizeTimeText()` or reverts to `dataset.lastValid` (captured on focus) without emitting. Chosen over `lang`/`step` tweaks because Chrome formats `type="time"` by browser locale, not the page's `lang`. |
| 2.18 | 2026-12-16 | Youngho Kim | SRS v2.21 FR-18: `setData()`. Row DOM building moved into `buildRows()` (mount + `setData()`), data/extent into `applyData()`; `clearRows()` drops row elements and the overview playhead. See "Not idempotent ..." → "v2.18: `setData()` after all" below. |
| 2.19 | 2026-12-16 | Youngho Kim | SRS v2.22 FR-19: `ZOOM_PRESETS` entries gain a `name` for the titles; the Reset button is built as before but appended to the zoom group as "Fit". Kept its classes (`event-timeline-preset-btn event-timeline-reset-btn`) for the button look; the active-preset highlight loop only iterates `presetButtons`, which never included it. |
| 2.20 | 2026-12-17 | Youngho Kim | SRS v2.23 FR-20: `renderAxis()` derives its interval count from the track width (`AXIS_MIN_INTERVAL_PX` = 110); `.event-timeline` gets `container-type: inline-size` and the ≤ 768 px rule becomes `@container`. Seen when window-ui FR-2.9 moved the widget into `#stage` (~370 px at 1280×720): five labels overlapped and the viewport query never fired. `container-type: inline-size` is safe on the root: it is block-level and its width never came from its content. |
| 2.21 | 2026-12-22 | Youngho Kim | SRS v2.24 FR-21: `itemsById` moves next to `itemsByRow` and is rebuilt by `applyData()`; `handleItemOrTrackActivation()` asks the new `pickItemAtPointer()` first (time at the pointer on the detail row's track, `ITEM_PICK_TOLERANCE_PX` = 4). |
| 2.22 | 2026-12-22 | Youngho Kim | SRS v2.25 FR-22: CSS plus four `aria-label`s. A second `@container (max-width: 900px)` moves the captions off-screen with the clip pattern rather than `display: none`, so screen readers still read them; the joined preset strip overlaps segments by 1 px (`margin-left: -1px`) and lifts the hovered/active segment with `z-index` so its border is not hidden. Measured: one row at a 1600 px viewport, two at 1280 px, one with captions at 2400 px. |
| 2.23 | 2026-12-22 | Youngho Kim | SRS v2.26 FR-23: `rowHeaderWidthPx()` (axis spacer width, falls back to `ROW_HEADER_WIDTH_PX`) replaces the constant in the double-click time, `wireCustomTimeDrag()` and `renderCustomTime()`. The bug dated from v2.20 (FR-20), when the ≤ 768 px rule became a container query and began to fire at the real column width. Fixing it moved the playhead onto the first item's start and exposed the 9 px hit area covering that item (TC-92a failed), hence the click-through on an unmoved press (`elementFromPoint` with the hit area's `pointer-events` briefly off, then `handleItemOrTrackActivation()`). The hover card is one element delegated from `rowsWrapper` (`pointermove` with `buttons === 0`), positioned under the item and clamped to the widget; content is built with `textContent`. |
| 2.24 | 2026-12-22 | Youngho Kim | SRS v2.27 FR-24: the rows and axis now sit in `.event-timeline-main` inside a flex `.event-timeline-body`, with `.event-timeline-list` as its first child (built always, shown only with the `event-timeline-has-list` root class). The list takes the rows' height through `contain: size` (with a 120 px floor), so a long list scrolls instead of growing the widget. `applyData()` builds `listedItems` (start-sorted); `renderEventList()` runs on every `render()` but rebuilds only when the in-window ids or the selection changed (a pan frame that keeps the same items costs one string compare). `selectedItemId` is set by `markSelected()`; an overview-row pick has the bare id, so the list also matches `<id>__group`. The selected entry is kept in view by setting `scrollTop`, not `scrollIntoView()`, which would also scroll the page. The prev/next buttons and toggle live in the axis row's spacer because TC-93 requires a one-row toolbar at the usual width. The open/closed state is two root classes (`-list-open`/`-list-closed`) so the 900 px container query decides the default and the toggle overrides it either way. |
| 2.25 | 2026-12-22 | Youngho Kim | SRS v2.28 FR-23.5: `showTooltip()` measures the card and flips it above the item when below would cross the widget's bottom and there is more room above. The widget's own box is the limit, the same as the existing horizontal clamp, because the host (`#playback_dock`, `overflow: auto`) clips at about that edge. |
| 2.26 | 2026-12-23 | Youngho Kim | SRS v2.29 FR-25: `buildRows()` appends the overview row to a new root-level `.event-timeline-overview` (between the toolbar and the body) instead of inserting it before `rowsContainer`; the row's track now sits in `.event-timeline-overview-track-col` with `.event-timeline-overview-axis` under it (`renderOverviewAxis()`). The overview label column width is the CSS variable `--event-timeline-overview-side`, set by `renderOverviewSide()` on every `render()` (and after the list toggle) to the list's measured width when it shows, else `rowHeaderWidthPx()` -- measured rather than written as CSS because whether the list shows depends on the container query and on the toggle together. The same function sets `event-timeline-list-shown`, which carries the body's 200 px minimum (a `.event-timeline-has-list` selector would also apply it while the list is collapsed: TC-99 caught the card no longer flipping). Gridlines are one absolutely placed `.event-timeline-grid` layer, first child of `rowsContainer` (so bars paint over it), redrawn by `renderAxis()` with the same tick count. The detail rows' invisible collapse-button spacer became the colour dot: alignment with the overview's button no longer matters once the overview has its own column. Hover listeners moved from `rowsWrapper` to the root because the overview row left it. |
| 2.27 | 2026-12-23 | Youngho Kim | SRS v2.30 FR-26: the toolbar is `toolbarLeft` + a new `toolbarRight` (`margin-left: auto`), replacing the old left-group/zoom-group `space-between` pair; the nav group is prepended to `toolbarRight` instead of the axis spacer. The end fields keep their elements and listeners and only move into `.event-timeline-end-popover`; `updateEndToggle()` (called from `updateEndFieldsEnabled()`, which `setSelectedTime()` already calls, and from the end inputs' change handlers) keeps the button text in step. Outside presses are caught by one capture-phase `pointerdown` listener on `document`, removed in `destroy()`. The readout is hidden with the same off-screen clip as the captions rather than `display: none`, so TC-85's `toHaveText` still reads it. Width budget at 780 px (measured): left 382 px + right 359 px + gaps < 764 px of content width. |
| 2.28 | 2026-12-23 | Youngho Kim | SRS v2.31: `.event-timeline-list-item` gets `box-sizing: border-box` and `margin: 0` (width 100% plus padding and the page's 1px button margin overflowed by 2–20 px) and `.event-timeline-list-scroll` `overflow-x: hidden`; the FR-26 compaction container query is `max-width: 1000px` with 6 px group gaps; `.event-timeline-overview-row .event-timeline-collapse-btn` is 18 px wide with a 12 px glyph. |
| 2.29 | 2026-12-23 | Youngho Kim | SRS v2.32 FR-27: `computeNiceTicks()` (step table `NICE_STEPS_MS`, zone-aligned via `utcOffsetMinutes`, `TICK_END_SLACK_MS` so 23:59:59 gets a `24:00` tick) replaces the even-split `renderAxis()`/`renderOverviewAxis()`; gridlines sit at the tick times. The playhead label uses `formatClock` within a day. Zoom buttons render inline SVG (`ZOOM_OUT_ICON`/`ZOOM_IN_ICON`/`FIT_ICON`). CSS: a closing FR-27 block sets the design palette (`--event-timeline-accent: #f37321`, kind colours), solid lane bars, the overview strip/ticks/orange window, the orange playhead and list selection; the list's collapse container query moves from 900 to 640 px with a 240 px list up to 1000 px; the caption's off-screen query moves to 820 px. |
| 2.30 | 2026-12-24 | Youngho Kim | SRS v2.33 FR-28: one delegated `dblclick` listener on `listScrollEl` resolves the entry through `listEntryItems` (refilled by `renderEventList()`) and calls `onDoubleClick(item.start, item)`. See "Double-click on a list entry". |

## Why a full custom widget, not a `vis.Timeline` reskin

See [MRD.md](MRD.md) for the full reasoning — in short, `vis.Timeline` has no overview/minimap
concept at all (confirmed by grepping the vendored build for `minimap`/`overview`: zero matches),
so the requested "ALL EVENTS" viewport-highlight strip can't be reached by restyling it. This
component replaces `vis.Timeline` for `src/shared-v2/`'s Playback timeline only — `src/shared/`'s
own untouched original still uses it, and so does `src/shared-v2/`'s unrelated Star Topology view
(`vis.Network`, a different part of the same vendored `vis` package).

## Two scales, one shared zoom-window state

The core design decision is that the overview row and the detail rows are drawn on **two different,
simultaneously-visible scales** against the same underlying `windowStart`/`windowEnd` state:

- The overview row's items are always scaled to the **full data extent**
  (`dataStart`/`dataEnd`, fixed for the component's lifetime) — it never zooms, so it always shows
  the whole fetched range at a glance.
- Every detail row's items are scaled to the **current zoom window** (`windowStart`/`windowEnd`) —
  these zoom and pan together as the window changes.
- The overview row additionally draws a highlight rectangle positioned by mapping
  `windowStart`/`windowEnd` onto its own full-extent scale — this rectangle *is* the zoom window,
  visualized, and is also the only pan/zoom control needed for it (drag the body to pan, drag either
  edge to resize/zoom) — no separate minimap-plus-scrollbar pair, no second widget instance.

This means the SRS's zoom/pan requirements (FR-5/FR-6) and the overview requirement (FR-3) are one
mechanism, not two: `setWindow(start, end)` is the single function every zoom/pan interaction (wheel,
buttons, presets, detail-row drag, overview-row drag, overview edge-handle drag) funnels through,
and every render (`render()`) re-draws both scales from that one pair of numbers plus the fixed
`dataStart`/`dataEnd`. `setWindow()` itself owns all the clamping (never wider than the full extent,
never narrower than `MIN_WINDOW_MS`, never outside `[dataStart, dataEnd]`), so every caller of it can
pass an out-of-range value without its own clamping logic. As of v2.15, `setCustomTime()` is also
one of these callers — when its `date` argument lands outside the current window, it computes a
paged `(start, end)` (same width, shifted by whole multiples of it) and hands that to `setWindow()`
rather than reimplementing extent-clamping itself. See "Auto-follow paging" below.

## Auto-follow paging (FR-9 v2.18)

`setCustomTime(date)` used to just position the marker at `date`'s ratio within the current window,
clamped to `[0, 1]` for the CSS `left` — which, combined with a `visible` flag computed from that
*same already-clamped* ratio (so it was always `true`), meant a `date` past the window's right edge
during playback rendered as a marker frozen at the edge rather than genuinely following. This was a
bug against this doc's own original spec (hide, don't clamp-and-pin), but simply fixing the bug
would only make the marker disappear once playback ran past the visible window — worse UX during
playback than a wrong-but-visible position. The user asked for the window to follow instead:

```
pageWidth = windowEnd - windowStart
if date > windowEnd:  pages = ceil((date - windowEnd) / pageWidth)
if date < windowStart: pages = -ceil((windowStart - date) / pageWidth)
setWindow(windowStart + pages*pageWidth, windowEnd + pages*pageWidth)
```

`pages` is usually ±1 for continuous playback (each frame's `date` only just crosses one edge), but
a large manual seek can jump several page-widths in one call — the `ceil` handles both the same way,
landing the new window on whichever page-aligned boundary (relative to the *previous* window, not an
absolute grid from `dataStart`) contains `date`. This applies unconditionally — even if the user had
manually panned/zoomed to a different part of the timeline while playback continued — per the user's
explicit choice (no "follow" toggle, no exemption for a manually-scrolled view) and symmetrically for
both directions (rewind/seek past the left edge pages backward the same way). The `visible`-before-
clamp bug is fixed independently of this (`rawRatio` computed before `clamp()`, matching the overview
row's own `overviewVisible` at line ~1176), so a `date` outside the *data* extent altogether (not
reachable by paging, since `setWindow()` clamps to `[dataStart, dataEnd]`) still hides the marker
rather than pinning it.

## Click vs. drag, without relying on native `click`

Distinguishing "select this item" from "start panning the row it's in" can't use the browser's
native `click` event alone — a real pan gesture starts with a `pointerdown` on (or over) an item just
as often as a plain click does. Instead, `pointerdown`/`pointermove`/`pointerup` are handled directly:
`pointerdown` only records the starting position; `pointermove` only starts actually panning once
the cumulative movement exceeds a small threshold (`DRAG_THRESHOLD_PX`, 4px); `pointerup` checks
whether that threshold was ever crossed — if not, it's treated as a click and dispatched to
`onSelect`/`onDoubleClick` based on what was under the *original* `pointerdown` target. This sidesteps
needing to `preventDefault()` a real `click` (which would also suppress `dblclick` detection) while
still getting deterministic click-vs-drag behavior regardless of how far the pointer briefly wobbled
during a fast click.

**Which item (v2.21, FR-21).** The element under the pointer is not a reliable answer: bars have a
2 px minimum width, so at a day-wide zoom several short items share a pixel and the last-drawn one
wins. `pickItemAtPointer()` converts the pointer's x on the detail row's track into a time and takes
the row item that holds it (shortest first), else the nearest within 4 px; only when nothing is that
close does the element found by `closest()`/`elementsFromPoint()` decide.

The overview row's own pan/resize dragging is implemented separately (`wireOverviewDrag()`), but
**as of v2.2/v2.6** it reuses the exact same drag-vs-click disambiguation described above, wired
directly onto the overview track (not the highlight rectangle or its edge-handles): a real drag
pans or resizes the window past `DRAG_THRESHOLD_PX`, and a plain click/release without one is
handed to `handleItemOrTrackActivation()`, the same function detail rows use. This only works
because the highlight rectangle AND its two edge-handles are all `pointer-events: none`
(event-timeline.css) — purely visual, never intercepting the pointer — leaving `event.target` at
`pointerdown` time resolved to whatever's actually underneath (an item, or the bare track).

**v2.6 correction**: an earlier version of this fix (v2.3) kept the two edge-handles as separate
`pointer-events: auto` elements, explicitly re-enabling hit-testing on them (overriding the
inherited `none` from their highlight parent) so they stayed directly draggable, with
`stopPropagation()` on their own `pointerdown` so a resize never also fired a click on whatever
item sat beneath the handle. This missed that at the *default* full-extent zoom the highlight spans
the entire track, so both handles sit exactly on the data range's own start/end pixel — directly on
top of whichever item starts/ends the data range (commonly the earliest Normal item), occluding it
for the *browser's own hit-testing*, not just this component's click routing. No amount of
forwarding logic inside the occluding element's own handlers fixes that (confirmed by Playwright's
actionability check, which correctly refuses to force a click through an occluding element — the
same thing a real mouse click resolves to the topmost element regardless of what that element's own
JS does with it). The handles are now purely visual; a resize is instead detected by *proximity* to
the highlight's current edge (`RESIZE_EDGE_PX`, 6px), computed from `windowStart`/`windowEnd`
directly inside the track's own pointerdown handler — no separate element ever sits on the pixel a
real item occupies.

## Double-click on a list entry (FR-28 v2.33)

The entries are rebuilt whenever the selection changes (`renderEventList()`'s key includes
`selectedItemId`), and a double-click's first click selects the entry. The second click therefore
lands on a *new* button, so a `dblclick` listener on each entry would not see the double-click
reliably. Instead one listener sits on `listScrollEl`, which lives for the whole mount, and resolves
`event.target.closest('.event-timeline-list-item')`'s `data-item-id` through `listEntryItems`, a map
`renderEventList()` refills with the entries it draws. The item passed on is the listed one (for an
overview pick, the detail row's `<id>__group` copy); callers only read its `start`/`end`.

## Not idempotent, unlike `calendar`/`switch`/`disclosure` — an explicit `destroy()` instead

Every other `src/component/*` widget either skips re-mounting entirely on a second call (`switch`/
`disclosure`'s `data-*-mounted` flag) or returns the *same* controller from a module-level cache
(`calendar`'s `WeakMap`). Neither fits here: `playback.ts` already clears and rebuilds `#timeline`'s
entire contents on every new Search Timeline run (`updateTimeline()` is called once per search, with
a genuinely different `rows`/`items` data set each time — not a re-render of the same underlying
data the way `calendar`'s month navigation is). A cached "same instance, new data" API would need its
own `setData()`-style method for no real benefit, since the caller already treats each search as a
fresh timeline. Instead, `mountEventTimeline()` always builds a new instance, and exposes `destroy()`
(disconnects the `ResizeObserver`, clears the container) for the caller to invoke on the *previous*
instance before mounting a new one — `updateTimeline()` does exactly this via `state.eventTimeline`.

**v2.18: `setData()` after all.** The "no real benefit" above turned out wrong in use: every Rule
change and every day/preset search tore down and rebuilt the toolbar, every row, every listener and
the `ResizeObserver`, and threw away the user's zoom and collapsed rows (a Rule change re-searches the
same range, so losing the zoom there was the visible cost). `mountEventTimeline()` still always builds
a new instance; `setData()` is the in-place path. What it keeps is what was cheap to keep:
`rowsContainer` carries all zoom/pan/double-click wiring and the playhead elements, so only the rows
inside it are rebuilt (`buildRows()` inserts detail rows before the playhead line, keeping it last in
paint order). Two details:

- `buildRows()` runs at mount before the `let`s for the playhead and the selection set are declared
  (still in their temporal dead zone), so it finds the playhead by DOM query, and the cleanup that does
  need those `let`s lives in a separate `clearRows()` that only `setData()` calls.
- The overview row's playhead is a child of the overview *track*, which `setData()` replaces, so
  `renderCustomTime()` now re-creates it whenever it is missing, not only together with the main line.

## Rule# rows and coloring are unchanged from the prior `vis.Timeline`-based design

The `rows`/`items` this component receives are still built exactly as the previous `stack: false` +
per-Rule# revision computed them (`docs/window-ui/SRS.md` FR-7.6 v1.15, `MEMORY.md`) — one `"All"`
row containing every item, plus a second copy of each non-Normal item under its own Rule#-named row,
colors assigned deterministically from the Rule# embedded in the type string. None of that logic
lives in this component; `playback.ts` still owns it and just reshapes its existing output into this
component's `EventTimelineRow[]`/`EventTimelineItem[]` shape.

## Known limitations (not pursued, see PRD.md's Non-Goals for the deliberate ones)

- No touch/pointer-gesture support beyond what the Pointer Events API gives for free (a mouse or a
  single-touch drag both work via `pointerdown`/`pointermove`/`pointerup`; multi-touch pinch-to-zoom
  is not implemented).
- No keyboard navigation *within* the timeline track itself (arrow-key pan, +/- zoom) — the toolbar's
  preset/zoom/reset/collapse buttons are real `<button>` elements and so are already keyboard-
  operable, but there is no keyboard equivalent for wheel-zoom or drag-pan on the track/overview row.
- Not validated at item volumes materially larger than the ~150-item realistic benchmark `MEMORY.md`
  already established for this feature — items are fully rebuilt (not diffed/virtualized) on every
  render, which is where a much larger data set would first show a performance cost.

## Components (Files)

- `src/component/event-timeline/event-timeline.ts` — `mountEventTimeline()`, types,
  `EventTimelineController`.
- `src/component/event-timeline/event-timeline.css` — layout, the `--evt-<class>-*` color tokens
  (copied from `src/shared/css/timeline.css`, not moved — that file stays untouched for the old
  page), toolbar/row/item/axis styling.
- `src/shared-v2/window.html` — `<link rel="stylesheet" href="css/event-timeline.css">` in place of
  the previous `css/timeline.css` link; `<div id="timeline">` itself is unchanged (still the mount
  container, still toggled via `.style.display` by `playback.ts`).
- `src/shared-v2/modules/playback.ts` — `updateTimeline()`'s one `mountEventTimeline()` call, with
  `onSelect`/`onDoubleClick` wired to player-seek logic and (as of v2.0) `setSelectedTime()`/
  `onSelectedTimeChange` wired to the player's `startTime`/`endTime` (`docs/window-ui/SRS.md`
  FR-7.6/FR-11) — Manual Start/End Time no longer lives outside this component at all.
  `onRangePresetSelect` (v2.0) is supplied differently per caller: `playback.ts`'s own manual-flow
  re-fetch, or `playbackCalendar.ts`'s Calendar-flow equivalent, passed in as `updateTimeline()`'s
  second parameter (kept one-directional — `playback.ts` never imports from `playbackCalendar.ts`).
  As of v2.8 (FR-15), `updateTimeline()` also takes `overlappedIds`/`selectedOverlappedId` parameters,
  threaded straight into the same `mountEventTimeline()` call's own options of the same name —
  `runManualTimelineSearch()` fetches the list itself (unchanged network sequence: Overlapped Id
  before Timeline, since it's a query param of the latter) and no longer builds any DOM for it
  directly.
  `ontimestamp()`'s `'playback'` case calls `state.eventTimeline.setCustomTime()` in place of the
  previous `visTimeline.setCustomTime()` — as of v2.1 (FR-14) gated on
  `readyState === PLAYING`, passing `null` otherwise. `onCustomTimeSeek` (v2.1) mirrors the existing
  `onDoubleClick` handler's GMT-aware branching/`readyState === PLAYING` guard, and additionally
  writes the new time straight into `#timestamp_date`/`#timestamp_time` (Video Control panel, shared
  with `'live'` mode's own readout as of v2.2 — see `updateTimestampReadout()`, not the now-retired
  `#seeking_date`/`#seeking_time`) instead of waiting for the player's own next `timestamp` event to
  report it. **v2.2**: also force-resets the player to forward speed (`playSpeed = '1'`) on every
  drag-seek, a mitigation for a reported reverse-playback symptom.
- `src/shared-v2/modules/playbackCalendar.ts` — `runOverlappedAndTimelineSearch()`'s Overlapped Id
  fetch now stores the raw list in a module-level `currentOverlappedIds` instead of building DOM;
  `runCalendarTimelineSearch()` (also the Rule-change/`#event_rules_type` handler, which does NOT
  re-fetch Overlapped Id) picks the query's `overlappedId` by preferring
  `state.eventTimeline?.getOverlappedId()` when it's still a member of `currentOverlappedIds` (a Rule
  change re-search: same list, so a user's manual pick is still valid) and falling back to
  `currentOverlappedIds`'s own default otherwise (a fresh day/preset search just replaced the list
  with a different day's) — this is `selectedOverlappedId`'s reason for existing at all: without
  passing it back into `updateTimeline()`, the widget's full remount (FR-12, every call) would
  silently reset a Rule-change re-search's select back to the new list's default instead of keeping
  whatever the query itself actually used.
- `src/shared-v2/modules/videoControl.ts` — `onstatechange()`'s `STOPPED`/`PAUSED` branches call
  `state.eventTimeline?.setCustomTime(null)` (v2.1, FR-14): once playback isn't `PLAYING`,
  `ontimestamp()` stops firing entirely, so nothing else would ever clear a marker left over from
  before the stop/pause.
- `src/shared-v2/modules/state.ts` — `eventTimeline: EventTimelineController | null` in place of the
  previous `visTimeline: any`.
- `scripts/build.js` — `buildSharedV2()` copies `event-timeline.css` into
  `dist/shared-v2-preview/css/` (same pattern `calendar.css`/`switch.css`/`disclosure.css` already
  use there) and into the shipped `dist/chrome-extension/`/`dist/nodejs/examples/public/` overwrite
  step alongside `calendar.css`. **Not** copied by `copySharedWebAssets()` (the real product's own
  asset copy) — `src/shared/` never references this component, matching `PRD.md`'s Non-Goals.
