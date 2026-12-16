# PRD — Textarea Search Component

| | |
|---|---|
| Title | Textarea Search Component — Product Requirements Document (PRD) |
| Abstract | Problem, goals, non-goals, users, and success criteria for `src/component/textarea-search/`'s `mountTextareaSearch()`. |
| Status | Implemented |
| Component | `src/component/textarea-search/` — used from `src/shared-v2/` (`window.html`/`modules/debugPanels.ts`) only |
| Author | Youngho Kim |
| Milestone | Unreleased (post v1.2.6) |
| Related docs | [MRD](MRD.md) · [SRS](SRS.md) · [DESIGN](DESIGN.md) · [TC](TC.md) · [../window-ui/](../window-ui/) |

## History

| Version | Date | Author | Description |
|---|---|---|---|
| 1.0 | 2026-09-16 | Youngho Kim | Initial PRD. |
| 1.1 | 2026-09-16 | Youngho Kim | Follow-up additions requested directly by the user: Escape-to-clear, a case-sensitive toggle (revises this doc's original "no case-sensitive option" Non-Goal), a match gutter showing every matching line at a glance (revises the original "no highlighting beyond the current match" Non-Goal), and a `notifyContentChanged()` hook keeping an active search in sync with newly-appended content. |
| 1.2 | 2026-09-16 | Youngho Kim | Two real bugs reported directly by the user, both fixed: typing could still steal focus/disturb the target (v1.1's fix was incomplete — see DESIGN.md's "Deferred reveal"), and `appendLogPanelLine()`'s own `.value =` assignment could silently reset a focused, paused panel's scroll position (DESIGN.md's "Why `appendLogPanelLine()` also needs to preserve scrollTop/selection"). Added a Success Criterion for the new deferred-reveal/Search-button interaction model. |
| 1.3 | 2026-09-16 | Youngho Kim | Added a Goal for `onSearchArchive` — a commit also searches `../log-archive-component/`'s archived history (when connected) and shows results as a plain list, decoupled from live navigation. |
| 1.4 | 2026-09-16 | Youngho Kim | Two more real bugs reported directly by the user, both fixed: revealing a match never scrolled the PAGE to bring an off-screen panel into view (only its own internal scroll), and the internal scroll position itself ignored line-wrapping. See DESIGN.md/SRS.md FR-8. |
| 1.5 | 2026-09-16 | Youngho Kim | A deeper root cause reported directly by the user after v1.4 shipped: log-panel trimming shifts content underneath a revealed match regardless of scrollTop preservation. Fixed (FR-25) — trimming now defers to a much higher ceiling while paused. |
| 1.6 | 2026-09-16 | Youngho Kim | Five more real reports from a live screenshot: a browser slowdown/crash while searching a busy panel (root cause was `notifyContentChanged()`'s recompute cost compounding against v1.5's raised ceiling, not the ceiling itself — fixed by throttling, FR-29); the gutter's current tick visibly disagreeing with the actual reveal position for wrapped content (FR-28); a request to make gutter ticks clickable (FR-27); the placeholder only showing a real example in Regex mode (revised FR-7 — now always shown, combined); and Ctrl+A/Ctrl+C not working on a still-streaming panel (a manual selection wasn't itself a pause condition — added FR-26). Added/revised Goals and Success Criteria accordingly. |
| 1.8 | 2026-09-17 | Youngho Kim | Fundamental review of log-panel memory use, requested directly by the user after three incremental fixes hadn't resolved it. The append path itself — a full read-copy-write of the whole buffer per appended line — turned out to be the dominant cost; rewritten as in-place `setRangeText()` splices (FR-31), with archiving moved to append time (FR-32), both ceilings made user-configurable (FR-33, the user's explicit choice over one smaller fixed number), and `#result` bounded for the first time (FR-34). The user also chose to keep accumulating while paused rather than freezing the panel view, so the paused ceiling stays. |
| 1.7 | 2026-09-16 | Youngho Kim | A follow-up report after v1.6 shipped: memory still climbing specifically while ONVIF Information actively received data — a third, distinct root cause (re-trimming the whole buffer on every single over-cap append, not a logical size leak). Added FR-30 (trim hysteresis). Planned with the user (`EnterPlanMode`/`ExitPlanMode`) before implementation, per their explicit request for a root-cause fix plan. |
| 1.9 | 2026-12-16 | Youngho Kim | FR-12.10 in `docs/window-ui/` (`src/shared-v2/`): every `#result` line, `socket.ts`'s included, now goes through `appendLogPanelLine()`, so Discovery's search stays in sync and its lines are archived on append. The `#result` gaps below are closed for `src/shared-v2/`; left in place as history. |

## Problem

The four log panels' auto-scroll-to-bottom fights a user reading earlier lines, and there is no way
to find a specific line in a panel other than manual scrolling (see [MRD.md](MRD.md)).

## Goals

- Auto-scroll-to-bottom pauses the moment the user scrolls a panel away from its bottom, and
  resumes the moment they scroll back to it.
- A search bar under each panel finds and cycles (Prev/Next) through lines containing a match,
  highlighting and scrolling to the current one.
- The search supports both plain-text and regular-expression queries, case-insensitively either
  way, with a grayed placeholder always showing a combined plain-text and regex example (not
  conditioned on the regex toggle's state — a first-time user should be able to discover regex is
  even supported without finding the toggle first).
- Using the search box (non-empty query) itself pauses auto-scroll, independent of scroll position.
- Applied to all four panels (Debug Information, Discovery, RTSP, ONVIF Information) for
  consistency, even though Discovery's `#result` was never auto-scrolled in the first place (see
  Non-Goals).
- `Escape` clears the search query in one keystroke.
- A case-sensitive toggle, independent of the regex toggle.
- A minimap-style gutter along each panel's right edge marks every matching line's position, not
  just the current one, so the user can see at a glance how matches are distributed through the
  whole panel before navigating to any of them.
- An active search stays in sync with content appended after the search started (e.g. new log
  lines arriving while the user is mid-search) — the match list and gutter reflect the panel's
  current content (within ~500ms, throttled so this stays cheap against a high-frequency source),
  not a stale snapshot from when the query was last typed.
- Clicking a gutter tick jumps straight to that match, same as clicking Next/Prev enough times to
  reach it. The current match's tick position accurately reflects where the panel actually scrolled
  to, even for heavily line-wrapped content.
- Selecting text in a panel (e.g. Ctrl+A to select all, to then Ctrl+C copy it) is itself a reason to
  pause — the same as scrolling away or an active search — so the selection survives new content
  arriving instead of being silently wiped out mid-copy.
- When `../log-archive-component/` is connected for a panel, a commit also searches that panel's
  entire archived (rotated-to-disk) history, not just the live window — shown as a separate,
  read-only results list.

## Non-Goals

- **Not applied to `src/shared/`.** Explicit user decision (`docs/window-ui/`'s existing precedent
  of `src/shared-v2/`-only features, e.g. the Calendar-driven Playback flow) — `src/shared/`'s three
  panels keep their original unconditional `scrollbottom()`/`scrollbottomrtsp()`.
- **Not a new baseline auto-scroll for `#result`.** Discovery's `#result` textarea was never
  force-scrolled to bottom in either tree (`socket.ts`'s `displayResult()`/`logStatus()` just
  append). Adding that baseline behavior was not asked for and is out of scope here — `#result`
  gets the search bar (and its internal, otherwise-unconsumed scroll-position tracking) for UI
  consistency only. Its own appends also aren't wired to `notifyContentChanged()` (`socket.ts` is
  reused unmodified from `src/shared/` — see DESIGN.md), so an active search there can go stale
  against newly-arrived discovery results; the other three panels don't have this gap. *(Closed in `src/shared-v2/` by `docs/window-ui/` FR-12.10, v1.9.)*
- **No full-text highlight overlay of every match** — the gutter (FR-16) is a proportional tick
  indicator, not a `<mark>`-style tinted background behind the matching text itself; see DESIGN.md
  for why a full mirrored-text overlay was rejected in favor of the gutter.
- **No state persistence** across reloads (query, regex mode, case/scroll-pause state) — see
  [MRD.md](MRD.md).

## Users

Anyone using the Control page's log panels to troubleshoot — someone reading through accumulated
`#debug`/`#rtsp`/`#onvif_info` output without new lines yanking their scroll position away, and
anyone searching a long panel for a specific device/error/event string instead of scrolling
manually.

## User Story

> As a user troubleshooting with the Debug Information/RTSP/ONVIF Information panels open, I want
> to scroll up and read earlier lines without the view snapping back to the bottom on the next
> appended line, and I want to search for a specific string (or pattern) and jump straight to it.

## Success Criteria

- Scrolling any of the four panels away from its bottom stops that panel auto-scrolling on the next
  append; scrolling back to the bottom resumes it.
- Each panel has a search input, a regex toggle, a match count, and Prev/Next buttons underneath its
  `<textarea>`.
- Typing a query only updates the match count — it never selects/scrolls the target, so it never
  disturbs focus or the panel's current view while the user is still typing (deferred reveal). The
  first explicit commit (Enter, the Search button, or Next/Prev) reveals the first match; Prev/Next
  (and further Enter/Shift+Enter presses) cycle through the rest, wrapping; an invalid regex is
  visibly flagged, not silently ignored or thrown.
- A non-empty query, a manual text selection, or being scrolled away from the bottom each
  independently keep that panel's auto-scroll paused — and stay paused (scroll position/selection
  genuinely don't move, including surviving new incoming content while the selection is held) even
  while the panel itself has focus and new content keeps arriving.
- Clicking any gutter tick reveals that specific match.
- `Escape` clears the query; the Case toggle changes match sensitivity immediately; the gutter shows
  one tick per matching line as soon as a query has any matches (even before a commit), the current
  one (once revealed) visually distinct from the rest.
- Appending new content to a panel while its search is active updates the match count/gutter to
  reflect the new content, without moving the user's current scroll position or selection.
- A panel receiving a high-frequency stream (one append per video frame, e.g. ONVIF Information)
  stays visibly bounded in both content size AND memory footprint over a sustained session — trimming
  fires often enough to hold the panel near its cap, but not on literally every single append once
  steady state is reached, so the per-frame cost of maintaining that cap doesn't itself become a
  source of continuous memory growth.
- `npm run build` succeeds; `dist/chrome-extension/`/`dist/nodejs/`'s shipped `window.html`/
  `window.js`/`css/textarea-search.css` all reflect the change (`build:shared-v2` overwrite step).
