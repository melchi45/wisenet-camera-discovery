# SRS — Textarea Search Component

| | |
|---|---|
| Title | Textarea Search Component — Software Requirements Specification (SRS) |
| Abstract | Functional and non-functional requirements for `mountTextareaSearch()`. |
| Status | Implemented |
| Author | Youngho Kim |
| Milestone | Unreleased (post v1.2.6) |
| Related docs | [PRD](PRD.md) · [MRD](MRD.md) · [DESIGN](DESIGN.md) · [TC](TC.md) |

## History

| Version | Date | Author | Description |
|---|---|---|---|
| 1.0 | 2026-09-16 | Youngho Kim | Initial SRS. |
| 1.1 | 2026-09-16 | Youngho Kim | Added FR-14 (Escape clears the query), FR-15 (case-sensitive toggle, revising FR-5's original "no case-sensitive option" call), FR-16/FR-17 (match gutter — a minimap-style tick per matching line, not just the current one), and FR-18 (`notifyContentChanged()` — keeps an active search/gutter in sync with content appended from outside the search input). All four requested directly by the user as follow-up additions to the initial feature. |
| 1.2 | 2026-09-16 | Youngho Kim | Two user bug reports fixed. (1) Typing had been calling `revealMatch()` on every keystroke (FR-8's original wording), which stole focus back out of the search input after the first character — revised FR-8/FR-9/FR-10 and added FR-19 (deferred reveal: typing/toggling only recomputes the count; only Enter/Search/Next/Prev ever select/scroll) and FR-20 (the new Search button). (2) `appendLogPanelLine()`'s own `.value =` reassignment can reset a *focused* target's scrollTop/selection as a native browser side effect, independent of `scrollbottom()`'s own gating — added FR-21. |
| 1.3 | 2026-09-16 | Youngho Kim | Added `onSearchArchive` (FR-22..FR-24) — an optional hook into `../log-archive-component/`'s `LogArchiveController.searchArchive`, so a commit (Enter/Search button/Next/Prev) also searches that panel's archived-to-disk history (if connected) and renders results as a plain, read-only list. Requested as part of the same session that added `../log-archive-component/` and `../settings-dashboard-component/`. |
| 1.4 | 2026-09-16 | Youngho Kim | Two more real bugs, reported directly by the user, both in FR-8: (1) revealing a match never checked whether the panel was visible within the PAGE's own scroll, only the target's internal one — added the `scrollIntoView()` step. (2) The internal `scrollTop` calculation ignored line-wrapping — replaced with a line-wrap-aware measurement (`measureOffsetTop()`). See DESIGN.md for both fixes' full reasoning. |
| 1.5 | 2026-09-16 | Youngho Kim | A deeper root cause behind the same class of report, found after v1.4 shipped: even with `scrollTop` preserved, `appendLogPanelLine()`'s own trimming shifts every character after the cut, including whatever's revealed — reported directly by the user as a match's gutter tick continuously drifting upward. Added FR-25: trimming now uses a much higher ceiling while paused, deferred (not skipped) until auto-scroll resumes. See DESIGN.md's "Trimming is deferred, not just the explicit scroll, while paused" and `MEMORY.md`. |
| 1.6 | 2026-09-16 | Youngho Kim | Five more real reports, from a live screenshot of the ONVIF Information panel actively streaming with a search in progress. (1) The browser slowing down/crashing over time — root cause wasn't the buffer-size cap itself but `notifyContentChanged()` re-running a full O(buffer) regex scan + gutter rebuild on EVERY appended line while a search stayed active against a buffer allowed to grow to `LOG_PANEL_PAUSED_MAX_CHARS` (FR-25) — added FR-29 (throttled). (2) The gutter's current-match tick visibly disagreed with where the reveal actually scrolled to, for wrapped content — revised FR-16, added FR-28 (current tick reuses the same accurate offset FR-8 itself computed). (3) Requested: clicking a tick should jump to that match — added FR-27. (4) The placeholder only ever showed the literal word "Search" outside Regex mode — revised FR-7 (one combined plain+regex example, always shown). (5) Ctrl+A/Ctrl+C not working while a panel was actively streaming (its "Use" checkbox still on) — a manual selection wasn't itself a pause condition, so `appendLogPanelLine()`'s `.value =` silently collapsed it; revised FR-1/FR-3, added FR-26. |
| 1.8 | 2026-09-17 | Youngho Kim | Root-cause redesign of the append path itself, after the user asked for a fundamental review of log-panel memory use rather than another incremental cap tweak. The three previous fixes (FR-25/FR-29/FR-30) all changed how OFTEN work ran; none touched the fact that `appendLogPanelLine()` copied the ENTIRE buffer on EVERY append (`el.value + data`, then assigning it back) whether or not anything was trimmed — tens of MB/sec of large-string garbage for a per-video-frame source. Added FR-31 (append/trim via `setRangeText()`, no `value` read-back), FR-32 (archive on append rather than on trim, with live-match de-duplication in the results list), FR-33 (both ceilings user-configurable via the Settings Dashboard), and FR-34 (`#result` bounded too — it had no ceiling at all, since `socket.ts` writes it directly). Browser-verified before the rewrite that `setRangeText()` ignores `maxlength`, fires no `input` event, and that `'preserve'` keeps a selection intact — see `MEMORY.md`. |
| 1.9 | 2026-12-14 | Youngho Kim | FR-1 revised: a `scroll` event away from the bottom pauses only if real user input (`wheel`/`touchmove`/`pointerdown`/`keydown` on the target) happened within the last 1s; arriving at the bottom (FR-2) always resumes and clears that intent. Needed because `src/shared-v2/` FR-12.8 now defers the auto-scroll to the next animation frame, so content-driven `scroll` events (front trim, growth) land off-bottom and used to latch the panel into "paused" permanently. Found live against a TID-A801's per-frame ONVIF metadata. |
| 1.7 | 2026-09-16 | Youngho Kim | A follow-up report after v1.6 shipped: memory still climbing specifically while the ONVIF Information panel actively received data, even with FR-25/FR-29 in place. A genuinely different root cause from either: `appendLogPanelLine()` re-trimmed the ENTIRE buffer (O(buffer size) read-back+scan+copy) on literally every single over-cap append once the panel reached steady state — for a per-video-frame source, continuous high-frequency large-string churn that outpaces GC reclamation, which is what showed up as climbing memory even though the cap itself genuinely held. Added FR-30 (trim hysteresis — trim less often, not less thoroughly). Planned via `EnterPlanMode`/`ExitPlanMode` before implementation, per the user's explicit request for a root-cause fix plan. |
| 1.9 | 2026-12-16 | Youngho Kim | FR-12.10 in `docs/window-ui/` (`src/shared-v2/`): every `#result` line, `socket.ts`'s included, now goes through `appendLogPanelLine()`, so Discovery's search stays in sync and its lines are archived on append. The `#result` gaps below are closed for `src/shared-v2/`; left in place as history. FR-34's `discover`-event trim stays as a backstop. |

## Definitions

- **Sticky-scroll**: the panel auto-scrolls to its bottom whenever new text is appended, as long as
  the panel isn't currently paused.
- **Paused**: sticky-scroll is suppressed — the panel stays wherever the user left it instead of
  jumping to the bottom on the next append.
- **Matching line**: one line (`\n`-delimited) of the target `<textarea>`'s value containing at
  least one match of the current query.

## Interface

```ts
export interface MountTextareaSearchOptions {
  containerId: string;       // id of an existing, normally-empty wrapper element
  targetId: string;          // id of the existing <textarea> to track/search
  examplePattern?: string;   // regex example folded into the always-shown placeholder; default: "error|warn|\d+"
  onSearchArchive?: (query: string, useRegex: boolean, caseSensitive: boolean) => Promise<{
    lines: string[]; truncated: boolean; error: string | null;
  }>;                        // optional -- ../log-archive-component/'s LogArchiveController.searchArchive
}

export interface TextareaSearchController {
  shouldAutoScrollToBottom(): boolean;
  notifyContentChanged(): void;
  destroy(): void;
}

export function mountTextareaSearch(config: MountTextareaSearchOptions): TextareaSearchController;

/** Looks up the controller registered for `targetId` (true if none was ever mounted for it). */
export function shouldAutoScrollToBottom(targetId: string): boolean;

/** Looks up the controller registered for `targetId` (no-op if none was ever mounted for it). */
export function notifyContentChanged(targetId: string): void;
```

## Functional requirements

- **FR-1 (pause on scroll-up, revised v1.9)**: when a `scroll` event on the target finds its position
  more than 4px above its maximum (`scrollHeight - clientHeight`) **and** real user input on the target
  (`wheel`, `touchmove`, `pointerdown`, `keydown`) happened within the last 1000ms, sticky-scroll for
  that panel pauses. A `scroll` event off-bottom with no recent user input (content trimmed/grown
  while the host's deferred auto-scroll is still pending) leaves the state unchanged. Before v1.9 this
  was a pure function of position regardless of cause — see History.
- **FR-2 (resume on scroll-to-bottom)**: the moment the target's scroll position is within 4px of
  its maximum, sticky-scroll for that panel resumes.
- **FR-3 (search forces pause)**: while the search input's value is non-empty,
  `shouldAutoScrollToBottom()` returns `false` regardless of FR-1/FR-2's own state — so an
  in-progress Prev/Next search isn't disrupted by an appended line. Reverts to FR-1/FR-2's
  position-based state the moment the query is cleared. See also FR-26 (a manual selection is a
  third, independent pause condition).
- **FR-4 (line-granularity match, not per-character)**: the query is tested against each line of
  the target's value independently (a line containing 2+ matches still counts once); Prev/Next
  cycle through matching **lines**, wrapping at both ends.
- **FR-5 (plain-text vs regex)**: the Regex checkbox off (default) escapes the query before
  compiling it as a `RegExp`, so regex metacharacters in a plain search are treated literally; on,
  the query is compiled as-typed. Both modes are case-insensitive by default — see FR-15 for the
  Case toggle that overrides this.
- **FR-6 (invalid regex)**: a query that fails to compile as a `RegExp` (Regex mode only) marks the
  input with an error state (`.ts-search-input-error`, plus a `title` tooltip with the thrown
  message) and reports 0 matches — it never throws out of `mountTextareaSearch()`'s own event
  handlers.
- **FR-7 (example placeholder, always shown)**: the input's `placeholder` combines a plain-text
  example and `config.examplePattern` (default `"error|warn|\d+"`) into one string, shown
  unconditionally — independent of the Regex toggle's state. Revised from the original design
  (a literal `"Search"` with Regex off, only showing an example once Regex was turned on): a real
  user report that the placeholder wasn't an example of anything outside Regex mode, and that a
  first-time user has no way to discover regex is even supported without first finding the `.*`
  toggle.
- **FR-8 (highlight + reveal)**: revealing a match (see FR-19 for exactly when this happens) is two
  separate operations, in this order: (a) `target.scrollIntoView({block:'nearest',
  inline:'nearest'})` brings the target into view within every scrollable ANCESTOR (the page's own
  scroll) if it isn't already — never touches the target's own internal scroll; (b) selects that
  entire line via `target.setSelectionRange()` (native textarea selection, visible while focused)
  and sets `target.scrollTop`, computed from the matched line's actual (line-wrap-aware) rendered
  vertical position, so the line is centered within the target's own viewport, clamped to
  `[0, scrollHeight - clientHeight]`. See DESIGN.md's "Page-level vs. target-internal scroll are two
  separate operations" and "Line-wrap-aware reveal position".
- **FR-9 (match count)**: a label shows `"{total} found"` once a non-empty query has 1+ matches but
  none has been revealed yet (FR-19), `"{current}/{total}"` once one has, `"0/0"` while non-empty
  with no matches, and is empty while the query itself is empty.
- **FR-10 (keyboard)**: `Enter` in the search input reveals the first match if none is currently
  revealed, otherwise goes to the next one; `Shift+Enter` is the same but backward — matches
  clicking the Search button (Enter's first-press case) or Next/Prev (every other case).
- **FR-11 (markup generation — deliberate exception)**: unlike `mountDisclosure()`/`mountSwitch()`,
  this component DOES generate its own search-bar markup (input, regex checkbox+label, count span,
  Prev/Next buttons) inside `containerId`'s element — there is no pre-existing markup for it to
  enhance (see DESIGN.md).
- **FR-12 (idempotency)**: a second `mountTextareaSearch()` call for the same `containerId` returns
  the already-registered controller for `targetId` without re-generating markup or re-wiring
  listeners, guarded by `data-textarea-search-mounted` (same convention as switch/disclosure).
- **FR-13 (no target mounted ⇒ always scroll)**: `shouldAutoScrollToBottom(targetId)` returns `true`
  for any `targetId` that was never passed to `mountTextareaSearch()` — preserves the legacy
  always-scroll behavior as the default for anything not opted in.
- **FR-14 (Escape clears)**: `Escape` in the search input clears its value and re-runs the search
  (so matches/count/gutter reset to empty), same effect as manually deleting the query — does not
  blur the input or otherwise move focus.
- **FR-15 (case-sensitive toggle)**: a second checkbox ("Aa") next to Regex; off (default) compiles
  with the `'i'` flag, on compiles without it — applies to both plain-text and regex mode alike, and
  re-runs the search immediately on toggle.
- **FR-16 (match gutter)**: a slim strip along the target's right edge renders one tick per matching
  line (FR-4), each (other than the current match — see FR-28) positioned at `(matchingLineIndex ×
  lineHeight) / target.scrollHeight × target.clientHeight` — i.e. proportional to that line's offset
  in the *full* (unscrolled) content, not its position in the current viewport. This is a
  minimap-style indicator of every match at a glance, not just the current one (FR-8 already
  highlights/reveals the current match on the textarea itself). The tick for the current match (if
  any) is rendered visually distinct (`.ts-match-tick-current`).
- **FR-17 (gutter stays correct across resize)**: a `ResizeObserver` on the target re-renders the
  gutter whenever its `clientHeight` changes (e.g. the user drags its native `resize: vertical`
  handle) — ticks are computed off `clientHeight`/`scrollHeight`, both of which can change from a
  manual resize without any `scroll`/`input` event firing on their own.
- **FR-18 (content-change sync)**: `notifyContentChanged(targetId)` — a no-op if that target's
  search query is empty — re-runs the search and re-renders the gutter against the target's
  *current* value, trying to keep pointing at the same logical line (by its original start offset)
  if it still exists after the change, but never re-reveals/re-selects/re-scrolls (so a call
  triggered by unrelated appended content never disrupts wherever the user currently has the panel
  scrolled or selected). Callers that append text to a mounted target from outside this component's
  own search input MUST call this afterward, or an active search's match list/gutter silently goes
  stale against the new content — see `helpers.ts`'s `scrollbottom()`/`scrollbottomrtsp()`/
  `scrollbottomonvif()`, the only three call sites this codebase currently has. See FR-29 for this
  being throttled, not run synchronously on every call.
- **FR-19 (deferred reveal)**: typing in the search input, and toggling Regex/Case, only recompute
  the match list/count/gutter (FR-9/FR-16) — they never call `revealMatch()` and so never touch the
  target's selection or scroll position. A match is only ever revealed by an explicit commit: the
  Search button (FR-20), Next/Prev, or Enter/Shift+Enter (FR-10). `currentIndex` (which match, if
  any, is currently revealed) resets to "none" (`-1`) on every criteria change (typing, Regex/Case
  toggle, Escape) — the next commit always lands on the first match, not wherever the previous
  query's navigation happened to leave off.
- **FR-20 (Search button)**: a button, alongside Prev/Next, that reveals the first match — identical
  effect to Next when nothing is currently revealed, but (unlike Next/Prev, which are relative to
  the current position) always jumps to the first match specifically, useful to "restart from the
  top" after navigating around. Disabled whenever there are no matches, same as Prev/Next.
- **FR-21 (`appendLogPanelLine()` preserves scrollTop/selection while paused)**: setting a
  `<textarea>`'s `.value` can itself reset that element's own scrollTop/selection as a native
  browser side effect (most reliably reproduced while the element has focus) — independent of, and
  not prevented by, `scrollbottom()`'s own `shouldAutoScrollToBottom()` gate, since that gate only
  ever controls a *separate*, explicit `scrollTop` assignment. `helpers.ts`'s `appendLogPanelLine()`
  captures `scrollTop`/`selectionStart`/`selectionEnd` immediately before its own `el.value =`
  reassignment and restores them immediately after, whenever `shouldAutoScrollToBottom(el.id)` is
  currently false (scrolled away from the bottom, an active search, or a manual selection — FR-26) —
  see DESIGN.md for the full story of how this was found.
- **FR-22 (archive search on commit)**: when `config.onSearchArchive` is provided, the same commits
  that reveal a live match (FR-20's Search button, Next/Prev, Enter/Shift+Enter) also call it with
  the current query/Regex/Case state — never on a keystroke (an actual disk read via
  `../log-archive-component/`). Memoized by `(query, useRegex, caseSensitive)` so repeated Next/Prev
  clicks for an unchanged query don't re-read the archive each time.
- **FR-23 (results are read-only, decoupled from live navigation)**: results render as a plain list
  of matching lines under the count/buttons row — never wired into `revealMatch()`/the match
  gutter/Prev-Next's live-match cycling, since archived content isn't in the live target
  `<textarea>` at all. A commit still triggers an archive search even when there are zero LIVE
  matches (the Search button/`searchButton.disabled` is gated on the query being non-empty, not on
  live match count, specifically so an archive-only match is still reachable by mouse).
- **FR-24 (hidden on empty/no-archive)**: the results list stays hidden whenever the query is empty,
  `onSearchArchive` isn't configured, or the last search returned zero lines with no error — typing,
  toggling Regex/Case, or Escape all hide it immediately (before any new archive search resolves),
  consistent with FR-19's "typing never disturbs anything" principle.
- **FR-25 (trimming deferred while paused)**: `helpers.ts`'s `appendLogPanelLine()` trims against
  `LOG_PANEL_PAUSED_MAX_CHARS` (2,000,000 characters) instead of the normal `LOG_PANEL_MAX_CHARS`
  (100,000) whenever `shouldAutoScrollToBottom(el.id)` is currently `false` — trimming removes
  characters from the front, shifting every character after the cut (including whatever's currently
  revealed), which is functionally indistinguishable from continuous scrolling even with `scrollTop`
  itself numerically preserved (FR-21). Deferred, not skipped: the moment auto-scroll resumes, the
  full accumulated backlog trims/archives in one call. See DESIGN.md's "Trimming is deferred, not
  just the explicit scroll, while paused" for why this doesn't reopen the original unbounded-growth
  leak this cap exists to prevent.
- **FR-26 (a manual selection is also a pause condition)**: `shouldAutoScrollToBottom()` also
  returns `false` whenever the target currently has a non-collapsed selection (`selectionStart !==
  selectionEnd`), tracked via a `select` event listener on the target — independent of FR-1/FR-2's
  scroll-position state and FR-3's search-active state. A real user report: selecting all of a
  panel's text (Ctrl+A) while it was still actively streaming (its "Use" checkbox on, sitting at the
  bottom, no search running) immediately followed by Ctrl+C copied nothing/stale content, because
  none of the *other* two pause conditions were true, so `appendLogPanelLine()`'s `.value =`
  reassignment (FR-21) silently collapsed the selection back to a caret on the very next incoming
  line — often within milliseconds for a high-frequency source. The same native `select` event fires
  when a selection collapses back to a caret too, so no separate "selection cleared" handling is
  needed.
- **FR-27 (gutter ticks are clickable)**: clicking a tick (FR-16) reveals that specific match —
  identical effect to Next/Prev/the Search button landing on it, including triggering an archive
  search (FR-22) if configured. The rest of the gutter strip stays click-through to the textarea/its
  native scrollbar underneath (`pointer-events: none` on the gutter container itself, overridden with
  `pointer-events: auto` per tick).
- **FR-28 (current tick uses the same accurate position as the reveal itself)**: the tick for
  whichever match is currently revealed (FR-8) is positioned using the exact same line-wrap-aware
  `measureOffsetTop()` value FR-8's own scrollTop calculation just computed, not FR-16's cheap
  `matchingLineIndex × lineHeight` approximation every OTHER tick still uses. A real user report: for
  heavily-wrapped content (e.g. beautified ONVIF XML), the approximation and the position actually
  scrolled to visibly disagreed — recomputing the accurate offset for every match on every keystroke
  would be too expensive (FR-29), but reusing the one value already computed for the single match
  actually being looked at is free.
- **FR-29 (`notifyContentChanged()` is throttled)**: the actual match-list/gutter recompute
  (`runSearch(true)`) triggered by `notifyContentChanged()` runs at most once per 500ms — repeated
  calls within that window (e.g. from a high-frequency append source like a per-video-frame ONVIF
  metadata feed) coalesce into a single trailing recompute reflecting whatever the target's value is
  when the delay elapses, rather than running once per call. A real user report of the browser
  slowing down/crashing while a search stayed active against a busy panel traced to this: the
  recompute is an O(buffer size) regex scan over the whole target value plus a full gutter DOM
  rebuild, and FR-25 already allows that buffer to grow up to `LOG_PANEL_PAUSED_MAX_CHARS` while
  paused (which an active search always is, per FR-3) — running that cost on every single incoming
  line, at whatever rate they arrive, compounds directly with both the buffer's size and the source's
  frame rate. The up-to-500ms staleness this introduces is imperceptible for a human reading text.
- **FR-30 (trim hysteresis)**: `helpers.ts`'s `appendLogPanelLine()` only actually trims once the
  buffer exceeds `cap × TRIM_HYSTERESIS_RATIO` (1.25 — i.e. 25% past `LOG_PANEL_MAX_CHARS`/
  `LOG_PANEL_PAUSED_MAX_CHARS`, whichever `cap` currently applies per FR-25), not the instant it
  exceeds `cap` itself — but still trims back down to (at most) `cap` when it does fire, same final
  steady-state bound as before. A real, distinct root cause behind the user reporting memory
  continuing to climb specifically while the ONVIF Information panel was actively receiving data:
  once a panel reaches its steady-state size, trimming back down to ~`cap` on literally every single
  over-cap append means the full `el.value` read-back + boundary scan + `slice()` copy (each
  O(buffer size)) reruns on every single incoming line — for a per-video-frame source, dozens of
  times per second, continuously — independent of, and not addressed by, either FR-25 (which only
  changed *how large* `cap` is while paused) or FR-29 (which only throttles a *different* function's
  own separate recompute). See DESIGN.md's "Trim hysteresis: the cap itself was never the leak" and
  `MEMORY.md`.

- **FR-31 (append and trim without reading the buffer back)**: `helpers.ts`'s
  `appendLogPanelLine()` mutates the target through `setRangeText()` — appending at
  `textLength`, trimming with `setRangeText('', 0, n)` — and never calls the `value` getter or
  setter on the append path. It keeps its own per-panel character accounting (total length plus
  each retained line's length) so the trim boundary is computable from numbers alone, re-reading
  `el.textLength` (a plain IDL number, not a string materialization) after each splice so the
  accounting stays exact even when the appended chunk contains `\r\n` (which the element collapses
  to `\n` — `beautifyXml()` output always does). That accounting self-heals: whenever it disagrees
  with `el.textLength` — something wrote the element directly, e.g. `oncleardebug()`, a user typing
  into the panel, or a test seeding `value` — it is rebuilt from one full read, the only one left.
  Appending is `'\n'`-terminated, not `'\r\n'`, since the element normalizes it anyway.
- **FR-32 (archive on append, not on trim)**: `appendToArchive()` receives each line as it arrives
  rather than the block that trimming discards — a numeric trim has no trimmed-off text to hand
  over, and reading it back would reintroduce the full-buffer read FR-31 removes. The archive
  therefore holds the complete history including what is still on screen, so
  `renderArchiveResults()` filters out any archived line identical to a current live match (FR-22's
  results list would otherwise show every live match twice).
- **FR-33 (panel capacity is user-configurable)**: both ceilings are read fresh from
  `src/component/settings-dashboard/`'s `getLogPanelSettings()` on every append — "Keep in panel"
  (`liveMaxChars`, default 100,000) and "Keep while paused" (`pausedMaxChars`, default 2,000,000,
  never allowed below `liveMaxChars`). A change takes effect on the very next appended line, no
  reload. Stored under its own `localStorage` key, separate from the log-archive settings group.
- **FR-34 (`#result` is bounded too)**: `src/shared/scripts/socket.ts`'s `logStatus()`/
  `displayResult()` write `#result` with `value +=` directly and are reused unmodified
  (`docs/window-ui/PRD.md`'s Non-Goals), so that panel had no ceiling at all and grew for the life
  of the page. `debugPanels.ts` now applies the same numeric trim (`helpers.ts`'s `trimLogPanel()`)
  on the `discover` event `socket.ts` already dispatches on `window`. Trimmed `#result` content is
  NOT archived — there is no append-time hook to archive from without forking `socket.ts`; accepted
  gap, documented in DESIGN.md. *(Closed in `src/shared-v2/` by `docs/window-ui/` FR-12.10, v1.9.)*

## Non-functional requirements

- **NFR-1 (no new dependency)**: pure DOM APIs (native `<input>`/`<button>`, `RegExp`,
  `setSelectionRange`), no new `package.json` dependency.
- **NFR-2 (theme-aware)**: all component-specific styling uses `window.css`'s existing
  `--accent`/`--text-muted`/`--danger`/etc. custom properties, matching light/dark theme
  automatically (same convention as `switch.css`/`disclosure.css`).
- **NFR-3 (`src/shared-v2/`-only)**: not wired into `src/shared/window.ts`/`window.html` — see
  PRD.md's Non-Goals.
